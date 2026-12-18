import { randomBytes } from "node:crypto";

import { cityById, roleById, STAKES, THRESHOLDS, type RoleId } from "@/lib/catalog";
import type { FiberEngine } from "@/lib/fiber/engine";
import {
  FINAL_EXPIRY_DELTA_MS,
  FiberError,
  ckbToShannons,
  hashesEqual,
  parseHash256,
  parsePubkey,
  randomPreimage,
  sha256OfHex,
  sha256OfUtf8,
  toHex,
} from "@/lib/fiber/codec";
import { RIDER_PUBKEY } from "@/lib/fiber/sandbox";
import { LIVE_MODE_LABEL, SANDBOX_MODE_LABEL } from "@/lib/identity";
import { newActionToken } from "@/lib/cover-auth";
import { payoutCkb } from "@/lib/money";
import { observationProblem } from "@/lib/policy";
import type { PublicShift, ShiftRecord, Verification } from "@/lib/types";
import { crossesThreshold, type WeatherReading } from "@/lib/weather";

export class CoverError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "CoverError";
    this.status = status;
  }
}

export type CoverInput = {
  roleId: RoleId;
  cityId: string;
  latitude?: number;
  longitude?: number;
  cityName?: string;
  thresholdMmHr: number;
  stakeCkb: number;
  rebatePubkey?: string;
};

type InvoiceResult = {
  invoice_address: string;
  status?: string;
  invoice?: { data?: { payment_hash?: string } };
};

type PaymentResult = {
  payment_hash: string;
  payment_preimage: string | null;
  status: string;
  amount?: string | null;
  recipient?: string | null;
};

export function parseCoverInput(body: unknown): CoverInput {
  if (!body || typeof body !== "object") throw new CoverError("Missing cover details.");
  const value = body as Record<string, unknown>;
  const role = roleById(String(value.roleId ?? ""));
  if (!role) throw new CoverError("Pick a rider, vendor, or event cover.");
  const threshold = numberValue(value.thresholdMmHr, "threshold");
  if (!THRESHOLDS.includes(threshold as (typeof THRESHOLDS)[number])) {
    throw new CoverError("Threshold must be 1.0, 2.0, or 5.0 mm/hr.");
  }
  const stake = numberValue(value.stakeCkb, "stake");
  if (!STAKES.includes(stake as (typeof STAKES)[number])) {
    throw new CoverError("Stake must be 25, 50, or 100 CKB.");
  }
  const cityId = String(value.cityId ?? "");
  if (cityId === "custom") {
    const latitude = numberValue(value.latitude, "latitude");
    const longitude = numberValue(value.longitude, "longitude");
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      throw new CoverError("Latitude must be between -90 and 90, and longitude between -180 and 180.");
    }
    return {
      roleId: role.id,
      cityId,
      latitude,
      longitude,
      cityName: cleanLabel(value.cityName) || "Custom pin",
      thresholdMmHr: threshold,
      stakeCkb: stake,
      rebatePubkey: optionalPubkey(value.rebatePubkey),
    };
  }
  const city = cityById(cityId);
  if (!city) throw new CoverError("Pick a city or a custom pin.");
  return {
    roleId: role.id,
    cityId: city.id,
    thresholdMmHr: threshold,
    stakeCkb: stake,
    rebatePubkey: optionalPubkey(value.rebatePubkey),
  };
}

export function hydrateShift(raw: ShiftRecord): ShiftRecord {
  return {
    ...raw,
    hourlyMm: raw.hourlyMm ?? [],
    liveHourlyMm: raw.liveHourlyMm ?? [],
    hourlyTimes: raw.hourlyTimes ?? [],
    hourlyPast: raw.hourlyPast ?? [],
    openNote: raw.openNote ?? null,
    rainAlreadyAbove: raw.rainAlreadyAbove ?? false,
    weatherStatus: raw.weatherStatus ?? null,
    weatherError: raw.weatherError ?? null,
    lastCheckedAt: raw.lastCheckedAt ?? null,
    nextCheckAt: raw.nextCheckAt ?? null,
    payoutState: raw.payoutState ?? null,
    payoutError: raw.payoutError ?? null,
  };
}

export function toPublic(shift: ShiftRecord): PublicShift {
  const { actionToken: _actionToken, sessionId: _sessionId, preimage, payoutPreimage, ...rest } = shift;
  return {
    ...rest,
    preimage: shift.status === "paid" ? preimage : null,
    payoutPreimage: shift.status === "paid" ? payoutPreimage : null,
  };
}

export function shareCover(shift: ShiftRecord, viewerSession: string): PublicShift {
  const pub = toPublic(shift);
  if (shift.sessionId === viewerSession || shift.cityId !== "custom") return pub;
  return { ...pub, cityName: "Custom pin", latitude: null, longitude: null };
}

export async function createCover(
  engine: FiberEngine,
  input: CoverInput,
  now = new Date(),
): Promise<ShiftRecord> {
  const role = roleById(input.roleId);
  if (!role) throw new CoverError("Pick a rider, vendor, or event cover.");
  const place = resolvePlace(input);
  const rebatePubkey =
    engine.mode === "live"
      ? requirePubkey(input.rebatePubkey)
      : input.rebatePubkey
        ? parsePubkey(input.rebatePubkey, "rebate pubkey")
        : RIDER_PUBKEY;
  const preimage = randomPreimage();
  const paymentHash = sha256OfHex(preimage);
  const started = now;
  const ends = new Date(started.getTime() + role.hours * 60 * 60 * 1000);
  const description = `RainPeg ${role.name} | ${place.cityName} | >= ${input.thresholdMmHr.toFixed(1)} mm/hr`;

  await engine.request("node_info", null);
  const opened = invoiceResult(
    await engine.request("new_invoice", {
      amount: toHex(ckbToShannons(BigInt(input.stakeCkb))),
      currency: "Fibt",
      description,
      payment_hash: paymentHash,
      expiry: toHex(BigInt(role.hours * 3600)),
      hash_algorithm: "sha256",
      final_expiry_delta: toHex(FINAL_EXPIRY_DELTA_MS),
      allow_mpp: false,
    }),
  );
  const returnedHash = opened.invoice?.data?.payment_hash;
  if (returnedHash && !hashesEqual(returnedHash, paymentHash)) {
    throw new CoverError("The Fiber node returned a different payment hash than the hold we requested.");
  }

  let invoiceStatus = "Open";
  let status: ShiftRecord["status"] = "awaiting_payment";
  if (engine.mode === "sandbox") {
    await engine.request("send_payment", { invoice: opened.invoice_address });
    const fetched = invoiceResult(await engine.request("get_invoice", { payment_hash: paymentHash }));
    invoiceStatus = fetched.status ?? "Received";
    status = invoiceStatus === "Received" ? "locked" : "awaiting_payment";
  } else {
    const fetched = invoiceResult(await engine.request("get_invoice", { payment_hash: paymentHash }));
    invoiceStatus = fetched.status ?? "Open";
    status = invoiceStatus === "Received" ? "locked" : "awaiting_payment";
  }
  await engine.request("list_channels", {});

  const createdAt = started.toISOString();
  return {
    id: `rp_${randomBytes(8).toString("hex")}`,
    roleId: role.id,
    roleName: role.name,
    durationHours: role.hours,
    cityId: place.cityId,
    cityName: place.cityName,
    country: place.country,
    latitude: place.latitude,
    longitude: place.longitude,
    thresholdMmHr: input.thresholdMmHr,
    stakeCkb: input.stakeCkb,
    payoutCkb: payoutCkb(input.stakeCkb),
    startedAt: createdAt,
    endsAt: ends.toISOString(),
    createdAt,
    status,
    paymentHash,
    preimage,
    invoiceAddress: opened.invoice_address,
    invoiceStatus,
    fiberMode: engine.mode,
    fiberModeLabel: engine.mode === "live" ? LIVE_MODE_LABEL : SANDBOX_MODE_LABEL,
    rebatePubkey,
    rainfallMmHr: null,
    rawMillimetres: null,
    intervalSeconds: null,
    oracleHash: null,
    oraclePayload: null,
    oracleSource: null,
    oracleLabel: null,
    observedAt: null,
    weatherCode: null,
    hourlyMm: [],
    hourlyTimes: [],
    hourlyPast: [],
    openNote: null,
    rainAlreadyAbove: false,
    weatherStatus: null,
    weatherError: null,
    lastCheckedAt: null,
    nextCheckAt: null,
    payoutState: null,
    payoutError: null,
    liveRainfallMmHr: null,
    liveObservedAt: null,
    liveOracleHash: null,
    liveOraclePayload: null,
    liveWeatherCode: null,
    liveIntervalSeconds: null,
    liveRawMillimetres: null,
    liveHourlyMm: [],
    payoutPaymentHash: null,
    payoutPreimage: null,
    latencyMs: null,
    settledAt: null,
    actionToken: newActionToken(),
    sessionId: "",
  };
}

export async function refreshHold(engine: FiberEngine, shift: ShiftRecord): Promise<ShiftRecord> {
  const fetched = invoiceResult(await engine.request("get_invoice", { payment_hash: shift.paymentHash }));
  const invoiceStatus = fetched.status ?? shift.invoiceStatus;
  if (shift.status === "awaiting_payment" && invoiceStatus === "Received") {
    return { ...shift, status: "locked", invoiceStatus };
  }
  return { ...shift, invoiceStatus };
}

export function assertWeatherWindow(shift: ShiftRecord, reading: WeatherReading, now: Date): void {
  const problem = observationProblem(shift, reading.observedAt, now);
  if (problem) throw new CoverError(problem, 409);
}

export async function observe(
  engine: FiberEngine,
  shift: ShiftRecord,
  reading: WeatherReading,
  now = new Date(),
): Promise<ShiftRecord> {
  assertOpen(shift);
  assertWeatherWindow(shift, reading, now);
  return {
    ...applyReading(shift, reading),
    weatherStatus: "ok",
    weatherError: null,
    lastCheckedAt: now.toISOString(),
  };
}

export async function markWeatherUnavailable(shift: ShiftRecord, message: string, now = new Date()): Promise<ShiftRecord> {
  return {
    ...shift,
    weatherStatus: "unavailable",
    weatherError: message,
    lastCheckedAt: now.toISOString(),
  };
}

export async function payout(
  engine: FiberEngine,
  shift: ShiftRecord,
  reading: WeatherReading,
  now = new Date(),
): Promise<ShiftRecord> {
  const pending = await settleForPayout(engine, shift, reading, now);
  return dispatchPayout(engine, pending, now);
}

export async function settleForPayout(
  engine: FiberEngine,
  shift: ShiftRecord,
  reading: WeatherReading,
  now = new Date(),
): Promise<ShiftRecord> {
  if (shift.status === "payout_pending") return shift;
  if (shift.status !== "locked") {
    throw new CoverError(
      shift.status === "awaiting_payment"
        ? "The hold is still Open. On a live node it becomes Received only after a Fiber payment arrives."
        : "This cover is not holding funds.",
      409,
    );
  }
  assertWeatherWindow(shift, reading, now);
  if (!crossesThreshold(reading.rainfallMmHr, shift.thresholdMmHr) || !reading.breached) {
    throw new CoverError("Rainfall is under the threshold, so the rebate stays unpaid.");
  }
  const started = performance.now();
  await engine.request("settle_invoice", {
    payment_hash: shift.paymentHash,
    payment_preimage: shift.preimage,
  });
  const fetched = invoiceResult(await engine.request("get_invoice", { payment_hash: shift.paymentHash }));
  if (fetched.status !== "Paid") {
    throw new CoverError("settle_invoice returned but the invoice is not Paid.");
  }
  const attempt = payoutAttempt(shift);
  return {
    ...applyReading(shift, reading),
    status: "payout_pending",
    invoiceStatus: "Paid",
    payoutPaymentHash: attempt.hash,
    payoutPreimage: attempt.preimage,
    payoutState: "Pending",
    payoutError: null,
    weatherStatus: "ok",
    latencyMs: Math.round((performance.now() - started) * 100) / 100,
    lastCheckedAt: now.toISOString(),
  };
}

export async function dispatchPayout(engine: FiberEngine, shift: ShiftRecord, now = new Date()): Promise<ShiftRecord> {
  if (shift.status === "paid") return shift;
  if (shift.status !== "payout_pending") {
    throw new CoverError("This cover is not waiting on an outgoing payout.", 409);
  }
  const started = performance.now();
  if (shift.payoutPaymentHash) {
    const existing = await lookupPayment(engine, shift.payoutPaymentHash);
    if (existing?.status === "Success") return finishPaid(shift, existing, started, now);
    if (existing && (existing.status === "Inflight" || existing.status === "Pending")) {
      return { ...shift, payoutState: existing.status, payoutError: "Outgoing keysend is still in flight." };
    }
  }
  const attempt = shift.payoutPaymentHash && shift.payoutPreimage && !shift.payoutError
    ? { hash: shift.payoutPaymentHash, preimage: shift.payoutPreimage }
    : payoutAttempt(shift);
  const reserved = {
    ...shift,
    payoutPaymentHash: attempt.hash,
    payoutPreimage: attempt.preimage,
    payoutState: "Pending",
    payoutError: null,
  };
  try {
    const sent = paymentResult(
      await engine.request("send_payment", {
        target_pubkey: shift.rebatePubkey,
        amount: toHex(ckbToShannons(BigInt(shift.payoutCkb))),
        keysend: true,
        payment_hash: attempt.hash,
        payment_preimage: attempt.preimage,
        custom_records: shift.oracleHash ? { "0x1": shift.oracleHash } : undefined,
        timeout: "0x3c",
      }),
    );
    const confirmed = (await lookupPayment(engine, sent.payment_hash)) ?? sent;
    if (confirmed.status === "Success") return finishPaid(reserved, confirmed, started, now);
    return {
      ...reserved,
      payoutState: confirmed.status,
      payoutError:
        confirmed.status === "Failed"
          ? "Outgoing keysend failed. Reconcile to retry without settling the hold again."
          : "Outgoing keysend is not confirmed yet.",
    };
  } catch (error) {
    return {
      ...reserved,
      payoutState: "Failed",
      payoutError: error instanceof Error ? error.message : "Outgoing keysend failed.",
    };
  }
}

export async function reconcilePayout(engine: FiberEngine, shift: ShiftRecord, now = new Date()): Promise<ShiftRecord> {
  if (shift.status === "paid") return shift;
  return dispatchPayout(engine, shift, now);
}

export async function refund(
  engine: FiberEngine,
  shift: ShiftRecord,
  reading: WeatherReading,
  now = new Date(),
  expiry = false,
): Promise<ShiftRecord> {
  assertOpen(shift);
  if (!expiry) assertWeatherWindow(shift, reading, now);
  if (reading.breached) throw new CoverError("A dry-shift refund cannot carry a rainfall breach.");
  const started = performance.now();
  const cancelled = invoiceResult(await engine.request("cancel_invoice", { payment_hash: shift.paymentHash }));
  if (cancelled.status !== "Cancelled") {
    throw new CoverError("cancel_invoice did not leave the hold Cancelled.");
  }
  await engine.request("list_channels", {});
  return {
    ...applyReading(shift, reading),
    status: "refunded",
    invoiceStatus: "Cancelled",
    latencyMs: Math.round((performance.now() - started) * 100) / 100,
    settledAt: now.toISOString(),
    weatherStatus: "ok",
  };
}

export async function cancelCover(engine: FiberEngine, shift: ShiftRecord, now = new Date()): Promise<ShiftRecord> {
  assertOpen(shift);
  const started = performance.now();
  const cancelled = invoiceResult(await engine.request("cancel_invoice", { payment_hash: shift.paymentHash }));
  if (cancelled.status !== "Cancelled") {
    throw new CoverError("cancel_invoice did not leave the hold Cancelled.");
  }
  await engine.request("list_channels", {});
  return {
    ...shift,
    status: "cancelled",
    invoiceStatus: "Cancelled",
    latencyMs: Math.round((performance.now() - started) * 100) / 100,
    settledAt: now.toISOString(),
  };
}

function payoutAttempt(shift: ShiftRecord): { hash: string; preimage: string } {
  if (shift.payoutPaymentHash && shift.payoutPreimage && !shift.payoutError) {
    return { hash: shift.payoutPaymentHash, preimage: shift.payoutPreimage };
  }
  const preimage = randomPreimage();
  return { hash: sha256OfHex(preimage), preimage };
}

async function lookupPayment(engine: FiberEngine, hash: string): Promise<PaymentResult | null> {
  try {
    return paymentResult(await engine.request("get_payment", { payment_hash: hash }));
  } catch (error) {
    if (error instanceof FiberError && /not found/i.test(error.message)) return null;
    throw error;
  }
}

function finishPaid(shift: ShiftRecord, payment: PaymentResult, started: number, now: Date): ShiftRecord {
  return {
    ...shift,
    status: "paid",
    invoiceStatus: "Paid",
    payoutPaymentHash: payment.payment_hash,
    payoutPreimage: payment.payment_preimage,
    payoutState: "Success",
    payoutError: null,
    latencyMs: Math.round((performance.now() - started) * 100) / 100,
    settledAt: now.toISOString(),
  };
}

export async function verifyReceipt(engine: FiberEngine, shift: ShiftRecord): Promise<Verification> {
  const fetched = invoiceResult(await engine.request("get_invoice", { payment_hash: shift.paymentHash }));
  const paid = shift.status === "paid";
  const recomputedHash = paid ? sha256OfHex(shift.preimage) : null;
  const preimageMatches = recomputedHash ? hashesEqual(recomputedHash, shift.paymentHash) : null;
  const oracleRecomputed = shift.oraclePayload ? sha256OfUtf8(shift.oraclePayload) : null;
  const oracleMatches =
    oracleRecomputed && shift.oracleHash ? hashesEqual(oracleRecomputed, shift.oracleHash) : null;
  const liveRecomputed = shift.liveOraclePayload ? sha256OfUtf8(shift.liveOraclePayload) : null;
  const liveOracleMatches =
    liveRecomputed && shift.liveOracleHash ? hashesEqual(liveRecomputed, shift.liveOracleHash) : null;
  const outgoing = shift.payoutPaymentHash ? await lookupPayment(engine, shift.payoutPaymentHash) : null;
  const outgoingShannons = outgoing?.amount == null ? null : BigInt(outgoing.amount);
  const expected = ckbToShannons(BigInt(shift.payoutCkb));
  const outgoingConfirmed =
    shift.status === "paid" || shift.status === "payout_pending"
      ? outgoing?.status === "Success" &&
        outgoingShannons === expected &&
        (outgoing.recipient == null || outgoing.recipient === shift.rebatePubkey)
      : null;
  const observed = shift.observedAt ? Date.parse(shift.observedAt) : NaN;
  const windowOk = Number.isFinite(observed)
    ? observed >= Date.parse(shift.startedAt) && observed <= Date.parse(shift.endsAt)
    : null;
  return {
    found: true,
    paymentHash: shift.paymentHash,
    preimage: paid ? shift.preimage : null,
    recomputedHash,
    preimageMatches,
    invoiceStatus: fetched.status ?? shift.invoiceStatus,
    oracleHash: shift.oracleHash,
    oracleRecomputed,
    oracleMatches,
    oracleSource: shift.oracleSource,
    oracleLabel: shift.oracleLabel,
    oraclePayload: shift.oraclePayload,
    observedAt: shift.observedAt,
    rainfallMmHr: shift.rainfallMmHr,
    thresholdMmHr: shift.thresholdMmHr,
    payoutCkb: shift.payoutCkb,
    stakeCkb: shift.stakeCkb,
    payoutPaymentHash: shift.payoutPaymentHash,
    roleName: shift.roleName,
    status: shift.status,
    fiberModeLabel: shift.fiberModeLabel,
    liveObservedAt: shift.liveObservedAt,
    liveRainfallMmHr: shift.liveRainfallMmHr,
    liveOracleHash: shift.liveOracleHash,
    liveOracleMatches,
    latencyMs: shift.latencyMs,
    incomingPaid: fetched.status === "Paid" && preimageMatches === true,
    outgoingStatus: outgoing?.status ?? shift.payoutState,
    outgoingConfirmed,
    outgoingAmountCkb: outgoingShannons == null ? null : Number(outgoingShannons / 100_000_000n),
    outgoingRecipient: outgoing?.recipient ?? (shift.status === "paid" ? shift.rebatePubkey : null),
    windowOk,
    triggerSource:
      shift.oracleSource === "open-meteo" ? "Live Open-Meteo" : shift.oracleSource === "judge-demo" ? "Judge Demo Override" : null,
    preimageWithheld: shift.status === "refunded" || shift.status === "cancelled",
    latitude: shift.cityId === "custom" ? Math.round(shift.latitude * 10) / 10 : shift.latitude,
    longitude: shift.cityId === "custom" ? Math.round(shift.longitude * 10) / 10 : shift.longitude,
    cityName: shift.cityId === "custom" ? "Custom pin" : shift.cityName,
    payoutError: shift.payoutError,
  };
}

export function normalizePaymentHash(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new CoverError("Paste a payment hash.");
  const withPrefix = trimmed.startsWith("0x") || trimmed.startsWith("0X") ? trimmed : `0x${trimmed}`;
  try {
    return parseHash256(withPrefix, "payment_hash");
  } catch (error) {
    if (error instanceof FiberError) {
      throw new CoverError("Paste a 32-byte payment hash (0x and 64 hex characters).");
    }
    throw error;
  }
}

function applyReading(shift: ShiftRecord, reading: WeatherReading): ShiftRecord {
  const next: ShiftRecord = {
    ...shift,
    rainfallMmHr: reading.rainfallMmHr,
    rawMillimetres: reading.rawMillimetres,
    intervalSeconds: reading.intervalSeconds,
    oracleHash: reading.oracleHash,
    oraclePayload: reading.payloadRaw,
    oracleSource: reading.source,
    oracleLabel: reading.label,
    observedAt: reading.observedAt,
    weatherCode: reading.weatherCode,
    hourlyMm: reading.hourlyMm,
    hourlyTimes: reading.hourlyTimes,
    hourlyPast: reading.hourlyPast,
  };
  if (reading.source === "open-meteo") {
    next.liveRainfallMmHr = reading.rainfallMmHr;
    next.liveObservedAt = reading.observedAt;
    next.liveOracleHash = reading.oracleHash;
    next.liveOraclePayload = reading.payloadRaw;
    next.liveWeatherCode = reading.weatherCode;
    next.liveIntervalSeconds = reading.intervalSeconds;
    next.liveRawMillimetres = reading.rawMillimetres;
    next.liveHourlyMm = reading.hourlyMm;
  }
  return next;
}

function assertOpen(shift: ShiftRecord) {
  if (shift.status !== "locked" && shift.status !== "awaiting_payment") {
    throw new CoverError("This cover is already settled.", 409);
  }
}

function resolvePlace(input: CoverInput) {
  if (input.cityId === "custom") {
    if (input.latitude == null || input.longitude == null) {
      throw new CoverError("Custom pin needs a latitude and longitude.");
    }
    return {
      cityId: "custom",
      cityName: input.cityName || "Custom pin",
      country: "Custom",
      latitude: input.latitude,
      longitude: input.longitude,
    };
  }
  const city = cityById(input.cityId);
  if (!city) throw new CoverError("Pick a city or a custom pin.");
  return {
    cityId: city.id,
    cityName: city.name,
    country: city.country,
    latitude: city.latitude,
    longitude: city.longitude,
  };
}

function numberValue(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    const label = field.charAt(0).toUpperCase() + field.slice(1);
    throw new CoverError(`${label} must be a number.`);
  }
  return value;
}

function optionalPubkey(value: unknown): string | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string") throw new CoverError("Rebate pubkey must be hex.");
  return value.trim();
}

function requirePubkey(value: string | undefined): string {
  if (!value) {
    throw new CoverError("Live Fiber mode needs the rider pubkey that should receive the keysend rebate.");
  }
  try {
    return parsePubkey(value, "rebate pubkey");
  } catch (error) {
    if (error instanceof FiberError) throw new CoverError(error.message);
    throw error;
  }
}

function cleanLabel(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
}

function invoiceResult(value: unknown): InvoiceResult {
  if (!value || typeof value !== "object" || !("invoice_address" in value)) {
    throw new FiberError(-32000, "Fiber node returned an unexpected invoice");
  }
  const invoice = value as InvoiceResult;
  if (typeof invoice.invoice_address !== "string") {
    throw new FiberError(-32000, "Fiber node returned an unexpected invoice");
  }
  return invoice;
}

function paymentResult(value: unknown): PaymentResult {
  if (!value || typeof value !== "object" || !("payment_hash" in value)) {
    throw new FiberError(-32000, "Fiber node returned an unexpected payment");
  }
  const payment = value as PaymentResult & { amount?: unknown; target_pubkey?: unknown };
  if (typeof payment.payment_hash !== "string") {
    throw new FiberError(-32000, "Fiber node returned an unexpected payment");
  }
  return {
    ...payment,
    amount: typeof payment.amount === "string" ? payment.amount : null,
    recipient: typeof payment.target_pubkey === "string" ? payment.target_pubkey : null,
  };
}

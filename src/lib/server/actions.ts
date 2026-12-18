import "server-only";

import { sql, withWriteLock, type Sql } from "@/lib/db";
import { CoverError, cancelCover, createCover, dispatchPayout, markWeatherUnavailable, normalizePaymentHash, observe, parseCoverInput, reconcilePayout, refund, refreshHold, settleForPayout, shareCover, toPublic, verifyReceipt } from "@/lib/cover";
import { demoSettlementAllowed, liveCoversEnabled, tokensMatch } from "@/lib/cover-auth";
import { formatShannonCkb, FiberError, toHex } from "@/lib/fiber/codec";
import { LiveEngine, SandboxEngine, type FiberEngine } from "@/lib/fiber/engine";
import { fiberRpcCall } from "@/lib/fiber/live";
import { assertPublicFiberRpcUrl } from "@/lib/fiber/rpc-url";
import { SPONSOR_FLOOR_CKB, SPONSOR_TARGET_CKB, initialSandboxState, replenishSponsor, SandboxNode, sandboxNodeInfo, type SandboxState } from "@/lib/fiber/sandbox";
import { LIVE_MODE_LABEL, SANDBOX_MODE_LABEL } from "@/lib/identity";
import { cityById } from "@/lib/catalog";
import { GLOBAL_OPEN_CAP, SESSION_OPEN_CAP, SWEEP_MS, assertJsonContentType, isOpenCover, zoneKey } from "@/lib/policy";
import type { ChannelView, FiberNodeSummary, FiberStatus, PoolView, PublicShift, RpcLog, ShiftRecord, Verification } from "@/lib/types";
import { WeatherUnavailable, buildDemoReading, fetchOpenMeteo } from "@/lib/weather";
import {
  consumeRateLimit,
  insertLogs,
  insertShift,
  listShifts,
  loadSandbox,
  pruneShifts,
  recentLogs,
  saveSandbox,
  shiftByHash,
  shiftById,
  updateShift,
} from "@/lib/server/store";

type ProbeHit = {
  key: string;
  at: number;
  ok: boolean;
  error: string | null;
  info: Record<string, unknown> | null;
  url: string | null;
  source: "none" | "env";
};

const probeCache = globalThis as { rainpegProbe?: ProbeHit };
const sweepGate = globalThis as { rainpegSweep?: Promise<void>; rainpegSweepAt?: number };

async function limit(query: Sql, scope: string, visitor: string, perVisitor: number, globalCap: number) {
  try {
    await consumeRateLimit(query, `${scope}:${visitor}`, perVisitor, 60_000);
    await consumeRateLimit(query, `${scope}:global`, globalCap, 60_000);
  } catch (error) {
    if (error instanceof Error && error.name === "RateLimitError") {
      throw new CoverError(error.message, 429);
    }
    throw error;
  }
}

async function resolveMode(): Promise<ProbeHit> {
  const env = process.env.FIBER_RPC_URL?.trim() || "";
  const chosen = env;
  const source: ProbeHit["source"] = env ? "env" : "none";
  if (!chosen) {
    return { key: "", at: Date.now(), ok: false, error: null, info: null, url: null, source: "none" };
  }
  const cached = probeCache.rainpegProbe;
  if (cached && cached.key === chosen && Date.now() - cached.at < 15_000) {
    return { ...cached, source };
  }
  try {
    await assertPublicFiberRpcUrl(chosen);
    const info = await fiberRpcCall(chosen, "node_info", null, 3500);
    const hit: ProbeHit = {
      key: chosen,
      at: Date.now(),
      ok: Boolean(info && typeof info === "object"),
      error: null,
      info: info && typeof info === "object" ? (info as Record<string, unknown>) : null,
      url: chosen,
      source,
    };
    if (!hit.ok) hit.error = "Fiber node_info returned an empty result";
    probeCache.rainpegProbe = hit;
    return hit;
  } catch (error) {
    const hit: ProbeHit = {
      key: chosen,
      at: Date.now(),
      ok: false,
      error: error instanceof Error ? error.message : "Fiber RPC probe failed",
      info: null,
      url: chosen,
      source,
    };
    probeCache.rainpegProbe = hit;
    return hit;
  }
}

async function openEngine(query: Sql, mode: "sandbox" | "live" | "active") {
  const probe = await resolveMode();
  if (mode === "live" && !liveCoversEnabled()) {
    throw new CoverError(
      "Live Fiber covers are turned off on this deployment. The public demo stays on the Judge Sandbox.",
      403,
    );
  }
  const wantLive = mode === "live" || (mode === "active" && probe.ok && Boolean(probe.url) && liveCoversEnabled());
  if (wantLive) {
    if (!probe.ok || !probe.url) {
      throw new CoverError(
        "This cover was opened on a live Fiber node, and that RPC is not reachable. RainPeg will not settle it inside the sandbox.",
        409,
      );
    }
    return { engine: new LiveEngine(probe.url) as FiberEngine, sandbox: null as SandboxNode | null, version: null as number | null };
  }
  const loaded = await loadSandbox(query);
  const top = replenishSponsor(loaded.state);
  const sandbox = new SandboxNode(loaded.state);
  const engine = new SandboxEngine(sandbox) as FiberEngine;
  if (top.replenished) {
    engine.calls.push({
      at: new Date().toISOString(),
      method: "sponsor_replenish",
      mode: "sandbox",
      modeLabel: SANDBOX_MODE_LABEL,
      latencyMs: 0,
      ok: true,
      params: { fromCkb: top.fromCkb, toCkb: top.toCkb },
      result: { message: `Sponsor replenished the sandbox pool from ${top.fromCkb} CKB to ${top.toCkb} CKB.` },
      error: null,
    });
  }
  return { engine, sandbox, version: loaded.version };
}

async function persistEngine(
  query: Sql,
  opened: { engine: FiberEngine; sandbox: SandboxNode | null; version: number | null },
  sessionId: string,
) {
  if (opened.sandbox && opened.version != null) {
    await saveSandbox(query, opened.version, opened.sandbox.state);
  }
  await insertLogs(query, opened.engine.calls, sessionId);
}

export async function createShift(
  body: unknown,
  sessionId: string,
  visitor: string,
): Promise<{ shift: PublicShift; actionToken: string }> {
  const input = parseCoverInput(body);
  const deploymentLive = (await resolveMode()).ok && liveCoversEnabled();
  let rainAlreadyAbove = false;
  let openNote: string | null = null;
  const place = input.cityId === "custom" ? null : cityById(input.cityId);
  const latitude = input.latitude ?? place?.latitude;
  const longitude = input.longitude ?? place?.longitude;
  try {
    if (latitude == null || longitude == null) throw new CoverError("Pick a city or a custom pin.");
    const preview = await fetchOpenMeteo({
      latitude,
      longitude,
      city: place?.name ?? input.cityName ?? input.cityId,
      thresholdMmHr: input.thresholdMmHr,
    });
    if (preview.breached) {
      if (deploymentLive) {
        throw new CoverError("Live modelled rainfall is already above this threshold, so a new cover cannot open.", 409);
      }
      rainAlreadyAbove = true;
      openNote = "Modelled current rainfall is already above this threshold. This sandbox cover stays open and is labeled as a demo.";
    }
  } catch (error) {
    if (error instanceof CoverError) throw error;
    if (deploymentLive) {
      throw new CoverError(error instanceof Error ? error.message : "Weather provider unavailable", 503);
    }
  }
  return withWriteLock(async (query) => {
    await limit(query, "create", visitor, 20, 200);
    await pruneShifts(query);
    await expireCovers(query, sessionId);
    const open = (await listShifts(query)).filter((shift) => isOpenCover(shift));
    if (open.filter((shift) => shift.sessionId === sessionId).length >= SESSION_OPEN_CAP) {
      throw new CoverError("You already have 5 open covers. End or cancel one first.", 429);
    }
    if (open.length >= GLOBAL_OPEN_CAP) {
      throw new CoverError("The demo pool is full of open covers. End or cancel one first.", 429);
    }
    const opened = await openEngine(query, "active");
    const shift = await createCover(opened.engine, input);
    shift.sessionId = sessionId;
    shift.rainAlreadyAbove = rainAlreadyAbove;
    shift.openNote = openNote;
    await insertShift(query, shift);
    await persistEngine(query, opened, sessionId);
    return { shift: toPublic(shift), actionToken: shift.actionToken };
  });
}

export async function getShifts(sessionId: string): Promise<PublicShift[]> {
  await runCoverSweep();
  const shifts = await listShifts(sql, sessionId);
  return shifts.map(toPublic);
}

export async function actOnShift(
  id: string,
  action: unknown,
  token: unknown,
  sessionId: string,
  visitor: string,
): Promise<PublicShift> {
  if (!/^[A-Za-z0-9_]+$/.test(id)) throw new CoverError("Cover not found.", 404);
  const name = String(action ?? "");
  const preview = await shiftById(sql, id, sessionId);
  if (!preview) throw new CoverError("Cover not found.", 404);
  assertCoverControl(preview, token);
  if (name !== "live" && name !== "storm" && name !== "dry" && name !== "cancel" && name !== "refresh" && name !== "reconcile") {
    throw new CoverError("Unknown action.");
  }
  const deploymentLive = (await resolveMode()).ok && liveCoversEnabled();
  if ((name === "storm" || name === "dry") && !demoSettlementAllowed(preview.fiberMode, deploymentLive)) {
    throw new CoverError("Judge demo settlement is only available in Judge Sandbox mode.", 403);
  }
  if (preview.status === "payout_pending") {
    if (name === "cancel" || name === "dry") {
      throw new CoverError("The hold is already settled. Reconcile the outgoing payout instead.", 409);
    }
    return finishPayout(id, token, sessionId, visitor);
  }
  if (name === "reconcile") return finishPayout(id, token, sessionId, visitor);
  if (name === "storm") {
    return payCover(
      id,
      token,
      sessionId,
      buildDemoReading({
        kind: "storm",
        paymentHash: preview.paymentHash,
        thresholdMmHr: preview.thresholdMmHr,
        city: preview.cityName,
        latitude: preview.latitude,
        longitude: preview.longitude,
        observedAt: new Date().toISOString(),
      }),
    );
  }
  if (name === "live") {
    await withWriteLock(async (query) => limit(query, "live", visitor, 30, 300));
    let reading;
    try {
      reading = await fetchOpenMeteo({
        latitude: preview.latitude,
        longitude: preview.longitude,
        city: preview.cityName,
        thresholdMmHr: preview.thresholdMmHr,
      });
    } catch (error) {
      if (error instanceof WeatherUnavailable) {
        return mutate(id, token, sessionId, async (_engine, shift) => markWeatherUnavailable(shift, error.message));
      }
      throw new CoverError(error instanceof Error ? error.message : "Open-Meteo request failed", 502);
    }
    if (reading.breached) return payCover(id, token, sessionId, reading);
    return mutate(id, token, sessionId, async (engine, shift) => observe(engine, shift, reading));
  }
  return mutate(id, token, sessionId, async (engine, shift) => {
    if (name === "refresh") return refreshHold(engine, shift);
    const current = shift.status === "awaiting_payment" ? await refreshHold(engine, shift) : shift;
    if (name === "cancel") return cancelCover(engine, current);
    const demo = buildDemoReading({
      kind: "dry",
      paymentHash: current.paymentHash,
      thresholdMmHr: current.thresholdMmHr,
      city: current.cityName,
      latitude: current.latitude,
      longitude: current.longitude,
      observedAt: new Date().toISOString(),
    });
    return refund(engine, current, demo);
  });
}

export async function poolSnapshot(sessionId: string): Promise<PoolView> {
  const probe = await resolveMode();
  const mode = probe.ok && liveCoversEnabled() ? "live" : "sandbox";
  const state = await readSandboxState();
  const all = await listShifts(sql);
  const shifts = all.filter((shift) => shift.sessionId === sessionId).map((shift) => shareCover(shift, sessionId));
  const open = all.filter((shift) => isOpenCover(shift));
  return {
    mode,
    modeLabel: mode === "live" ? LIVE_MODE_LABEL : SANDBOX_MODE_LABEL,
    channels: channelsFromState(state),
    activeCovers: open.length,
    payoutsFired: all.filter((shift) => shift.status === "paid").length,
    payoutCkb: all.filter((shift) => shift.status === "paid").reduce((sum, shift) => sum + shift.payoutCkb, 0),
    refunds: all.filter((shift) => shift.status === "refunded").length,
    cancelled: all.filter((shift) => shift.status === "cancelled").length,
    reservedCkb: open.reduce((sum, shift) => sum + shift.payoutCkb, 0),
    sponsorFloorCkb: SPONSOR_FLOOR_CKB,
    sponsorTargetCkb: SPONSOR_TARGET_CKB,
    shifts,
  };
}

export async function verifyHash(raw: string, viewerSession?: string): Promise<Verification & { trace: RpcLog[] }> {
  const hash = normalizePaymentHash(raw);
  const shift = await shiftByHash(sql, hash);
  if (!shift) throw new CoverError("No receipt for that payment hash.", 404);
  const engine = await readEngine(shift.fiberMode);
  const verification = await verifyReceipt(engine, shift);
  void viewerSession;
  return { ...verification, trace: engine.calls };
}

export async function inspectorCalls(sessionId: string) {
  return recentLogs(sql, sessionId);
}

export async function fiberStatus(): Promise<FiberStatus> {
  const envConfigured = Boolean(process.env.FIBER_RPC_URL?.trim());
  const probe = await resolveMode();
  const mode = probe.ok && liveCoversEnabled() ? "live" : "sandbox";
  let node: FiberNodeSummary | null = null;
  if (probe.ok) node = summarizeNode(probe.info);
  else node = summarizeNode(sandboxNodeInfo(await readSandboxState()));
  return {
    mode,
    modeLabel: mode === "live" ? LIVE_MODE_LABEL : SANDBOX_MODE_LABEL,
    source: probe.source === "env" ? "env" : "none",
    envConfigured,
    probeError: probe.error,
    node,
  };
}

export async function testRpcConnection(visitor: string): Promise<{
  ok: boolean;
  error: string | null;
  modeLabel: string;
  node: FiberNodeSummary | null;
}> {
  await withWriteLock(async (query) => limit(query, "settings", visitor, 10, 100));
  probeCache.rainpegProbe = undefined;
  const status = await fiberStatus();
  return {
    ok: status.mode === "live",
    error:
      status.source === "none"
        ? "No live RPC URL is configured. Judge Sandbox is active."
        : status.probeError,
    modeLabel: status.modeLabel,
    node: status.node,
  };
}

export function errorResponse(error: unknown): Response {
  if (error instanceof CoverError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof Error && error.name === "ContentTypeError") {
    return Response.json({ error: error.message }, { status: 415 });
  }
  if (error instanceof FiberError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  console.error(error instanceof Error ? error.message : "unexpected error");
  return Response.json({ error: "RainPeg hit an unexpected error." }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  assertJsonContentType(request.headers.get("content-type"));
  const text = await request.text();
  if (text.length > 20_000) throw new CoverError("Request body is too large.");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CoverError("Request body must be JSON.");
  }
}

function assertCoverControl(shift: { actionToken?: string; fiberMode: string }, token: unknown) {
  if (typeof token === "string" && token !== "" && !tokensMatch(shift.actionToken, token)) {
    throw new CoverError("This browser does not hold the key for that cover.", 403);
  }
  if (shift.fiberMode === "live" && !liveCoversEnabled()) {
    throw new CoverError(
      "Live Fiber covers are turned off on this deployment. The public demo stays on the Judge Sandbox.",
      403,
    );
  }
}

async function mutate(
  id: string,
  token: unknown,
  sessionId: string,
  fn: (engine: FiberEngine, shift: NonNullable<Awaited<ReturnType<typeof shiftById>>>) => Promise<Parameters<typeof updateShift>[1]>,
): Promise<PublicShift> {
  return withWriteLock(async (query) => {
    const shift = await shiftById(query, id, sessionId);
    if (!shift) throw new CoverError("Cover not found.", 404);
    assertCoverControl(shift, token);
    const opened = await openEngine(query, shift.fiberMode);
    const next = await fn(opened.engine, shift);
    next.sessionId = shift.sessionId;
    await updateShift(query, next);
    await persistEngine(query, opened, sessionId);
    return toPublic(next);
  });
}

async function readSandboxState(): Promise<SandboxState> {
  const rows = await sql<{ state: string }>("select state from fiber_sandbox where id = 1");
  if (!rows[0]) return initialSandboxState();
  const state = JSON.parse(rows[0].state) as SandboxState;
  return state?.v === 1 ? state : initialSandboxState();
}

function summarizeNode(info: unknown): FiberNodeSummary | null {
  if (!info || typeof info !== "object") return null;
  const node = info as Record<string, unknown>;
  if (typeof node.version !== "string" || typeof node.pubkey !== "string") return null;
  return {
    version: node.version,
    nodeName: typeof node.node_name === "string" ? node.node_name : null,
    pubkey: node.pubkey,
    channelCount: typeof node.channel_count === "string" ? node.channel_count : null,
  };
}

async function readEngine(mode: ShiftRecord["fiberMode"]): Promise<FiberEngine> {
  const probe = await resolveMode();
  if (mode === "live" && probe.ok && probe.url && liveCoversEnabled()) return new LiveEngine(probe.url);
  return new SandboxEngine(new SandboxNode((await readSandboxState())));
}

async function payCover(
  id: string,
  token: unknown,
  sessionId: string,
  reading: Parameters<typeof settleForPayout>[2],
): Promise<PublicShift> {
  const pending = await withWriteLock(async (query) => {
    const shift = await shiftById(query, id, sessionId);
    if (!shift) throw new CoverError("Cover not found.", 404);
    assertCoverControl(shift, token);
    const opened = await openEngine(query, shift.fiberMode);
    const current = shift.status === "awaiting_payment" ? await refreshHold(opened.engine, shift) : shift;
    const next = await settleForPayout(opened.engine, current, reading);
    next.sessionId = shift.sessionId;
    await updateShift(query, next);
    await persistEngine(query, opened, sessionId);
    return next;
  });
  return finishFromPending(pending, token, sessionId);
}

async function finishPayout(id: string, token: unknown, sessionId: string, visitor: string): Promise<PublicShift> {
  void visitor;
  const pending = await shiftById(sql, id, sessionId);
  if (!pending) throw new CoverError("Cover not found.", 404);
  assertCoverControl(pending, token);
  return finishFromPending(pending, token, sessionId);
}

async function finishFromPending(pending: ShiftRecord, token: unknown, sessionId: string): Promise<PublicShift> {
  return withWriteLock(async (query) => {
    const shift = (await shiftById(query, pending.id, sessionId)) ?? pending;
    assertCoverControl(shift, token);
    const opened = await openEngine(query, shift.fiberMode);
    const done = shift.status === "paid" ? shift : await dispatchPayout(opened.engine, shift);
    done.sessionId = shift.sessionId;
    await updateShift(query, done);
    await persistEngine(query, opened, sessionId);
    return toPublic(done);
  });
}

async function expireCovers(query: Sql, sessionId: string): Promise<void> {
  const now = new Date();
  for (const shift of await listShifts(query)) {
    if (Date.parse(shift.endsAt) > now.getTime()) continue;
    if (shift.status !== "locked" && shift.status !== "awaiting_payment") continue;
    try {
      const opened = await openEngine(query, shift.fiberMode);
      const next =
        shift.status === "awaiting_payment"
          ? await cancelCover(opened.engine, shift, now)
          : await refund(
              opened.engine,
              shift,
              buildDemoReading({
                kind: "dry",
                paymentHash: shift.paymentHash,
                thresholdMmHr: shift.thresholdMmHr,
                city: shift.cityName,
                latitude: shift.latitude,
                longitude: shift.longitude,
                observedAt: shift.endsAt,
              }),
              now,
              true,
            );
      next.sessionId = shift.sessionId;
      await updateShift(query, next);
      await persistEngine(query, opened, sessionId);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "cover expiry failed");
    }
  }
}

export async function runCoverSweep(): Promise<void> {
  if (sweepGate.rainpegSweep) return sweepGate.rainpegSweep;
  if (sweepGate.rainpegSweepAt && Date.now() - sweepGate.rainpegSweepAt < SWEEP_MS) return;
  const job = sweepBody().finally(() => {
    sweepGate.rainpegSweep = undefined;
    sweepGate.rainpegSweepAt = Date.now();
  });
  sweepGate.rainpegSweep = job;
  return job;
}

async function sweepBody(): Promise<void> {
  await withWriteLock(async (query) => {
    await expireCovers(query, "monitor");
    const active = (await listShifts(query)).filter(
      (shift) => shift.status === "locked" && Date.parse(shift.endsAt) > Date.now(),
    );
    const groups = new Map<string, ShiftRecord[]>();
    for (const shift of active) {
      const key = zoneKey(shift.latitude, shift.longitude);
      groups.set(key, [...(groups.get(key) ?? []), shift]);
    }
    const nextCheckAt = new Date(Date.now() + SWEEP_MS).toISOString();
    for (const group of groups.values()) {
      const sample = group[0];
      if (!sample) continue;
      try {
        const reading = await fetchOpenMeteo({
          latitude: sample.latitude,
          longitude: sample.longitude,
          city: sample.cityName,
          thresholdMmHr: sample.thresholdMmHr,
        });
        for (const shift of group) {
          try {
            const opened = await openEngine(query, shift.fiberMode);
            const breached = reading.rainfallMmHr >= shift.thresholdMmHr;
            const tuned = { ...reading, thresholdMmHr: shift.thresholdMmHr, breached };
            const checked = breached
              ? await settleForPayout(opened.engine, shift, tuned)
              : await observe(opened.engine, shift, tuned);
            checked.sessionId = shift.sessionId;
            checked.nextCheckAt = nextCheckAt;
            await updateShift(query, checked);
            await persistEngine(query, opened, shift.sessionId || "monitor");
            if (checked.status === "payout_pending") {
              const again = await openEngine(query, shift.fiberMode);
              const done = await dispatchPayout(again.engine, checked);
              done.sessionId = shift.sessionId;
              done.nextCheckAt = nextCheckAt;
              await updateShift(query, done);
              await persistEngine(query, again, shift.sessionId || "monitor");
            }
          } catch (error) {
            if (!(error instanceof CoverError)) throw error;
            const missed = await markWeatherUnavailable(shift, error.message);
            missed.nextCheckAt = nextCheckAt;
            missed.sessionId = shift.sessionId;
            await updateShift(query, missed);
          }
        }
      } catch (error) {
        if (!(error instanceof WeatherUnavailable)) throw error;
        for (const shift of group) {
          const missed = await markWeatherUnavailable(shift, error.message);
          missed.nextCheckAt = nextCheckAt;
          missed.sessionId = shift.sessionId;
          await updateShift(query, missed);
        }
      }
    }
  });
}

export async function ensureSampleReceipt(sessionId: string): Promise<PublicShift> {
  const existing = await shiftById(sql, "rp_sample");
  if (existing) return toPublic(existing);
  return withWriteLock(async (query) => {
    const again = await shiftById(query, "rp_sample");
    if (again) return toPublic(again);
    const opened = await openEngine(query, "sandbox");
    const now = new Date();
    const shift = await createCover(opened.engine, { roleId: "rider", cityId: "lagos", thresholdMmHr: 2, stakeCkb: 25 }, now);
    shift.id = "rp_sample";
    shift.sessionId = sessionId;
    const reading = buildDemoReading({
      kind: "storm",
      paymentHash: shift.paymentHash,
      thresholdMmHr: shift.thresholdMmHr,
      city: shift.cityName,
      latitude: shift.latitude,
      longitude: shift.longitude,
      observedAt: now.toISOString(),
    });
    const pending = await settleForPayout(opened.engine, shift, reading, now);
    const paid = await dispatchPayout(opened.engine, pending, now);
    paid.id = "rp_sample";
    paid.sessionId = sessionId;
    await insertShift(query, paid);
    await persistEngine(query, opened, sessionId);
    return toPublic(paid);
  });
}

function channelsFromState(state: SandboxState): ChannelView[] {
  const channel = state.channel;
  const amount = (value: string) => formatShannonCkb(toHex(BigInt(value)));
  return [
    {
      channelId: channel.channelId,
      state: "ChannelReady",
      peerPubkey: channel.peerPubkey,
      localCkb: amount(channel.local),
      remoteCkb: amount(channel.remote),
      heldCkb: amount(channel.received),
      offeredCkb: amount(channel.offered),
    },
  ];
}

function channelsFrom(result: unknown): ChannelView[] {
  const channels = (result as { channels?: unknown }).channels;
  if (!Array.isArray(channels)) return [];
  return channels.map((item) => {
    const channel = item as Record<string, unknown>;
    const state = channel.state;
    return {
      channelId: String(channel.channel_id ?? ""),
      state: typeof state === "string" ? state : "ChannelReady",
      peerPubkey: String(channel.pubkey ?? ""),
      localCkb: formatShannonCkb(String(channel.local_balance ?? "0x0")),
      remoteCkb: formatShannonCkb(String(channel.remote_balance ?? "0x0")),
      heldCkb: formatShannonCkb(String(channel.received_tlc_balance ?? "0x0")),
      offeredCkb: formatShannonCkb(String(channel.offered_tlc_balance ?? "0x0")),
    };
  });
}

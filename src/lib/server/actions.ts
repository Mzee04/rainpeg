import "server-only";

import { sql, withWriteLock, type Sql } from "@/lib/db";
import { CoverError, cancelCover, createCover, normalizePaymentHash, observe, parseCoverInput, payout, refund, refreshHold, shareCover, toPublic, verifyReceipt } from "@/lib/cover";
import { demoSettlementAllowed, liveCoversEnabled, tokensMatch } from "@/lib/cover-auth";
import { formatShannonCkb, FiberError } from "@/lib/fiber/codec";
import { LiveEngine, SandboxEngine, type FiberEngine } from "@/lib/fiber/engine";
import { fiberRpcCall } from "@/lib/fiber/live";
import { assertPublicFiberRpcUrl, publicRpcLabel, rpcSettingsEnabled } from "@/lib/fiber/rpc-url";
import { initialSandboxState, SandboxNode, sandboxNodeInfo, type SandboxState } from "@/lib/fiber/sandbox";
import { LIVE_MODE_LABEL, SANDBOX_MODE_LABEL } from "@/lib/identity";
import type { ChannelView, FiberNodeSummary, FiberStatus, PoolView, PublicShift, Verification } from "@/lib/types";
import { buildDemoReading, fetchOpenMeteo } from "@/lib/weather";
import {
  countShifts,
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
  source: "none" | "env" | "settings";
};

const probeCache = globalThis as { rainpegProbe?: ProbeHit };
const buckets = new Map<string, { n: number; reset: number }>();

function rateLimit(scope: string, visitor: string, limit: number, windowMs: number) {
  const now = Date.now();
  const key = `${scope}:${visitor}`;
  if (buckets.size > 4000) {
    for (const [name, entry] of buckets) {
      if (now > entry.reset) buckets.delete(name);
    }
  }
  const bucket = buckets.get(key);
  if (!bucket || now > bucket.reset) {
    buckets.set(key, { n: 1, reset: now + windowMs });
    return;
  }
  bucket.n += 1;
  if (bucket.n > limit) throw new CoverError("Too many requests. Wait a moment and try again.", 429);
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
  const sandbox = new SandboxNode(loaded.state);
  return { engine: new SandboxEngine(sandbox) as FiberEngine, sandbox, version: loaded.version };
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
  rateLimit("create", visitor, 20, 60_000);
  const input = parseCoverInput(body);
  return withWriteLock(async (query) => {
    await pruneShifts(query);
    if ((await countShifts(query)) >= 120) {
      throw new CoverError("The demo pool is full of open covers. End or cancel one first.", 429);
    }
    const opened = await openEngine(query, "active");
    const shift = await createCover(opened.engine, input);
    shift.sessionId = sessionId;
    await insertShift(query, shift);
    await persistEngine(query, opened, sessionId);
    return { shift: toPublic(shift), actionToken: shift.actionToken };
  });
}

export async function getShifts(sessionId: string): Promise<PublicShift[]> {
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
  if (name !== "live" && name !== "storm" && name !== "dry" && name !== "cancel" && name !== "refresh") {
    throw new CoverError("Unknown action.");
  }
  const deploymentLive = (await resolveMode()).ok && liveCoversEnabled();
  if ((name === "storm" || name === "dry") && !demoSettlementAllowed(preview.fiberMode, deploymentLive)) {
    throw new CoverError("Judge demo settlement is only available in Judge Sandbox mode.", 403);
  }
  if (name === "live") {
    rateLimit("live", visitor, 30, 60_000);
    let reading;
    try {
      reading = await fetchOpenMeteo({
        latitude: preview.latitude,
        longitude: preview.longitude,
        city: preview.cityName,
        thresholdMmHr: preview.thresholdMmHr,
      });
    } catch (error) {
      throw new CoverError(error instanceof Error ? error.message : "Open-Meteo request failed", 502);
    }
    return mutate(id, token, sessionId, async (engine, shift) => {
      const current = await refreshHold(engine, shift);
      if (current.status === "locked" && reading.breached) return payout(engine, current, reading);
      return observe(engine, current, reading);
    });
  }
  return mutate(id, token, sessionId, async (engine, shift) => {
    if (name === "refresh") return refreshHold(engine, shift);
    const current = shift.status === "awaiting_payment" ? await refreshHold(engine, shift) : shift;
    if (name === "cancel") return cancelCover(engine, current);
    const demo = buildDemoReading({
      kind: name === "storm" ? "storm" : "dry",
      paymentHash: current.paymentHash,
      thresholdMmHr: current.thresholdMmHr,
      city: current.cityName,
      latitude: current.latitude,
      longitude: current.longitude,
      observedAt: new Date().toISOString(),
    });
    if (name === "storm") return payout(engine, current, demo);
    return refund(engine, current, demo);
  });
}

export async function poolSnapshot(sessionId: string): Promise<PoolView> {
  return withWriteLock(async (query) => {
    const opened = await openEngine(query, "active");
    const listed = await opened.engine.request("list_channels", {});
    await persistEngine(query, opened, sessionId);
    const all = await listShifts(query);
    const shifts = all.filter((shift) => shift.sessionId === sessionId).map((shift) => shareCover(shift, sessionId));
    const shared = all.map((shift) => shareCover(shift, sessionId));
    return {
      mode: opened.engine.mode,
      modeLabel: opened.engine.modeLabel,
      channels: channelsFrom(listed),
      activeCovers: shared.filter((shift) => shift.status === "locked" || shift.status === "awaiting_payment").length,
      payoutsFired: shared.filter((shift) => shift.status === "paid").length,
      payoutCkb: shared.filter((shift) => shift.status === "paid").reduce((sum, shift) => sum + shift.payoutCkb, 0),
      refunds: shared.filter((shift) => shift.status === "refunded").length,
      cancelled: shared.filter((shift) => shift.status === "cancelled").length,
      shifts,
    };
  });
}

export async function verifyHash(raw: string): Promise<Verification> {
  const hash = normalizePaymentHash(raw);
  return withWriteLock(async (query) => {
    const shift = await shiftByHash(query, hash);
    if (!shift) throw new CoverError("No receipt for that payment hash.", 404);
    const opened = await openEngine(query, shift.fiberMode);
    const verification = await verifyReceipt(opened.engine, shift);
    await persistEngine(query, opened, shift.sessionId || "verify");
    return verification;
  });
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
    source: probe.source,
    settingsUrl: null,
    rpcLabel: probe.source === "settings" && probe.url ? publicRpcLabel(probe.url) : null,
    envConfigured,
    rpcSettingsEnabled: rpcSettingsEnabled(),
    probeError: probe.error,
    node,
  };
}

export async function saveRpcUrl(visitor: string): Promise<FiberStatus> {
  rateLimit("settings", visitor, 10, 60_000);
  throw new CoverError(
    "The Fiber RPC URL is read from FIBER_RPC_URL on the server. RainPeg does not store a shared address.",
    403,
  );
}

export async function testRpcConnection(visitor: string): Promise<{
  ok: boolean;
  error: string | null;
  modeLabel: string;
  node: FiberNodeSummary | null;
}> {
  rateLimit("settings", visitor, 10, 60_000);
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
  if (error instanceof FiberError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  console.error(error instanceof Error ? error.message : "unexpected error");
  return Response.json({ error: "RainPeg hit an unexpected error." }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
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
  if (!tokensMatch(shift.actionToken, token)) {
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

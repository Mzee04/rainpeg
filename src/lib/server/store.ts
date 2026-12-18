import "server-only";

import { randomUUID } from "node:crypto";

import { hydrateShift } from "@/lib/cover";
import { redactRpc } from "@/lib/cover-auth";

import type { Sql } from "@/lib/db";
import { initialSandboxState, type SandboxState } from "@/lib/fiber/sandbox";
import type { RpcLog, ShiftRecord } from "@/lib/types";

export async function readSetting(sql: Sql, key: string): Promise<string | null> {
  const rows = await sql<{ value: string }>("select value from app_settings where key = $1", [key]);
  return rows[0]?.value ?? null;
}

export async function writeSetting(sql: Sql, key: string, value: string | null): Promise<void> {
  if (value == null) {
    await sql("delete from app_settings where key = $1", [key]);
    return;
  }
  await sql(
    `insert into app_settings (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [key, value],
  );
}

export async function loadSandbox(sql: Sql): Promise<{ version: number; state: SandboxState }> {
  const rows = await sql<{ version: number | string; state: string }>(
    "select version, state from fiber_sandbox where id = 1",
  );
  if (rows.length === 0) {
    const state = initialSandboxState();
    await sql("insert into fiber_sandbox (id, version, state) values (1, 1, $1)", [JSON.stringify(state)]);
    return { version: 1, state };
  }
  const state = JSON.parse(rows[0].state) as SandboxState;
  if (!state || state.v !== 1) throw new Error("Stored Fiber sandbox state is unreadable.");
  return { version: Number(rows[0].version), state };
}

export async function saveSandbox(sql: Sql, version: number, state: SandboxState): Promise<void> {
  const rows = await sql<{ version: number | string }>(
    "update fiber_sandbox set version = version + 1, state = $1 where id = 1 and version = $2 returning version",
    [JSON.stringify(state), version],
  );
  if (rows.length === 0) throw new Error("Fiber sandbox was updated by another request. Retry.");
}

export async function insertShift(sql: Sql, shift: ShiftRecord): Promise<void> {
  await sql(
    `insert into shifts (id, payment_hash, payout_payment_hash, status, created_at, payload, session_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      shift.id,
      shift.paymentHash,
      shift.payoutPaymentHash,
      shift.status,
      shift.createdAt,
      JSON.stringify(shift),
      shift.sessionId,
    ],
  );
}

export async function updateShift(sql: Sql, shift: ShiftRecord): Promise<void> {
  await sql(
    "update shifts set payout_payment_hash = $2, status = $3, payload = $4 where id = $1",
    [shift.id, shift.payoutPaymentHash, shift.status, JSON.stringify(shift)],
  );
}

export async function shiftById(sql: Sql, id: string, sessionId?: string): Promise<ShiftRecord | null> {
  const rows = sessionId
    ? await sql<{ payload: string }>("select payload from shifts where id = $1 and session_id = $2", [id, sessionId])
    : await sql<{ payload: string }>("select payload from shifts where id = $1", [id]);
  return rows[0] ? hydrateShift(JSON.parse(rows[0].payload) as ShiftRecord) : null;
}

export async function shiftByHash(sql: Sql, hash: string): Promise<ShiftRecord | null> {
  const rows = await sql<{ payload: string }>(
    "select payload from shifts where payment_hash = $1 or payout_payment_hash = $1 limit 1",
    [hash],
  );
  return rows[0] ? hydrateShift(JSON.parse(rows[0].payload) as ShiftRecord) : null;
}

export async function listShifts(sql: Sql, sessionId?: string): Promise<ShiftRecord[]> {
  const rows = sessionId
    ? await sql<{ payload: string }>(
        "select payload from shifts where session_id = $1 order by created_at desc",
        [sessionId],
      )
    : await sql<{ payload: string }>("select payload from shifts order by created_at desc");
  return rows.map((row) => hydrateShift(JSON.parse(row.payload) as ShiftRecord));
}

export async function countShifts(sql: Sql): Promise<number> {
  const rows = await sql<{ n: number | string }>("select count(*) as n from shifts");
  return Number(rows[0]?.n ?? 0);
}

export async function pruneShifts(sql: Sql): Promise<void> {
  const rows = await sql<{ id: string }>(
    "select id from shifts where status = 'cancelled' order by created_at asc",
  );
  for (const row of rows.slice(0, Math.max(0, rows.length - 40))) {
    await sql("delete from shifts where id = $1", [row.id]);
  }
}

export async function consumeRateLimit(
  sql: Sql,
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<void> {
  const rows = await sql<{ hits: number | string }>(
    `insert into rate_buckets (key, hits, reset_ms)
     values ($1, 1, $2)
     on conflict (key) do update set
       hits = case when rate_buckets.reset_ms <= $3 then 1 else rate_buckets.hits + 1 end,
       reset_ms = case when rate_buckets.reset_ms <= $3 then $2 else rate_buckets.reset_ms end
     returning hits`,
    [key, now + windowMs, now],
  );
  if (Number(rows[0]?.hits ?? 0) > limit) {
    const error = new Error("Too many requests. Wait a moment and try again.");
    error.name = "RateLimitError";
    throw error;
  }
}

export async function insertLogs(sql: Sql, calls: RpcLog[], sessionId: string): Promise<void> {
  for (const call of calls) {
    const redacted = redactRpc(call);
    await sql("insert into rpc_log (id, created_at, payload, session_id) values ($1, $2, $3, $4)", [
      randomUUID(),
      call.at,
      JSON.stringify({
        ...redacted.value,
        preimageRevealed: call.preimageRevealed || redacted.preimageRevealed,
        id: undefined,
      }),
      sessionId,
    ]);
  }
  if (calls.length > 0) {
    await sql(
      `delete from rpc_log where session_id = $1 and id in (
         select id from rpc_log where session_id = $1 order by created_at desc offset 60
       )`,
      [sessionId],
    );
  }
}

export async function recentLogs(sql: Sql, sessionId: string): Promise<RpcLog[]> {
  const rows = await sql<{ id: string; payload: string }>(
    "select id, payload from rpc_log where session_id = $1 order by created_at desc limit 40",
    [sessionId],
  );
  return rows.map((row) => {
    const parsed = JSON.parse(row.payload) as RpcLog;
    const redacted = redactRpc(parsed);
    return {
      ...redacted.value,
      preimageRevealed: parsed.preimageRevealed || redacted.preimageRevealed,
      id: row.id,
    } as RpcLog & { id: string };
  });
}

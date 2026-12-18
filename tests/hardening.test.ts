import { randomBytes } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { sql } from "@/lib/db";
import { createShift, getShifts, poolSnapshot, readJson, runCoverSweep, verifyHash } from "@/lib/server/actions";
import { assertJsonContentType, clientIpFrom, isOpenCover } from "@/lib/policy";

const dryForecast = JSON.stringify({
  utc_offset_seconds: 0,
  current: {
    time: "2026-12-18T07:00",
    interval: 900,
    precipitation: 0,
    weather_code: 1,
  },
  hourly: { time: ["2026-12-18T06:00"], precipitation: [0] },
});

function session(): string {
  return randomBytes(16).toString("hex");
}

describe("hardening rules", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the rightmost forwarded hop and requires JSON", () => {
    expect(clientIpFrom((name) => (name === "x-forwarded-for" ? "1.1.1.1, 2.2.2.2" : null))).toBe("2.2.2.2");
    expect(clientIpFrom((name) => (name === "x-real-ip" ? "9.9.9.9" : "1.1.1.1"))).toBe("9.9.9.9");
    expect(() => assertJsonContentType(null)).toThrow(/application\/json/);
    expect(() => assertJsonContentType("text/plain")).toThrow(/application\/json/);
    expect(() => assertJsonContentType("application/json; charset=utf-8")).not.toThrow();
  });

  it("rejects a JSON mutation without application/json", async () => {
    const request = new Request("http://rainpeg.local/api/shifts", { method: "POST", body: "{}" });
    await expect(readJson(request)).rejects.toMatchObject({ name: "ContentTypeError" });
  });

  it("caps a session at 5 open covers and keeps pool and verify read-only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(dryForecast, { status: 200, headers: { "content-type": "application/json" } })),
    );
    await sql("delete from shifts");
    await sql("delete from rpc_log");
    const id = session();
    const visitor = `${id}:local`;
    const body = { roleId: "rider", cityId: "lagos", thresholdMmHr: 2, stakeCkb: 25 };
    const created = [];
    for (let index = 0; index < 5; index += 1) {
      created.push(await createShift(body, id, visitor));
    }
    await expect(createShift(body, id, visitor)).rejects.toThrow(
      "You already have 5 open covers. End or cancel one first.",
    );
    const before = await sql<{ n: string | number }>("select count(*) as n from rpc_log");
    const pool = await poolSnapshot(id);
    const verified = await verifyHash(created[0].shift.paymentHash, id);
    const after = await sql<{ n: string | number }>("select count(*) as n from rpc_log");
    expect(pool.activeCovers).toBe(5);
    expect(pool.reservedCkb).toBe(1000);
    expect(verified.paymentHash).toBe(created[0].shift.paymentHash);
    expect(Number(after[0]?.n ?? 0)).toBe(Number(before[0]?.n ?? 0));
    expect(isOpenCover({ status: "locked", endsAt: new Date(Date.now() - 1000).toISOString() })).toBe(false);
    expect(isOpenCover({ status: "payout_pending", endsAt: new Date(Date.now() - 1000).toISOString() })).toBe(true);
  });

  it("refunds a locked cover after its shift window ends", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(dryForecast, { status: 200, headers: { "content-type": "application/json" } })),
    );
    await sql("delete from shifts");
    const id = session();
    const created = await createShift(
      { roleId: "rider", cityId: "lagos", thresholdMmHr: 2, stakeCkb: 25 },
      id,
      `${id}:local`,
    );
    const rows = await sql<{ payload: string }>("select payload from shifts where id = $1", [created.shift.id]);
    const payload = JSON.parse(rows[0].payload) as { endsAt: string };
    payload.endsAt = new Date(Date.now() - 60_000).toISOString();
    await sql("update shifts set payload = $2 where id = $1", [created.shift.id, JSON.stringify(payload)]);
    await runCoverSweep();
    const shifts = await getShifts(id);
    expect(shifts[0]?.status).toBe("refunded");
  });
});

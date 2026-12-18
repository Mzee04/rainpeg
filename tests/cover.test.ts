import { describe, expect, it } from "vitest";

import { cancelCover, createCover, observe, payout, reconcilePayout, refund, toPublic, verifyReceipt } from "@/lib/cover";
import { observationProblem } from "@/lib/policy";
import { SandboxEngine } from "@/lib/fiber/engine";
import { ckbToShannons, sha256OfHex } from "@/lib/fiber/codec";
import { initialSandboxState, SandboxNode } from "@/lib/fiber/sandbox";
import { buildDemoReading, fetchOpenMeteo } from "@/lib/weather";

function fiber() {
  return new SandboxEngine(new SandboxNode(initialSandboxState(), () => Date.UTC(2026, 11, 17, 18)));
}

const cover = {
  roleId: "rider" as const,
  cityId: "lagos",
  thresholdMmHr: 2,
  stakeCkb: 25,
};

describe("cover settlement", () => {
  it("pays the 8× rebate on a storm and verifies the preimage", async () => {
    const engine = fiber();
    const shift = await createCover(engine, cover, new Date("2026-12-17T18:00:00.000Z"));
    expect(shift.status).toBe("locked");
    expect(shift.invoiceStatus).toBe("Received");
    expect(shift.payoutCkb).toBe(200);
    expect(sha256OfHex(shift.preimage)).toBe(shift.paymentHash);
    expect(shift.actionToken).toMatch(/^[0-9a-f]{64}$/);
    expect(toPublic(shift)).not.toHaveProperty("actionToken");
    expect(toPublic(shift).preimage).toBeNull();
    const started = performance.now();
    const paid = await payout(
      engine,
      shift,
      buildDemoReading({
        kind: "storm",
        paymentHash: shift.paymentHash,
        thresholdMmHr: shift.thresholdMmHr,
        city: shift.cityName,
        latitude: shift.latitude,
        longitude: shift.longitude,
        observedAt: "2026-12-17T18:05:00.000Z",
      }),
      new Date("2026-12-17T18:05:00.000Z"),
    );
    expect(performance.now() - started).toBeLessThan(2000);
    expect(paid.status).toBe("paid");
    expect(paid.payoutCkb).toBe(200);
    expect(paid.latencyMs).toBeLessThan(2000);
    const balances = readBalances(engine);
    expect(balances.local).toBe(ckbToShannons(80_000n + 25n - 200n));
    expect(balances.remote).toBe(ckbToShannons(80_000n - 25n + 200n));
    expect(balances.received).toBe(0n);
    const verification = await verifyReceipt(engine, paid);
    expect(verification.preimageMatches).toBe(true);
    expect(verification.invoiceStatus).toBe("Paid");
    expect(verification.oracleMatches).toBe(true);
    expect(verification.rainfallMmHr).toBe(6.4);
  });

  it("refunds a dry shift without revealing the preimage", async () => {
    const engine = fiber();
    const shift = await createCover(
      engine,
      { ...cover, roleId: "vendor", cityId: "abuja", stakeCkb: 50 },
      new Date("2026-12-17T18:00:00.000Z"),
    );
    const done = await refund(
      engine,
      shift,
      buildDemoReading({
        kind: "dry",
        paymentHash: shift.paymentHash,
        thresholdMmHr: shift.thresholdMmHr,
        city: shift.cityName,
        latitude: shift.latitude,
        longitude: shift.longitude,
        observedAt: "2026-12-17T18:10:00.000Z",
      }),
      new Date("2026-12-17T18:10:00.000Z"),
    );
    expect(done.status).toBe("refunded");
    expect(done.invoiceStatus).toBe("Cancelled");
    const balances = readBalances(engine);
    expect(balances.local).toBe(ckbToShannons(80_000n));
    expect(balances.remote).toBe(ckbToShannons(80_000n));
    const verification = await verifyReceipt(engine, done);
    expect(verification.preimageMatches).toBeNull();
    expect(verification.preimage).toBeNull();
    expect(verification.invoiceStatus).toBe("Cancelled");
    expect(verification.oracleMatches).toBe(true);
  });

  it("keeps the hold when live rain is under the threshold", async () => {
    const engine = fiber();
    const when = new Date("2026-12-17T18:00:00.000Z");
    const shift = await createCover(engine, { ...cover, roleId: "event", cityId: "nairobi", thresholdMmHr: 5 }, when);
    const reading = await fetchOpenMeteo({
      latitude: shift.latitude,
      longitude: shift.longitude,
      city: shift.cityName,
      thresholdMmHr: shift.thresholdMmHr,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            current: { time: "2026-12-17T18:00", interval: 900, rain: 0.1, precipitation: 0.2, weather_code: 51 },
            hourly: { precipitation: [0.2, 1.2] },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    expect(reading.rainfallMmHr).toBeCloseTo(0.8);
    expect(reading.breached).toBe(false);
    const watched = await observe(engine, shift, reading, when);
    expect(watched.status).toBe("locked");
    expect(watched.liveObservedAt).toBe("2026-12-17T18:00:00.000Z");
    expect(watched.hourlyMm).toEqual([0.2, 1.2]);
  });

  it("pays when a live reading crosses the threshold", async () => {
    const engine = fiber();
    const shift = await createCover(engine, cover, new Date("2026-12-17T15:00:00.000Z"));
    const reading = await fetchOpenMeteo({
      latitude: shift.latitude,
      longitude: shift.longitude,
      city: shift.cityName,
      thresholdMmHr: 2,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            current: { time: "2026-12-17T15:00", interval: 3600, rain: 3.2, precipitation: 4.4, weather_code: 65 },
          }),
          { status: 200 },
        ),
    });
    expect(reading.breached).toBe(true);
    const paid = await payout(engine, shift, reading, new Date("2026-12-17T15:00:00.000Z"));
    expect(paid.status).toBe("paid");
    expect(paid.oracleSource).toBe("open-meteo");
    expect(paid.liveOracleHash).toBe(paid.oracleHash);
  });

  it("cancels before the outcome", async () => {
    const engine = fiber();
    const shift = await createCover(engine, cover);
    const cancelled = await cancelCover(engine, shift);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.invoiceStatus).toBe("Cancelled");
    await expect(payout(engine, cancelled, buildDemoReading({
      kind: "storm",
      paymentHash: cancelled.paymentHash,
      thresholdMmHr: 2,
      city: "Lagos",
      latitude: 1,
      longitude: 1,
      observedAt: "2026-12-17T18:00:00.000Z",
    }))).rejects.toThrow(/not holding/);
  });

  it("rejects observations outside the shift, stale readings, and future readings", async () => {
    const engine = fiber();
    const when = new Date("2026-12-17T18:00:00.000Z");
    const shift = await createCover(engine, cover, when);
    const storm = (observedAt: string) =>
      buildDemoReading({
        kind: "storm",
        paymentHash: shift.paymentHash,
        thresholdMmHr: shift.thresholdMmHr,
        city: shift.cityName,
        latitude: shift.latitude,
        longitude: shift.longitude,
        observedAt,
      });
    await expect(payout(engine, shift, storm("2026-12-17T16:59:00.000Z"), when)).rejects.toThrow(/before the covered shift/);
    await expect(payout(engine, shift, storm("2026-12-17T22:00:01.000Z"), new Date("2026-12-17T22:00:01.000Z"))).rejects.toThrow(/after the covered shift/);
    await expect(payout(engine, shift, storm("2026-12-17T18:00:00.000Z"), new Date("2026-12-17T18:31:00.000Z"))).rejects.toThrow(/30 minutes old/);
    await expect(payout(engine, shift, storm("2026-12-17T18:06:00.000Z"), when)).rejects.toThrow(/5 minutes ahead/);
    const paid = await payout(engine, shift, storm("2026-12-17T18:05:00.000Z"), new Date("2026-12-17T18:05:00.000Z"));
    expect(paid.status).toBe("paid");
  });

  it("accepts the Open-Meteo bucket that overlaps the shift and rejects buckets that do not", async () => {
    const shift = { startedAt: "2026-12-18T10:00:00.000Z", endsAt: "2026-12-18T14:00:00.000Z" };
    const now = new Date("2026-12-18T10:00:00.000Z");
    expect(observationProblem(shift, "2026-12-18T09:00:00.000Z", now, 900)).toMatch(/before the covered shift/);
    expect(observationProblem(shift, "2026-12-18T16:00:00.000Z", new Date("2026-12-18T16:00:00.000Z"), 900)).toMatch(
      /after the covered shift/,
    );
    const started = new Date("2026-12-18T09:22:00.000Z");
    expect(
      observationProblem(
        { startedAt: "2026-12-18T09:22:00.000Z", endsAt: "2026-12-18T13:22:00.000Z" },
        "2026-12-18T09:15:00.000Z",
        started,
        900,
      ),
    ).toBeNull();
    const engine = fiber();
    const coverShift = await createCover(engine, cover, started);
    const reading = {
      ...buildDemoReading({
        kind: "dry" as const,
        paymentHash: coverShift.paymentHash,
        thresholdMmHr: coverShift.thresholdMmHr,
        city: coverShift.cityName,
        latitude: coverShift.latitude,
        longitude: coverShift.longitude,
        observedAt: "2026-12-18T09:15:00.000Z",
      }),
      intervalSeconds: 900,
    };
    const watched = await observe(engine, coverShift, reading, started);
    expect(watched.observedAt).toBe("2026-12-18T09:15:00.000Z");
    expect(watched.weatherStatus).toBe("ok");
  });

  it("keeps a failed keysend in payout_pending and pays on reconcile without settling twice", async () => {
    const node = new SandboxNode(initialSandboxState(), () => Date.UTC(2026, 11, 17, 18));
    node.keysendOutcome = "Failed";
    const engine = new SandboxEngine(node);
    const when = new Date("2026-12-17T18:05:00.000Z");
    const shift = await createCover(engine, cover, new Date("2026-12-17T18:00:00.000Z"));
    const pending = await payout(
      engine,
      shift,
      buildDemoReading({
        kind: "storm",
        paymentHash: shift.paymentHash,
        thresholdMmHr: shift.thresholdMmHr,
        city: shift.cityName,
        latitude: shift.latitude,
        longitude: shift.longitude,
        observedAt: when.toISOString(),
      }),
      when,
    );
    expect(pending.status).toBe("payout_pending");
    expect(pending.invoiceStatus).toBe("Paid");
    expect(pending.payoutError).toMatch(/failed/i);
    expect(readBalances(engine).local).toBe(ckbToShannons(80_000n + 25n));
    node.keysendOutcome = "Success";
    const paid = await reconcilePayout(engine, pending, when);
    expect(paid.status).toBe("paid");
    expect(readBalances(engine).local).toBe(ckbToShannons(80_000n + 25n - 200n));
    const again = await reconcilePayout(engine, paid, when);
    expect(again.status).toBe("paid");
    expect(readBalances(engine).local).toBe(ckbToShannons(80_000n + 25n - 200n));
  });
});

function readBalances(engine: SandboxEngine) {
  const channel = engine.sandbox.state.channel;
  return {
    local: BigInt(channel.local),
    remote: BigInt(channel.remote),
    received: BigInt(channel.received),
  };
}

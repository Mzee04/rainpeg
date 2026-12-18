import { describe, expect, it } from "vitest";

import { formatNgnFromCkb, formatUsdFromCkb, payoutCkb } from "@/lib/money";
import { sha256OfUtf8 } from "@/lib/fiber/codec";
import { buildDemoReading, crossesThreshold, precipitationToMmHr } from "@/lib/weather";

describe("rainfall threshold", () => {
  it("scales an Open-Meteo interval sum into mm/hr", () => {
    expect(precipitationToMmHr(0, 900)).toBe(0);
    expect(precipitationToMmHr(0.5, 900)).toBe(2);
    expect(precipitationToMmHr(2, 3600)).toBe(2);
  });

  it("breaches at the threshold and not below it", () => {
    expect(crossesThreshold(2, 2)).toBe(true);
    expect(crossesThreshold(1.999, 2)).toBe(false);
    expect(crossesThreshold(6.4, 5)).toBe(true);
    expect(crossesThreshold(0, 1)).toBe(false);
    expect(crossesThreshold(Number.NaN, 2)).toBe(false);
  });

  it("builds a deterministic storm attestation and a dry one", () => {
    const storm = buildDemoReading({
      kind: "storm",
      paymentHash: `0x${"ab".repeat(32)}`,
      thresholdMmHr: 2,
      city: "Lagos",
      latitude: 6.5244,
      longitude: 3.3792,
      observedAt: "2026-12-17T12:00:00.000Z",
    });
    expect(storm.label).toBe("Judge Demo: Simulate Storm (6.4 mm/hr)");
    expect(storm.rainfallMmHr).toBe(6.4);
    expect(storm.breached).toBe(true);
    expect(storm.oracleHash).toBe(sha256OfUtf8(storm.payloadRaw));
    const again = buildDemoReading({
      kind: "storm",
      paymentHash: `0x${"ab".repeat(32)}`,
      thresholdMmHr: 2,
      city: "Lagos",
      latitude: 6.5244,
      longitude: 3.3792,
      observedAt: "2026-12-17T12:00:00.000Z",
    });
    expect(again.oracleHash).toBe(storm.oracleHash);
    const dry = buildDemoReading({
      kind: "dry",
      paymentHash: `0x${"ab".repeat(32)}`,
      thresholdMmHr: 2,
      city: "Lagos",
      latitude: 6.5244,
      longitude: 3.3792,
      observedAt: "2026-12-17T12:00:00.000Z",
    });
    expect(dry.label).toBe("End Dry Shift (0.0 mm/hr)");
    expect(dry.breached).toBe(false);
    expect(dry.rainfallMmHr).toBe(0);
  });
});

describe("display reference", () => {
  it("shows the 25 CKB tier as $0.20 in and $1.60 out", () => {
    expect(payoutCkb(25)).toBe(200);
    expect(formatUsdFromCkb(25)).toBe("$0.20");
    expect(formatUsdFromCkb(200)).toBe("$1.60");
    expect(formatNgnFromCkb(25)).toBe("₦310");
    expect(formatNgnFromCkb(200)).toBe("₦2,480");
    expect(formatUsdFromCkb(50)).toBe("$0.40");
    expect(formatUsdFromCkb(payoutCkb(100))).toBe("$6.40");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createCover, parseCoverInput, shareCover, toPublic } from "@/lib/cover";
import { demoSettlementAllowed } from "@/lib/cover-auth";
import { SandboxEngine } from "@/lib/fiber/engine";
import { initialSandboxState, SandboxNode } from "@/lib/fiber/sandbox";
import { channelStateLabel, formatInstant, formatRainWindow, formatShiftClock, hourlyBarPercent } from "@/lib/format";
import { PUDGE_CHANNEL_TX, PUDGE_FAUCET_TX, PUDGE_HOLD_HASH, PUDGE_PAYOUT_HASH } from "@/lib/pudge";
import { openMeteoTimeToUtc } from "@/lib/weather";

describe("judge readiness copy", () => {
  it("labels time, rain windows, ended shifts, and the channel", () => {
    expect(formatInstant("2026-12-17T18:05:00.000Z")).toBe("2026-12-17 18:05 UTC");
    expect(formatRainWindow(0, 900)).toBe("0.00 mm in the last 15 min");
    expect(formatRainWindow(1.2, 3600)).toBe("1.20 mm in the last 60 min");
    expect(formatShiftClock("paid", "2026-12-17T22:00:00.000Z", Date.parse("2026-12-17T18:00:00.000Z"))).toBe("Ended");
    expect(formatShiftClock("cancelled", "2026-12-17T22:00:00.000Z", Date.parse("2026-12-17T18:00:00.000Z"))).toBe("Ended");
    expect(formatShiftClock("refunded", "2026-12-17T22:00:00.000Z", Date.parse("2026-12-17T18:00:00.000Z"))).toBe("Ended");
    expect(channelStateLabel("ChannelReady")).toBe("Channel ready");
    expect(hourlyBarPercent(0.2, 0.3)).toBeGreaterThan(hourlyBarPercent(0, 0.3));
    expect(hourlyBarPercent(0.3, 0.3)).toBeGreaterThan(hourlyBarPercent(0.2, 0.3));
  });

  it("converts an Open-Meteo local timestamp into UTC", () => {
    expect(openMeteoTimeToUtc("2026-12-18T02:00", 3600)).toBe("2026-12-18T01:00:00.000Z");
    expect(openMeteoTimeToUtc("2026-12-17T18:05:00.000Z", 3600)).toBe("2026-12-17T18:05:00.000Z");
  });

  it("allows demo settlement only in the sandbox", () => {
    expect(demoSettlementAllowed("sandbox", false)).toBe(true);
    expect(demoSettlementAllowed("live", false)).toBe(false);
    expect(demoSettlementAllowed("sandbox", true)).toBe(false);
  });

  it("capitalizes a custom pin number error and does not share another pin", async () => {
    expect(() =>
      parseCoverInput({ roleId: "rider", cityId: "custom", thresholdMmHr: 2, stakeCkb: 25, latitude: 6.5, longitude: "east" }),
    ).toThrow("Longitude must be a number.");

    const shift = await createCover(
      new SandboxEngine(new SandboxNode(initialSandboxState())),
      parseCoverInput({
        roleId: "rider",
        cityId: "custom",
        thresholdMmHr: 2,
        stakeCkb: 25,
        latitude: 6.45,
        longitude: 3.4,
        cityName: "Oyingbo gate",
      }),
    );
    shift.sessionId = "a".repeat(32);
    expect(toPublic(shift)).not.toHaveProperty("sessionId");
    const hidden = shareCover(shift, "b".repeat(32));
    expect(hidden.cityName).toBe("Custom pin");
    expect(hidden.latitude).toBeNull();
    expect(hidden.longitude).toBeNull();
    expect(shareCover(shift, shift.sessionId).cityName).toBe("Oyingbo gate");
  });

  it("documents the Pudge testnet proof", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const judges = readFileSync(new URL("../JUDGES.md", import.meta.url), "utf8");
    for (const doc of [readme, judges]) {
      expect(doc).toContain(PUDGE_FAUCET_TX);
      expect(doc).toContain(PUDGE_CHANNEL_TX);
      expect(doc).toContain(PUDGE_HOLD_HASH);
      expect(doc).toContain(PUDGE_PAYOUT_HASH);
      expect(doc).toContain("Live CKB Pudge Testnet Proof (fnn v0.10.1)");
    }
  });
});

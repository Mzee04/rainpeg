import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { sha256OfHex, sha256OfUtf8 } from "@/lib/fiber/codec";

type Trace = {
  liveWeather: { url: string; httpStatus: number; oracleHash: string; payloadRaw: string; city: string };
  storm: {
    reading: { rainfallMmHr: number; label: string; oracleHash: string };
    receipt: { paymentHash: string; preimage: string; preimageMatches: boolean; payoutCkb: number; invoiceStatus: string };
  };
  verification: { preimageMatches: boolean | null; invoiceStatus: string; oracleMatches: boolean | null };
  dryShift: { status: string; invoiceStatus: string; rainfallMmHr: number };
};

describe("committed e2e trace", () => {
  const trace = JSON.parse(readFileSync("docs/e2e-run-trace.json", "utf8")) as Trace;
  const markdown = readFileSync("docs/e2e-run-trace.md", "utf8");

  it("records a real Open-Meteo fetch and a verified storm payout", () => {
    expect(trace.liveWeather.url.startsWith("https://api.open-meteo.com/v1/forecast")).toBe(true);
    expect(trace.liveWeather.httpStatus).toBe(200);
    expect(trace.liveWeather.city).toBe("Lagos");
    expect(trace.liveWeather.oracleHash).toBe(sha256OfUtf8(trace.liveWeather.payloadRaw));
    expect(trace.storm.reading.rainfallMmHr).toBe(6.4);
    expect(trace.storm.reading.label).toBe("Judge Demo: Simulate Storm (6.4 mm/hr)");
    expect(sha256OfHex(trace.storm.receipt.preimage)).toBe(trace.storm.receipt.paymentHash);
    expect(trace.storm.receipt.preimageMatches).toBe(true);
    expect(trace.storm.receipt.payoutCkb).toBe(200);
    expect(trace.storm.receipt.invoiceStatus).toBe("Paid");
    expect(trace.verification.preimageMatches).toBe(true);
    expect(trace.verification.invoiceStatus).toBe("Paid");
    expect(trace.verification.oracleMatches).toBe(true);
    expect(trace.dryShift.status).toBe("refunded");
    expect(trace.dryShift.invoiceStatus).toBe("Cancelled");
    expect(trace.dryShift.rainfallMmHr).toBe(0);
    expect(markdown).toContain(trace.storm.receipt.paymentHash);
    expect(markdown).toContain("api.open-meteo.com");
  });
});

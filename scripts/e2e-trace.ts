import { mkdir, writeFile } from "node:fs/promises";

import { createCover, observe, payout, refreshHold, refund, verifyReceipt } from "../src/lib/cover";
import { sha256OfHex, sha256OfUtf8 } from "../src/lib/fiber/codec";
import { SandboxEngine } from "../src/lib/fiber/engine";
import { initialSandboxState, SandboxNode } from "../src/lib/fiber/sandbox";
import { buildDemoReading, fetchOpenMeteo } from "../src/lib/weather";

async function main() {
const engine = new SandboxEngine(new SandboxNode(initialSandboxState()));
const live = await fetchOpenMeteo({
  latitude: 6.5244,
  longitude: 3.3792,
  city: "Lagos",
  thresholdMmHr: 2,
});

const created = await createCover(
  engine,
  { roleId: "rider", cityId: "lagos", thresholdMmHr: 2, stakeCkb: 25 },
  new Date(),
);
const holdCalls = engine.calls.slice();
const refreshed = await refreshHold(engine, created);
const observed = await observe(engine, refreshed, live);
const beforeStorm = engine.calls.length;
const paid = await payout(
  engine,
  observed,
  buildDemoReading({
    kind: "storm",
    paymentHash: observed.paymentHash,
    thresholdMmHr: observed.thresholdMmHr,
    city: observed.cityName,
    latitude: observed.latitude,
    longitude: observed.longitude,
    observedAt: new Date().toISOString(),
  }),
);
const stormCalls = engine.calls.slice(beforeStorm);
const verification = await verifyReceipt(engine, paid);

const dryCreated = await createCover(engine, {
  roleId: "vendor",
  cityId: "abuja",
  thresholdMmHr: 2,
  stakeCkb: 25,
});
const dry = await refund(
  engine,
  dryCreated,
  buildDemoReading({
    kind: "dry",
    paymentHash: dryCreated.paymentHash,
    thresholdMmHr: dryCreated.thresholdMmHr,
    city: dryCreated.cityName,
    latitude: dryCreated.latitude,
    longitude: dryCreated.longitude,
    observedAt: new Date().toISOString(),
  }),
);

const preimageMatches = sha256OfHex(paid.preimage) === paid.paymentHash;
const oracleMatches = sha256OfUtf8(paid.oraclePayload ?? "") === paid.oracleHash;

const trace = {
  product: "RainPeg",
  tagline: "Instant rain rebates over Nervos Fiber",
  generatedAt: new Date().toISOString(),
  mode: "Judge Sandbox · Simulated Fiber RPC",
  lifecycle: ["create hold", "live weather check", "storm payout", "receipt verify"],
  liveWeather: {
    url: live.url,
    httpStatus: live.httpStatus,
    city: live.city,
    latitude: live.latitude,
    longitude: live.longitude,
    observedAt: live.observedAt,
    rainfallMmHr: live.rainfallMmHr,
    rawMillimetres: live.rawMillimetres,
    intervalSeconds: live.intervalSeconds,
    thresholdMmHr: live.thresholdMmHr,
    breached: live.breached,
    weatherCode: live.weatherCode,
    oracleHash: live.oracleHash,
    payloadRaw: live.payloadRaw,
  },
  hold: {
    paymentHash: created.paymentHash,
    invoiceAddress: created.invoiceAddress,
    invoiceStatusAfterLock: created.invoiceStatus,
    stakeCkb: created.stakeCkb,
    payoutCkb: created.payoutCkb,
    city: created.cityName,
    calls: holdCalls.map(summarize),
  },
  liveCheck: {
    invoiceStatus: observed.invoiceStatus,
    rainfallMmHr: observed.liveRainfallMmHr,
    observedAt: observed.liveObservedAt,
    breached: live.breached,
    keptHold: observed.status === "locked",
  },
  storm: {
    reading: {
      label: paid.oracleLabel,
      rainfallMmHr: paid.rainfallMmHr,
      oracleHash: paid.oracleHash,
    },
    latencyMs: paid.latencyMs,
    calls: stormCalls.map(summarize),
    receipt: {
      paymentHash: paid.paymentHash,
      preimage: paid.preimage,
      preimageMatches,
      payoutCkb: paid.payoutCkb,
      payoutPaymentHash: paid.payoutPaymentHash,
      invoiceStatus: paid.invoiceStatus,
      observedAt: paid.observedAt,
      oracleHash: paid.oracleHash,
      openMeteoObservedAt: paid.liveObservedAt,
      openMeteoRainfallMmHr: paid.liveRainfallMmHr,
    },
  },
  verification: {
    preimageMatches: verification.preimageMatches,
    invoiceStatus: verification.invoiceStatus,
    oracleMatches: verification.oracleMatches,
    oracleHash: verification.oracleHash,
    liveOracleMatches: verification.liveOracleMatches,
  },
  dryShift: {
    paymentHash: dry.paymentHash,
    invoiceStatus: dry.invoiceStatus,
    rainfallMmHr: dry.rainfallMmHr,
    status: dry.status,
    preimageRevealed: false,
  },
  checks: {
    preimageMatches,
    oracleMatches,
    stormIs64: paid.rainfallMmHr === 6.4,
  },
};

await mkdir("docs", { recursive: true });
await writeFile("docs/e2e-run-trace.json", `${JSON.stringify(trace, null, 2)}\n`);
await writeFile("docs/e2e-run-trace.md", renderMarkdown(trace));
console.log(
  `e2e trace written. Lagos ${live.rainfallMmHr} mm/hr. Storm payout ${paid.payoutCkb} CKB in ${paid.latencyMs} ms. preimage match ${preimageMatches}.`,
);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

function summarize(call: { method: string; latencyMs: number; ok: boolean; error: string | null }) {
  return { method: call.method, latencyMs: call.latencyMs, ok: call.ok, error: call.error };
}

function renderMarkdown(value: {
  generatedAt: string;
  liveWeather: {
    url: string;
    httpStatus: number;
    observedAt: string;
    rawMillimetres: number | null;
    intervalSeconds: number | null;
    rainfallMmHr: number;
    thresholdMmHr: number;
    breached: boolean;
    oracleHash: string;
  };
  hold: {
    paymentHash: string;
    invoiceAddress: string;
    invoiceStatusAfterLock: string;
    stakeCkb: number;
    payoutCkb: number;
    calls: { method: string; latencyMs: number }[];
  };
  storm: {
    reading: { label: string | null; rainfallMmHr: number | null };
    latencyMs: number | null;
    calls: { method: string }[];
    receipt: {
      preimage: string;
      preimageMatches: boolean;
      payoutPaymentHash: string | null;
      invoiceStatus: string;
      openMeteoObservedAt: string | null;
    };
  };
  verification: {
    preimageMatches: boolean | null;
    invoiceStatus: string;
    oracleMatches: boolean | null;
    liveOracleMatches: boolean | null;
  };
  dryShift: {
    paymentHash: string;
    rainfallMmHr: number | null;
    status: string;
    invoiceStatus: string;
    preimageRevealed: boolean;
  };
}): string {
  return `# RainPeg end-to-end run

Generated ${value.generatedAt} by \`npm run e2e\`.

The script called the live Open-Meteo forecast API for Lagos, then ran the Fiber sandbox through create hold → live weather check → storm payout → receipt verify. A second cover shows the dry-shift refund.

## Live weather

- URL: ${value.liveWeather.url}
- HTTP ${value.liveWeather.httpStatus}
- Observed: ${value.liveWeather.observedAt}
- Raw sum: ${value.liveWeather.rawMillimetres} mm over ${value.liveWeather.intervalSeconds}s
- Rate: ${value.liveWeather.rainfallMmHr} mm/hr
- Threshold: ${value.liveWeather.thresholdMmHr} mm/hr
- Breached: ${value.liveWeather.breached}
- Oracle hash: \`${value.liveWeather.oracleHash}\`

## Hold

- payment_hash: \`${value.hold.paymentHash}\`
- invoice: \`${value.hold.invoiceAddress}\`
- status after lock: ${value.hold.invoiceStatusAfterLock}
- stake ${value.hold.stakeCkb} CKB, rebate schedule ${value.hold.payoutCkb} CKB
- RPC: ${value.hold.calls.map((call) => `${call.method} (${call.latencyMs} ms)`).join(", ")}

## Storm payout

- ${value.storm.reading.label}
- ${value.storm.reading.rainfallMmHr} mm/hr
- Fiber latency: ${value.storm.latencyMs} ms
- RPC: ${value.storm.calls.map((call) => call.method).join(" → ")}
- preimage: \`${value.storm.receipt.preimage}\`
- SHA-256 match: ${value.storm.receipt.preimageMatches}
- keysend: \`${value.storm.receipt.payoutPaymentHash}\`
- invoice: ${value.storm.receipt.invoiceStatus}
- Open-Meteo timestamp kept on the receipt: ${value.storm.receipt.openMeteoObservedAt}

## Verification

- preimage match: ${value.verification.preimageMatches}
- invoice: ${value.verification.invoiceStatus}
- oracle match: ${value.verification.oracleMatches}
- live Open-Meteo hash match: ${value.verification.liveOracleMatches}

## Dry shift

- payment_hash: \`${value.dryShift.paymentHash}\`
- ${value.dryShift.rainfallMmHr} mm/hr → ${value.dryShift.status}, invoice ${value.dryShift.invoiceStatus}
- preimage revealed: ${value.dryShift.preimageRevealed}
`;
}

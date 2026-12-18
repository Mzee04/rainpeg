import { DRY_MM_HR, STORM_MM_HR } from "@/lib/catalog";
import { sha256OfUtf8 } from "@/lib/fiber/codec";
import type { OracleSource } from "@/lib/types";

export type WeatherReading = {
  source: OracleSource;
  label: string;
  rainfallMmHr: number;
  rawMillimetres: number | null;
  intervalSeconds: number | null;
  thresholdMmHr: number;
  breached: boolean;
  observedAt: string;
  payloadRaw: string;
  oracleHash: string;
  weatherCode: number | null;
  latitude: number;
  longitude: number;
  city: string;
  hourlyMm: number[];
  hourlyTimes: string[];
  hourlyPast: boolean[];
};

export class WeatherUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeatherUnavailable";
  }
}

export function crossesThreshold(mmHr: number, threshold: number): boolean {
  return Number.isFinite(mmHr) && Number.isFinite(threshold) && mmHr >= threshold;
}

/**
 * Open-Meteo `current` precipitation is a backward-looking sum over `interval` seconds
 * (often 900). Hourly `precipitation` is already the preceding hour sum, in mm.
 */
export function precipitationToMmHr(sumMm: number, intervalSeconds: number): number {
  if (!Number.isFinite(sumMm) || sumMm < 0) throw new Error("rainfall must be a non-negative number");
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) throw new Error("interval must be positive");
  return (sumMm * 3600) / intervalSeconds;
}

export function buildDemoReading(input: {
  kind: "storm" | "dry";
  paymentHash: string;
  thresholdMmHr: number;
  city: string;
  latitude: number;
  longitude: number;
  observedAt: string;
}): WeatherReading {
  const rainfallMmHr = input.kind === "storm" ? STORM_MM_HR : DRY_MM_HR;
  const label =
    input.kind === "storm" ? "Judge Demo: Simulate Storm (6.4 mm/hr)" : "End Dry Shift (0.0 mm/hr)";
  const payloadRaw = JSON.stringify({
    kind: "rainpeg-judge-demo",
    label,
    payment_hash: input.paymentHash,
    rainfall_mm_hr: rainfallMmHr,
    threshold_mm_hr: input.thresholdMmHr,
    city: input.city,
    latitude: input.latitude,
    longitude: input.longitude,
    observed_at: input.observedAt,
  });
  return {
    source: "judge-demo",
    label,
    rainfallMmHr,
    rawMillimetres: rainfallMmHr,
    intervalSeconds: 3600,
    thresholdMmHr: input.thresholdMmHr,
    breached: crossesThreshold(rainfallMmHr, input.thresholdMmHr),
    observedAt: input.observedAt,
    payloadRaw,
    oracleHash: sha256OfUtf8(payloadRaw),
    weatherCode: input.kind === "storm" ? 95 : 0,
    latitude: input.latitude,
    longitude: input.longitude,
    city: input.city,
    hourlyMm: [],
    hourlyTimes: [],
    hourlyPast: [],
  };
}

export function openMeteoTimeToUtc(local: string, offsetSeconds: number): string {
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(local)) {
    const parsed = new Date(local);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
  }
  const asUtc = Date.parse(`${local}Z`);
  if (!Number.isFinite(asUtc)) return new Date().toISOString();
  const offset = Number.isFinite(offsetSeconds) ? offsetSeconds : 0;
  return new Date(asUtc - offset * 1000).toISOString();
}

export function openMeteoUrl(latitude: number, longitude: number): string {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("current", "rain,precipitation,weather_code");
  url.searchParams.set("hourly", "rain,precipitation");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "1");
  return url.toString();
}

export async function fetchOpenMeteo(input: {
  latitude: number;
  longitude: number;
  city: string;
  thresholdMmHr: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<WeatherReading & { url: string; httpStatus: number }> {
  const url = openMeteoUrl(input.latitude, input.longitude);
  const doFetch = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await doFetch(url, {
      headers: { accept: "application/json", "user-agent": "RainPeg/1.0 (hackathon)" },
      cache: "no-store",
      signal: input.signal ?? AbortSignal.timeout(8000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Open-Meteo request failed";
    throw new WeatherUnavailable(`Weather provider unavailable: ${message}`);
  }
  if (!response.ok) {
    throw new WeatherUnavailable(`Weather provider unavailable: Open-Meteo returned HTTP ${response.status}`);
  }
  const payloadRaw = await response.text();
  if (payloadRaw.length > 500_000) throw new Error("Open-Meteo payload was unexpectedly large");
  const parsed = JSON.parse(payloadRaw) as {
    utc_offset_seconds?: number;
    current?: {
      time?: string;
      interval?: number;
      rain?: number | null;
      precipitation?: number | null;
      weather_code?: number | null;
    };
    hourly?: { precipitation?: unknown; rain?: unknown; time?: unknown };
  };
  const current = parsed.current ?? {};
  const interval = typeof current.interval === "number" && current.interval > 0 ? current.interval : 3600;
  const precipitation = typeof current.precipitation === "number" ? current.precipitation : null;
  const rain = typeof current.rain === "number" ? current.rain : null;
  const sum = precipitation ?? rain;
  if (sum == null) throw new Error("Open-Meteo did not return current rainfall");
  const rainfallMmHr = precipitationToMmHr(sum, interval);
  const hourlySource = Array.isArray(parsed.hourly?.precipitation)
    ? parsed.hourly.precipitation
    : Array.isArray(parsed.hourly?.rain)
      ? parsed.hourly.rain
      : [];
  const hourlyMm = hourlySource.filter((value): value is number => typeof value === "number").slice(0, 24);
  const offset = typeof parsed.utc_offset_seconds === "number" ? parsed.utc_offset_seconds : 0;
  const rawTimes = Array.isArray(parsed.hourly?.time) ? parsed.hourly.time : [];
  const hourlyTimes = rawTimes
    .slice(0, hourlyMm.length)
    .map((value) => (typeof value === "string" ? openMeteoTimeToUtc(value, offset) : ""));
  const clock = Date.now();
  const hourlyPast = hourlyTimes.map((value) => {
    const at = Date.parse(value);
    return Number.isFinite(at) && at <= clock;
  });
  const observedAt =
    typeof current.time === "string" ? openMeteoTimeToUtc(current.time, offset) : new Date().toISOString();
  return {
    source: "open-meteo",
    label: "Modelled current rainfall",
    rainfallMmHr,
    rawMillimetres: sum,
    intervalSeconds: interval,
    thresholdMmHr: input.thresholdMmHr,
    breached: crossesThreshold(rainfallMmHr, input.thresholdMmHr),
    observedAt,
    payloadRaw,
    oracleHash: sha256OfUtf8(payloadRaw),
    weatherCode: typeof current.weather_code === "number" ? current.weather_code : null,
    latitude: input.latitude,
    longitude: input.longitude,
    city: input.city,
    hourlyMm,
    hourlyTimes,
    hourlyPast,
    url,
    httpStatus: response.status,
  };
}

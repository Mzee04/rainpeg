import type { ShiftRecord } from "@/lib/types";

export const SESSION_OPEN_CAP = 5;
export const GLOBAL_OPEN_CAP = 120;
export const STALE_MS = 30 * 60 * 1000;
export const FUTURE_MS = 5 * 60 * 1000;
export const SWEEP_MS = 60 * 1000;

const OPEN = new Set(["awaiting_payment", "locked", "payout_pending"]);

export function isOpenCover(shift: Pick<ShiftRecord, "status" | "endsAt">, now = Date.now()): boolean {
  if (!OPEN.has(shift.status)) return false;
  if (shift.status !== "payout_pending" && Date.parse(shift.endsAt) <= now) return false;
  return true;
}

const DEFAULT_INTERVAL_SECONDS = 900;

export function observationCoversShift(
  shift: Pick<ShiftRecord, "startedAt" | "endsAt">,
  observedAt: string,
  intervalSeconds?: number | null,
): boolean | null {
  const at = Date.parse(observedAt);
  const start = Date.parse(shift.startedAt);
  const end = Date.parse(shift.endsAt);
  if (!Number.isFinite(at) || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  const seconds =
    intervalSeconds != null && Number.isFinite(intervalSeconds) && intervalSeconds > 0
      ? intervalSeconds
      : DEFAULT_INTERVAL_SECONDS;
  const obsEnd = at + seconds * 1000;
  return at < end && obsEnd > start;
}

export function observationProblem(
  shift: Pick<ShiftRecord, "startedAt" | "endsAt">,
  observedAt: string,
  now: Date,
  intervalSeconds?: number | null,
): string | null {
  const at = Date.parse(observedAt);
  const start = Date.parse(shift.startedAt);
  if (!Number.isFinite(at)) return "The observation time is not a real timestamp.";
  const covers = observationCoversShift(shift, observedAt, intervalSeconds);
  if (covers === null) return "The observation time is not a real timestamp.";
  if (!covers) {
    const seconds =
      intervalSeconds != null && Number.isFinite(intervalSeconds) && intervalSeconds > 0
        ? intervalSeconds
        : DEFAULT_INTERVAL_SECONDS;
    if (at + seconds * 1000 <= start) return "This observation is before the covered shift.";
    return "This observation is after the covered shift.";
  }
  const clock = now.getTime();
  if (clock - at > STALE_MS) return "This observation is more than 30 minutes old.";
  if (at - clock > FUTURE_MS) return "This observation is more than 5 minutes ahead of the server clock.";
  return null;
}

export function clientIpFrom(get: (name: string) => string | null): string {
  const real = get("x-real-ip")?.trim() ?? "";
  if (real) return real.slice(0, 80);
  const hops = (get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return (hops[hops.length - 1] ?? "local").slice(0, 80);
}

export function assertJsonContentType(header: string | null): void {
  if (!header || !header.toLowerCase().includes("application/json")) {
    const error = new Error("Content-Type must be application/json.");
    error.name = "ContentTypeError";
    throw error;
  }
}

export function zoneKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
}

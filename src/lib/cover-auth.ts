import { randomBytes, timingSafeEqual } from "node:crypto";

const SECRET_KEYS = new Set([
  "payment_preimage",
  "paymentPreimage",
  "preimage",
  "payoutPreimage",
  "actionToken",
  "action_token",
]);

export function newActionToken(): string {
  return randomBytes(32).toString("hex");
}

export function tokensMatch(stored: unknown, given: unknown): boolean {
  if (typeof stored !== "string" || typeof given !== "string") return false;
  if (stored.length < 32 || stored.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(stored), Buffer.from(given));
}

export function liveCoversEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.RAINPEG_ALLOW_LIVE_COVERS === "1";
}

export function demoSettlementAllowed(coverMode: string, deploymentLive: boolean): boolean {
  return coverMode !== "live" && !deploymentLive;
}

export function redactRpc<T>(value: T): { value: T; preimageRevealed: boolean } {
  let preimageRevealed = false;
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk);
    if (!input || typeof input !== "object") return input;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(input as Record<string, unknown>)) {
      if (SECRET_KEYS.has(key) && item != null && item !== "") {
        preimageRevealed = true;
        out[key] = "[redacted]";
        continue;
      }
      out[key] = walk(item);
    }
    return out;
  };
  return { value: walk(value) as T, preimageRevealed };
}

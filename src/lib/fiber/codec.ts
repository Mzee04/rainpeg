import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export class FiberError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = "FiberError";
    this.code = code;
  }
}

export const SHANNONS_PER_CKB = 100_000_000n;
export const FINAL_EXPIRY_DELTA_MS = 9_600_000n;

export function ckbToShannons(ckb: bigint): bigint {
  return ckb * SHANNONS_PER_CKB;
}

export function toHex(value: bigint): string {
  if (value < 0n) throw new FiberError(-32602, "hex value cannot be negative");
  return "0x" + value.toString(16);
}

export function parseHexBigint(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new FiberError(-32602, `${field} must be a 0x-prefixed hex integer`);
  }
  return BigInt(value);
}

export function parseHash256(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new FiberError(-32602, `${field} must be a 32-byte 0x hash`);
  }
  return "0x" + value.slice(2).toLowerCase();
}

export function parsePubkey(value: unknown, field: string): string {
  if (typeof value !== "string") throw new FiberError(-32602, `${field} must be a hex pubkey`);
  const hex = value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value;
  if (!/^[0-9a-fA-F]{66}$/.test(hex)) {
    throw new FiberError(-32602, `${field} must be a 33-byte compressed pubkey`);
  }
  return hex.toLowerCase();
}

export function randomPreimage(): string {
  return "0x" + randomBytes(32).toString("hex");
}

export function sha256OfHex(preimage: string): string {
  const hex = preimage.startsWith("0x") || preimage.startsWith("0X") ? preimage.slice(2) : preimage;
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new FiberError(-32602, "value must be even-length hex");
  }
  return "0x" + createHash("sha256").update(Buffer.from(hex, "hex")).digest("hex");
}

export function sha256OfUtf8(text: string): string {
  return "0x" + createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

export function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left.replace(/^0x/i, ""), "hex");
  const b = Buffer.from(right.replace(/^0x/i, ""), "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function pubkeyFromSeed(seed: string): string {
  return "02" + createHash("sha256").update(seed).digest("hex");
}

export function hash256FromSeed(seed: string): string {
  return "0x" + createHash("sha256").update(seed).digest("hex");
}

export function formatShannonCkb(hexAmount: string): string {
  const shannons = parseHexBigint(hexAmount, "balance");
  const negative = shannons < 0n;
  const value = negative ? -shannons : shannons;
  const whole = value / SHANNONS_PER_CKB;
  const frac = value % SHANNONS_PER_CKB;
  const withCommas = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (frac === 0n) return `${negative ? "-" : ""}${withCommas}`;
  const digits = frac.toString().padStart(8, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${withCommas}.${digits}`;
}

export function asObject(params: unknown): Record<string, unknown> {
  if (params == null) return {};
  if (typeof params !== "object" || Array.isArray(params)) {
    throw new FiberError(-32602, "params must be an object");
  }
  return params as Record<string, unknown>;
}

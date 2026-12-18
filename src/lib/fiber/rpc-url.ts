import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { FiberError } from "@/lib/fiber/codec";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.internal",
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  let value = ip.toLowerCase();
  if (value.startsWith("::ffff:")) value = value.slice(7);
  if (value.includes(":")) {
    if (value === "::1" || value === "::") return true;
    if (value.startsWith("fc") || value.startsWith("fd")) return true;
    if (value.startsWith("fe80") || value.startsWith("fec0") || value.startsWith("ff")) return true;
    return false;
  }
  const parts = value.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function hostnameBlocked(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host || BLOCKED_HOSTS.has(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) return true;
  if (/^\d+$/.test(host)) return true;
  return false;
}

export function rpcSettingsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.RAINPEG_ALLOW_RPC_SETTINGS === "1";
}

export async function assertPublicFiberRpcUrl(raw: string): Promise<URL> {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 300) {
    throw new FiberError(-32602, "Fiber RPC URL must be an http(s) URL under 300 characters");
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new FiberError(-32602, "Fiber RPC URL is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FiberError(-32602, "Fiber RPC URL must use http or https");
  }
  if (url.username || url.password) {
    throw new FiberError(-32602, "Fiber RPC URL cannot include credentials");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (hostnameBlocked(hostname)) {
    throw new FiberError(-32602, "Fiber RPC host is not a public address");
  }
  const ipKind = isIP(hostname);
  if (ipKind !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new FiberError(-32602, "Fiber RPC host is not a public address");
    }
    return url;
  }
  let records: { address: string }[];
  try {
    records = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new FiberError(-32602, "Fiber RPC host did not resolve");
  }
  if (records.length === 0) throw new FiberError(-32602, "Fiber RPC host did not resolve");
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new FiberError(-32602, "Fiber RPC host resolves to a non-public address");
    }
  }
  return url;
}

export function publicRpcLabel(raw: string): string {
  const url = new URL(raw);
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.protocol}//${url.host}${path}`;
}

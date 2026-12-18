import "server-only";

import { headers } from "next/headers";

import { CoverError } from "@/lib/cover";

export async function sessionId(): Promise<string> {
  const headerStore = await headers();
  const id = headerStore.get("x-rainpeg-session") ?? "";
  if (!/^[a-f0-9]{32}$/.test(id)) throw new CoverError("Session missing.", 400);
  return id;
}

export async function visitorKey(): Promise<string> {
  const headerStore = await headers();
  const forwarded = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const ip = (forwarded || headerStore.get("x-real-ip") || "").slice(0, 80);
  if (ip) return `ip:${ip}`;
  return `session:${await sessionId()}`;
}

import "server-only";

import { headers } from "next/headers";

import { CoverError } from "@/lib/cover";
import { clientIpFrom } from "@/lib/policy";

export async function sessionId(): Promise<string> {
  const headerStore = await headers();
  const id = headerStore.get("x-rainpeg-session") ?? "";
  if (!/^[a-f0-9]{32}$/.test(id)) throw new CoverError("Session missing.", 400);
  return id;
}

export async function visitorKey(): Promise<string> {
  const headerStore = await headers();
  const ip = clientIpFrom((name) => headerStore.get(name));
  return `${await sessionId()}:${ip}`;
}

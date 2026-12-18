import { FiberError } from "@/lib/fiber/codec";
import { assertPublicFiberRpcUrl } from "@/lib/fiber/rpc-url";

const ALLOWED = new Set([
  "node_info",
  "list_channels",
  "new_invoice",
  "get_invoice",
  "settle_invoice",
  "cancel_invoice",
  "send_payment",
]);

export async function fiberRpcCall(
  rpcUrl: string,
  method: string,
  params: Record<string, unknown> | null,
  timeoutMs = 8000,
): Promise<unknown> {
  if (!ALLOWED.has(method)) throw new FiberError(-32601, `method not found: ${method}`);
  const url = await assertPublicFiberRpcUrl(rpcUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: params ? [params] : [],
      }),
      redirect: "manual",
      signal: controller.signal,
      cache: "no-store",
    });
    if (response.status >= 300 && response.status < 400) {
      throw new FiberError(-32000, "Fiber RPC refused a redirect");
    }
    if (!response.ok) {
      throw new FiberError(-32000, `Fiber RPC returned HTTP ${response.status}`);
    }
    const text = await readLimited(response, 1_000_000);
    let json: { result?: unknown; error?: { code?: number; message?: string } };
    try {
      json = JSON.parse(text) as typeof json;
    } catch {
      throw new FiberError(-32700, "Fiber RPC returned invalid JSON");
    }
    if (json.error) {
      throw new FiberError(json.error.code ?? -32000, json.error.message || "Fiber RPC error");
    }
    return json.result ?? null;
  } catch (error) {
    if (error instanceof FiberError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new FiberError(-32000, "Fiber RPC timed out");
    }
    throw new FiberError(-32000, "Fiber RPC request failed");
  } finally {
    clearTimeout(timer);
  }
}

async function readLimited(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (text.length > max) throw new FiberError(-32000, "Fiber RPC response too large");
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new FiberError(-32000, "Fiber RPC response too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

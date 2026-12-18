import { LIVE_MODE_LABEL, SANDBOX_MODE_LABEL } from "@/lib/identity";
import { FiberError } from "@/lib/fiber/codec";
import { fiberRpcCall } from "@/lib/fiber/live";
import { SandboxNode } from "@/lib/fiber/sandbox";
import type { FiberMode, RpcLog } from "@/lib/types";

const ALLOWED = new Set([
  "node_info",
  "list_channels",
  "new_invoice",
  "get_invoice",
  "settle_invoice",
  "cancel_invoice",
  "send_payment",
  "get_payment",
]);

export interface FiberEngine {
  readonly mode: FiberMode;
  readonly modeLabel: string;
  readonly calls: RpcLog[];
  request(method: string, params?: Record<string, unknown> | null): Promise<unknown>;
}

function elapsed(started: number): number {
  return Math.round((performance.now() - started) * 100) / 100;
}

abstract class LoggingEngine implements FiberEngine {
  readonly calls: RpcLog[] = [];
  abstract readonly mode: FiberMode;
  abstract readonly modeLabel: string;
  protected abstract execute(method: string, params: unknown): Promise<unknown>;

  async request(method: string, params?: Record<string, unknown> | null): Promise<unknown> {
    if (!ALLOWED.has(method)) throw new FiberError(-32601, `method not found: ${method}`);
    const started = performance.now();
    const at = new Date().toISOString();
    const safeParams = params ?? null;
    try {
      const result = await this.execute(method, safeParams);
      this.calls.push({
        at,
        method,
        mode: this.mode,
        modeLabel: this.modeLabel,
        latencyMs: elapsed(started),
        ok: true,
        params: safeParams,
        result,
        error: null,
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Fiber RPC failed";
      this.calls.push({
        at,
        method,
        mode: this.mode,
        modeLabel: this.modeLabel,
        latencyMs: elapsed(started),
        ok: false,
        params: safeParams,
        result: null,
        error: message,
      });
      throw error;
    }
  }
}

export class SandboxEngine extends LoggingEngine {
  readonly mode = "sandbox" as const;
  readonly modeLabel = SANDBOX_MODE_LABEL;

  constructor(readonly sandbox: SandboxNode) {
    super();
  }

  protected async execute(method: string, params: unknown): Promise<unknown> {
    return this.sandbox.call(method, params);
  }
}

export class LiveEngine extends LoggingEngine {
  readonly mode = "live" as const;
  readonly modeLabel = LIVE_MODE_LABEL;

  constructor(readonly rpcUrl: string) {
    super();
  }

  protected async execute(method: string, params: unknown): Promise<unknown> {
    const body =
      params && typeof params === "object" && !Array.isArray(params)
        ? (params as Record<string, unknown>)
        : null;
    return fiberRpcCall(this.rpcUrl, method, body);
  }
}

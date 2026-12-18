"use client";

import { useEffect, useState } from "react";

import { notifyRpc, useFiberStatus } from "@/components/Shell";
import { LIVE_MODE_LABEL, SANDBOX_MODE_LABEL } from "@/lib/identity";
import type { FiberNodeSummary } from "@/lib/types";

export function SettingsScreen() {
  const fiber = useFiberStatus();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [node, setNode] = useState<FiberNodeSummary | null>(fiber?.node ?? null);

  useEffect(() => {
    if (fiber?.node) setNode(fiber.node);
  }, [fiber?.node]);

  async function test() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/settings/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "test" }),
      });
      const body = (await response.json()) as { ok?: boolean; error?: string; node?: FiberNodeSummary | null };
      if (!response.ok) throw new Error(body.error || "The Fiber probe failed.");
      if (body.node) setNode(body.node);
      setMessage(body.ok ? `${LIVE_MODE_LABEL} is responding.` : `${SANDBOX_MODE_LABEL} stays active.`);
      notifyRpc();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The Fiber probe failed.");
    } finally {
      setBusy(false);
    }
  }

  const live = fiber?.mode === "live";

  return (
    <section className="panel space-y-4 rounded-3xl p-5">
      <p className="text-xs uppercase tracking-wide text-mist">Fiber connection</p>
      <h2 className="font-serif text-3xl">{live ? LIVE_MODE_LABEL : SANDBOX_MODE_LABEL}</h2>
      <p className="text-sm leading-relaxed text-mist">
        Live mode is server configuration, not a setting on this page. It turns on only when <code>FIBER_RPC_URL</code>{" "}
        reaches <code>node_info</code> and <code>RAINPEG_ALLOW_LIVE_COVERS=1</code>. The public demo stays on the Judge
        Sandbox, and RainPeg does not accept a visitor-supplied RPC address.
      </p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-mist">Configured from</dt>
          <dd>{fiber?.source === "env" ? "FIBER_RPC_URL" : "Not set"}</dd>
        </div>
        <div>
          <dt className="text-mist">Probe</dt>
          <dd>{fiber?.probeError ?? (live ? "node_info answered" : "Sandbox")}</dd>
        </div>
        {node ? (
          <>
            <div>
              <dt className="text-mist">Node</dt>
              <dd>{node.nodeName || "—"}</dd>
            </div>
            <div>
              <dt className="text-mist">Version</dt>
              <dd>{node.version || "—"}</dd>
            </div>
          </>
        ) : null}
      </dl>
      <button
        type="button"
        disabled={busy}
        className="focus-ring rounded-2xl border border-white/15 px-4 py-3 text-sm text-foam disabled:opacity-60"
        onClick={() => void test()}
      >
        {busy ? "Probing…" : "Test connection"}
      </button>
      {message ? <p className="text-sm text-mist">{message}</p> : null}
    </section>
  );
}

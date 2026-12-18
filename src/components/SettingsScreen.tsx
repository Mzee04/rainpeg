"use client";

import { useEffect, useState } from "react";

import { notifyRpc, useFiberStatus } from "@/components/Shell";
import { LIVE_MODE_LABEL, SANDBOX_MODE_LABEL } from "@/lib/identity";
import type { FiberNodeSummary, FiberStatus } from "@/lib/types";

export function SettingsScreen() {
  const fiber = useFiberStatus();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [node, setNode] = useState<FiberNodeSummary | null>(fiber?.node ?? null);

  useEffect(() => {
    if (fiber?.settingsUrl) setUrl(fiber.settingsUrl);
    if (fiber?.node) setNode(fiber.node);
  }, [fiber?.settingsUrl, fiber?.node]);

  async function save(next: string | null) {
    setBusy("save");
    setMessage(null);
    try {
      const response = await fetch("/api/settings/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: next }),
      });
      const body = (await response.json()) as { fiber?: FiberStatus; error?: string };
      if (!response.ok || !body.fiber) throw new Error(body.error || "Could not save the RPC URL.");
      setNode(body.fiber.node);
      setMessage(body.fiber.mode === "live" ? `${LIVE_MODE_LABEL} is responding.` : `${SANDBOX_MODE_LABEL} stays active.`);
      notifyRpc();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the RPC URL.");
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    setMessage(null);
    try {
      const response = await fetch("/api/settings/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "test" }),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        error?: string | null;
        modeLabel?: string;
        node?: FiberNodeSummary | null;
      };
      if (!response.ok) throw new Error(body.error || "Probe failed.");
      if (body.node) setNode(body.node);
      setMessage(body.ok ? `${body.modeLabel} · node ${body.node?.version ?? ""}` : body.error || "Sandbox is active.");
      notifyRpc();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Probe failed.");
    } finally {
      setBusy(null);
    }
  }

  const shown = fiber?.node ?? node;
  const canEditRpc = fiber?.rpcSettingsEnabled === true;

  return (
    <div className="space-y-4">
      <section className="panel space-y-3 rounded-3xl p-5">
        <h2 className="font-serif text-3xl">Fiber connection</h2>
        <p className="text-sm leading-relaxed text-mist">
          With no reachable fnn node, RainPeg runs the {SANDBOX_MODE_LABEL}. That mode implements the fnn v0.10.1 methods this product uses, including SHA-256 hold invoices. It is not a live channel.
        </p>
        <p className="text-sm leading-relaxed text-mist">
          {LIVE_MODE_LABEL} turns on when <span className="font-mono text-foam">FIBER_RPC_URL</span> answers <span className="font-mono text-foam">node_info</span>. A self-hosted operator can also allow one shared settings URL. The header badge names the mode that is actually in use.
        </p>
        <dl className="grid gap-2 text-sm">
          <div>
            <dt className="text-mist">Active mode</dt>
            <dd>{fiber?.modeLabel ?? SANDBOX_MODE_LABEL}</dd>
          </div>
          <div>
            <dt className="text-mist">Server env</dt>
            <dd>{fiber?.envConfigured ? "FIBER_RPC_URL is set" : "FIBER_RPC_URL is unset"}</dd>
          </div>
          <div>
            <dt className="text-mist">Settings URL</dt>
            <dd className="break-all">{fiber?.settingsUrl || fiber?.rpcLabel || "None"}</dd>
          </div>
          {shown ? (
            <div>
              <dt className="text-mist">node_info</dt>
              <dd>
                v{shown.version}
                {shown.nodeName ? ` · ${shown.nodeName}` : ""} · {shown.pubkey.slice(0, 18)}…
              </dd>
            </div>
          ) : null}
        </dl>
      </section>
      <form
        className="panel space-y-3 rounded-3xl p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save(url);
        }}
      >
        <h3 className="font-medium">Optional live RPC</h3>
        <p className="text-xs leading-relaxed text-mist">
          {canEditRpc
            ? "The server stores one shared URL and refuses loopback, link-local, and private addresses. Do not paste a token."
            : "The public demo does not accept a visitor-supplied RPC URL, so this page cannot be used to send the server anywhere. Live mode is FIBER_RPC_URL, set by the operator. Self-hosting can open this field with RAINPEG_ALLOW_RPC_SETTINGS=1."}
        </p>
        <input
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://your-public-fnn.example:8227"
          disabled={!canEditRpc}
          className="focus-ring w-full rounded-2xl border border-white/10 bg-black/20 px-3 py-3 text-sm text-foam disabled:opacity-60"
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy !== null || !canEditRpc} className="focus-ring rounded-2xl bg-foam px-4 py-2 text-sm font-semibold text-ink disabled:opacity-60">
            {busy === "save" ? "Saving…" : "Save RPC URL"}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            className="focus-ring rounded-2xl border border-white/15 px-4 py-2 text-sm disabled:opacity-60"
            onClick={() => void test()}
          >
            {busy === "test" ? "Probing…" : "Test connection"}
          </button>
          <button
            type="button"
            disabled={busy !== null || !canEditRpc}
            className="focus-ring rounded-2xl px-4 py-2 text-sm text-mist disabled:opacity-60"
            onClick={() => {
              setUrl("");
              void save(null);
            }}
          >
            Clear and use sandbox
          </button>
        </div>
        {message ? <p className="text-sm text-mist">{message}</p> : null}
        {fiber?.probeError ? <p className="text-sm text-amber">{fiber.probeError}</p> : null}
      </form>
    </div>
  );
}

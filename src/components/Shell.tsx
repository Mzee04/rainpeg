"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";

import { identity, POSITIONING, SANDBOX_MODE_LABEL } from "@/lib/identity";
import type { FiberStatus, RpcLog } from "@/lib/types";

const FiberContext = createContext<FiberStatus | null>(null);

export function useFiberStatus() {
  return useContext(FiberContext);
}

const LINKS = [
  { href: "/", label: "Cover" },
  { href: "/pool", label: "Pool" },
  { href: "/verify", label: "Verify" },
  { href: "/settings", label: "Settings" },
];

type CallRow = RpcLog & { id?: string };

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [fiber, setFiber] = useState<FiberStatus | null>(null);
  const [calls, setCalls] = useState<CallRow[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const [statusRes, logRes] = await Promise.all([fetch("/api/fiber"), fetch("/api/inspector")]);
        const status = (await statusRes.json()) as FiberStatus;
        const log = (await logRes.json()) as { calls?: CallRow[] };
        if (!stop) {
          if (status.modeLabel) setFiber(status);
          setCalls(log.calls ?? []);
        }
      } catch {
        if (!stop) setFiber(null);
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 4000);
    const onRpc = () => void load();
    window.addEventListener("rainpeg-rpc", onRpc);
    return () => {
      stop = true;
      window.clearInterval(timer);
      window.removeEventListener("rainpeg-rpc", onRpc);
    };
  }, []);

  const live = fiber?.mode === "live";
  const badge = fiber?.modeLabel ?? SANDBOX_MODE_LABEL;

  return (
    <FiberContext.Provider value={fiber}>
      <div className="relative z-10 mx-auto min-h-screen max-w-6xl overflow-x-clip px-4 pb-10">
        <header className="sticky top-0 z-30 -mx-4 border-b border-white/10 bg-[#07141c]/80 px-4 py-3 backdrop-blur-md">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link href="/" className="focus-ring flex min-w-0 items-center gap-3 rounded-xl">
              <span className="grid h-10 w-10 place-items-center rounded-2xl bg-rain/15 text-rain" aria-hidden>
                <Drop />
              </span>
              <span className="min-w-0">
                <span className="block font-serif text-2xl leading-none tracking-tight text-foam">{identity.name}</span>
                <span className="block truncate text-xs text-mist">{identity.tagline}</span>
              </span>
            </Link>
            <div className="sm:ml-auto sm:text-right">
              <p
                data-testid="mode-badge"
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-left text-xs font-medium ${
                  live ? "border-rain/40 bg-rain/10 text-rain" : "border-amber/40 bg-amber/10 text-amber"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-rain" : "bg-amber"}`} />
                {badge}
              </p>
              {fiber?.probeError ? (
                <p className="mt-1 text-[11px] text-amber">Configured RPC did not respond — sandbox is active</p>
              ) : null}
            </div>
          </div>
          <nav className="mt-3 grid grid-cols-4 gap-1 rounded-2xl bg-white/5 p-1 text-sm">
            {LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`focus-ring rounded-xl px-2 py-2 text-center ${
                    active ? "bg-foam text-ink" : "text-mist hover:text-foam"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
          <button
            type="button"
            className="focus-ring mt-3 flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-foam lg:hidden"
            onClick={() => setOpen(true)}
          >
            <span>Fiber Protocol Inspector</span>
            <span className="text-mist">{calls.length} calls</span>
          </button>
        </header>

        <div className="mt-5 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <main className="min-w-0">{children}</main>
          <aside className="hidden lg:block">
            <Inspector calls={calls} docked />
          </aside>
        </div>

        <footer className="mt-10 border-t border-white/10 pt-5 text-sm text-mist">
          <p className="font-medium text-foam">{identity.track}</p>
          <p className="mt-1 max-w-2xl">{POSITIONING}</p>
        </footer>
      </div>

      {open ? (
        <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setOpen(false)}>
          <div
            className="absolute inset-x-0 bottom-0 max-h-[78vh] overflow-auto rounded-t-3xl border border-white/10 bg-[#0c1c26] p-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-medium">Fiber Protocol Inspector</p>
              <button type="button" className="focus-ring rounded-lg px-2 py-1 text-sm text-mist" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <Inspector calls={calls} />
          </div>
        </div>
      ) : null}
    </FiberContext.Provider>
  );
}

export function notifyRpc() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("rainpeg-rpc"));
}

function Inspector({ calls, docked = false }: { calls: CallRow[]; docked?: boolean }) {
  return (
    <section className={`panel rounded-3xl p-4 ${docked ? "sticky top-28 max-h-[calc(100vh-8rem)] overflow-auto" : ""}`}>
      {docked ? <h2 className="font-serif text-xl">Fiber Protocol Inspector</h2> : null}
      <p className="mt-1 text-xs text-mist">Every JSON-RPC call, payment hash, revealed preimage, invoice status, and latency.</p>
      {calls.length === 0 ? (
        <p className="mt-4 text-sm text-mist">No Fiber calls yet. Lock a hold and the transcript shows up here.</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {calls.map((call, index) => (
            <li key={call.id ?? `${call.at}-${call.method}-${index}`}>
              <details open={index === 0} className="rounded-2xl border border-white/10 bg-black/20 px-3 py-2">
                <summary className="cursor-pointer list-none">
                  <span className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-mono text-rain">{call.method}</span>
                    <span className="text-xs text-mist">
                      {call.ok ? "ok" : "error"} · {call.latencyMs.toFixed(1)} ms
                    </span>
                  </span>
                  <span className="mt-1 block truncate font-mono text-[11px] text-mist">{callSummary(call)}</span>
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-foam/90">
                  {JSON.stringify({ params: call.params, result: call.result, error: call.error }, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function callSummary(call: CallRow): string {
  const params = asRecord(call.params);
  const result = asRecord(call.result);
  const invoice = asRecord(result.invoice);
  const data = asRecord(invoice.data);
  const hash =
    stringField(params.payment_hash) ||
    stringField(result.payment_hash) ||
    stringField(data.payment_hash) ||
    "";
  const status = stringField(result.status) || "";
  const preimage = call.preimageRevealed || stringField(params.payment_preimage) || stringField(result.payment_preimage);
  const bits = [status && `status ${status}`, hash && `hash ${hash.slice(0, 14)}…`, preimage && "preimage revealed"];
  return bits.filter(Boolean).join(" · ") || call.modeLabel;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function Drop() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden>
      <path d="M12 2c1.4 4 5 5.6 5 10.2A5 5 0 1 1 7 12.2C7 7.6 10.6 6 12 2z" fill="currentColor" />
      <rect x="10.6" y="16.2" width="2.8" height="5" rx="0.8" fill="#f0b429" />
    </svg>
  );
}

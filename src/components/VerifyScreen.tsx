"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { CopyButton } from "@/components/ReceiptCard";
import { notifyRpc } from "@/components/Shell";
import { formatInstant, formatMm } from "@/lib/format";
import { formatCkbAmount } from "@/lib/money";
import type { Verification } from "@/lib/types";

export function VerifyScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const initial = params.get("hash") ?? "";
  const looked = useRef("");
  const [hash, setHash] = useState(initial);
  const [result, setResult] = useState<Verification | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!initial || looked.current === initial) return;
    looked.current = initial;
    void lookup(initial, false);
    // The hash in the URL is the receipt to open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  async function lookup(value: string, writeUrl: boolean) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch(`/api/verify?hash=${encodeURIComponent(value)}`);
      const body = (await response.json()) as { verification?: Verification; error?: string };
      if (!response.ok || !body.verification) throw new Error(body.error || "No receipt.");
      setResult(body.verification);
      const normalized = body.verification.paymentHash;
      looked.current = normalized;
      if (writeUrl && normalized !== initial) {
        router.replace(`/verify?hash=${encodeURIComponent(normalized)}`, { scroll: false });
      }
      notifyRpc();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No receipt.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="panel rounded-3xl p-5">
        <h2 className="font-serif text-3xl">Verify a receipt</h2>
        <p className="mt-1 text-sm text-mist">
          Paste a payment hash. RainPeg recomputes SHA-256 of the preimage, reads the Fiber invoice, and rehashes the weather payload.
        </p>
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void lookup(hash, true);
          }}
        >
          <input
            data-testid="verify-input"
            value={hash}
            onChange={(event) => setHash(event.target.value)}
            placeholder="0x… payment hash"
            className="focus-ring min-w-0 flex-1 rounded-2xl border border-white/10 bg-black/20 px-3 py-3 font-mono text-xs text-foam"
          />
          <button
            type="submit"
            data-testid="verify-submit"
            disabled={busy}
            className="focus-ring rounded-2xl bg-foam px-4 py-3 text-sm font-semibold text-ink disabled:opacity-60"
          >
            {busy ? "Checking…" : "Verify"}
          </button>
        </form>
        {error ? <p className="mt-3 text-sm text-storm">{error}</p> : null}
      </section>
      {result ? (
        <section className="panel space-y-3 rounded-3xl p-5" data-testid="verify-result">
          {result.oracleSource && result.oracleSource !== "open-meteo" ? (
            <p data-testid="demo-badge" className="rounded-2xl border border-amber/40 bg-amber/15 px-3 py-2 text-sm font-medium text-amber">
              Judge demo trigger, not live weather
            </p>
          ) : null}
          <h3 className="font-serif text-2xl">
            {result.roleName} · {result.cityName}
          </h3>
          <Check ok={result.preimageMatches === true} label="SHA-256(preimage) matches payment_hash" detail={matchText(result.preimageMatches)} />
          <Check ok={result.invoiceStatus === "Paid" || result.invoiceStatus === "Cancelled"} label={`Invoice status ${result.invoiceStatus}`} detail={result.fiberModeLabel} />
          <Check ok={result.oracleMatches === true} label="Oracle attestation matches the stored weather payload" detail={matchText(result.oracleMatches)} />
          {result.liveOracleHash ? (
            <Check
              ok={result.liveOracleMatches === true}
              label="Open-Meteo payload hash"
              detail={`${formatInstant(result.liveObservedAt)} · ${formatMm(result.liveRainfallMmHr)} mm/hr`}
            />
          ) : null}
          <p className="text-sm text-mist">
            {result.status === "paid"
              ? `Rebate ${formatCkbAmount(result.payoutCkb)} after ${formatMm(result.rainfallMmHr)} mm/hr crossed ${result.thresholdMmHr.toFixed(1)}.`
              : `Cover ${formatCkbAmount(result.stakeCkb)}. Trigger ${result.oracleLabel ?? "none"}.`}
          </p>
          <HashLine label="payment_hash" value={result.paymentHash} />
          {result.preimage ? <HashLine label="preimage" value={result.preimage} /> : <p className="text-sm text-mist">Preimage withheld. The hold was not settled.</p>}
          {result.oracleHash ? <HashLine label="oracle hash" value={result.oracleHash} /> : null}
          {result.observedAt ? <p className="text-sm text-mist">Observed {formatInstant(result.observedAt)}</p> : null}
          {result.latencyMs != null ? <p className="text-sm text-mist">Settlement Fiber calls {result.latencyMs.toFixed(1)} ms</p> : null}
        </section>
      ) : null}
    </div>
  );
}

function Check({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-white/10 px-3 py-2">
      <p className={ok ? "text-rain" : "text-amber"}>{ok ? "Match" : "Check"} · {label}</p>
      <p className="text-xs text-mist">{detail}</p>
    </div>
  );
}

function matchText(value: boolean | null): string {
  if (value === true) return "Recomputed hash equals the recorded hash.";
  if (value === false) return "Recomputed hash does not equal the recorded hash.";
  return "Nothing to recompute yet.";
}

function HashLine({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex items-start gap-2 text-xs">
      <span className="text-mist">{label}</span>
      <span className="break-all font-mono">{value}</span>
      <CopyButton value={value} />
    </p>
  );
}

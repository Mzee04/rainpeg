"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { CopyButton } from "@/components/ReceiptCard";
import { notifyRpc } from "@/components/Shell";
import { formatInstant, formatMm, shortHash } from "@/lib/format";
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

  async function loadSample() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/verify/sample", { method: "POST" });
      const body = (await response.json()) as { hash?: string; error?: string };
      if (!response.ok || !body.hash) throw new Error(body.error || "Could not load a sample receipt.");
      setHash(body.hash);
      await lookup(body.hash, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load a sample receipt.");
      setBusy(false);
    }
  }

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
        {!result && !busy ? (
          <button
            type="button"
            className="focus-ring mt-4 text-sm text-rain underline-offset-2 hover:underline"
            onClick={() => void loadSample()}
          >
            Load sample receipt
          </button>
        ) : null}
      </section>
      {result ? (
        <section className="panel space-y-3 rounded-3xl p-5" data-testid="verify-result">
          {result.triggerSource === "Judge Demo Override" ? (
            <p data-testid="demo-badge" className="inline-flex rounded-full border border-amber/40 bg-amber/15 px-3 py-1 text-sm font-medium text-amber">
              Judge Demo Override
            </p>
          ) : null}
          <h3 className="font-serif text-2xl">
            {result.roleName} · {result.cityName}
          </h3>
          <p className="text-sm text-mist">
            {result.status === "paid"
              ? `Rebate ${formatCkbAmount(result.payoutCkb)} after ${formatMm(result.rainfallMmHr)} mm/hr crossed ${result.thresholdMmHr.toFixed(1)}.`
              : `Cover ${formatCkbAmount(result.stakeCkb)}.`}
          </p>
          <Check
            ok={result.incomingPaid === true}
            neutral={result.preimageWithheld === true}
            label="Incoming hold settlement"
            detail={
              result.preimageWithheld
                ? "Not applicable — preimage correctly withheld"
                : `${result.invoiceStatus} · ${matchText(result.preimageMatches)}`
            }
          />
          <Check
            ok={result.outgoingConfirmed === true}
            neutral={result.outgoingConfirmed == null}
            label="Outgoing keysend payout"
            detail={
              result.outgoingConfirmed == null
                ? "Not applicable — preimage correctly withheld"
                : `${result.outgoingStatus ?? "unknown"} · ${result.outgoingAmountCkb ?? "—"} CKB · ${shortHash(result.outgoingRecipient ?? "", 10, 6)}`
            }
          />
          <Check
            ok={result.oracleMatches === true}
            label="Weather payload integrity"
            detail={matchText(result.oracleMatches)}
          />
          <Check
            ok={result.windowOk === true}
            label="Shift window"
            detail={result.windowOk ? "Observation is inside the covered shift." : "Observation is outside the covered shift."}
          />
          <Check
            ok={result.triggerSource === "Live Open-Meteo"}
            neutral={result.triggerSource === "Judge Demo Override" || result.triggerSource == null}
            label="Trigger source"
            detail={result.triggerSource ?? "—"}
          />
          <details className="rounded-2xl border border-white/10 px-3 py-2">
            <summary className="cursor-pointer text-sm text-mist">Technical verification details</summary>
            <div className="mt-3 space-y-2">
              <HashLine label="payment_hash" value={result.paymentHash} full />
              {result.preimage ? <HashLine label="preimage" value={result.preimage} full /> : null}
              {result.payoutPaymentHash ? <HashLine label="outgoing payment_hash" value={result.payoutPaymentHash} full /> : null}
              {result.oracleHash ? <HashLine label="weather payload hash" value={result.oracleHash} full /> : null}
              {result.oraclePayload ? <HashLine label="weather payload" value={result.oraclePayload} full /> : null}
              {result.observedAt ? <p className="text-sm text-mist">Observed {formatInstant(result.observedAt)}</p> : null}
            </div>
          </details>
        </section>
      ) : null}
    </div>
  );
}

function Check({ ok, neutral = false, label, detail }: { ok: boolean; neutral?: boolean; label: string; detail: string }) {
  const tone = neutral && !ok ? "text-rain" : ok ? "text-rain" : "text-amber";
  const word = neutral && !ok ? "Noted" : ok ? "Match" : "Check";
  return (
    <div className="rounded-2xl border border-white/10 px-3 py-2">
      <p className={tone}>{word} · {label}</p>
      <p className="text-xs text-mist">{detail}</p>
    </div>
  );
}

function matchText(value: boolean | null): string {
  if (value === true) return "Recomputed hash equals the recorded hash.";
  if (value === false) return "Recomputed hash does not equal the recorded hash.";
  return "Nothing to recompute yet.";
}

function HashLine({ label, value, full = false }: { label: string; value: string; full?: boolean }) {
  return (
    <p className="flex items-start gap-2 text-xs">
      <span className="text-mist">{label}</span>
      <span className={full ? "break-all font-mono" : "font-mono"}>{full ? value : shortHash(value, 14, 8)}</span>
      <CopyButton value={value} />
    </p>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";

import { formatInstant, formatMm, shortHash, weatherLabel } from "@/lib/format";
import { formatCkbAmount, formatNgnFromCkb, formatUsdFromCkb } from "@/lib/money";
import type { PublicShift } from "@/lib/types";

export function ReceiptCard({ shift }: { shift: PublicShift }) {
  const paid = shift.status === "paid";
  const refunded = shift.status === "refunded";
  const cancelled = shift.status === "cancelled";
  const title = paid ? "Instant payout receipt" : refunded ? "Dry-shift refund" : "Hold cancelled";
  return (
    <article data-testid="receipt" className="panel rounded-3xl p-5" aria-live="polite">
      <p className="text-xs uppercase tracking-[0.16em] text-mist">{title}</p>
      <h3 className="mt-1 font-serif text-3xl text-foam">
        {paid ? formatCkbAmount(shift.payoutCkb) : formatCkbAmount(shift.stakeCkb)}
      </h3>
      <p className="text-sm text-mist">
        {paid
          ? `${formatUsdFromCkb(shift.payoutCkb)} · ${formatNgnFromCkb(shift.payoutCkb)} rebate from the pool`
          : `${formatUsdFromCkb(shift.stakeCkb)} · ${formatNgnFromCkb(shift.stakeCkb)} returned to the channel`}
      </p>
      {paid ? (
        <p className="mt-2 text-sm text-mist">
          Cover hold settled: {formatCkbAmount(shift.stakeCkb)}. Invoice status {shift.invoiceStatus}.
        </p>
      ) : (
        <p className="mt-2 text-sm text-mist">
          cancel_invoice released the hold. The preimage stays hidden, so the Fiber payment is not claimed. Invoice status{" "}
          {shift.invoiceStatus}.
        </p>
      )}
      {refunded || cancelled ? (
        <p className="mt-3 text-sm text-rain">Not applicable — preimage correctly withheld</p>
      ) : null}
      <dl className="mt-4 space-y-3 text-sm">
        <ShortField label="payment_hash" value={shift.paymentHash} />
        {paid && shift.preimage ? <ShortField label="preimage" value={shift.preimage} /> : null}
        {shift.payoutPaymentHash ? <ShortField label="keysend payment_hash" value={shift.payoutPaymentHash} /> : null}
        {cancelled ? null : (
          <div>
            <dt className="text-mist">Trigger</dt>
            <dd className="break-words">
              {shift.oracleSource === "open-meteo" ? "Live Open-Meteo" : shift.oracleSource === "judge-demo" ? "Judge Demo Override" : shift.oracleLabel ?? "—"}{" "}
              · {formatMm(shift.rainfallMmHr)} mm/hr · threshold {shift.thresholdMmHr.toFixed(1)}
            </dd>
            <dd className="break-words text-mist">
              Modelled current rainfall · {formatInstant(shift.observedAt)}
              {shift.weatherCode != null ? ` · ${weatherLabel(shift.weatherCode)}` : ""}
            </dd>
          </div>
        )}
        {shift.fiberMode === "sandbox" && shift.latencyMs != null ? (
          <div>
            <dt className="text-mist">Simulated RPC latency</dt>
            <dd>{shift.latencyMs.toFixed(1)} ms</dd>
          </div>
        ) : null}
      </dl>
      <details className="mt-4 rounded-2xl border border-white/10 px-3 py-2 text-sm">
        <summary className="cursor-pointer text-mist">Technical verification details</summary>
        <dl className="mt-3 space-y-3">
          <Field label="payment_hash" value={shift.paymentHash} />
          {paid && shift.preimage ? <Field label="preimage" value={shift.preimage} /> : null}
          {shift.payoutPaymentHash ? <Field label="outgoing payment_hash" value={shift.payoutPaymentHash} /> : null}
          {cancelled ? null : <Field label="Weather payload integrity" value={shift.oracleHash ?? "—"} />}
          {shift.oraclePayload ? <Field label="Weather payload" value={shift.oraclePayload} /> : null}
        </dl>
      </details>
      <Link
        href={`/verify?hash=${encodeURIComponent(shift.paymentHash)}`}
        className="focus-ring mt-4 inline-flex rounded-full border border-rain/40 px-3 py-2 text-sm text-rain"
      >
        Verify this receipt
      </Link>
    </article>
  );
}

function ShortField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-mist">{label}</dt>
      <dd className="mt-1 flex items-center gap-2">
        <span className="font-mono text-xs">{shortHash(value, 14, 8)}</span>
        <CopyButton value={value} />
      </dd>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-mist">{label}</dt>
      <dd className="mt-1 flex items-start gap-2">
        <span className="break-all font-mono text-xs leading-relaxed">{value}</span>
        {value !== "—" ? <CopyButton value={value} /> : null}
      </dd>
    </div>
  );
}

export function CopyButton({ value }: { value: string }) {
  const [label, setLabel] = useState("Copy");
  return (
    <button
      type="button"
      className="focus-ring shrink-0 rounded-md border border-white/15 px-2 py-0.5 text-[11px] text-mist"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setLabel("Copied");
        } catch {
          setLabel("Copy failed");
        }
        window.setTimeout(() => setLabel("Copy"), 1200);
      }}
    >
      {label}
    </button>
  );
}

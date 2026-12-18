"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { notifyRpc } from "@/components/Shell";
import { channelStateLabel, formatMm } from "@/lib/format";
import { formatCkbAmount } from "@/lib/money";
import type { PoolView } from "@/lib/types";

export function PoolScreen() {
  const [pool, setPool] = useState<PoolView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/pool")
      .then(async (response) => {
        const body = (await response.json()) as { pool?: PoolView; error?: string };
        if (!response.ok || !body.pool) throw new Error(body.error || "Could not read the pool.");
        setPool(body.pool);
        notifyRpc();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not read the pool."));
  }, []);

  if (error) return <p className="text-storm">{error}</p>;
  if (!pool) return <p className="text-mist">Reading channel balances…</p>;

  return (
    <div className="space-y-4">
      <section className="panel rounded-3xl p-5">
        <p className="text-xs uppercase tracking-wide text-mist">{pool.modeLabel}</p>
        <h2 className="font-serif text-3xl">Weather pool</h2>
        <p className="mt-1 text-sm text-mist">
          Shared demo pool. Totals include every browser. Your covers stay on this browser, and other custom pins are not shown by name.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Stat label="Active covers" value={String(pool.activeCovers)} />
          <Stat label="Rebates paid" value={String(pool.payoutsFired)} />
          <Stat label="Rebate CKB" value={formatCkbAmount(pool.payoutCkb)} />
          <Stat label="Dry refunds" value={String(pool.refunds)} />
          <Stat label="Reserved liquidity" value={formatCkbAmount(pool.reservedCkb)} />
          <Stat label="Sponsor floor" value={formatCkbAmount(pool.sponsorFloorCkb)} />
          <Stat label="Sponsor target" value={formatCkbAmount(pool.sponsorTargetCkb)} />
        </dl>
        <p className="mt-3 text-xs text-mist">
          Sandbox local balance is replenished to {formatCkbAmount(pool.sponsorTargetCkb)} when it falls below{" "}
          {formatCkbAmount(pool.sponsorFloorCkb)}. Reserved liquidity is the sum of open payout amounts.
        </p>
      </section>
      {pool.channels.map((channel) => (
        <section key={channel.channelId} className="panel rounded-3xl p-5">
          <h3 className="font-medium">{channelStateLabel(channel.state)}</h3>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <Stat label="Pool outbound" value={`${channel.localCkb} CKB`} />
            <Stat label="Held covers" value={`${channel.heldCkb} CKB`} />
            <Stat label="Remote liquidity" value={`${channel.remoteCkb} CKB`} />
            <Stat label="Offered TLC" value={`${channel.offeredCkb} CKB`} />
          </dl>
          <p className="mt-3 break-all font-mono text-[11px] text-mist">peer {channel.peerPubkey}</p>
        </section>
      ))}
      <section className="panel rounded-3xl p-5">
        <h3 className="font-serif text-2xl">Covers</h3>
        {pool.shifts.length === 0 ? (
          <p className="mt-2 text-sm text-mist">No covers from this browser yet. The totals above count the shared demo pool.</p>
        ) : (
          <ul className="mt-3 divide-y divide-white/10">
            {pool.shifts.map((shift) => (
              <li key={shift.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p>{shift.roleName}</p>
                  <p className="text-xs text-mist">
                    {shift.cityName} · {shift.status.replaceAll("_", " ")} · {formatMm(shift.rainfallMmHr)} mm/hr
                  </p>
                </div>
                <Link href={`/verify?hash=${encodeURIComponent(shift.paymentHash)}`} className="shrink-0 text-right text-rain">
                  {coverAmount(shift.status, shift.payoutCkb, shift.stakeCkb)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function coverAmount(status: string, payoutCkb: number, stakeCkb: number): string {
  if (status === "paid") return formatCkbAmount(payoutCkb);
  if (status === "refunded") return `Refunded ${formatCkbAmount(stakeCkb)}`;
  if (status === "cancelled") return "Cancelled";
  return "Open";
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-mist">{label}</dt>
      <dd className="text-lg text-foam">{value}</dd>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";

import { Gauge } from "@/components/Gauge";
import { PudgeProof } from "@/components/PudgeProof";
import { ReceiptCard } from "@/components/ReceiptCard";
import { notifyRpc, useFiberStatus } from "@/components/Shell";
import { CITIES, ROLES, STAKES, THRESHOLDS, type RoleId } from "@/lib/catalog";
import { formatInstant, formatMm, formatRainWindow, formatShiftClock, weatherLabel } from "@/lib/format";
import { identity, PITCH, POSITIONING } from "@/lib/identity";
import { formatCkbAmount, formatNgnFromCkb, formatUsdFromCkb, payoutCkb, PRICE_NOTE } from "@/lib/money";
import type { PublicShift } from "@/lib/types";

export function HomeScreen() {
  const fiber = useFiberStatus();
  const [roleId, setRoleId] = useState<RoleId>("rider");
  const [cityId, setCityId] = useState<string>("lagos");
  const [latitude, setLatitude] = useState("6.45");
  const [longitude, setLongitude] = useState("3.40");
  const [cityName, setCityName] = useState("");
  const [threshold, setThreshold] = useState<number>(2);
  const [stake, setStake] = useState<number>(25);
  const [rebatePubkey, setRebatePubkey] = useState("");
  const [shifts, setShifts] = useState<PublicShift[]>([]);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingScroll, setPendingScroll] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setTokens(readCoverTokens());
    void refresh();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!pendingScroll) return;
    const node = document.getElementById("live-shift");
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "start" });
    setPendingScroll(false);
  }, [pendingScroll, shifts]);

  async function refresh() {
    const response = await fetch("/api/shifts");
    const body = (await response.json()) as { shifts?: PublicShift[]; error?: string };
    if (response.ok) setShifts(body.shifts ?? []);
  }

  async function lock(event: React.FormEvent) {
    event.preventDefault();
    setBusy("lock");
    setFormError(null);
    try {
      const payload: Record<string, unknown> = {
        roleId,
        cityId,
        thresholdMmHr: threshold,
        stakeCkb: stake,
      };
      if (cityId === "custom") {
        payload.latitude = Number(latitude);
        payload.longitude = Number(longitude);
        payload.cityName = cityName;
      }
      if (fiber?.mode === "live") payload.rebatePubkey = rebatePubkey;
      const response = await fetch("/api/shifts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json()) as { shift?: PublicShift; actionToken?: string; error?: string };
      if (!response.ok || !body.shift || !body.actionToken) throw new Error(body.error || "Could not lock the hold.");
      rememberCoverToken(body.shift.id, body.actionToken);
      setTokens(readCoverTokens());
      setShifts((current) => [body.shift!, ...current.filter((shift) => shift.id !== body.shift!.id)]);
      setPendingScroll(true);
      notifyRpc();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not lock the hold.");
    } finally {
      setBusy(null);
    }
  }

  async function act(id: string, action: string) {
    setBusy(action);
    setActionError(null);
    try {
      const response = await fetch(`/api/shifts/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, token: readCoverTokens()[id] }),
      });
      const body = (await response.json()) as { shift?: PublicShift; error?: string };
      if (!response.ok || !body.shift) throw new Error(body.error || "Fiber call failed.");
      setShifts((current) => [body.shift!, ...current.filter((shift) => shift.id !== body.shift!.id)]);
      notifyRpc();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Fiber call failed.");
    } finally {
      setBusy(null);
    }
  }

  const featured = shifts.find((shift) => tokens[shift.id]) ?? shifts[0] ?? null;
  const canControl = featured ? Boolean(tokens[featured.id]) : false;
  const role = ROLES.find((item) => item.id === roleId) ?? ROLES[0];
  const rebate = payoutCkb(stake);

  return (
    <div className="space-y-4">
      <section className="panel rounded-3xl p-5">
        <p className="text-[11px] uppercase tracking-[0.18em] text-rain">{identity.track}</p>
        <blockquote className="mt-3 font-serif text-2xl leading-snug text-foam">“{PITCH}”</blockquote>
        <p className="mt-3 text-sm font-medium text-amber">{POSITIONING}</p>
      </section>

      {featured ? (
        <ShiftCard
          shift={featured}
          canControl={canControl}
          busy={busy}
          now={now}
          error={actionError}
          onAction={(action) => act(featured.id, action)}
        />
      ) : null}

      <form onSubmit={lock} className="panel min-w-0 grid gap-4 rounded-3xl p-4 lg:grid-cols-2 lg:items-start lg:gap-3 lg:p-5">
        <div className="lg:col-span-2">
          <h2 className="font-serif text-2xl">Lock a cover</h2>
          <p className="text-sm text-mist">One hold invoice. The pool pays the rebate only if rain crosses your line.</p>
        </div>
        <fieldset className="lg:col-span-2">
          <legend className="text-xs uppercase tracking-wide text-mist">Role</legend>
          <div className="mt-2 grid gap-2 lg:grid-cols-3">
            {ROLES.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`role-${item.id}`}
                aria-pressed={roleId === item.id}
                className={`focus-ring rounded-2xl border px-3 py-3 text-left ${choice(roleId === item.id)}`}
                onClick={() => setRoleId(item.id)}
              >
                <span className="block text-sm font-medium">{item.name}</span>
                <span className="block text-xs text-mist">{item.detail}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-xs uppercase tracking-wide text-mist">City</legend>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
            {CITIES.map((city) => (
              <button
                key={city.id}
                type="button"
                data-testid={`city-${city.id}`}
                aria-pressed={cityId === city.id}
                className={`focus-ring rounded-2xl border px-3 py-2 text-left ${choice(cityId === city.id)}`}
                onClick={() => setCityId(city.id)}
              >
                <span className="block text-sm">{city.name}</span>
                <span className="block text-[11px] text-mist">{city.country}</span>
              </button>
            ))}
            <button
              type="button"
              data-testid="city-custom"
              aria-pressed={cityId === "custom"}
              className={`focus-ring rounded-2xl border px-3 py-2 text-left ${choice(cityId === "custom")}`}
              onClick={() => setCityId("custom")}
            >
              <span className="block text-sm">Custom pin</span>
              <span className="block text-[11px] text-mist">Lat / lon</span>
            </button>
          </div>
          {cityId === "custom" ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-xs text-mist">
                Latitude
                <input
                  value={latitude}
                  onChange={(event) => setLatitude(event.target.value)}
                  inputMode="decimal"
                  className="focus-ring mt-1 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-foam"
                />
              </label>
              <label className="text-xs text-mist">
                Longitude
                <input
                  value={longitude}
                  onChange={(event) => setLongitude(event.target.value)}
                  inputMode="decimal"
                  className="focus-ring mt-1 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-foam"
                />
              </label>
              <label className="col-span-2 text-xs text-mist">
                Label
                <input
                  value={cityName}
                  onChange={(event) => setCityName(event.target.value)}
                  placeholder="Custom pin"
                  className="focus-ring mt-1 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-foam"
                />
              </label>
            </div>
          ) : null}
        </fieldset>
        <div className="space-y-3">
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset>
            <legend className="text-xs uppercase tracking-wide text-mist">Rainfall threshold</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {THRESHOLDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`threshold-${value}`}
                  aria-pressed={threshold === value}
                  className={`focus-ring rounded-xl border px-2 py-2 text-sm ${choice(threshold === value)}`}
                  onClick={() => setThreshold(value)}
                >
                  ≥ {value.toFixed(1)}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-xs uppercase tracking-wide text-mist">Micro-stake</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {STAKES.map((value) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`stake-${value}`}
                  aria-pressed={stake === value}
                  className={`focus-ring rounded-xl border px-2 py-2 text-sm ${choice(stake === value)}`}
                  onClick={() => setStake(value)}
                >
                  {value} CKB
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="grid gap-2 rounded-2xl bg-black/20 p-3 text-sm sm:grid-cols-2">
          <p>
            <span className="block text-mist">Cover hold</span>
            <span className="font-medium">{formatCkbAmount(stake)}</span>
            <span className="block text-mist">
              {formatUsdFromCkb(stake)} · {formatNgnFromCkb(stake)}
            </span>
          </p>
          <p>
            <span className="block text-mist">Rain rebate, 8×</span>
            <span className="font-medium text-amber">{formatCkbAmount(rebate)}</span>
            <span className="block text-mist">
              {formatUsdFromCkb(rebate)} · {formatNgnFromCkb(rebate)}
            </span>
          </p>
        </div>
        {fiber?.mode === "live" ? (
          <label className="block text-xs text-mist">
            Rider Fiber pubkey for the keysend rebate
            <input
              value={rebatePubkey}
              onChange={(event) => setRebatePubkey(event.target.value)}
              placeholder="02… 33-byte compressed hex"
              className="focus-ring mt-1 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 font-mono text-xs text-foam"
            />
          </label>
        ) : null}
        {formError ? <p className="text-sm text-storm">{formError}</p> : null}
        <button
          type="submit"
          data-testid="lock-hold"
          disabled={busy !== null}
          className="focus-ring h-14 w-full rounded-2xl bg-amber text-base font-semibold text-[#1a1408] disabled:opacity-60"
        >
          {busy === "lock" ? "Locking Fiber hold…" : "Lock Fiber Hold Invoice"}
        </button>
        <p className="text-xs text-mist">
          {role.name} in {cityId === "custom" ? cityName || "a custom pin" : CITIES.find((city) => city.id === cityId)?.name}. Locks{" "}
          {formatCkbAmount(stake)} ({formatUsdFromCkb(stake)} · {formatNgnFromCkb(stake)}). Rain at or above {threshold.toFixed(1)} mm/hr pays{" "}
          {formatCkbAmount(rebate)} ({formatUsdFromCkb(rebate)} · {formatNgnFromCkb(rebate)}).
        </p>
        <p className="text-[11px] leading-relaxed text-mist">{PRICE_NOTE}</p>
        </div>
      </form>
      <p className="max-w-2xl text-sm leading-relaxed text-mist">{identity.description}</p>

      <PudgeProof />

      <section className="grid gap-3 sm:grid-cols-2">
        <Why
          title="Bank rails"
          body="A fixed transfer fee can swallow a $1.60 rebate, and the money does not land in seconds."
        />
        <Why title="Mobile money" body="Fees plus a claims desk cost more than the cover. Riders do not file paperwork in the rain." />
        <Why title="L1 transfer" body="An on-chain fee and a block of waiting cost more than a $0.20 cover." />
        <Why
          title="Nervos Fiber"
          body="A hold invoice locks the cover off-chain. settle_invoice reveals the preimage. keysend pays the rebate for about zero fee."
        />
      </section>
    </div>
  );
}

function ShiftCard({
  shift,
  canControl,
  busy,
  now,
  error,
  onAction,
}: {
  shift: PublicShift;
  canControl: boolean;
  busy: string | null;
  now: number;
  error: string | null;
  onAction: (action: string) => void;
}) {
  const open = shift.status === "locked" || shift.status === "awaiting_payment";
  return (
    <section id="live-shift" className="panel scroll-mt-28 space-y-4 rounded-3xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-mist">{shift.fiberModeLabel}</p>
          <h2 className="font-serif text-2xl">{shift.roleName}</h2>
          <p className="text-sm text-mist">
            {shift.cityName}
            {shift.country !== "Custom" ? `, ${shift.country}` : ""} · {formatShiftClock(shift.status, shift.endsAt, now)}
          </p>
        </div>
        <span className="rounded-full border border-white/15 px-2 py-1 text-xs capitalize text-mist">{shift.status.replaceAll("_", " ")}</span>
      </div>
      <Gauge value={shift.rainfallMmHr} threshold={shift.thresholdMmHr} hourly={shift.hourlyMm} />
      {shift.observedAt ? (
        <p className="text-xs text-mist">
          {shift.oracleLabel} · {formatInstant(shift.observedAt)}
          {shift.rawMillimetres != null && shift.intervalSeconds ? (
            <>
              {" "}
              · {formatRainWindow(shift.rawMillimetres, shift.intervalSeconds)} → {formatMm(shift.rainfallMmHr)} mm/hr
            </>
          ) : null}
          {shift.weatherCode != null ? ` · ${weatherLabel(shift.weatherCode)}` : ""}
        </p>
      ) : (
        <p className="text-xs text-mist">No rainfall reading yet. The gauge fills when you check Open-Meteo or run a judge control.</p>
      )}
      {shift.oracleHash ? <p className="break-all font-mono text-[11px] text-mist">oracle {shift.oracleHash}</p> : null}
      {shift.status === "awaiting_payment" ? (
        <p className="text-sm text-amber">
          Hold invoice is Open on the live node. It moves to Received when a Fiber payment arrives. Storm payout stays locked until then.
        </p>
      ) : null}
      {open && canControl ? (
        <div className="grid gap-2">
          <button
            type="button"
            data-testid="check-live"
            disabled={busy !== null}
            className="focus-ring rounded-2xl border border-rain/50 px-3 py-3 text-sm font-medium text-rain disabled:opacity-60"
            onClick={() => onAction("live")}
          >
            {busy === "live" ? "Reading Open-Meteo…" : "Check Live Open-Meteo Rainfall"}
          </button>
          <button
            type="button"
            data-testid="judge-storm"
            disabled={busy !== null || shift.status !== "locked"}
            className="focus-ring rounded-2xl bg-storm px-3 py-3 text-sm font-semibold text-[#2a120e] disabled:opacity-60"
            onClick={() => onAction("storm")}
          >
            {busy === "storm" ? "Settling hold…" : "Judge Demo: Simulate Storm (6.4 mm/hr)"}
          </button>
          <button
            type="button"
            data-testid="end-dry"
            disabled={busy !== null || shift.status !== "locked"}
            className="focus-ring rounded-2xl border border-white/15 px-3 py-3 text-sm text-foam disabled:opacity-60"
            onClick={() => onAction("dry")}
          >
            {busy === "dry" ? "Cancelling hold…" : "End Dry Shift (0.0 mm/hr)"}
          </button>
          <button
            type="button"
            data-testid="cancel-hold"
            disabled={busy !== null}
            className="focus-ring text-sm text-mist underline-offset-2 hover:underline disabled:opacity-60"
            onClick={() => onAction("cancel")}
          >
            Cancel before the outcome and refund
          </button>
        </div>
      ) : open ? (
        <p className="text-sm text-mist">
          This cover was locked in another browser. Lock a hold here to run the rainfall controls on your own invoice.
        </p>
      ) : (
        <ReceiptCard shift={shift} />
      )}
      {error ? <p className="text-sm text-storm">{error}</p> : null}
      <p className="break-all font-mono text-[11px] text-mist">invoice {shift.invoiceStatus} · {shift.paymentHash}</p>
    </section>
  );
}

const TOKEN_KEY = "rainpeg-cover-tokens";

function readCoverTokens(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(TOKEN_KEY) || "{}") as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

function rememberCoverToken(id: string, token: string) {
  const tokens = readCoverTokens();
  tokens[id] = token;
  window.sessionStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
}

function choice(on: boolean) {
  return on ? "border-rain bg-rain/10 text-foam" : "border-white/10 bg-white/5 text-foam hover:border-white/25";
}

function Why({ title, body }: { title: string; body: string }) {
  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-4">
      <h3 className="font-medium text-foam">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-mist">{body}</p>
    </article>
  );
}

export function formatMm(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return (Math.round(value * 100) / 100).toFixed(2);
}

export function formatCountdown(endsAt: string, now: number): string {
  const ms = new Date(endsAt).getTime() - now;
  if (!Number.isFinite(ms)) return "—";
  if (ms <= 0) return "Shift window elapsed";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}h ${minutes.toString().padStart(2, "0")}m ${seconds.toString().padStart(2, "0")}s`;
}

export function formatShiftClock(status: string, endsAt: string, now: number): string {
  if (status === "payout_pending") return "Payout pending";
  if (status === "paid" || status === "refunded" || status === "cancelled") return "Ended";
  return formatCountdown(endsAt, now);
}

export function formatInstant(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const pad = (part: number) => part.toString().padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

export function formatRainWindow(millimetres: number | null | undefined, intervalSeconds: number | null | undefined): string {
  const amount = `${formatMm(millimetres)} mm`;
  if (intervalSeconds == null || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return amount;
  const minutes = Math.round(intervalSeconds / 60);
  if (minutes === 15) return `${amount} in the last 15 min`;
  if (minutes === 60) return `${amount} in the last 60 min`;
  if (minutes < 90) return `${amount} in the last ${minutes} min`;
  const hours = Math.max(1, Math.round(minutes / 60));
  return `${amount} in the last ${hours} h`;
}

export function channelStateLabel(state: string): string {
  if (state === "ChannelReady") return "Channel ready";
  return state.replace(/([a-z])([A-Z])/g, "$1 $2");
}

export function hourlyBarPercent(hour: number, peak: number): number {
  if (!Number.isFinite(hour) || hour <= 0 || !Number.isFinite(peak) || peak <= 0) return 8;
  return Math.round(14 + 86 * Math.sqrt(hour / peak));
}

export function weatherLabel(code: number | null): string {
  if (code == null) return "No code";
  if (code === 0) return "Clear";
  if (code <= 3) return "Cloudy";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Showers";
  if (code >= 95) return "Thunderstorm";
  return `Code ${code}`;
}

export function shortHash(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

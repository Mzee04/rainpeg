import { formatMm, hourlyBarPercent } from "@/lib/format";

export function Gauge({
  value,
  threshold,
  hourly,
  hourlyTimes,
  hourlyPast,
}: {
  value: number | null;
  threshold: number;
  hourly?: number[];
  hourlyTimes?: string[];
  hourlyPast?: boolean[];
}) {
  const max = Math.max(10, threshold * 2, (value ?? 0) * 1.2);
  const width = value == null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  const mark = Math.max(0, Math.min(100, (threshold / max) * 100));
  const hot = value != null && value >= threshold;
  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <p className="font-serif text-4xl leading-none text-foam">
          {value == null ? "—" : formatMm(value)}
          <span className="ml-2 font-sans text-sm text-mist">mm/hr</span>
        </p>
        <p className={`text-xs font-medium ${hot ? "text-storm" : "text-rain"}`}>≥ {threshold.toFixed(1)} mm/hr</p>
      </div>
      <div className="relative mt-3 h-4 rounded-full bg-white/10">
        <div
          className={`h-full rounded-full ${hot ? "bg-storm" : "bg-rain"}`}
          style={{ width: `${width}%` }}
        />
        <div className="absolute top-[-6px] h-7 w-0.5 bg-foam" style={{ left: `calc(${mark}% - 1px)` }} />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-mist">
        <span>0</span>
        <span>threshold</span>
        <span>{formatMm(max)}</span>
      </div>
      {hourly && hourly.length > 0 ? (
        <div className="mt-4">
          <p className="text-[11px] uppercase tracking-wide text-mist">Hourly modelled rain · solid bars are past, faded bars are forecast</p>
          <div className="mt-2 flex h-20 items-end gap-1">
            {hourly.slice(0, 16).map((hour, index, series) => {
              const peak = Math.max(...series.filter((item) => item > 0), 0);
              const past = hourlyPast?.[index] !== false;
              const stamp = hourlyTimes?.[index];
              const label = stamp ? `${stamp.slice(11, 13)}:00 UTC` : "";
              return (
                <div key={`${index}-${hour}`} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  <div
                    className={`w-full rounded-sm ${past ? "bg-rain/80" : "bg-rain/25"}`}
                    style={{ height: `${Math.round(hourlyBarPercent(hour, peak) * 0.48)}px` }}
                    title={`${label} ${formatMm(hour)} mm`}
                  />
                  <span className="truncate text-[9px] text-mist">{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

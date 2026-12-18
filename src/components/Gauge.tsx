import { formatMm, hourlyBarPercent } from "@/lib/format";

export function Gauge({
  value,
  threshold,
  hourly,
}: {
  value: number | null;
  threshold: number;
  hourly?: number[];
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
          <p className="text-[11px] uppercase tracking-wide text-mist">Hourly rain, each bar is the previous hour</p>
          <div className="mt-2 flex h-16 items-end gap-1">
            {hourly.slice(0, 16).map((hour, index, series) => {
              const peak = Math.max(...series.filter((value) => value > 0), 0);
              return (
                <div
                  key={`${index}-${hour}`}
                  className="flex-1 rounded-sm bg-rain/70"
                  style={{ height: `${hourlyBarPercent(hour, peak)}%` }}
                  title={`${formatMm(hour)} mm`}
                />
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

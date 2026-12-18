import { runCoverSweep } from "@/lib/server/actions";

export function startMonitor(): void {
  const gate = globalThis as { rainpegMonitor?: boolean };
  if (gate.rainpegMonitor) return;
  gate.rainpegMonitor = true;
  const timer = setInterval(() => {
    void runCoverSweep();
  }, 60_000);
  timer.unref?.();
}

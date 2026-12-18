export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startMonitor } = await import("@/lib/server/monitor");
    startMonitor();
  }
}

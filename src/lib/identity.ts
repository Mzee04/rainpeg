import config from "../../rainpeg.config.json";

export const identity = {
  name: config.name,
  tagline: config.tagline,
  track: config.track,
  description: config.description,
} as const;

export const PITCH =
  "Lock a tiny Fiber hold before your outdoor shift. If rain hits above your threshold, RainPeg pays your rebate in seconds — no claims, no paperwork, no bank fees.";

export const POSITIONING =
  "An experimental, sponsor-funded parametric weather rebate prototype (requires appropriate regulatory review before real-world deployment).";

export const SANDBOX_MODE_LABEL = "Judge Sandbox · Simulated Fiber RPC";
export const LIVE_MODE_LABEL = "Live Fiber Testnet RPC";

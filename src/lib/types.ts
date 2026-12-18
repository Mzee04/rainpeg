import type { RoleId } from "@/lib/catalog";

export type FiberMode = "sandbox" | "live";

export type ShiftStatus = "awaiting_payment" | "locked" | "payout_pending" | "paid" | "refunded" | "cancelled";

export type WeatherStatus = "ok" | "unavailable" | null;

export type OracleSource = "open-meteo" | "judge-demo";

export type ShiftRecord = {
  id: string;
  roleId: RoleId;
  roleName: string;
  durationHours: number;
  cityId: string;
  cityName: string;
  country: string;
  latitude: number;
  longitude: number;
  thresholdMmHr: number;
  stakeCkb: number;
  payoutCkb: number;
  startedAt: string;
  endsAt: string;
  createdAt: string;
  status: ShiftStatus;
  paymentHash: string;
  preimage: string;
  invoiceAddress: string;
  invoiceStatus: string;
  fiberMode: FiberMode;
  fiberModeLabel: string;
  rebatePubkey: string;
  rainfallMmHr: number | null;
  rawMillimetres: number | null;
  intervalSeconds: number | null;
  oracleHash: string | null;
  oraclePayload: string | null;
  oracleSource: OracleSource | null;
  oracleLabel: string | null;
  observedAt: string | null;
  weatherCode: number | null;
  hourlyMm: number[];
  hourlyTimes: string[];
  hourlyPast: boolean[];
  openNote: string | null;
  rainAlreadyAbove: boolean;
  weatherStatus: WeatherStatus;
  weatherError: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  payoutState: string | null;
  payoutError: string | null;
  liveRainfallMmHr: number | null;
  liveObservedAt: string | null;
  liveOracleHash: string | null;
  liveOraclePayload: string | null;
  liveWeatherCode: number | null;
  liveIntervalSeconds: number | null;
  liveRawMillimetres: number | null;
  liveHourlyMm: number[];
  payoutPaymentHash: string | null;
  payoutPreimage: string | null;
  latencyMs: number | null;
  settledAt: string | null;
  actionToken: string;
  sessionId: string;
};

export type PublicShift = Omit<ShiftRecord, "preimage" | "actionToken" | "sessionId" | "latitude" | "longitude"> & {
  preimage: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type RpcLog = {
  at: string;
  method: string;
  mode: FiberMode;
  modeLabel: string;
  latencyMs: number;
  ok: boolean;
  params: unknown;
  result: unknown;
  error: string | null;
  preimageRevealed?: boolean;
};

export type FiberNodeSummary = {
  version: string;
  nodeName: string | null;
  pubkey: string;
  channelCount: string | null;
};

export type FiberStatus = {
  mode: FiberMode;
  modeLabel: string;
  source: "none" | "env";
  envConfigured: boolean;
  probeError: string | null;
  node: FiberNodeSummary | null;
};

export type ChannelView = {
  channelId: string;
  state: string;
  peerPubkey: string;
  localCkb: string;
  remoteCkb: string;
  heldCkb: string;
  offeredCkb: string;
};

export type PoolView = {
  mode: FiberMode;
  modeLabel: string;
  channels: ChannelView[];
  activeCovers: number;
  payoutsFired: number;
  payoutCkb: number;
  refunds: number;
  cancelled: number;
  reservedCkb: number;
  sponsorFloorCkb: number;
  sponsorTargetCkb: number;
  shifts: PublicShift[];
};

export type Verification = {
  found: true;
  paymentHash: string;
  preimage: string | null;
  recomputedHash: string | null;
  preimageMatches: boolean | null;
  invoiceStatus: string;
  oracleHash: string | null;
  oracleRecomputed: string | null;
  oracleMatches: boolean | null;
  oracleSource: OracleSource | null;
  oracleLabel: string | null;
  oraclePayload: string | null;
  observedAt: string | null;
  rainfallMmHr: number | null;
  thresholdMmHr: number;
  payoutCkb: number;
  stakeCkb: number;
  payoutPaymentHash: string | null;
  cityName: string;
  roleName: string;
  status: ShiftStatus;
  fiberModeLabel: string;
  liveObservedAt: string | null;
  liveRainfallMmHr: number | null;
  liveOracleHash: string | null;
  liveOracleMatches: boolean | null;
  latencyMs: number | null;
  incomingPaid: boolean;
  outgoingStatus: string | null;
  outgoingConfirmed: boolean | null;
  outgoingAmountCkb: number | null;
  outgoingRecipient: string | null;
  windowOk: boolean | null;
  triggerSource: "Live Open-Meteo" | "Judge Demo Override" | null;
  preimageWithheld: boolean;
  latitude: number | null;
  longitude: number | null;
  payoutError: string | null;
};

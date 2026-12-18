import { encodeBech32m } from "@/lib/fiber/bech32m";
import {
  FiberError,
  SHANNONS_PER_CKB,
  asObject,
  hash256FromSeed,
  parseHash256,
  parseHexBigint,
  parsePubkey,
  pubkeyFromSeed,
  randomPreimage,
  sha256OfHex,
  toHex,
} from "@/lib/fiber/codec";

export const SANDBOX_VERSION = "0.10.1";
export const POOL_PUBKEY = pubkeyFromSeed("rainpeg-sandbox-pool-node-v1");
export const RIDER_PUBKEY = pubkeyFromSeed("rainpeg-sandbox-rider-peer-v1");

const POOL_SEED_CKB = 80_000n;
const DAY_MS = 86_400_000n;
const MAX_EXPIRY_SECONDS = 14n * 24n * 60n * 60n;
const MIN_FINAL_DELTA_MS = 9_600_000n;
const MAX_FINAL_DELTA_MS = 14n * 24n * 60n * 60n * 1000n;

type InvoiceStatus = "Open" | "Received" | "Paid" | "Cancelled" | "Expired";
type PaymentStatus = "Created" | "Inflight" | "Success" | "Failed";

type InvoiceRec = {
  paymentHash: string;
  preimage: string | null;
  hold: boolean;
  hashAlgorithm: "sha256";
  amount: string;
  currency: "Fibb" | "Fibt" | "Fibd";
  description: string;
  expiryUnix: number;
  finalExpiryDeltaMs: string | null;
  createdAtMs: number;
  status: InvoiceStatus;
  address: string;
};

type PaymentRec = {
  paymentHash: string;
  preimage: string | null;
  status: PaymentStatus;
  amount: string;
  fee: string;
  createdAtMs: number;
  updatedAtMs: number;
  failedError: string | null;
  keysend: boolean;
  targetPubkey: string | null;
  invoiceAddress: string | null;
  customRecords: Record<string, string> | null;
};

type PendingTlc = {
  id: string;
  amount: string;
  paymentHash: string;
  inbound: boolean;
  createdAtMs: number;
};

type ChannelRec = {
  channelId: string;
  peerPubkey: string;
  local: string;
  remote: string;
  offered: string;
  received: string;
  pending: PendingTlc[];
  createdAtMs: number;
  outpointTx: string;
};

export type SandboxState = {
  v: 1;
  invoices: Record<string, InvoiceRec>;
  payments: Record<string, PaymentRec>;
  channel: ChannelRec;
  tlcSeq: number;
};

export function initialSandboxState(now = Date.UTC(2026, 11, 1)): SandboxState {
  const seed = (POOL_SEED_CKB * SHANNONS_PER_CKB).toString();
  return {
    v: 1,
    invoices: {},
    payments: {},
    tlcSeq: 1,
    channel: {
      channelId: hash256FromSeed("rainpeg-sandbox-channel-v1"),
      peerPubkey: RIDER_PUBKEY,
      local: seed,
      remote: seed,
      offered: "0",
      received: "0",
      pending: [],
      createdAtMs: now,
      outpointTx: hash256FromSeed("rainpeg-sandbox-funding-v1"),
    },
  };
}

export const SPONSOR_FLOOR_CKB = 10_000;
export const SPONSOR_TARGET_CKB = 80_000;

export function replenishSponsor(state: SandboxState): { replenished: boolean; fromCkb: number; toCkb: number } {
  const local = BigInt(state.channel.local);
  const fromCkb = Number(local / SHANNONS_PER_CKB);
  if (local >= BigInt(SPONSOR_FLOOR_CKB) * SHANNONS_PER_CKB) {
    return { replenished: false, fromCkb, toCkb: fromCkb };
  }
  state.channel.local = (BigInt(SPONSOR_TARGET_CKB) * SHANNONS_PER_CKB).toString();
  return { replenished: true, fromCkb, toCkb: SPONSOR_TARGET_CKB };
}

export class SandboxNode {
  keysendOutcome: "Success" | "Failed" | "Inflight" = "Success";

  constructor(
    public state: SandboxState,
    public now: () => number = Date.now,
  ) {}

  call(method: string, params: unknown): unknown {
    switch (method) {
      case "node_info":
        return this.nodeInfo();
      case "list_channels":
        return this.listChannels(params);
      case "new_invoice":
        return this.newInvoice(params);
      case "get_invoice":
        return this.getInvoice(params);
      case "get_payment":
        return this.getPayment(params);
      case "settle_invoice":
        return this.settleInvoice(params);
      case "cancel_invoice":
        return this.cancelInvoice(params);
      case "send_payment":
        return this.sendPayment(params);
      default:
        throw new FiberError(-32601, `method not found: ${method}`);
    }
  }

  private nodeInfo() {
    return {
      version: SANDBOX_VERSION,
      commit_hash: hash256FromSeed("rainpeg-sandbox-fnn-0.10.1").slice(2, 42),
      pubkey: POOL_PUBKEY,
      features: [],
      node_name: "rainpeg-judge-sandbox",
      addresses: ["/ip4/0.0.0.0/tcp/8227"],
      chain_hash: hash256FromSeed("rainpeg-sandbox-chain-not-pudge-genesis"),
      open_channel_auto_accept_min_ckb_funding_amount: "0x0",
      auto_accept_channel_ckb_funding_amount: "0x0",
      default_funding_lock_script: {
        code_hash: hash256FromSeed("rainpeg-sandbox-lock"),
        hash_type: "type",
        args: "0x",
      },
      tlc_expiry_delta: toHex(DAY_MS),
      tlc_min_value: "0x0",
      tlc_fee_proportional_millionths: "0x0",
      channel_count: "0x1",
      pending_channel_count: "0x0",
      peers_count: "0x1",
      synced_to_graph: false,
      udt_cfg_infos: [],
    };
  }

  private listChannels(params: unknown) {
    const body = asObject(params);
    if (body.include_closed === true && body.only_pending === true) {
      throw new FiberError(-32602, "include_closed and only_pending are mutually exclusive");
    }
    if (body.only_pending === true) return { channels: [] };
    if (body.pubkey != null) {
      const pubkey = parsePubkey(body.pubkey, "pubkey");
      if (pubkey !== this.state.channel.peerPubkey) return { channels: [] };
    }
    const channel = this.state.channel;
    return {
      channels: [
        {
          channel_id: channel.channelId,
          is_public: true,
          is_acceptor: false,
          is_one_way: false,
          channel_outpoint: { tx_hash: channel.outpointTx, index: "0x0" },
          pubkey: channel.peerPubkey,
          funding_udt_type_script: null,
          channel_features: "0x1",
          state: "ChannelReady",
          local_balance: toHex(BigInt(channel.local)),
          offered_tlc_balance: toHex(BigInt(channel.offered)),
          remote_balance: toHex(BigInt(channel.remote)),
          received_tlc_balance: toHex(BigInt(channel.received)),
          pending_tlcs: channel.pending.map((tlc) => ({
            tlc_id: tlc.id,
            amount: toHex(BigInt(tlc.amount)),
            payment_hash: tlc.paymentHash,
            payment_preimage: null,
            created_at: toHex(BigInt(tlc.createdAtMs)),
            inbound: tlc.inbound,
          })),
          latest_commitment_transaction_hash: null,
          created_at: toHex(BigInt(channel.createdAtMs)),
          enabled: true,
          tlc_expiry_delta: toHex(DAY_MS),
          tlc_fee_proportional_millionths: "0x0",
          shutdown_transaction_hash: null,
          failure_detail: null,
        },
      ],
    };
  }

  private newInvoice(params: unknown) {
    const body = asObject(params);
    const amount = parseHexBigint(body.amount, "amount");
    if (amount <= 0n) throw new FiberError(-32602, "amount must be positive");
    const currency = body.currency;
    if (currency !== "Fibb" && currency !== "Fibt" && currency !== "Fibd") {
      throw new FiberError(-32602, "currency must be Fibb, Fibt, or Fibd");
    }
    const description = body.description == null ? "" : String(body.description);
    if (description.length > 639) throw new FiberError(-32602, "description exceeds 639 characters");
    const hasHash = body.payment_hash != null;
    const hasPreimage = body.payment_preimage != null;
    if (hasHash && hasPreimage) {
      throw new FiberError(-32602, "payment_hash and payment_preimage are mutually exclusive");
    }
    const algorithm = body.hash_algorithm == null ? "sha256" : String(body.hash_algorithm);
    if (algorithm !== "sha256") {
      throw new FiberError(
        -32602,
        "this sandbox verifies sha256 invoices; pass hash_algorithm sha256 (Fiber's own default is ckb_hash)",
      );
    }
    let preimage: string | null = null;
    let paymentHash: string;
    let hold = false;
    if (hasHash) {
      paymentHash = parseHash256(body.payment_hash, "payment_hash");
      hold = true;
    } else if (hasPreimage) {
      preimage = parseHash256(body.payment_preimage, "payment_preimage");
      paymentHash = sha256OfHex(preimage);
    } else {
      preimage = randomPreimage();
      paymentHash = sha256OfHex(preimage);
    }
    if (this.state.invoices[paymentHash]) {
      throw new FiberError(-32602, "invoice already exists for this payment_hash");
    }
    let expirySeconds = 3600;
    if (body.expiry != null) {
      const expiry = parseHexBigint(body.expiry, "expiry");
      if (expiry <= 0n || expiry > MAX_EXPIRY_SECONDS) throw new FiberError(-32602, "expiry out of range");
      expirySeconds = Number(expiry);
    }
    let finalExpiryDeltaMs: string | null = null;
    if (body.final_expiry_delta != null) {
      const delta = parseHexBigint(body.final_expiry_delta, "final_expiry_delta");
      if (delta < MIN_FINAL_DELTA_MS || delta > MAX_FINAL_DELTA_MS) {
        throw new FiberError(-32602, "final_expiry_delta must be between 9600000 ms and 14 days");
      }
      finalExpiryDeltaMs = delta.toString();
    }
    const now = this.now();
    const invoice: InvoiceRec = {
      paymentHash,
      preimage,
      hold,
      hashAlgorithm: "sha256",
      amount: amount.toString(),
      currency,
      description,
      expiryUnix: Math.floor(now / 1000) + expirySeconds,
      finalExpiryDeltaMs,
      createdAtMs: now,
      status: "Open",
      address: invoiceAddress(paymentHash),
    };
    this.state.invoices[paymentHash] = invoice;
    return { invoice_address: invoice.address, invoice: renderInvoice(invoice) };
  }

  private getInvoice(params: unknown) {
    const invoice = this.findInvoice(params);
    return {
      invoice_address: invoice.address,
      invoice: renderInvoice(invoice),
      status: invoice.status,
    };
  }

  private settleInvoice(params: unknown) {
    const body = asObject(params);
    const paymentHash = parseHash256(body.payment_hash, "payment_hash");
    const preimage = parseHash256(body.payment_preimage, "payment_preimage");
    const invoice = this.state.invoices[paymentHash];
    if (!invoice) throw new FiberError(-32602, "invoice not found");
    this.refreshStatus(invoice);
    if (invoice.status !== "Received") {
      throw new FiberError(-32602, `only a Received invoice can be settled (status is ${invoice.status})`);
    }
    if (invoice.hashAlgorithm !== "sha256") {
      throw new FiberError(-32602, "sandbox settlement only verifies sha256");
    }
    const actual = sha256OfHex(preimage);
    if (actual !== invoice.paymentHash) {
      throw new FiberError(-32602, "payment preimage does not match payment_hash (sha256)");
    }
    const amount = BigInt(invoice.amount);
    this.state.channel.received = subBalance(this.state.channel.received, amount, "received TLC balance");
    this.state.channel.local = addBalance(this.state.channel.local, amount);
    this.state.channel.pending = this.state.channel.pending.filter((tlc) => tlc.paymentHash !== paymentHash);
    invoice.preimage = preimage;
    invoice.status = "Paid";
    const payment = this.state.payments[paymentHash];
    if (payment) {
      payment.preimage = preimage;
      payment.status = "Success";
      payment.updatedAtMs = this.now();
      payment.failedError = null;
    }
    return {};
  }

  private cancelInvoice(params: unknown) {
    const invoice = this.findInvoice(params);
    if (invoice.status === "Paid" || invoice.status === "Cancelled") {
      throw new FiberError(-32602, `cannot cancel invoice in ${invoice.status} state`);
    }
    if (invoice.status === "Received") {
      const amount = BigInt(invoice.amount);
      this.state.channel.received = subBalance(this.state.channel.received, amount, "received TLC balance");
      this.state.channel.remote = addBalance(this.state.channel.remote, amount);
      this.state.channel.pending = this.state.channel.pending.filter((tlc) => tlc.paymentHash !== invoice.paymentHash);
      const payment = this.state.payments[invoice.paymentHash];
      if (payment) {
        payment.status = "Failed";
        payment.failedError = "invoice cancelled";
        payment.updatedAtMs = this.now();
      }
    }
    invoice.status = "Cancelled";
    return {
      invoice_address: invoice.address,
      invoice: renderInvoice(invoice),
      status: invoice.status,
    };
  }

  private sendPayment(params: unknown) {
    const body = asObject(params);
    if (body.dry_run === true) throw new FiberError(-32602, "sandbox send_payment does not support dry_run");
    const invoiceAddressValue = body.invoice == null ? null : String(body.invoice);
    const keysend = body.keysend === true;
    if (invoiceAddressValue && keysend) {
      throw new FiberError(-32602, "pass either invoice or keysend, not both");
    }
    if (invoiceAddressValue) return this.payInvoice(body, invoiceAddressValue);
    if (keysend) return this.payKeysend(body);
    throw new FiberError(-32602, "send_payment needs an invoice or keysend: true");
  }

  private payInvoice(body: Record<string, unknown>, address: string) {
    const invoice = Object.values(this.state.invoices).find((item) => item.address === address);
    if (!invoice) throw new FiberError(-32602, "invoice not found");
    this.refreshStatus(invoice);
    if (invoice.status === "Expired") throw new FiberError(-32602, "invoice expired");
    if (invoice.status !== "Open") {
      throw new FiberError(-32602, `invoice cannot be paid in ${invoice.status} state`);
    }
    const amount = body.amount == null ? BigInt(invoice.amount) : parseHexBigint(body.amount, "amount");
    if (amount !== BigInt(invoice.amount)) {
      throw new FiberError(-32602, "payment amount must match the invoice amount");
    }
    const now = this.now();
    this.state.channel.remote = subBalance(this.state.channel.remote, amount, "remote balance");
    this.state.channel.received = addBalance(this.state.channel.received, amount);
    const tlcId = toHex(BigInt(this.state.tlcSeq));
    this.state.tlcSeq += 1;
    this.state.channel.pending.push({
      id: tlcId,
      amount: amount.toString(),
      paymentHash: invoice.paymentHash,
      inbound: true,
      createdAtMs: now,
    });
    invoice.status = "Received";
    const payment: PaymentRec = {
      paymentHash: invoice.paymentHash,
      preimage: invoice.hold ? null : invoice.preimage,
      status: invoice.hold ? "Inflight" : "Success",
      amount: amount.toString(),
      fee: "0",
      createdAtMs: now,
      updatedAtMs: now,
      failedError: null,
      keysend: false,
      targetPubkey: POOL_PUBKEY,
      invoiceAddress: invoice.address,
      customRecords: parseCustomRecords(body.custom_records),
    };
    if (!invoice.hold && invoice.preimage) {
      this.state.channel.received = subBalance(this.state.channel.received, amount, "received TLC balance");
      this.state.channel.local = addBalance(this.state.channel.local, amount);
      this.state.channel.pending = this.state.channel.pending.filter((tlc) => tlc.paymentHash !== invoice.paymentHash);
      invoice.status = "Paid";
    }
    this.state.payments[invoice.paymentHash] = payment;
    return renderPayment(payment, this.routers(RIDER_PUBKEY, POOL_PUBKEY, amount));
  }

  private payKeysend(body: Record<string, unknown>) {
    if (body.target_pubkey == null) throw new FiberError(-32602, "keysend requires target_pubkey");
    if (body.amount == null) throw new FiberError(-32602, "keysend requires amount");
    const target = parsePubkey(body.target_pubkey, "target_pubkey");
    const amount = parseHexBigint(body.amount, "amount");
    if (amount <= 0n) throw new FiberError(-32602, "amount must be positive");
    let preimage: string;
    let paymentHash: string;
    if (body.payment_hash == null) {
      preimage = randomPreimage();
      paymentHash = sha256OfHex(preimage);
    } else {
      paymentHash = parseHash256(body.payment_hash, "payment_hash");
      if (body.payment_preimage == null) {
        throw new FiberError(-32602, "keysend with payment_hash also needs payment_preimage in this sandbox");
      }
      preimage = parseHash256(body.payment_preimage, "payment_preimage");
      if (sha256OfHex(preimage) !== paymentHash) {
        throw new FiberError(-32602, "payment preimage does not match payment_hash (sha256)");
      }
    }
    if (this.state.payments[paymentHash] || this.state.invoices[paymentHash]) {
      throw new FiberError(-32602, "payment_hash is already in use");
    }
    const now = this.now();
    const outcome = this.keysendOutcome;
    if (outcome === "Success") {
      this.state.channel.local = subBalance(this.state.channel.local, amount, "local balance");
      if (target === this.state.channel.peerPubkey) {
        this.state.channel.remote = addBalance(this.state.channel.remote, amount);
      }
    }
    const payment: PaymentRec = {
      paymentHash,
      preimage,
      status: outcome,
      amount: amount.toString(),
      fee: "0",
      createdAtMs: now,
      updatedAtMs: now,
      failedError: outcome === "Failed" ? "keysend failed" : null,
      keysend: true,
      targetPubkey: target,
      invoiceAddress: null,
      customRecords: parseCustomRecords(body.custom_records),
    };
    this.state.payments[paymentHash] = payment;
    return renderPayment(payment, this.routers(POOL_PUBKEY, target, amount));
  }

  private getPayment(params: unknown) {
    const body = asObject(params);
    const paymentHash = parseHash256(body.payment_hash, "payment_hash");
    const payment = this.state.payments[paymentHash];
    if (!payment) throw new FiberError(-32602, "payment not found");
    return renderPayment(
      payment,
      this.routers(payment.keysend ? POOL_PUBKEY : RIDER_PUBKEY, payment.targetPubkey ?? POOL_PUBKEY, BigInt(payment.amount)),
    );
  }

  private findInvoice(params: unknown): InvoiceRec {
    const body = asObject(params);
    const paymentHash = parseHash256(body.payment_hash, "payment_hash");
    const invoice = this.state.invoices[paymentHash];
    if (!invoice) throw new FiberError(-32602, "invoice not found");
    this.refreshStatus(invoice);
    return invoice;
  }

  private refreshStatus(invoice: InvoiceRec) {
    if (invoice.status === "Open" && this.now() >= invoice.expiryUnix * 1000) {
      invoice.status = "Expired";
    }
  }

  private routers(from: string, to: string, amount: bigint) {
    return [
      {
        hops: [
          { pubkey: from, amount: toHex(amount), channel_id: this.state.channel.channelId },
          { pubkey: to },
        ],
      },
    ];
  }
}

function invoiceAddress(paymentHash: string): string {
  return encodeBech32m("fibt", Buffer.from(paymentHash.slice(2), "hex"));
}

function renderInvoice(invoice: InvoiceRec) {
  const attrs: Record<string, string | boolean>[] = [
    { description: invoice.description },
    { expiry_time: toHex(BigInt(invoice.expiryUnix)) },
    { hash_algorithm: invoice.hashAlgorithm },
  ];
  if (invoice.finalExpiryDeltaMs) attrs.push({ final_expiry_delta: toHex(BigInt(invoice.finalExpiryDeltaMs)) });
  attrs.push({ hold_invoice: invoice.hold });
  return {
    currency: invoice.currency,
    amount: toHex(BigInt(invoice.amount)),
    signature: null,
    data: {
      timestamp: toHex(BigInt(Math.floor(invoice.createdAtMs / 1000))),
      payment_hash: invoice.paymentHash,
      attrs,
    },
  };
}

function renderPayment(payment: PaymentRec, routers: unknown) {
  return {
    payment_hash: payment.paymentHash,
    payment_preimage: payment.preimage,
    status: payment.status,
    created_at: toHex(BigInt(payment.createdAtMs)),
    last_updated_at: toHex(BigInt(payment.updatedAtMs)),
    failed_error: payment.failedError,
    fee: toHex(BigInt(payment.fee)),
    amount: payment.amount,
    target_pubkey: payment.targetPubkey,
    custom_records: payment.customRecords,
    routers,
  };
}

function parseCustomRecords(value: unknown): Record<string, string> | null {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new FiberError(-32602, "custom_records must be an object");
  }
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!/^0x[0-9a-fA-F]{1,4}$/.test(key)) {
      throw new FiberError(-32602, "custom record key must be a u16 hex id");
    }
    const id = parseHexBigint(key, "custom record key");
    if (id > 65535n) throw new FiberError(-32602, "custom record key out of range");
    if (typeof raw !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(raw)) {
      throw new FiberError(-32602, "custom record value must be 0x-prefixed even-length hex");
    }
    out[toHex(id)] = "0x" + raw.slice(2).toLowerCase();
  }
  return out;
}

function addBalance(current: string, amount: bigint): string {
  return (BigInt(current) + amount).toString();
}

function subBalance(current: string, amount: bigint, label: string): string {
  const next = BigInt(current) - amount;
  if (next < 0n) throw new FiberError(-32602, `insufficient ${label}`);
  return next.toString();
}

export function sandboxNodeInfo(state: SandboxState = initialSandboxState()) {
  return new SandboxNode(state).call("node_info", null);
}

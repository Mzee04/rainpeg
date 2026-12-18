import { describe, expect, it } from "vitest";

import { decodeBech32m } from "@/lib/fiber/bech32m";
import {
  ckbToShannons,
  hashesEqual,
  parseHexBigint,
  sha256OfHex,
  toHex,
} from "@/lib/fiber/codec";
import { assertPublicFiberRpcUrl, isPrivateOrReservedIp, rpcSettingsEnabled } from "@/lib/fiber/rpc-url";
import { SandboxEngine } from "@/lib/fiber/engine";
import { initialSandboxState, SandboxNode } from "@/lib/fiber/sandbox";
import { FiberError } from "@/lib/fiber/codec";

function node() {
  return new SandboxNode(initialSandboxState(), () => Date.UTC(2026, 11, 17, 12));
}

function engine() {
  return new SandboxEngine(node());
}

describe("sha256 preimage", () => {
  it("hashes the raw 32 bytes", () => {
    expect(sha256OfHex(`0x${"00".repeat(32)}`)).toBe(
      "0x66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925",
    );
    expect(sha256OfHex(`0x${"11".repeat(32)}`)).toBe(
      "0x02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc",
    );
  });
});

describe("fiber sandbox hold lifecycle", () => {
  it("rejects a hash and a preimage together", () => {
    const sandbox = node();
    expect(() =>
      sandbox.call("new_invoice", {
        amount: "0x1",
        currency: "Fibt",
        payment_hash: `0x${"ab".repeat(32)}`,
        payment_preimage: `0x${"11".repeat(32)}`,
        hash_algorithm: "sha256",
      }),
    ).toThrow(/mutually exclusive/);
  });

  it("moves Open to Received to Paid and rejects a second settle", async () => {
    const fiber = engine();
    const preimage = `0x${"11".repeat(32)}`;
    const paymentHash = sha256OfHex(preimage);
    const amount = toHex(ckbToShannons(25n));
    const opened = (await fiber.request("new_invoice", {
      amount,
      currency: "Fibt",
      payment_hash: paymentHash,
      hash_algorithm: "sha256",
      description: "RainPeg test",
      final_expiry_delta: toHex(9_600_000n),
    })) as { invoice_address: string; invoice: { signature: null } };
    expect(opened.invoice_address.startsWith("fibt1")).toBe(true);
    expect(opened.invoice.signature).toBeNull();
    const decoded = decodeBech32m(opened.invoice_address);
    expect(decoded.hrp).toBe("fibt");
    expect(Buffer.from(decoded.data).toString("hex")).toBe(paymentHash.slice(2));

    const before = (await fiber.request("get_invoice", { payment_hash: paymentHash })) as { status: string };
    expect(before.status).toBe("Open");
    const paying = (await fiber.request("send_payment", { invoice: opened.invoice_address })) as { status: string };
    expect(paying.status).toBe("Inflight");
    const held = (await fiber.request("get_invoice", { payment_hash: paymentHash })) as { status: string };
    expect(held.status).toBe("Received");

    await expect(
      fiber.request("settle_invoice", {
        payment_hash: paymentHash,
        payment_preimage: `0x${"22".repeat(32)}`,
      }),
    ).rejects.toThrow(/does not match/);
    const stillHeld = (await fiber.request("get_invoice", { payment_hash: paymentHash })) as { status: string };
    expect(stillHeld.status).toBe("Received");

    const settled = await fiber.request("settle_invoice", {
      payment_hash: paymentHash,
      payment_preimage: preimage,
    });
    expect(settled).toEqual({});
    const paid = (await fiber.request("get_invoice", { payment_hash: paymentHash })) as { status: string };
    expect(paid.status).toBe("Paid");
    await expect(fiber.request("cancel_invoice", { payment_hash: paymentHash })).rejects.toThrow(/cannot cancel/);
    await expect(
      fiber.request("settle_invoice", { payment_hash: paymentHash, payment_preimage: preimage }),
    ).rejects.toThrow(/Received/);
    expect(hashesEqual(sha256OfHex(preimage), paymentHash)).toBe(true);
  });

  it("refunds a received hold on cancel and leaves balances restored", async () => {
    const sandbox = node();
    const fiber = new SandboxEngine(sandbox);
    const preimage = `0x${"33".repeat(32)}`;
    const paymentHash = sha256OfHex(preimage);
    const opened = (await fiber.request("new_invoice", {
      amount: toHex(ckbToShannons(25n)),
      currency: "Fibt",
      payment_hash: paymentHash,
      hash_algorithm: "sha256",
    })) as { invoice_address: string };
    await fiber.request("send_payment", { invoice: opened.invoice_address });
    const locked = channels(await fiber.request("list_channels", {}));
    expect(locked.received).toBe(ckbToShannons(25n));
    expect(locked.remote).toBe(ckbToShannons(80_000n - 25n));
    const cancelled = (await fiber.request("cancel_invoice", { payment_hash: paymentHash })) as { status: string };
    expect(cancelled.status).toBe("Cancelled");
    const restored = channels(await fiber.request("list_channels", {}));
    expect(restored.received).toBe(0n);
    expect(restored.remote).toBe(ckbToShannons(80_000n));
    expect(restored.local).toBe(ckbToShannons(80_000n));
  });

  it("pays a keysend out of local balance", async () => {
    const fiber = engine();
    const info = (await fiber.request("node_info", null)) as { version: string; pubkey: string };
    expect(info.version).toBe("0.10.1");
    const listed = channels(await fiber.request("list_channels", {}));
    const payment = (await fiber.request("send_payment", {
      keysend: true,
      target_pubkey: listed.peer,
      amount: toHex(ckbToShannons(200n)),
      custom_records: { "0x1": `0x${"ab".repeat(32)}` },
    })) as { status: string; payment_preimage: string; payment_hash: string; fee: string };
    expect(payment.status).toBe("Success");
    expect(payment.fee).toBe("0x0");
    expect(sha256OfHex(payment.payment_preimage)).toBe(payment.payment_hash);
    const after = channels(await fiber.request("list_channels", {}));
    expect(after.local).toBe(ckbToShannons(80_000n - 200n));
    expect(after.remote).toBe(ckbToShannons(80_000n + 200n));
  });

  it("refuses a keysend the channel cannot fund", async () => {
    const sandbox = node();
    sandbox.state.channel.local = "1";
    const fiber = new SandboxEngine(sandbox);
    await expect(
      fiber.request("send_payment", {
        keysend: true,
        target_pubkey: sandbox.state.channel.peerPubkey,
        amount: toHex(ckbToShannons(1n)),
      }),
    ).rejects.toBeInstanceOf(FiberError);
    expect(sandbox.state.channel.local).toBe("1");
  });
});

describe("rpc url guard", () => {
  it("blocks private and local targets", async () => {
    await expect(assertPublicFiberRpcUrl("http://127.0.0.1:8227")).rejects.toThrow(/public/);
    await expect(assertPublicFiberRpcUrl("http://169.254.169.254/")).rejects.toThrow(/public/);
    await expect(assertPublicFiberRpcUrl("http://10.0.0.5/rpc")).rejects.toThrow(/public/);
    await expect(assertPublicFiberRpcUrl("http://192.168.1.9:8227")).rejects.toThrow(/public/);
    await expect(assertPublicFiberRpcUrl("http://localhost:8227")).rejects.toThrow(/public/);
    await expect(assertPublicFiberRpcUrl("http://[::1]/")).rejects.toThrow(/public/);
    await expect(assertPublicFiberRpcUrl("file:///etc/passwd")).rejects.toThrow();
    await expect(assertPublicFiberRpcUrl("http://user:pass@8.8.8.8")).rejects.toThrow(/credential/);
  });

  it("keeps visitor RPC settings off unless the operator opts in", () => {
    expect(rpcSettingsEnabled({})).toBe(false);
    expect(rpcSettingsEnabled({ RAINPEG_ALLOW_RPC_SETTINGS: "true" })).toBe(false);
    expect(rpcSettingsEnabled({ RAINPEG_ALLOW_RPC_SETTINGS: "1" })).toBe(true);
  });

  it("allows a public ip literal without DNS", async () => {
    const url = await assertPublicFiberRpcUrl("https://8.8.8.8/rpc");
    expect(url.hostname).toBe("8.8.8.8");
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
    expect(isPrivateOrReservedIp("172.16.0.1")).toBe(true);
  });
});

function channels(result: unknown) {
  const channel = (result as { channels: Array<Record<string, string>> }).channels[0];
  return {
    local: parseHexBigint(channel.local_balance, "local"),
    remote: parseHexBigint(channel.remote_balance, "remote"),
    received: parseHexBigint(channel.received_tlc_balance, "received"),
    peer: channel.pubkey,
  };
}

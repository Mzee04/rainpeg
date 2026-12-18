import { describe, expect, it } from "vitest";

import { liveCoversEnabled, newActionToken, redactRpc, tokensMatch } from "@/lib/cover-auth";

describe("cover control", () => {
  it("accepts only the cover key issued for that hold", () => {
    const token = newActionToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(tokensMatch(token, token)).toBe(true);
    const flipped = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    expect(tokensMatch(token, flipped)).toBe(false);
    expect(tokensMatch(token, "")).toBe(false);
    expect(tokensMatch(undefined, token)).toBe(false);
    expect(tokensMatch(token, token.toUpperCase())).toBe(false);
  });

  it("keeps live covers off unless the operator opts in", () => {
    expect(liveCoversEnabled({})).toBe(false);
    expect(liveCoversEnabled({ FIBER_RPC_URL: "https://fnn.example/rpc" })).toBe(false);
    expect(liveCoversEnabled({ RAINPEG_ALLOW_LIVE_COVERS: "true" })).toBe(false);
    expect(liveCoversEnabled({ RAINPEG_ALLOW_LIVE_COVERS: "1" })).toBe(true);
  });

  it("strips preimages from the public RPC transcript", () => {
    const redacted = redactRpc({
      method: "settle_invoice",
      params: { payment_hash: "0xabc", payment_preimage: "0xsecret" },
      result: { status: "Paid", invoice: { data: { payment_preimage: "0xsecret" } } },
    });
    expect(redacted.preimageRevealed).toBe(true);
    expect(JSON.stringify(redacted.value)).not.toContain("0xsecret");
    expect(JSON.stringify(redacted.value)).toContain("[redacted]");
    expect(JSON.stringify(redacted.value)).toContain("0xabc");
  });
});

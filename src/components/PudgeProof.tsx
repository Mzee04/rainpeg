import { PUDGE_CHANNEL_TX, PUDGE_FAUCET_TX, PUDGE_HOLD_HASH, PUDGE_PAYOUT_HASH } from "@/lib/pudge";

export function PudgeProof() {
  return (
    <section className="panel space-y-3 rounded-3xl p-5" data-testid="pudge-proof">
      <h2 className="font-serif text-2xl">Live CKB Pudge Testnet Proof (fnn v0.10.1)</h2>
      <p className="text-sm leading-relaxed text-mist">
        These are real CKB Pudge testnet transactions and a verified Fiber hold, separate from the Judge Sandbox on this page.
      </p>
      <ul className="space-y-2 text-sm">
        <li>
          <a className="text-rain underline-offset-2 hover:underline" href={PUDGE_FAUCET_TX}>
            Faucet funding
          </a>
          <span className="text-mist"> · 10,000 CKB each to the pool and rider nodes</span>
        </li>
        <li>
          <a className="text-rain underline-offset-2 hover:underline" href={PUDGE_CHANNEL_TX}>
            Fiber channel funding
          </a>
          <span className="text-mist"> · 5,000 CKB, ChannelReady</span>
        </li>
        <li className="break-all font-mono text-xs text-mist">
          Hold invoice {PUDGE_HOLD_HASH}
          <span className="font-sans text-sm"> · 20 CKB locked, then settled</span>
        </li>
        <li className="break-all font-mono text-xs text-mist">
          Keysend payout {PUDGE_PAYOUT_HASH}
          <span className="font-sans text-sm"> · 200 CKB storm rebate</span>
        </li>
      </ul>
    </section>
  );
}

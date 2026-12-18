import { PUDGE_CHANNEL_ID, PUDGE_CHANNEL_TX, PUDGE_FAUCET_TX, PUDGE_HOLD_HASH, PUDGE_PAYOUT_HASH } from "@/lib/pudge";

const link = "text-rain underline-offset-2 hover:underline";

export function PudgeProof() {
  return (
    <section className="panel space-y-3 rounded-3xl p-5" data-testid="pudge-proof">
      <h2 className="font-serif text-2xl">Live CKB Pudge Testnet Proof (fnn v0.10.1)</h2>
      <p className="text-sm leading-relaxed text-mist">
        Two live fnn v0.10.1 nodes, rainpeg-pool-testnet and rainpeg-rider-testnet, ran a 25 CKB hold into a 200 CKB
        keysend on CKB Pudge testnet. That is the same 25 CKB / 8× tier as this cover. Fiber payment hashes stay
        off-chain. Only the L1 funding transactions open in the explorer.
      </p>
      <ul className="space-y-2 text-sm">
        <li>
          <a className={link} href={PUDGE_FAUCET_TX} target="_blank" rel="noopener noreferrer">
            Faucet funding
          </a>
          <span className="text-mist"> · 10,000 CKB each to the pool and rider nodes</span>
        </li>
        <li>
          <a className={link} href={PUDGE_CHANNEL_TX} target="_blank" rel="noopener noreferrer">
            Fiber channel funding
          </a>
          <span className="text-mist"> · 5,000 CKB, ChannelReady</span>
        </li>
        <li className="break-all font-mono text-xs text-mist">
          Channel {PUDGE_CHANNEL_ID}
          <span className="font-sans text-sm"> · ChannelReady</span>
        </li>
        <li className="break-all font-mono text-xs text-mist">
          Hold invoice {PUDGE_HOLD_HASH}
          <span className="font-sans text-sm"> · 25 CKB (0x9502f900 shannons), Received then Paid</span>
        </li>
        <li className="break-all font-mono text-xs text-mist">
          Keysend payout {PUDGE_PAYOUT_HASH}
          <span className="font-sans text-sm"> · 200 CKB (0x4a817c800 shannons), Success, fee 0</span>
        </li>
        <li className="text-mist">
          Verified local balances: pool 4,220 → 4,245 → 4,045 CKB (−175 net). Rider 680 → 655 → 855 CKB (+175 net).
        </li>
      </ul>
    </section>
  );
}

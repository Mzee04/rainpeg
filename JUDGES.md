# Judging RainPeg

RainPeg is a parametric Rain Guarantee / micro-weather rebate pool for outdoor shifts. It is not regulated insurance. The default header reads **Judge Sandbox · Simulated Fiber RPC**. That sandbox is a real SHA-256 hold-invoice state machine. It is not a mocked button that skips Fiber.

## Where each criterion lives

| Criterion | Where to look |
| --- | --- |
| Functional completeness | Cover screen lock → live Open-Meteo check → storm payout → receipt. Dry refund via `cancel_invoice`. Verifier at `/verify`. Tests in `tests/fiber.test.ts`, `tests/cover.test.ts`, `tests/weather.test.ts`. |
| UX | `src/components/HomeScreen.tsx`, `src/app/globals.css`. Mobile-first. Three judge controls are labeled in full. The header names the Fiber mode. |
| Relevance to Fiber and CKB | `src/lib/fiber/sandbox.ts`, `src/lib/fiber/live.ts`, `README.md` section "How Fiber is used". Holds, shannons, `Fibt`, keysend, channel balances. |
| Technical soundness | SHA-256 preimage check in `src/lib/fiber/codec.ts`. Lifecycle tests. Live vs sandbox is not blurred: a failed probe stays on the sandbox label. `docs/e2e-run-trace.json` is a real Open-Meteo run. |
| User friendliness | One primary action: **Lock Fiber Hold Invoice**. Role, city, threshold, and stake are presets. The receipt is plain language plus the hashes. |
| Market viability | `README.md` section "Target market and GTM". Nigerian delivery riders and market stalls first, then the same outdoor job in other cities. Priced as a sponsor-funded rebate, not a policy. |
| Documentation | `README.md`, this file, `docs/e2e-run-trace.md`. |
| Practical usefulness | Live rainfall from Open-Meteo for Lagos, Abuja, Nairobi, Jakarta, London, São Paulo, or a custom pin. A rider can see mm/hr against the threshold they picked. The storm button exists so a sunny demo still shows settlement. |
| Roadmap | Below. |

## 60-second demo

0:00 Open the app. Read the header badge: Judge Sandbox · Simulated Fiber RPC.

0:08 Read the pitch. Choose **Delivery Rider Shift (4h)**, **Lagos**, **≥ 2.0 mm/hr**, **25 CKB**. The card shows about $0.20 held and a $1.60 rebate. That USD line is a display reference, not a price feed.

0:18 Tap **Lock Fiber Hold Invoice**. Open **Fiber Protocol Inspector**. You should see `node_info`, `new_invoice` with `payment_hash` and no preimage, `send_payment` moving the invoice to `Received`, `get_invoice`, and `list_channels` with the stake in `received_tlc_balance`.

0:32 Tap **Check Live Open-Meteo Rainfall**. The gauge shows the current mm/hr and the SHA-256 of the Open-Meteo body. Lagos is often dry in December, so this may not pay.

0:42 Tap **Judge Demo: Simulate Storm (6.4 mm/hr)**. The receipt shows the hold `payment_hash`, the revealed preimage, the payout (200 CKB), and the Fiber latency. The inspector shows `settle_invoice` then a keysend `send_payment`. The Open-Meteo timestamp stays on the receipt and is labeled as not the trigger.

0:52 Open **Verify**, paste the payment hash, and confirm the preimage match, invoice `Paid`, and oracle hash match.

If there is time, lock a second cover and tap **End Dry Shift (0.0 mm/hr)**. That path calls `cancel_invoice`, restores the channel, and does not reveal the preimage.

## Roadmap

- Sponsor tranches that fund the 8× schedule, with the demo seed replaced by a named pool balance.
- A second fnn so a live invoice can move `Open` → `Received` inside the demo, using the rider pubkey field that live mode already requires.
- Dispatch zones inside Lagos instead of one city pin.
- WhatsApp or USSD for riders who will not open a browser on a shift.
- `Fibb` on mainnet once the product leaves the hackathon testnet.
- A daily CKB settlement that anchors the day's oracle hashes on-chain. The instant path stays on Fiber.

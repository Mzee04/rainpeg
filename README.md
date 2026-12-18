# RainPeg

**Tagline:** Instant rain rebates over Nervos Fiber

**Track:** Show Me the Use Case: Fiber Network Product Hackathon

RainPeg lets outdoor delivery riders, market vendors, and event-goers lock a tiny Nervos Fiber hold before a shift and receive an instant automatic rebate in seconds whenever live rainfall crosses their threshold.

**5-second pitch:** "Lock a tiny Fiber hold before your outdoor shift. If rain hits above your threshold, RainPeg pays your rebate in seconds — no claims, no paperwork, no bank fees."

An experimental, sponsor-funded parametric weather rebate prototype (requires appropriate regulatory review before real-world deployment).

## Why this only works on Fiber

A $0.20 cover that pays $1.60 when rain crosses a line cannot survive bank fees, a mobile-money tariff, or an L1 transaction. The admin of a claim eats the payout before the rider sees it. Nervos Fiber is an off-chain payment channel network on CKB. A hold invoice can lock a few thousand shannons until a condition is known, and `send_payment` with `keysend: true` can push the rebate in well under two seconds, with a channel fee of zero on this demo.

RainPeg is not an insurer and it does not underwrite a policy. The pool publishes a parametric schedule: lock a micro-stake, and if the rainfall rate crosses the chosen threshold the pool pays a fixed multiple. No adjuster, no form, no bank.

## How Fiber is used

The server speaks JSON-RPC 2.0 to `fnn` v0.10.1. Params are a one-element array. Amounts are hex shannons (1 CKB = 100,000,000 shannons). Covers use testnet currency `Fibt`.

| Call | What RainPeg does with it |
| --- | --- |
| `node_info` | Confirms the node and labels the active mode. |
| `new_invoice` | Opens a **hold** invoice: `payment_hash` is set, `payment_preimage` is absent, `hash_algorithm` is `sha256`. Fiber's own default hash is `ckb_hash`; RainPeg sets SHA-256 so the receipt check is `sha256(preimage) == payment_hash`. `final_expiry_delta` is `9600000` ms, the v0.10.1 minimum. |
| `send_payment` | In Judge Sandbox this is the rider paying the invoice, which moves it from `Open` to `Received` and locks the stake in `received_tlc_balance`. The rebate itself is a second `send_payment` with `keysend: true`. |
| `get_invoice` | Reads `Open`, `Received`, `Paid`, or `Cancelled`. |
| `settle_invoice` | Reveals the preimage after the oracle says the threshold was crossed. Only a `Received` invoice settles. |
| `cancel_invoice` | Dry shift or pre-outcome cancel. A `Received` hold returns the locked shannons. The preimage stays unrevealed. |
| `list_channels` | Shows local, remote, and held balances after each state change. |

The rebate keysend carries the oracle hash in `custom_records` key `0x1` (a u16 id, which is what Fiber accepts).

## Two modes, labeled in the header

- **Judge Sandbox · Simulated Fiber RPC** is the default whenever `node_info` cannot reach a node. It is a server-side state machine of the methods above: real SHA-256, the real hold lifecycle (`Open` → `Received` → `Paid` / `Cancelled`), and channel balance updates. Invoice signatures are `null` because this process does not hold a node key. Sandbox pubkeys are stable stand-ins, not secp256k1 points you should fund. The sandbox `chain_hash` is not CKB Pudge genesis.
- **Live Fiber Testnet RPC** turns on only when the operator sets both `FIBER_RPC_URL` and `RAINPEG_ALLOW_LIVE_COVERS=1`, and `node_info` answers. Without that pair the header stays on the Judge Sandbox, even if a node URL is present. The Fiber address is that env var only. RainPeg does not store a visitor-supplied URL. A live hold stays `Open` until some other Fiber wallet pays the invoice. RainPeg will not pretend that payment happened, and it will not settle a live cover inside the sandbox. Judge demo storm and dry settlement return 403 while live mode is on.

On a live node the settle and the keysend are two RPC calls, not one transaction. RainPeg first settles the hold, saves the cover as `payout_pending` with the outgoing payment hash, and only then sends the keysend. The cover becomes `paid` only after `get_payment` reports `Success`. A failed or in-flight keysend stays `payout_pending` and can be reconciled without settling the hold again.

## Weather oracle

Modelled current rainfall comes from the keyless Open-Meteo forecast API. These are model readings, not rain-gauge readings:

`https://api.open-meteo.com/v1/forecast?latitude=…&longitude=…&current=rain,precipitation,weather_code&hourly=rain,precipitation`

`current.precipitation` is a backward sum over `current.interval` seconds (often 900). RainPeg converts that sum to mm/hr with `mm * 3600 / interval`. Hourly values are already preceding-hour sums. The oracle hash is SHA-256 of the exact response body. A judge demo hashes its own JSON and is labeled as a demo override, not as an Open-Meteo observation.

Presets: Lagos, Abuja, Nairobi, Jakarta, London, São Paulo, plus a custom lat/lon.

USD and NGN figures are a display reference so the 25 CKB tier reads as a $0.20 cover and a $1.60 rebate (1 CKB = $0.008, $1 = ₦1,550). They are not a price oracle. Fiber moves CKB.

## Run

```bash
npm install
npm test
npm run e2e
npm run dev
```

The dev server listens on `0.0.0.0:3000`. Production:

```bash
npm run build
npm start
```

`npm start` binds `0.0.0.0` and `$PORT` (default 3000).

Optional live node, unset by default:

```bash
# FIBER_RPC_URL=https://your-public-fnn.example:8227
```

Leave both unset and the published app stays on the Judge Sandbox with live Open-Meteo. `FIBER_RPC_URL` is optional. Live covers also need `RAINPEG_ALLOW_LIVE_COVERS=1`. The in-app URL field stays off. Each browser gets an HttpOnly `rainpeg_session` cookie. Covers and the inspector log stay on that session. The pool totals are the shared demo channel, and another visitor's custom pin label is not shown. Verify still opens a receipt from a payment hash, so a judge can share that link. The browser that locks a hold keeps a cover key for the rainfall controls.

## Live CKB Pudge Testnet Proof (fnn v0.10.1)

These are verified on-chain CKB Pudge testnet transactions, plus the Fiber payment hashes from that lifecycle. The hashes are off-chain Fiber identifiers, not L1 transaction ids.

- Faucet funding, 10,000 CKB each to the pool and rider nodes: https://pudge.explorer.nervos.org/transaction/0xc8587a3a63e5ee7cd913b5886daab97446e2bdaa2d0b5c4822121839f4fedd14
- 5,000 CKB Fiber channel funding (`ChannelReady`): https://pudge.explorer.nervos.org/transaction/0x8bfecc7113a6b2174fb7f8b198031e1fffb657206f087e925b1d5296912fb574
- Two live fnn v0.10.1 nodes, `rainpeg-pool-testnet` and `rainpeg-rider-testnet`, channel `0xba7a14b955cf148681145b772e32cf0843356265244f722e10088f8ab8c9f346` (`ChannelReady`).
- 25 CKB SHA-256 hold invoice (`0x9502f900` shannons, `Received` then `Paid`) `0xfcd251a0b87debe74eb3737536c572830d710c843f6764c2977e38cd466d89a7`, then a 200 CKB Fiber keysend (`0x4a817c800` shannons, `Success`, fee 0) `0x0171453ec4beb461818f76d7d3ac317b63498a97ba21f3598d50a4d25182f033`.
- Verified local balances: pool 4,220 → 4,245 → 4,045 CKB (−175 CKB net). Rider 680 → 655 → 855 CKB (+175 CKB net).

`docs/e2e-run-trace.json` and `docs/e2e-run-trace.md` are the output of `npm run e2e` against live Open-Meteo plus the Fiber engine.

Persistence is Postgres when the app is published (`cursor-app.json`). Locally, with `DATABASE_URL` unset, the same SQL runs on PGlite in `.pglite/`. The published filesystem does not keep SQLite.

## Target market and GTM

Primary users are outdoor workers whose hour disappears when rain starts.

- **Nigeria:** bike and keke riders on Lagos and Abuja delivery desks, and stall holders in open markets (Balogun, Computer Village, Wuse). A shift lead or dispatch WhatsApp group is the distribution channel. The cover is bought before the shift, not after the rider is already wet.
- **Same job, other cities:** Nairobi boda riders, Jakarta motorcycle couriers in monsoon season, São Paulo motoboys, London cycle couriers.
- **Events:** an organizer attaches a rain rebate to an outdoor ticket so a washed-out set returns a small automatic amount instead of a support email.

Go to market as a rebate pool a sponsor or desk can fund, not as a licensed insurance product. The published schedule (25 / 50 / 100 CKB held, 8× back if the threshold hits) is something a market association can explain in one sentence. The first design partner is a delivery desk that already knows which riders are outdoors for the next four hours.

## Layout

- `src/lib/fiber/` — sandbox state machine, live JSON-RPC client, URL guard
- `src/lib/cover.ts` — lock, observe, storm payout, dry refund, receipt verify
- `src/lib/weather.ts` — Open-Meteo client and threshold math
- `src/app/` — mobile-first Next.js UI and API routes
- `JUDGES.md` — criterion map and a 60-second demo
- `LAUNCH_THREAD.md` — draft posts, not published

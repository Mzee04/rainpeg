# RainPeg end-to-end run

Generated 2026-12-17T22:42:01.272Z by `npm run e2e`.

The script called the live Open-Meteo forecast API for Lagos, then ran the Fiber sandbox through create hold → live weather check → storm payout → receipt verify. A second cover shows the dry-shift refund.

## Live weather

- URL: https://api.open-meteo.com/v1/forecast?latitude=6.5244&longitude=3.3792&current=rain%2Cprecipitation%2Cweather_code&hourly=rain%2Cprecipitation&timezone=auto&forecast_days=1
- HTTP 200
- Observed: 2026-12-17T23:30
- Raw sum: 0 mm over 900s
- Rate: 0 mm/hr
- Threshold: 2 mm/hr
- Breached: false
- Oracle hash: `0x7467b71dfc35630d12deb99774b55155f89c1904de143c7a46327e03f4eda30f`

## Hold

- payment_hash: `0x18a97f40f53bbee9b4d73366b90e74f8810bd0b5925426808889ceadb12e61e9`
- invoice: `fibt1rz5h7s848wlwndxhxdntjrn5lzqsh594jf2zdqyg3882mvfwv85s8gakgw`
- status after lock: Received
- stake 25 CKB, rebate schedule 200 CKB
- RPC: node_info (0.31 ms), new_invoice (0.62 ms), send_payment (0.31 ms), get_invoice (0.07 ms), list_channels (0.11 ms)

## Storm payout

- Judge Demo: Simulate Storm (6.4 mm/hr)
- 6.4 mm/hr
- Fiber latency: 0.46 ms
- RPC: settle_invoice → send_payment → get_invoice → list_channels
- preimage: `0x86cd9b8ab223a6a2b38fded11b28b919411b3b0c53c729fc7b807c9f65b9aba6`
- SHA-256 match: true
- keysend: `0xf4a37fc1bcfe186c97a7d1b40837b757b4c87442ef3e83468d536799d2316c48`
- invoice: Paid
- Open-Meteo timestamp kept on the receipt: 2026-12-17T23:30

## Verification

- preimage match: true
- invoice: Paid
- oracle match: true
- live Open-Meteo hash match: true

## Dry shift

- payment_hash: `0x448f4581a3fca862a58f9b4d7a6cc10d43cc2b173bfe41edf107570ec28331e5`
- 0 mm/hr → refunded, invoice Cancelled
- preimage revealed: false

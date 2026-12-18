import { PAYOUT_MULTIPLE } from "@/lib/catalog";

/** Display reference chosen so 25 CKB reads as $0.20. Not a market price. */
export const CKB_USD = 0.008;
export const USD_NGN = 1550;

export const PRICE_NOTE =
  "Display reference only, so the 25 CKB tier reads as a $0.20 cover and a $1.60 rebate. 1 CKB = $0.008 and $1 = ₦1,550. Not a CKB or FX oracle.";

export function payoutCkb(stakeCkb: number): number {
  return stakeCkb * PAYOUT_MULTIPLE;
}

/** Integer cents. 1 CKB = $0.008 = 0.8¢, exact on our whole-CKB tiers. */
export function usdCentsFromCkb(ckb: number): number {
  return Math.round((ckb * 8) / 10);
}

export function ngnFromCkb(ckb: number): number {
  return Math.round((usdCentsFromCkb(ckb) * USD_NGN) / 100);
}

export function formatUsdFromCkb(ckb: number): string {
  const cents = usdCentsFromCkb(ckb);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = (abs % 100).toString().padStart(2, "0");
  return `${sign}$${whole}.${frac}`;
}

export function formatNgnFromCkb(ckb: number): string {
  return `₦${ngnFromCkb(ckb).toLocaleString("en-US")}`;
}

export function formatCkbAmount(ckb: number): string {
  return `${ckb.toLocaleString("en-US")} CKB`;
}

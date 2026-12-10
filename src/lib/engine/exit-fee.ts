/**
 * LP lever 4 (src/config/lp-levers.ts EXIT_FEE, off): the terms of selling cover back early. Pure.
 *
 * Selling back is a swap with the pool (src/lib/engine/cover-value.ts `sellBackGate`), so a fast buyer could buy
 * before a move and sell after it. With the lever on, cover cannot be sold back for MIN_HOLD_SECS after it was
 * bought, and a sale back pays a fee that starts at FEE_BPS of what the pool pays and falls in a straight line to
 * nothing FEE_DECAY_SECS after the purchase. The fee goes to the keeper's book, the LPs' side (src/lib/use-policy.ts
 * sends it in the same transaction as the sale). Honest 5- to 60-minute cover rarely needs to leave early.
 *
 * Only the app applies these terms: the pm-AMM program does not know them, so a holder who trades the pool directly
 * pays neither. That is the limit of any rule on a third-party pool.
 */
import { LP_LEVERS } from "../../config/lp-levers";

export type ExitFeeParams = { readonly [k in "MIN_HOLD_SECS" | "FEE_BPS" | "FEE_DECAY_SECS"]: number };

export interface ExitTerms {
  /** Seconds before a sale back is allowed; 0 once the hold is over. */
  holdLeftSecs: number;
  /** The fee now, basis points of what the pool pays (rounded down to a whole bp). */
  feeBps: number;
  /** The fee on `valueRaw`, raw 6-dp mUSDC (rounded down). */
  feeRaw: number;
  /** What the holder keeps: `valueRaw` less the fee. */
  netRaw: number;
}

/** The terms at `now` for cover bought at `boughtAt` (unix seconds) that the pool would buy back for `valueRaw`. */
export function exitTerms(a: { boughtAt: number; now: number; valueRaw: number }, p: ExitFeeParams = LP_LEVERS.EXIT_FEE): ExitTerms {
  const value = Number.isFinite(a.valueRaw) ? Math.max(0, Math.floor(a.valueRaw)) : 0;
  const held = Number.isFinite(a.boughtAt) && Number.isFinite(a.now) ? Math.max(0, a.now - a.boughtAt) : 0;
  const holdLeftSecs = Math.max(0, Math.ceil(p.MIN_HOLD_SECS - held));
  const left = p.FEE_DECAY_SECS > 0 ? Math.max(0, p.FEE_DECAY_SECS - held) : 0;
  const feeBps = p.FEE_DECAY_SECS > 0 ? Math.max(0, Math.floor((p.FEE_BPS * left) / p.FEE_DECAY_SECS + 1e-9)) : 0;
  const feeRaw = Math.floor((value * feeBps) / 10_000);
  return { holdLeftSecs, feeBps, feeRaw, netRaw: value - feeRaw };
}

/** The gate's words while the hold runs: `secsLeft` of a `holdSecs` hold. */
export const holdLine = (secsLeft: number, holdSecs: number = LP_LEVERS.EXIT_FEE.MIN_HOLD_SECS): string =>
  `Cover can be sold back ${Math.round(holdSecs / 60)} min after it was bought: ${Math.max(1, Math.ceil(secsLeft))} s to go. Your cover stays armed meanwhile.`;

/** 300 bps → "3", 275 → "2.75", 150 → "1.5". */
const pctOf = (bps: number): string => String(Number((bps / 100).toFixed(2)));

/** The line under the sell-back value while a fee applies. */
export function exitFeeLine(t: ExitTerms, decaySecs: number = LP_LEVERS.EXIT_FEE.FEE_DECAY_SECS): string | null {
  if (t.feeRaw <= 0) return null;
  return `An early sale back pays a ${pctOf(t.feeBps)}% fee ($${(t.feeRaw / 1_000_000).toFixed(2)}) to the pool's backers; it falls to zero ${Math.round(decaySecs / 60)} minutes after purchase.`;
}

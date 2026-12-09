/**
 * Finding 10: what a sell-back actually paid, and how a slow one is said. Pure, so every branch is tested.
 */

/**
 * The mUSDC a sale landed, raw 6dp: the wallet's balance after the swap less before it. The quote is only
 * the fallback, for a read that failed (null) or a wallet that also moved for another reason: the swap's
 * floor guarantees the fill is at least `minOutRaw`, so a difference outside [minOut, quote + a cent] is
 * not this sale's alone and the quote is kept.
 */
export function soldFor(a: { beforeRaw: number | null; afterRaw: number | null; quoteRaw: number; minOutRaw: number }): number {
  if (a.beforeRaw == null || a.afterRaw == null) return a.quoteRaw;
  const got = a.afterRaw - a.beforeRaw;
  if (!(got >= a.minOutRaw) || got > a.quoteRaw + 10_000) return a.quoteRaw;
  return got;
}

/** After this long a sale that has not landed says so (seconds). */
export const SLOW_SELL_SECS = 8;

/** "Still sending… devnet is slow (12 s). Your cover stays yours until this lands." or null before SLOW_SELL_SECS. */
export function slowSellLine(elapsedSecs: number): string | null {
  if (!(elapsedSecs >= SLOW_SELL_SECS)) return null;
  return `Still sending… devnet is slow (${Math.floor(elapsedSecs)} s). Your cover stays yours until this lands.`;
}

/** "You sold this cover back for $18.23. It no longer pays out." (no figure on a receipt without one). */
export function soldBackLine(proceedsUsd: number | null | undefined): string {
  return proceedsUsd != null && Number.isFinite(proceedsUsd)
    ? `You sold this cover back for $${proceedsUsd.toFixed(2)}. It no longer pays out.`
    : "You sold this cover back to the pool. It no longer pays out.";
}

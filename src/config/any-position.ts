/**
 * "Any position" mode (docs/ANY_POSITION.md, Dec 8 2026). A trader on any perp venue, one Liqback cannot
 * read (a venue with no adapter yet, or a centralised exchange), types in their position: the asset, the
 * side and their venue's liquidation price. The cover is the same YES share in the same Phoenix pools as
 * every other cover. It pays when the reference price below touches the pool's trigger, whatever the
 * trader's own venue does. Nothing about the position is checked: no venue is read, and no margin.
 *
 * `ENABLED` turns on, together:
 *   - the "Any position" entry beside the other position sources, and its form;
 *   - the server signing a quote for a typed-in position (/api/cover/quote, `declared: true`), held to
 *     `MAX_PAYOUT_USDC`, in place of the Phoenix margin check it cannot run;
 *   - the keeper selling on such a quote, with the typed liquidation price, in place of its own Phoenix read.
 * Off: none of that shows, the server refuses `declared` asks, and the keeper refuses their quotes.
 *
 * Off until the owner turns it on, and not before the lawyer review in docs/ANY_POSITION.md §5: with no
 * position check, this is a price-touch payout anyone can buy.
 */
export const ANY_POSITION = Object.freeze({
  /** The whole mode. Off: nothing about it shows, and both the server and the keeper refuse it. */
  ENABLED: false,
  /**
   * The most one typed-in cover may pay, mUSDC. Below the $500 per-cover cap (RISK.MAX_PAYOUT_PER_COVER_USDC)
   * because no margin stands behind the figure: the trader's word is all there is. The owner's call
   * (docs/ANY_POSITION.md §6); the per-wallet sale caps (keeper/sales.ts) apply on top, as to every sale.
   */
  MAX_PAYOUT_USDC: 100,
});

/**
 * The price a typed-in cover settles on, named in full wherever the cover is offered. It is the price every
 * live pool already resolves on (src/lib/engine/barrier.ts checkTouch): the Phoenix mark at or through the
 * trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth there within 0.3% of each other, held over
 * two samples at least 2 s apart. Whether Pyth alone would be the better reference for covers on other venues
 * is an open decision (docs/ANY_POSITION.md §3).
 */
export const ANY_POSITION_REFERENCE = Object.freeze({
  /** In a sentence: "Pays if the Phoenix mark price touches …". */
  name: "the Phoenix mark price",
  /** The fine print under it. */
  rule: "Recorded by the keeper from Phoenix: the mark at or through the trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth there together, held for two readings at least 2 s apart.",
});

/**
 * Measured gaps between the reference price and other venues' prices, for the "how far apart" line before
 * purchase. Each entry must name the file or script it was measured from. Empty: nothing has been measured
 * yet (docs/ANY_POSITION.md §4 says how), so the page shows no figure.
 */
export interface MeasuredGap {
  /** The venue compared, as the page names it. */
  venue: string;
  symbol: "SOL" | "BTC" | "ETH";
  /** The typical (median) absolute gap, % of the reference price. */
  medianPct: number;
  /** A high gap seen often enough to plan for (the 99th percentile), %. */
  p99Pct: number;
  /** Where the figure comes from: a data file in this repository, or the script that measured it. */
  source: string;
  /** When the samples were taken, in words. */
  period: string;
}

export const MEASURED_GAPS: readonly MeasuredGap[] = Object.freeze([]);

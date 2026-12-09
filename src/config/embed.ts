/**
 * The embeddable cover card (/embed) and the cover link (/?wallet=…).
 *
 * The card's price is an estimate: what a new cover pool at the position's liquidation strike would
 * open at, priced as the keeper prices it (src/lib/embed/card.ts `estimateOpeningBps`), plus the pool's 2% fee. A live pool can be
 * cheaper or dearer, and size moves the price; the card says so ("estimate; final quote on Liqback").
 */
export const EMBED = {
  /** The cover window the estimate is for. */
  windowSecs: 3600,
  windowLabel: "1h window",
  /** Cover size: 100% of what a liquidation takes, the app's default. */
  coverPct: 100,
  /** The keeper's per-policy payout cap (COVER_MAX_PAYOUT_USDC, default 500). */
  maxPayoutUsdc: 500,
  /** pm-AMM fee on the USDC leg (FEE_BPS in the Predict kit). */
  feeRate: 0.02,
  /** Each wallet's Phoenix read is kept this long, and the CDN may keep the card as long. */
  cacheSecs: 30,
  /** Card loads a minute per visitor that reach the server (the CDN answers the rest). */
  perIpPerMinute: 30,
  /**
   * Public reads that reach Phoenix, a minute, every visitor together (/embed and /api/portfolio), per server
   * instance: a caller rotating addresses cannot spend the site's shared Phoenix quota (two to three requests
   * a second in all, also used by cover quotes and the keeper). A read Phoenix is not asked for (cached) is free.
   */
  allPerMinute: 40,
  /** The card's target size, CSS px. */
  width: 360,
  height: 220,
} as const;

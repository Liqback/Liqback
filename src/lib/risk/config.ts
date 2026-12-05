/**
 * The numbers behind the sale rules of DEV_POLISH_ROUND P0-3 (SOLVENCY_ANTIGAMING_SPEC §2), in one
 * place. Block C's halt zone and crisis numbers stay in keeper/halt.ts, Block E's caps in
 * keeper/limits.ts and keeper/profile.ts; this file holds only what P0-3 adds. No env overrides:
 * a new env var needs Nathan's approval.
 */
export const RISK = Object.freeze({
  // ---- cover sizing (R-GAME-1/2/3) -------------------------------------------------------------
  /** A cover pays at most this share of the verified Phoenix margin. */
  ALPHA_MAX: 1.0,
  /** Absolute cap per cover, USDC (the keeper's COVER_MAX_PAYOUT_USDC default). */
  MAX_PAYOUT_PER_COVER_USDC: 500,
  /** Positions with less collateral than this are dust: no cover. */
  MIN_COLLATERAL_USD: 10,
  /** The position's own liquidation price must be at least this far from mark (%) to buy cover. */
  MIN_POS_DIST_TO_LIQ_PCT: 1.0,

  // ---- sales window and data freshness (R-HALT-3, R-DATA-1) ------------------------------------
  /** No sale in the last this-many seconds before a pool's end. */
  LAST_SALE_SECS: 60,
  /** A price older than this (seconds) sells nothing. */
  STALE_SALES_SECS: 10,
  /** A price older than this (seconds) puts the asset in CRISIS. */
  STALE_CRISIS_SECS: 30,

  // ---- volatility regimes (R-VOL-1) --------------------------------------------------------------
  /** Realized σ over this multiple of the asset's base σ is ELEVATED... */
  ELEVATED_X: 1.5,
  /** ...and over this multiple, CRISIS. */
  CRISIS_X: 2.5,
  /** A volatility CRISIS ends only after this long below the ELEVATED line. */
  VOL_CALM_SECS: 300,

  // ---- signed quotes (R-API-3) --------------------------------------------------------------------
  /** A signed quote is good for this many seconds. */
  QUOTE_TTL_SECS: 20,
  /** A buy may land this much over the quoted payout (liquidity decays between quote and landing). */
  QUOTE_OVERFILL: 0.01,
});

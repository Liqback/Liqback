/**
 * The numbers behind the sale rules of DEV_POLISH_ROUND P0-3 (SOLVENCY_ANTIGAMING_SPEC §2) and the
 * REGIME_BACKTEST §5 risk update, in one place. Block C's halt-zone and crisis code stays in
 * keeper/halt.ts and reads its numbers from here; Block E's caps stay in keeper/limits.ts and
 * keeper/profile.ts. No env overrides: a new env var needs the owner's approval.
 *
 * REGIME_BACKTEST §5 applies to live pools only: `:D` demo pools stay exempt (SOLVENCY spec §2).
 */
export const RISK = Object.freeze({
  // ---- pricing (REGIME_BACKTEST §5 items 1, 5 and 7) ----------------------------------------------
  /** A live pool's seed price is this multiple of the touch probability at σ_eff (R-PRICE-1/2). */
  PRICE_MULT: 1.3,
  /** Seed price bounds, basis points (the 3% floor so LPs never underprice tail risk). */
  SEED_BPS_MIN: 300,
  SEED_BPS_MAX: 9500,
  /**
   * The buy page refuses a live pool priced under this share of PRICE_MULT × p_model (R-PRICE-1, kept
   * at 0.85 by §5 item 7). 0.85 × 1.3 = 1.105 × p_model, above the 1.0 × p_model floor it replaces.
   */
  MODEL_FLOOR_FRAC: 0.85,
  /**
   * A sandbox (`:D`) pool's seed price is this multiple of the touch probability at σ_eff, so it opens
   * 5% over its own model floor (1.0 × that probability). Until Dec 7, 2026 it was 1: a fresh sandbox
   * pool sat on its floor, and a move of 0.04 cents toward the trigger between the seed and the buy
   * had its buyer refused. Live pools are not touched by this: PRICE_MULT and MODEL_FLOOR_FRAC above.
   */
  SANDBOX_SEED_MULT: 1.05,
  /** Busy-side pricing (§5 item 5): the multiplier is at most this... */
  BUSY_MAX_MULT: 3,
  /** ...and grows by this much per unit of side imbalance... */
  BUSY_IMBALANCE_WEIGHT: 1.0,
  /** ...and by this much per 1% the price moved toward that side's trigger in the last hour. */
  BUSY_MOVE_WEIGHT_PER_PCT: 0.5,
  /** The window the move toward a side's trigger is measured over (seconds). */
  BUSY_MOVE_WINDOW_SECS: 3600,

  // ---- halt zone and strikes (§5 item 2) --------------------------------------------------------
  /** No sale and the keeper pulls its liquidity within this % of the strike (R-HALT-1, R-GUARD-2). Never less. */
  HALT_ZONE_PCT: 1.0,
  /** A live 5m Fast pool's strike sits at least this % from the live price. The ±0.25% 5m pool is demo-grade only. */
  LIVE_5M_MIN_STRIKE_PCT: 1.5,

  // ---- 24h exposure (§5 item 4) ------------------------------------------------------------------
  /** Seed in unresolved live 24h pools, plus a new one, stays within this share of the keeper's capital. */
  MAX_24H_SEED_FRAC: 0.25,

  // ---- seed caps (§5 item 6) -----------------------------------------------------------------------
  /**
   * Seed in open pools, plus a new live pool's, stays within this share of capital (was 0.80). The
   * keeper takes the tighter of this, keeper/limits.ts GLOBAL_SEED_CAP_FRAC and the profile's
   * GLOBAL_DEPLOYED_PCT (keeper/limits.ts `seedCapFracs`); demo pools keep the other two.
   */
  GLOBAL_SEED_CAP_FRAC: 0.6,
  /**
   * ...and on one side (every DN pool, or every UP pool) this share (was 0.50, and off on the devnet
   * profile). When the configured seed is over this share of capital, a live pool's seed and the max
   * payout per cover shrink by the same factor (keeper/limits.ts `capShrink`).
   */
  SIDE_SEED_CAP_FRAC: 0.4,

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

  // ---- volatility regimes and CRISIS (R-VOL-1; §5 item 3) ---------------------------------------
  /** Realized σ over this multiple of the asset's base σ is ELEVATED (no live 24h sales, §5 item 4)... */
  ELEVATED_X: 1.5,
  /** ...and over this multiple, CRISIS (§5 item 3: 2.0, was 2.5). */
  CRISIS_X: 2.0,
  /** Any feed ranging this much (%, high to low) within 5 minutes puts the asset in CRISIS (was 2.5)... */
  CRISIS_MOVE_5M_PCT: 1.5,
  /** ...or this much within 60 minutes. */
  CRISIS_MOVE_60M_PCT: 4.0,
  /** The hysteresis: a CRISIS trigger has to stay clear this long... */
  VOL_CALM_SECS: 300,
  /** ...and then this many more minutes pass before cover is sold again (§5 item 3). Not for a stale price. */
  CRISIS_COOLDOWN_MIN: 15,

  // ---- signed quotes (R-API-3) --------------------------------------------------------------------
  /** A signed quote is good for this many seconds. */
  QUOTE_TTL_SECS: 20,
  /** A buy may land this much over the quoted payout (liquidity decays between quote and landing). */
  QUOTE_OVERFILL: 0.01,
});

/**
 * How long a market-move CRISIS (volatility, the 5- or 60-minute move) stays on after its trigger
 * last fired or went quiet: the 5-minute hysteresis plus the 15-minute cooldown (REGIME_BACKTEST §5
 * item 3). A stale-price CRISIS is not a market move: it ends when the price is fresh again.
 */
export const CRISIS_CLEAR_SECS = RISK.VOL_CALM_SECS + RISK.CRISIS_COOLDOWN_MIN * 60;

/**
 * About how long realized σ takes to be measured from an empty price log, as after a keeper restart:
 * keeper/halt.ts `realizedSigma` wants 30 steps of at least 10 s and 5 one-minute returns (6 closes), so
 * about 6 minutes of prices (tests/vol-restart.test.ts measures it). Until then the regime is "not
 * measured" and no live cover is sold (src/lib/risk/regime.ts `unmeasuredRefusal`); the sandbox runs.
 */
export const VOL_WARMUP_SECS = 360;

/**
 * Risk modes (PAUSE_REDUCTION_SPEC §4.2, design P3e; flag RISK_MODES_V2, keeper/halt.ts `riskModesOn`).
 * The single CRISIS line becomes four modes per asset:
 *
 *   NORMAL    everything sells; the 1% halt zone
 *   ELEVATED  σ over ELEVATED_X (1.5) × base, as today: no live 24h cover, and a 1.5% halt/pull zone
 *   SURGE     a 1.5% / 5-minute range, a FRESH 4% / 60-minute range, or σ over 2.0 × base: cover still
 *             sells, but only 1-hour windows, strikes at least 4% away, ×1.15 price, one-third size, and
 *             a 2.5% halt/pull zone. Ends after 10 minutes with no SURGE trigger.
 *   HARD      a 2.5% / 5-minute range, a FRESH 7% / 60-minute range, σ over 3.0 × base, or a stale feed:
 *             nothing sells and every pool is pulled (today's CRISIS). Ends after 15 calm minutes.
 *
 * A 60-minute range is FRESH while its high or its low was set inside the last FRESH_60M_SECS: the move
 * is still going. That stops a finished 4% hour from pausing cover for another hour.
 *
 * The 24-hour crash guard: while the asset's rolling 24-hour high-to-low range is ≥ CRASH_GUARD_24H_PCT,
 * HARD falls back to today's strict triggers (RISK.CRISIS_MOVE_5M_PCT, RISK.CRISIS_MOVE_60M_PCT without
 * freshness, RISK.CRISIS_X) and today's 20-minute clear (CRISIS_CLEAR_SECS), so a genuine crash day
 * stays shut as it is today.
 *
 * Measured on Binance 1-minute history, last 12 months (spec §4.3): hard pause SOL 4.27% → 2.07%,
 * BTC 5.25% → 0.92%, ETH 7.03% → 1.93%, with 0 underfunded pools and 0 losses beyond seed in the LP grid
 * (scripts/pause-backtest.ts re-runs it through this code). Pull on touch, the 1% halt-zone floor, the
 * last-minute freeze, the minimum price, the stale-feed CRISIS and the kill switch are unchanged.
 */
export const RISK_MODES = Object.freeze({
  /** SURGE: a high-to-low range of this % within 5 minutes... */
  SURGE_5M_PCT: 1.5,
  /** ...or a fresh range of this % within 60 minutes... */
  SURGE_60M_PCT: 4,
  /** ...or 15-minute realized σ over this multiple of base σ. */
  SURGE_VOL_X: 2.0,
  /** HARD: a range of this % within 5 minutes... */
  HARD_5M_PCT: 2.5,
  /** ...or a fresh range of this % within 60 minutes... */
  HARD_60M_PCT: 7,
  /** ...or σ over this multiple of base σ (or a stale feed, RISK.STALE_CRISIS_SECS). */
  HARD_VOL_X: 3.0,
  /** A 60-minute range counts while its high or low was set within this many seconds. */
  FRESH_60M_SECS: 300,
  /** The crash guard: a 24-hour high-to-low range of this % brings back today's strict HARD triggers. */
  CRASH_GUARD_24H_PCT: 10,
  /** The crash guard's window, seconds (24 hours of 1-minute bars, keeper/halt.ts `DayRing`). */
  CRASH_GUARD_WINDOW_SECS: 86_400,
  /** HARD drops to SURGE after this many minutes with no HARD trigger (CRISIS_CLEAR_SECS under the crash guard). */
  HARD_CLEAR_MIN: 15,
  /** SURGE drops to NORMAL or ELEVATED after this many minutes with no SURGE trigger. */
  SURGE_CLEAR_MIN: 10,
  /** The halt/pull zone of a live pool while ELEVATED, % of the strike (RISK.HALT_ZONE_PCT otherwise; never less). */
  ELEVATED_HALT_PCT: 1.5,
  /** ...and while SURGE. */
  SURGE_HALT_PCT: 2.5,
  /** SURGE: a strike sits at least this % from the live price (and at least twice the window's normal minimum). */
  SURGE_MIN_STRIKE_PCT: 4,
  /** SURGE: the seed price and the buy page's model floor carry this multiple on top of σ_eff, busy-side and PRICE_MULT. */
  SURGE_PRICE_MULT: 1.15,
  /** SURGE: the max payout per cover is this share of the usual cap. */
  SURGE_SIZE_FRAC: 0.33,
  /** SURGE: the only windows sold (the spec's "60m": the 1-hour preset). */
  SURGE_PRODUCTS: Object.freeze(["1h"] as const),
  /** Standing pools stay closed this long after a HARD pull (STANDING_CRISIS_HOLD_SECS, 2 h, with the flag off). */
  STANDING_HARD_HOLD_SECS: 2700,
  /** §4.3's target to hold the keeper to: over 30 calm-ish days, HARD and SURGE each at most 3% of the minutes per asset. */
  TARGET_HARD_PCT: 3,
  TARGET_SURGE_PCT: 3,
});

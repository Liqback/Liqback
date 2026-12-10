/**
 * LP yield levers, the "do now on devnet" row of the LP yield levers report (Dec 10, 2026). Each lever has its
 * own switch and every switch is OFF: with all of them off the site, the keeper and every price are exactly as
 * they were. They stay off through judging (Dec 15); only the owner turns one on. No env var turns them on.
 *
 * The backtest behind the numbers below: docs/yield/lp-levers-backtest.md (scripts/lp-levers-backtest.cjs).
 *
 *   LEAD_FLOOR     a higher minimum price near the trigger: the model floor plus what a one-minute head start is
 *                  worth, and a short surcharge on the side a fast move went toward (src/lib/risk/lead-floor.ts).
 *                  The buy page refuses a pool under it and the keeper pulls its liquidity from one (keeper/pull.ts).
 *   CEX_LEAD       the keeper watches Binance spot (public market data, no key) and pulls a pool, and halts its
 *                  sales, when that price reaches the halt zone or runs toward the trigger ahead of Phoenix
 *                  (src/lib/risk/cex-lead.ts, keeper/cex-lead.ts). It can only pull or halt, never loosen.
 *   FEWER_POOLS    fewer standing pools, and wider join rules so a request joins an open pool more often
 *                  (keeper/standing.ts, src/lib/engine/strikes.ts). Rent per pool cannot be reclaimed today.
 *   EXIT_FEE       a fee on selling cover back early, paid to the keeper's book (the LPs), and a short minimum
 *                  hold before cover can be sold back at all (src/lib/engine/exit-fee.ts).
 *   CORRELATED_CAPS  caps on the cover outstanding on one asset and side, and on one side across every asset,
 *                  as a share of Boost (src/lib/risk/correlated-caps.ts), checked when a live sale is admitted.
 */
export const LP_LEVERS = Object.freeze({
  LEAD_FLOOR: Object.freeze({
    ENABLED: false,
    /** The head start being priced: the oracle lag a fast buyer may trade on (seconds). */
    LEAD_SECS: 60,
    /** k in floor + k × |Δ| × S × σ × √lead: 1 prices one standard deviation of a `LEAD_SECS` move. */
    K: 1,
    /** The most the head-start term adds to the floor, in price units (0.05 = 5 cents per $1 of payout). */
    MAX_ADD: 0.05,
    /** A one-minute move toward a side's trigger of at least this % sets off that side's surcharge... */
    FAST_MOVE_PCT: 0.5,
    /** ...which multiplies that side's floor by 1 + this at first... */
    SURCHARGE: 0.15,
    /** ...and fades to nothing over this many seconds. */
    SURCHARGE_SECS: 300,
    /** The keeper reads its open live pools' prices for the floor pull at most this often (seconds). */
    CHECK_SECS: 10,
  }),
  CEX_LEAD: Object.freeze({
    ENABLED: false,
    /** Binance spot is polled this often (milliseconds). */
    POLL_MS: 2_000,
    /** A Binance price older than this decides nothing (milliseconds). */
    MAX_AGE_MS: 6_000,
    /** The window a lead move is measured over (seconds). */
    WINDOW_SECS: 60,
    /** Binance moving toward a trigger this many % more than Phoenix's oracle over WINDOW_SECS pulls the pool. */
    LEAD_MOVE_PCT: 0.3,
    /** Binance and Phoenix normally differ by a basis or two; more than this % apart is taken as a bad read. */
    MAX_BASIS_PCT: 2,
  }),
  FEWER_POOLS: Object.freeze({
    ENABLED: false,
    /** Standing slots kept (a prefix of keeper/standing.ts STANDING_SLOTS: SOL long and short first). 6 today. */
    STANDING_SLOTS: 2,
    /** A price-move request joins an open pool whose move is within this share of its own (0.15 today). */
    MOVE_JOIN_TOLERANCE: 0.3,
    /**
     * A live request joins an open pool with at least this share of its window left (0.5 today). Lower joins more
     * often, but a buyer then gets less time than the window asked for (the page shows the pool's own end).
     */
    MIN_REMAINING_FRACTION: 0.4,
    /** A live liquidation request joins a pool whose strike is up to this far past the 0.5% buffer (0.015 today). */
    MAX_STRIKE_GAP: 0.025,
  }),
  EXIT_FEE: Object.freeze({
    ENABLED: false,
    /** Cover cannot be sold back for this long after it was bought (seconds). */
    MIN_HOLD_SECS: 120,
    /** The fee on a sell-back, basis points of what the pool pays out, at the start of the window... */
    FEE_BPS: 300,
    /** ...falling in a straight line to this by the end of FEE_DECAY_SECS after the purchase... */
    FEE_MIN_BPS: 50,
    FEE_DECAY_SECS: 900,
  }),
  CORRELATED_CAPS: Object.freeze({
    ENABLED: false,
    /** Cover outstanding on one asset and side stays within this share of Boost... */
    ASSET_SIDE_FRAC_OF_BOOST: 0.5,
    /** ...and on one side across every asset, within this share. */
    SIDE_ALL_ASSETS_FRAC_OF_BOOST: 0.9,
    /** Boost as a share of the book when the house book cannot be read (YIELD_SPEC §0: one third). */
    BOOST_SHARE_FALLBACK: 1 / 3,
  }),
});

/**
 * Proof of Solvency + Crash Test (F4, `/safety`): the numbers in one place.
 */

/** GET /api/safety is computed at most this often (shared by every caller). */
export const SAFETY_CACHE_SECS = 15;

/** Crash-test shocks, in % over SHOCK_SECS. Negative = price drop (long cover pays), positive = pump (short cover pays). */
export const SHOCKS = [-10, -20, -30, 10, 20, 30] as const;
export type Shock = (typeof SHOCKS)[number];
export const SHOCK_SECS = 3600;

/** The crash-test label the page must always show next to its results. */
export const CRASH_LABEL = "SIMULATION ON LIVE POOL STATE";

/** Pages through the keeper's open pools in one batched RPC read each. */
export const SAFETY_MAX_POOLS = 60;
/** Pools with LPs besides the keeper whose deposits are read one by one (each is one more RPC call). */
export const SAFETY_MAX_LP_SCANS = 8;

/**
 * The backing rule the badge checks, and where it was confirmed. The ledger shows FULLY BACKED only
 * while `confirmed` is true; flip it to false and every pool reads UNKNOWN.
 *
 * Probe V1 (SOLVENCY_ANTIGAMING_SPEC §5.2), 2026-12-05, `scripts/probe-v1.ts` (read-only): the pool's
 * reserves are not minted tokens, so every YES token that exists (the mint's supply) is held outside
 * the pool. On every pool that settled YES the vault still held exactly the minted YES (plus at most
 * 3 raw units) after the LP took its share, and on open pools the vault covers both supplies
 * (REAL_MONEY_TEST_PLAN invariant I2).
 * Recorded in docs/BUILD_LOG.md.
 */
export const BACKING_RULE = {
  confirmed: true,
  checkedOn: "2026-12-05",
  text: "A pool is backed when the mUSDC in its own vault covers every token held outside it, whichever way it settles: each winning token pays 1 mUSDC from that vault.",
} as const;

/**
 * Rounding dust. pm-AMM's withdraw_liquidity math can leave an LP a few micro-tokens of one side that
 * the vault never held: AetV, the e2e LP, withdrew 49.999999 YES with 49.999878 NO, redeemed the pairs
 * and kept 121 µYES, so that pool's vault is 0.000119 mUSDC short of its YES supply (traced by Block C,
 * commit 0af3c8b on `pull-dust`). A pool short by less than DUST_MAX_RAW (raw 6-dp units: 10_000 =
 * 0.01 mUSDC) reads "backed · rounding dust" with its exact gap printed; 0.01 or more is UNDERFUNDED.
 */
export const DUST_MAX_RAW = 10_000;
export const DUST_CAUSE = "pm-AMM's withdraw rounding left an LP a few micro-tokens the vault never held.";

/**
 * Have REGIME_BACKTEST.md §5's hardened risk rules shipped in the keeper? §6's pool-result,
 * drawdown and FTX-pause numbers were measured with those rules, so `/safety` shows them only
 * once they are live (the owner's standing rule). They are, as of 2026-12-05 (live pools; demo pools
 * are exempt): PRICE_MULT 1.3 and the 0.85 × 1.3 floor (item 1), the flat 1% halt zone and 1.5% live
 * 5m strikes (2), CRISIS at 2.0x σ, 1.5%/5 min and 4%/60 min with 20 calm minutes and a pull (3),
 * the 24 h seed limit and no 24 h sales in ELEVATED (4), busy-side pricing (5), and the 60% global
 * and 40% per-side seed caps with the seed and max payout shrunk in proportion (6). While false,
 * the backtest card kept only the rule-independent fact (no pool ever owed more than its own
 * vault) and the caveat.
 */
export const REGIME_RULES_SHIPPED = true;

/** REGIME_BACKTEST.md §6, and only those numbers (the rules-dependent ones show only when REGIME_RULES_SHIPPED). */
export const BACKTEST = {
  regimes: 9,
  runs: 42_048,
  worstPoolResultPct: -6.3,
  worstDrawdownPct: 11,
  ftxPausedPct: 76,
  note: "Backtest, not a promise. Demand was assumed.",
} as const;

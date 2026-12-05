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
 * Recorded in PROGRESS.md.
 */
export const BACKING_RULE = {
  confirmed: true,
  checkedOn: "2026-12-05",
  text: "A pool is backed when the mUSDC in its own vault covers every token held outside it, whichever way it settles: each winning token pays 1 mUSDC from that vault.",
} as const;

/** REGIME_BACKTEST.md §6, and only those numbers. */
export const BACKTEST = {
  regimes: 9,
  runs: 42_048,
  worstPoolResultPct: -6.3,
  worstDrawdownPct: 11,
  ftxPausedPct: 76,
  note: "Backtest, not a promise. Demand was assumed.",
} as const;

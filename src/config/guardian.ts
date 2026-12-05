/**
 * F5 Guardian: automatic cover for a watched Phoenix wallet (DIFFERENTIATORS.md §4 F5).
 * Every number Guardian obeys, in one place. It runs in the browser, with the burner's devnet
 * test funds, and only while the tab stays open.
 */
import type { CoverPct, DurationPreset } from "@/lib/types";

/** Most premium (mUSDC) Guardian may spend in a rolling 24 hours, per wallet. */
export const GUARDIAN_MAX_PREMIUM_USD_DAY = 25;

export const GUARDIAN = Object.freeze({
  /** How often the watched positions are read (paused while the tab is hidden). */
  POLL_MS: 15_000,
  /** The cover Guardian buys: a 1-hour window on 80% of the position's margin, at its liquidation line. */
  DURATION: "1h" as DurationPreset,
  COVER_PCT: 80 as CoverPct,
  /** An uncovered position this close to its liquidation price (fraction of mark) is armed. */
  RISKY_LIQ_DISTANCE: 0.05,
  MAX_PER_HOUR: 3,
  MAX_PER_DAY: 5,
  MAX_PREMIUM_USD_DAY: GUARDIAN_MAX_PREMIUM_USD_DAY,
  /** Holds (buys nothing) while the wallet has less than this. */
  MIN_BALANCE_USD: 5,
  /** A later cover for the same position never costs more than this multiple of its first (auto-renew's rule). */
  MAX_PREMIUM_MULTIPLE: 1.5,
  /** "Cover all N positions" covers at most this many, one after another. */
  COVER_ALL_MAX: 3,
  /** A position Guardian could not cover is not tried again for this long. */
  SKIP_RETRY_MS: 5 * 60_000,
  /** Turning Guardian on lasts this long at most; it says so. */
  ENABLED_FOR_MS: 24 * 60 * 60_000,
  /** Two tabs: only the tab holding this lease buys. It renews every LOCK_RENEW_MS. */
  LOCK_LEASE_MS: 20_000,
  LOCK_RENEW_MS: 5_000,
  /** Demo tool: at most this many simulated positions at once. */
  MAX_SIMS: 3,
  /** Log entries kept. */
  LOG_MAX: 40,
});

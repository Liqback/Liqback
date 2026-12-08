/**
 * Liqback Replay: every number the "what Liqback would have paid" model uses, in
 * one place. The pricing itself is the keeper's (`touchProbability` and its
 * seed clamp in lib/engine/barrier.ts); this file only holds the inputs.
 */
import { SEED_BPS_MAX, SEED_BPS_MIN } from "../lib/engine/barrier";
import type { Sym } from "../lib/types";

export interface ReplayConfig {
  /** Strike sits this far before the liquidation fill: below it for a short, above it for a long (CLAUDE_SPEC §3.2). */
  strikeBuffer: number;
  /** Premium multiple over the fair touch probability. */
  priceMult: number;
  /** Price per $1 of payout never goes below this (the keeper's seed floor). */
  priceFloor: number;
  /** ... or above this (the keeper's seed cap). */
  priceCap: number;
  /** One cover never pays more than this, the keeper's COVER_MAX_PAYOUT_USDC default. */
  maxPayoutUsdc: number;
  /** Annualised volatility per asset. Same defaults the keeper seeds pools with. */
  sigma: Record<Sym, number>;
  /** Scenario A: back-to-back covers of this length while the position was open. */
  rollingWindowSecs: number;
  /** Scenario B: one cover of this length. */
  singleWindowSecs: number;
}

export const REPLAY: ReplayConfig = {
  strikeBuffer: 0.005,
  priceMult: 1.3,
  priceFloor: SEED_BPS_MIN / 10_000,
  priceCap: SEED_BPS_MAX / 10_000,
  maxPayoutUsdc: 500,
  sigma: { SOL: 0.85, BTC: 0.75, ETH: 0.8 },
  rollingWindowSecs: 3600,
  singleWindowSecs: 86_400,
};

/** How the server reads Phoenix history for a replay. */
export const REPLAY_FETCH = {
  /** Closed positions per page (Phoenix's own maximum is 50). */
  pageLimit: 50,
  /** Pages of closed positions read at most: bots have thousands of rows, so stop early. */
  maxPages: 8,
  /**
   * A liquidation event matches a liquidated position on the same market when it landed in the same
   * slot, or within this many seconds of `closedAt`. Probed on 2026-12-05 on the three example wallets:
   * all 7 liquidations matched at 0 s and on the same slot.
   */
  matchToleranceSecs: 120,
  /** A wallet's read is reused for this long. */
  cacheSecs: 60,
  /** Lookups per minute from one visitor (IP), on the P0-1 limiter. */
  perIpPerMinute: 10,
} as const;

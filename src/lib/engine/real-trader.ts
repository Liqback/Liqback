/**
 * "Try a real trader": which public Phoenix account, and which of its positions, the judge path
 * opens. Pure: the reads are made by the caller (src/app/api/phoenix/real-trader).
 *
 * A position qualifies only with a real liquidation price: Phoenix's `-1` ("no boundary") is read
 * as null and never counts. Among those, one the cover can be priced against at its liquidation
 * line (in front of the price, at most MAX_LIQ_DISTANCE away) beats one that can only take
 * price-move cover, and a cross-margin figure more than 100% away is not a liquidation price worth
 * showing. A position under the margin cover needs (RISK.MIN_COLLATERAL_USD) cannot be covered at all:
 * it is shown only as the last resort, read-only, and the page says why. Ties go to the list's order,
 * then the account's own order.
 */
import { RISK } from "../risk/config";
import type { PerpPosition } from "../types";
import { MAX_LIQ_DISTANCE } from "./strikes";

/**
 * 1: insurable at its liquidation line. 2: a real liquidation price, price-move cover only. 3: a real
 * liquidation price, but under the margin cover needs (readable, never coverable). 0: none of those.
 */
export function liqTier(p: Pick<PerpPosition, "liqPrice" | "distanceToLiqPct"> & { collateralUsd?: number | null }): 0 | 1 | 2 | 3 {
  if (p.liqPrice == null || !Number.isFinite(p.liqPrice) || !(p.liqPrice > 0)) return 0;
  const d = p.distanceToLiqPct;
  if (d == null || !Number.isFinite(d) || !(d > 0)) return 0;
  const tier = d <= MAX_LIQ_DISTANCE * 100 ? 1 : d <= 100 ? 2 : 0;
  if (tier === 0) return 0;
  const m = p.collateralUsd;
  return typeof m === "number" && Number.isFinite(m) && m < RISK.MIN_COLLATERAL_USD ? 3 : tier;
}

/** Said under a pick whose positions are all under the margin cover needs (tier 3). */
export const TOO_SMALL_TRADER_NOTE = `This trader's positions are under the $${RISK.MIN_COLLATERAL_USD} margin cover needs. Showing it read-only; try the demo position to buy cover.`;

export interface TraderRead {
  authority: string;
  /** null when this account could not be read (Phoenix busy or down). */
  positions: PerpPosition[] | null;
}

/**
 * Where the account came from: the fixed list (src/config/real-traders.ts), or, when no account on
 * the list held a position, the signers of the most recent fills on Phoenix. The page says which.
 */
export type RealTraderSource = "list" | "recent";

export interface RealTraderPick {
  authority: string;
  positionId: string;
  /** 3: every readable position is under the margin cover needs (shown read-only, with TOO_SMALL_TRADER_NOTE). */
  tier: 1 | 2 | 3;
}

/** The best position among accounts read so far (tier 1, else 2, else 3), or null when none has a real liquidation price. */
export function pickRealTrader(reads: TraderRead[]): RealTraderPick | null {
  let best: RealTraderPick | null = null;
  for (const r of reads) {
    for (const p of r.positions ?? []) {
      const tier = liqTier(p);
      if (tier === 0) continue;
      if (!best || tier < best.tier) best = { authority: r.authority, positionId: p.id, tier };
      if (best.tier === 1) return best;
    }
  }
  return best;
}

/**
 * Why there is no pick. "none-open" only when every account answered: an account Phoenix did not
 * read may well hold a position, so a single unanswered read makes it "phoenix-down".
 */
export function noPickReason(reads: TraderRead[]): "none-open" | "phoenix-down" {
  return reads.length > 0 && reads.every((r) => r.positions !== null) ? "none-open" : "phoenix-down";
}

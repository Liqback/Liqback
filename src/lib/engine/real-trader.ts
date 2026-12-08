/**
 * "Try a real trader": which public Phoenix account, and which of its positions, the judge path
 * opens. Pure: the reads are made by the caller (src/app/api/phoenix/real-trader).
 *
 * A position qualifies only with a real liquidation price: Phoenix's `-1` ("no boundary") is read
 * as null and never counts. Among those, one the cover can be priced against at its liquidation
 * line (in front of the price, at most MAX_LIQ_DISTANCE away) beats one that can only take
 * price-move cover, and a cross-margin figure more than 100% away is not a liquidation price worth
 * showing. Ties go to the list's order, then the account's own order.
 */
import type { PerpPosition } from "../types";
import { MAX_LIQ_DISTANCE } from "./strikes";

/** 1: insurable at its liquidation line. 2: a real liquidation price, price-move cover only. 0: neither. */
export function liqTier(p: Pick<PerpPosition, "liqPrice" | "distanceToLiqPct">): 0 | 1 | 2 {
  if (p.liqPrice == null || !Number.isFinite(p.liqPrice) || !(p.liqPrice > 0)) return 0;
  const d = p.distanceToLiqPct;
  if (d == null || !Number.isFinite(d) || !(d > 0)) return 0;
  if (d <= MAX_LIQ_DISTANCE * 100) return 1;
  return d <= 100 ? 2 : 0;
}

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
  tier: 1 | 2;
}

/** The best position among accounts read so far, or null when none has a real liquidation price. */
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

/** Liquidation maths for the simulated demo perp and for display. */
import type { PerpPosition, Side, Sym } from "../types";

export const DEMO_PRESET = {
  symbol: "SOL" as Sym,
  side: "long" as Side,
  leverage: 25,
  collateralUsd: 500,
};

/**
 * Isolated-margin liquidation price with zero maintenance margin:
 * a long is wiped when price falls by 1/leverage (25x → 4% below entry).
 */
export function liqPriceIsolated(side: Side, entry: number, leverage: number): number {
  if (!(entry > 0) || !(leverage > 0)) return NaN;
  return side === "long" ? entry * (1 - 1 / leverage) : entry * (1 + 1 / leverage);
}

/** Positive = room left before liquidation, as % of mark. */
export function distanceToLiqPct(side: Side, mark: number, liq: number | null): number | null {
  if (liq == null || !(mark > 0)) return null;
  return side === "long" ? ((mark - liq) / mark) * 100 : ((liq - mark) / mark) * 100;
}

export interface DemoAnchor {
  entryPrice: number;
  openedAt: number;
}

/** An idle demo position older than this is re-opened at the current price. */
export const ANCHOR_MAX_AGE_SECS = 15 * 60;

/**
 * Should the idle demo position be re-opened at the current price? Only when there is none, it has
 * sat for 15 minutes, or the price has moved so far that its liquidation line is no longer a
 * sensible thing to insure (closer than 2.5% or further than 5.5%).
 * This is for a position nobody has bought cover on. An insured position keeps its entry.
 */
export function anchorIsStale(anchor: DemoAnchor | null, mark: number, nowSecs: number): boolean {
  if (!anchor || !(anchor.entryPrice > 0) || !Number.isFinite(anchor.openedAt)) return true;
  if (nowSecs - anchor.openedAt > ANCHOR_MAX_AGE_SECS) return true;
  const { side, leverage } = DEMO_PRESET;
  const d = distanceToLiqPct(side, mark, liqPriceIsolated(side, anchor.entryPrice, leverage));
  return d == null || !Number.isFinite(d) || d < 2.5 || d > 5.5;
}

/**
 * The simulated position a policy was bought against, from what its receipt recorded. A policy is
 * always drawn against its own entry and liquidation line, never against a position opened later.
 * Null for a live Phoenix position, and for receipts written before the entry was recorded.
 */
export function policyAnchor(
  policy: { positionSource: "phoenix-live" | "simulated"; entryPrice?: number; createdAt: number } | null,
): DemoAnchor | null {
  if (!policy || policy.positionSource !== "simulated") return null;
  const entry = policy.entryPrice;
  if (entry == null || !Number.isFinite(entry) || !(entry > 0)) return null;
  return { entryPrice: entry, openedAt: policy.createdAt };
}

/** The pre-loaded 25x Long SOL perp. Entry is fixed at first price; mark ticks live. */
export function demoPosition(anchor: DemoAnchor, mark: number, oracle: number): PerpPosition {
  const { symbol, side, leverage, collateralUsd } = DEMO_PRESET;
  const notionalAtEntry = collateralUsd * leverage;
  const sizeBase = notionalAtEntry / anchor.entryPrice;
  const liqPrice = liqPriceIsolated(side, anchor.entryPrice, leverage);
  // Isolated margin: the most this position can lose is its margin (it is liquidated at that point).
  const pnl = Math.max(-collateralUsd, sizeBase * (mark - anchor.entryPrice) * (side === "long" ? 1 : -1));
  const notionalUsd = sizeBase * mark;
  return {
    id: "demo-sol-25x",
    source: "simulated",
    authority: "demo",
    symbol,
    side,
    sizeBase,
    notionalUsd,
    entryPrice: anchor.entryPrice,
    markPrice: mark,
    oraclePrice: oracle,
    leverage,
    collateralUsd,
    liqPrice,
    distanceToLiqPct: distanceToLiqPct(side, mark, liqPrice),
    unrealizedPnlUsd: pnl,
  };
}

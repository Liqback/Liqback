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

/** The pre-loaded 25x Long SOL perp. Entry is fixed at first price; mark ticks live. */
export function demoPosition(anchor: DemoAnchor, mark: number, oracle: number): PerpPosition {
  const { symbol, side, leverage, collateralUsd } = DEMO_PRESET;
  const notionalAtEntry = collateralUsd * leverage;
  const sizeBase = notionalAtEntry / anchor.entryPrice;
  const liqPrice = liqPriceIsolated(side, anchor.entryPrice, leverage);
  const pnl = sizeBase * (mark - anchor.entryPrice) * (side === "long" ? 1 : -1);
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

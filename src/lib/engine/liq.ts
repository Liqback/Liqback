/** Liquidation maths for the simulated demo perp and for display. */
import type { PerpPosition, Side, Sym } from "../types";

/** The simulated position. Long is the default (and the demo video's); the short mirrors it. */
export const DEMO_PRESET = {
  symbol: "SOL" as Sym,
  side: "long" as Side,
  leverage: 25,
  collateralUsd: 500,
};

/** The simulated position's id, by side. */
export const demoPositionId = (side: Side): string => (side === "long" ? "demo-sol-25x" : "demo-sol-25x-short");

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
 * Judged for the side on show: a price move that leaves the long sensible can leave the short not.
 */
export function anchorIsStale(anchor: DemoAnchor | null, mark: number, nowSecs: number, side: Side = DEMO_PRESET.side): boolean {
  if (!anchor || !(anchor.entryPrice > 0) || !Number.isFinite(anchor.openedAt)) return true;
  if (nowSecs - anchor.openedAt > ANCHOR_MAX_AGE_SECS) return true;
  const { leverage } = DEMO_PRESET;
  const d = distanceToLiqPct(side, mark, liqPriceIsolated(side, anchor.entryPrice, leverage));
  return d == null || !Number.isFinite(d) || d < 2.5 || d > 5.5;
}

/**
 * The simulated position a policy was bought against, from what its receipt recorded. A policy is
 * always drawn against its own entry and liquidation line, never against a position opened later.
 * Null for a live Phoenix position, and for receipts written before the entry was recorded.
 */
export function policyAnchor(
  policy: { positionSource: "phoenix-live" | "hyperliquid-live" | "jupiter-live" | "simulated" | "declared"; entryPrice?: number; createdAt: number } | null,
): DemoAnchor | null {
  if (!policy || policy.positionSource !== "simulated") return null;
  const entry = policy.entryPrice;
  if (entry == null || !Number.isFinite(entry) || !(entry > 0)) return null;
  return { entryPrice: entry, openedAt: policy.createdAt };
}

/** What a receipt records about the position its cover was bought for. */
export interface PolicyPositionRecord {
  id: string;
  positionSource: "phoenix-live" | "hyperliquid-live" | "jupiter-live" | "simulated" | "declared";
  positionAuthority?: string;
  positionId?: string;
  sizeBase?: number;
  marginShared?: number;
  symbol: Sym;
  side: Side;
  leverage: number;
  collateralUsd: number;
  entryPrice?: number;
  liqPrice?: number;
  createdAt: number;
}

/** A live Phoenix read with the app's own price tick laid over it. */
export function withTick(p: PerpPosition, tick: { mark: number; oracle: number } | null | undefined): PerpPosition {
  if (!tick) return p;
  return { ...p, markPrice: tick.mark, oraclePrice: tick.oracle, distanceToLiqPct: distanceToLiqPct(p.side, tick.mark, p.liqPrice) };
}

/**
 * A Phoenix position as its policy's receipt recorded it: size, entry, margin and liquidation line
 * as they stood at purchase, prices live. Null for a simulated position, for a receipt written
 * before the entry was recorded, and until there is a price.
 */
export function recordedPosition(
  policy: PolicyPositionRecord,
  tick: { mark: number; oracle: number } | null | undefined,
  recorded: "gone" | "as-bought",
): PerpPosition | null {
  // A live position on its own venue: Phoenix's, or Hyperliquid's (its tick is then Hyperliquid's, from the caller).
  // A typed-in position (Any position mode) was never read, so there is no record of a read to show: null, as before.
  if (policy.positionSource === "simulated" || policy.positionSource === "declared" || !tick) return null;
  const entry = policy.entryPrice;
  if (entry == null || !Number.isFinite(entry) || !(entry > 0)) return null;
  const sizeBase =
    policy.sizeBase != null && Number.isFinite(policy.sizeBase) && policy.sizeBase > 0
      ? policy.sizeBase
      : (policy.collateralUsd * policy.leverage) / entry;
  const liqPrice = policy.liqPrice != null && Number.isFinite(policy.liqPrice) ? policy.liqPrice : null;
  return {
    id: policy.positionId ?? `receipt:${policy.id}`,
    source: policy.positionSource,
    ...(policy.positionSource === "hyperliquid-live" ? { venue: "hyperliquid" as const } : policy.positionSource === "jupiter-live" ? { venue: "jupiter" as const } : {}),
    authority: policy.positionAuthority ?? "",
    symbol: policy.symbol,
    side: policy.side,
    sizeBase,
    notionalUsd: sizeBase * tick.mark,
    entryPrice: entry,
    markPrice: tick.mark,
    oraclePrice: tick.oracle,
    leverage: policy.leverage,
    collateralUsd: policy.collateralUsd,
    liqPrice,
    distanceToLiqPct: distanceToLiqPct(policy.side, tick.mark, liqPrice),
    // Not known for a position that is not being read; the card does not show it.
    unrealizedPnlUsd: 0,
    recorded,
    ...(policy.marginShared != null && policy.marginShared > 1 ? { marginShared: policy.marginShared } : {}),
  };
}

/**
 * The position shown while a policy is open: always the one the cover was bought for, whatever the
 * source pills say and whatever has been opened since.
 *
 *   simulated     the demo position at the policy's own entry (the saved anchor for old receipts)
 *   Phoenix       the live read of that position while Phoenix lists it; its record once Phoenix
 *                 has been read and no longer does (closed, or liquidated: the moment the cover is
 *                 for); its record too while Phoenix has not been read for that wallet
 *
 * `live` is the list read for the policy's own wallet, or null when no such read is in hand.
 */
export function policyPosition(a: {
  policy: PolicyPositionRecord;
  live: PerpPosition[] | null;
  tick: { mark: number; oracle: number } | null | undefined;
  anchor: DemoAnchor | null;
}): PerpPosition | null {
  const { policy, live, tick } = a;
  if (policy.positionSource === "simulated") {
    const at = policyAnchor(policy) ?? a.anchor;
    return tick && at ? demoPosition(at, tick.mark, tick.oracle, policy.side) : null;
  }
  // Same slot, same direction. A position closed and opened again the other way is not this one.
  const match = policy.positionId ? (live?.find((x) => x.id === policy.positionId && x.side === policy.side) ?? null) : null;
  if (match) return withTick(match, tick);
  return recordedPosition(policy, tick, live && policy.positionId ? "gone" : "as-bought");
}

/** The pre-loaded 25x SOL perp, Long unless asked for the Short. Entry is fixed at first price; mark ticks live. */
export function demoPosition(anchor: DemoAnchor, mark: number, oracle: number, side: Side = DEMO_PRESET.side): PerpPosition {
  const { symbol, leverage, collateralUsd } = DEMO_PRESET;
  const notionalAtEntry = collateralUsd * leverage;
  const sizeBase = notionalAtEntry / anchor.entryPrice;
  const liqPrice = liqPriceIsolated(side, anchor.entryPrice, leverage);
  // Isolated margin: the most this position can lose is its margin (it is liquidated at that point).
  const pnl = Math.max(-collateralUsd, sizeBase * (mark - anchor.entryPrice) * (side === "long" ? 1 : -1));
  const notionalUsd = sizeBase * mark;
  return {
    id: demoPositionId(side),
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

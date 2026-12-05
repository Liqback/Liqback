/**
 * Strike + pool selection. Cover pools are shared per (asset, direction,
 * strike bucket, expiry) so liquidity is not fragmented.
 *
 * Safety buffer: the strike sits 0.5% on the SAFE side of the liquidation
 * price, so the policy triggers at or slightly before Phoenix liquidates and a
 * mark-vs-oracle gap cannot leave the trader liquidated but unpaid.
 *
 * Among the strikes that satisfy the buffer we take the one CLOSEST to the
 * liquidation price: it is the least likely to touch, so it is the cheapest
 * cover that still pays whenever the position dies.
 */
import type { Dir, DurationPreset, Side, Sym } from "../types";

export const DURATION_SECS: Record<DurationPreset, number> = {
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "24h": 86_400,
};
export const DURATION_LABEL: Record<DurationPreset, string> = {
  "5m": "5m Fast",
  "15m": "15m",
  "1h": "1h",
  "24h": "24h",
};
export const DURATIONS: DurationPreset[] = ["5m", "15m", "1h", "24h"];

/** Standard bucket offsets from spot. */
export const BUCKET_OFFSETS = [0.03, 0.05, 0.08, 0.12];
/** Extra tight bucket, 5m Fast only. */
export const FAST_OFFSET = 0.0025;

export const LIQ_BUFFER = 0.005;
/** A pool is joinable only if its strike is within this of the liquidation price. */
export const MAX_STRIKE_GAP = 0.015;
/** Join an existing pool only if at least this share of the window is left. */
export const MIN_REMAINING_FRACTION = 0.5;
/** ...and never with less than this many seconds left. */
export const MIN_REMAINING_SECS = 120;
/**
 * A new pool's on-chain life is its window plus this pad (the create
 * transaction has to land before the window can start). The join rule must
 * allow for it, or a pool is unjoinable for its first seconds and a second
 * request opens a duplicate that splits the seed.
 */
export const CREATE_PAD_SECS = 25;
/** Longest remaining life a pool may have and still serve a request for `window` seconds. */
export const maxJoinableLeft = (window: number): number => Math.max(window * 1.05, window + CREATE_PAD_SECS + 5);

/**
 * Price-move cover ("drawdown cover"): the barrier sits a chosen % from the
 * live price instead of at the liquidation line. This is what a low-leverage
 * or cross-margin account can actually use: its liquidation price is far away
 * or missing, but a 3% drop still costs real money.
 */
export const MOVE_OPTIONS = [1, 2, 3, 5, 8] as const;
export type MovePct = (typeof MOVE_OPTIONS)[number];
/** Trigger of a policy: the liquidation line, or a % move from the live price. */
export type Trigger = "liq" | MovePct;
export const MOVE_MIN_PCT = 0.25;
export const MOVE_MAX_PCT = 20;
/** A shared pool is joinable if its barrier is within this share of the requested move. */
export const MOVE_JOIN_TOLERANCE = 0.15;
/**
 * Beyond this distance a liquidation barrier is not worth pricing in a window
 * of a day or less (the largest standard bucket is 12%): the trader would pay
 * the 3% tail floor for cover that cannot realistically touch.
 */
export const MAX_LIQ_DISTANCE = 0.15;

const TICK: Record<Sym, number> = { SOL: 0.01, BTC: 1, ETH: 0.1 };

/** Round onto the strike grid, always toward the safe side (never past the buffer). */
export function roundStrike(symbol: Sym, strike: number, side: Side): number {
  const t = TICK[symbol];
  const n = strike / t;
  const r = side === "long" ? Math.ceil(n - 1e-9) : Math.floor(n + 1e-9);
  return Number((r * t).toFixed(4));
}

export function strikeBounds(side: Side, liqPrice: number): { lo: number; hi: number } {
  return side === "long"
    ? { lo: liqPrice * (1 + LIQ_BUFFER), hi: liqPrice * (1 + MAX_STRIKE_GAP) }
    : { lo: liqPrice * (1 - MAX_STRIKE_GAP), hi: liqPrice * (1 - LIQ_BUFFER) };
}

/** Nearest a new pool's strike may sit to the live price (a hair under the 5m Fast bucket). */
export const STRIKE_BAND_MIN = 0.002;
/** Furthest a new pool's strike may sit from the live price. */
export const STRIKE_BAND_MAX = MAX_LIQ_DISTANCE + LIQ_BUFFER;

/**
 * Last check before the keeper spends on a new pool: the strike is on the grid, on the side of the
 * live price the cover pays on, and inside the band of distances any offered cover can produce.
 */
export function strikeInBand(symbol: Sym, side: Side, spot: number, strike: number): boolean {
  if (!(spot > 0) || !(strike > 0) || !Number.isFinite(strike)) return false;
  if (roundStrike(symbol, strike, side) !== Number(strike.toFixed(4))) return false;
  const dist = side === "long" ? (spot - strike) / spot : (strike - spot) / spot;
  return dist >= STRIKE_BAND_MIN - 1e-9 && dist <= STRIKE_BAND_MAX + 1e-9;
}

export function strikeQualifies(side: Side, liqPrice: number, strike: number): boolean {
  const { lo, hi } = strikeBounds(side, liqPrice);
  return strike >= lo - 1e-9 && strike <= hi + 1e-9;
}

export function bucketStrikes(
  symbol: Sym,
  side: Side,
  spot: number,
  duration: DurationPreset,
): { strike: number; offset: number }[] {
  const offsets = duration === "5m" ? [FAST_OFFSET, ...BUCKET_OFFSETS] : BUCKET_OFFSETS;
  return offsets.map((offset) => ({
    offset,
    strike: roundStrike(symbol, side === "long" ? spot * (1 - offset) : spot * (1 + offset), side),
  }));
}

export interface PoolCandidate {
  pda: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  endTs: number;
  demo: boolean;
  touched: boolean;
  resolved: boolean;
}

export type StrikeChoice =
  | { kind: "existing"; pool: PoolCandidate; strike: number }
  | { kind: "bucket"; strike: number; offset: number }
  | { kind: "custom"; strike: number }
  | { kind: "uninsurable"; reason: string };

export interface StrikeRequest {
  symbol: Sym;
  side: Side;
  liqPrice: number | null;
  /** Set for price-move cover: barrier this many % from the live price. */
  movePct?: number | null;
  spot: number;
  duration: DurationPreset;
  demo: boolean;
  now: number;
  pools: PoolCandidate[];
}

/** Closest-to-liquidation first. */
const byCloseness = (side: Side) => (a: { strike: number }, b: { strike: number }) =>
  side === "long" ? a.strike - b.strike : b.strike - a.strike;

/** Fraction of the live price between it and the liquidation line (null when there is none). */
export function liqDistance(side: Side, spot: number, liqPrice: number | null): number | null {
  if (liqPrice == null || !(liqPrice > 0) || !(spot > 0)) return null;
  return side === "long" ? (spot - liqPrice) / spot : (liqPrice - spot) / spot;
}

/**
 * Price-move triggers this position can use right now: every preset that sits
 * safely before the liquidation line (a trigger past it could leave the trader
 * liquidated but unpaid).
 */
export function moveOptions(side: Side, spot: number, liqPrice: number | null): MovePct[] {
  const d = liqDistance(side, spot, liqPrice);
  if (d == null) return [...MOVE_OPTIONS];
  const limit = (d - LIQ_BUFFER) * 100;
  return MOVE_OPTIONS.filter((m) => m < limit - 1e-9);
}

/** The trigger a freshly loaded position should start on. */
export function defaultTrigger(side: Side, spot: number, liqPrice: number | null): Trigger {
  const d = liqDistance(side, spot, liqPrice);
  if (d != null && d > 0 && d <= MAX_LIQ_DISTANCE) return "liq";
  return 3;
}

export function chooseStrike(req: StrikeRequest): StrikeChoice {
  const { symbol, side, liqPrice, spot, duration, demo, now, pools } = req;
  if (!(spot > 0)) return { kind: "uninsurable", reason: "No live price." };

  const dir: Dir = side === "long" ? "DN" : "UP";
  const window = DURATION_SECS[duration];
  const minLeft = Math.max(MIN_REMAINING_SECS, window * MIN_REMAINING_FRACTION);
  const open = (p: PoolCandidate) =>
    p.symbol === symbol &&
    p.dir === dir &&
    p.demo === demo &&
    !p.resolved &&
    !p.touched &&
    p.endTs - now >= minLeft &&
    p.endTs - now <= maxJoinableLeft(window) &&
    (side === "long" ? p.strike < spot : p.strike > spot);

  const hasLiq = liqPrice != null && liqPrice > 0;
  if (req.movePct != null) {
    const m = req.movePct / 100;
    if (!(req.movePct >= MOVE_MIN_PCT && req.movePct <= MOVE_MAX_PCT)) {
      return { kind: "uninsurable", reason: "That trigger distance is not supported." };
    }
    const target = side === "long" ? spot * (1 - m) : spot * (1 + m);
    // A trigger beyond the liquidation line falls through to liquidation cover below.
    const beforeLiq = !hasLiq || (side === "long" ? target >= strikeBounds(side, liqPrice).lo : target <= strikeBounds(side, liqPrice).hi);
    if (beforeLiq) {
      const moveOf = (strike: number) => Math.abs(strike - spot) / spot;
      const joinable = pools
        .filter((p) => open(p) && Math.abs(moveOf(p.strike) - m) <= m * MOVE_JOIN_TOLERANCE)
        .filter((p) => !hasLiq || (side === "long" ? p.strike >= strikeBounds(side, liqPrice).lo : p.strike <= strikeBounds(side, liqPrice).hi))
        .sort((a, b) => Math.abs(moveOf(a.strike) - m) - Math.abs(moveOf(b.strike) - m));
      if (joinable.length > 0) return { kind: "existing", pool: joinable[0], strike: joinable[0].strike };
      return { kind: "custom", strike: roundStrike(symbol, target, side) };
    }
  }

  if (!hasLiq) {
    return { kind: "uninsurable", reason: "This position has no liquidation price. Pick a price-move trigger instead." };
  }
  const { lo, hi } = strikeBounds(side, liqPrice);
  // The barrier must still be ahead of the price, not already behind it.
  const alreadyThrough = side === "long" ? spot <= lo : spot >= hi;
  if (alreadyThrough) {
    return { kind: "uninsurable", reason: "Price is already at the liquidation buffer." };
  }
  const dist = liqDistance(side, spot, liqPrice) ?? 0;
  if (dist > MAX_LIQ_DISTANCE) {
    return {
      kind: "uninsurable",
      reason: `Liquidation is ${(dist * 100).toFixed(0)}% away, too far to touch inside a cover window. Pick a price-move trigger instead.`,
    };
  }

  const joinable = pools
    .filter((p) => open(p) && strikeQualifies(side, liqPrice, p.strike))
    .sort(byCloseness(side));
  if (joinable.length > 0) {
    return { kind: "existing", pool: joinable[0], strike: joinable[0].strike };
  }

  const buckets = bucketStrikes(symbol, side, spot, duration)
    .filter((b) => strikeQualifies(side, liqPrice, b.strike))
    .sort(byCloseness(side));
  if (buckets.length > 0) return { kind: "bucket", ...buckets[0] };

  const custom = roundStrike(symbol, side === "long" ? lo : hi, side);
  return { kind: "custom", strike: custom };
}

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
  spot: number;
  duration: DurationPreset;
  demo: boolean;
  now: number;
  pools: PoolCandidate[];
}

/** Closest-to-liquidation first. */
const byCloseness = (side: Side) => (a: { strike: number }, b: { strike: number }) =>
  side === "long" ? a.strike - b.strike : b.strike - a.strike;

export function chooseStrike(req: StrikeRequest): StrikeChoice {
  const { symbol, side, liqPrice, spot, duration, demo, now, pools } = req;
  if (liqPrice == null || !(liqPrice > 0)) {
    return { kind: "uninsurable", reason: "This position has no liquidation price." };
  }
  if (!(spot > 0)) return { kind: "uninsurable", reason: "No live price." };
  const { lo, hi } = strikeBounds(side, liqPrice);
  // The barrier must still be ahead of the price, not already behind it.
  const alreadyThrough = side === "long" ? spot <= lo : spot >= hi;
  if (alreadyThrough) {
    return { kind: "uninsurable", reason: "Price is already at the liquidation buffer." };
  }

  const dir: Dir = side === "long" ? "DN" : "UP";
  const window = DURATION_SECS[duration];
  const minLeft = Math.max(MIN_REMAINING_SECS, window * MIN_REMAINING_FRACTION);

  const joinable = pools
    .filter(
      (p) =>
        p.symbol === symbol &&
        p.dir === dir &&
        p.demo === demo &&
        !p.resolved &&
        !p.touched &&
        p.endTs - now >= minLeft &&
        p.endTs - now <= window * 1.05 &&
        strikeQualifies(side, liqPrice, p.strike) &&
        (side === "long" ? p.strike < spot : p.strike > spot),
    )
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

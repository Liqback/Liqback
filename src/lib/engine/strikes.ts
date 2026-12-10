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
import { LP_LEVERS } from "../../config/lp-levers";
import { RISK } from "../risk/config";
import type { Dir, DurationPreset, Side, Sym } from "../types";

export const DURATION_SECS: Record<DurationPreset, number> = {
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "24h": 86_400,
};
export const DURATION_LABEL: Record<DurationPreset, string> = {
  "5m": "5 min",
  "15m": "15m",
  "1h": "1h",
  "24h": "24h",
};
export const DURATIONS: DurationPreset[] = ["5m", "15m", "1h", "24h"];

/** Standard bucket offsets from spot. */
export const BUCKET_OFFSETS = [0.03, 0.05, 0.08, 0.12];
/** Extra tight bucket, 5m Fast only, and DEMO-GRADE only: the simulated position's pools (REGIME_BACKTEST §5 item 2). */
export const FAST_OFFSET = 0.0025;
/** A live 5m Fast pool's strike sits at least this far from the live price (fraction; REGIME_BACKTEST §5 item 2). */
export const LIVE_5M_MIN_STRIKE = RISK.LIVE_5M_MIN_STRIKE_PCT / 100;
/**
 * A live pool's halt zone is a flat HALT_ZONE_PCT (keeper/halt.ts), so a new live pool's strike must
 * sit beyond it, or the pool is born halted and never sells (REGIME_BACKTEST §5 item 2).
 */
export const LIVE_HALT_ZONE = RISK.HALT_ZONE_PCT / 100;

/** The nearest a NEW pool's strike may sit to the live price for this window (fraction): 1.5% live 5m, the halt zone other live windows, the band for demo. */
export const minStrikeDistance = (duration: DurationPreset, demo: boolean): number =>
  demo ? STRIKE_BAND_MIN : duration === "5m" ? LIVE_5M_MIN_STRIKE : LIVE_HALT_ZONE;

/** May a NEW pool open with its strike `dist` (fraction) from the live price? A live strike must be strictly outside the halt zone. */
export function newStrikeDistanceOk(duration: DurationPreset, demo: boolean, dist: number): boolean {
  if (!Number.isFinite(dist)) return false;
  if (demo) return dist >= STRIKE_BAND_MIN - 1e-9;
  // The halt check measures from the strike, so a short-side strike d above spot sits d/(1+d) away:
  // compare that (the smaller of the two measures) so no live pool opens already inside its zone.
  if (dist / (1 + dist) <= LIVE_HALT_ZONE + 1e-9) return false;
  return duration !== "5m" || dist >= LIVE_5M_MIN_STRIKE - 1e-9;
}

/** The words for a live 5m request whose trigger would sit closer than LIVE_5M_MIN_STRIKE_PCT. */
export const LIVE_5M_TOO_CLOSE = `A 5-minute cover needs its trigger at least ${RISK.LIVE_5M_MIN_STRIKE_PCT}% from the live price, and this one would be closer. Pick a 15m or longer window, or a wider trigger.`;
/** The words for a live request whose trigger would sit inside the halt zone. */
export const LIVE_IN_HALT_ZONE = `This trigger would sit within ${RISK.HALT_ZONE_PCT}% of the live price, where pools sell no cover. Pick a trigger more than ${RISK.HALT_ZONE_PCT}% away.`;

/** Why a NEW pool may not open with its strike `dist` from the live price, or null when it may. */
export function newStrikeRefusal(duration: DurationPreset, demo: boolean, dist: number): string | null {
  if (newStrikeDistanceOk(duration, demo, dist)) return null;
  if (!demo && duration === "5m") return LIVE_5M_TOO_CLOSE;
  return demo ? "That trigger is too close to the live price for a new pool." : LIVE_IN_HALT_ZONE;
}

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
/**
 * A sandbox pool nobody has bought into this long after it opened, and after the keeper last admitted a
 * sale on it, gives its seed back: the keeper withdraws its liquidity (keeper/unsold.ts), so the seed
 * stops counting toward the seed caps for the rest of the pool's window. Live and standing pools never.
 *
 * Seven minutes, from the timings a buy can take:
 * - one Activate: a signed quote lasts 20 s (RISK.QUOTE_TTL_SECS), the keeper waits at most 30 s for the
 *   pool's create transaction (keeper/confirm.ts), and the buyer's swap carries a blockhash that dies
 *   about 90 s after it is built. So a swap lands, or never can, well inside 2.5 minutes of the admission;
 * - a retry by hand ("tap again") is a new admission, and restarts the clock;
 * - Guardian's own retry of a position it could not cover comes 5 minutes later (GUARDIAN.SKIP_RETRY_MS)
 *   on its next 15 s poll, and is a new admission too. Under 5 min 15 s the keeper would pull the pool a
 *   Guardian is about to come back to, and the retry would open a second pool (rent the keeper never
 *   gets back). Seven minutes leaves that retry more than a minute and a half.
 * A 5-minute sandbox pool (325 s) ends before this, so it is never pulled early; a 15-minute one gives
 * its seed back 8 minutes sooner, a 1-hour one 53, a 24-hour one almost the whole day.
 */
export const UNSOLD_SANDBOX_PULL_SECS = 7 * 60;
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

/** The strike's distance from the live price on the side the cover pays (fraction; negative once through). */
const strikeDistance = (side: Side, spot: number, strike: number): number => (side === "long" ? (spot - strike) / spot : (strike - spot) / spot);

/**
 * Last check before the keeper spends on a new pool: the strike is on the grid, on the side of the
 * live price the cover pays on, and inside the band of distances any offered cover can produce. With
 * `pool`, a live 5m pool's strike must also sit at least LIVE_5M_MIN_STRIKE away (§5 item 2).
 */
export function strikeInBand(symbol: Sym, side: Side, spot: number, strike: number, pool?: { duration: DurationPreset; demo: boolean }): boolean {
  if (!(spot > 0) || !(strike > 0) || !Number.isFinite(strike)) return false;
  if (roundStrike(symbol, strike, side) !== Number(strike.toFixed(4))) return false;
  const dist = strikeDistance(side, spot, strike);
  if (dist < STRIKE_BAND_MIN - 1e-9 || dist > STRIKE_BAND_MAX + 1e-9) return false;
  return pool ? newStrikeDistanceOk(pool.duration, pool.demo, dist) : true;
}

export function strikeQualifies(side: Side, liqPrice: number, strike: number, maxGap: number = MAX_STRIKE_GAP): boolean {
  const lo = side === "long" ? liqPrice * (1 + LIQ_BUFFER) : liqPrice * (1 - maxGap);
  const hi = side === "long" ? liqPrice * (1 + maxGap) : liqPrice * (1 - LIQ_BUFFER);
  return strike >= lo - 1e-9 && strike <= hi + 1e-9;
}

/** The numbers a request's join rule uses. */
export interface JoinRule {
  minRemainingFraction: number;
  moveJoinTolerance: number;
  maxStrikeGap: number;
}

/**
 * LP lever 3 (src/config/lp-levers.ts FEWER_POOLS, off): a live request joins an open pool more often (a wider move
 * tolerance, a pool with less of its window left, a liquidation strike up to MAX_STRIKE_GAP from the line), so fewer
 * pools open and fewer pay rent that never comes back. A sandbox request, and every request with the lever off,
 * keeps today's rule.
 */
export function joinRule(demo: boolean): JoinRule {
  const f = LP_LEVERS.FEWER_POOLS;
  if (!f.ENABLED || demo) return { minRemainingFraction: MIN_REMAINING_FRACTION, moveJoinTolerance: MOVE_JOIN_TOLERANCE, maxStrikeGap: MAX_STRIKE_GAP };
  return { minRemainingFraction: f.MIN_REMAINING_FRACTION, moveJoinTolerance: f.MOVE_JOIN_TOLERANCE, maxStrikeGap: f.MAX_STRIKE_GAP };
}

/** The bucket strikes for a window. The ±0.25% Fast bucket is offered for a demo 5m pool only. */
export function bucketStrikes(
  symbol: Sym,
  side: Side,
  spot: number,
  duration: DurationPreset,
  demo: boolean,
): { strike: number; offset: number }[] {
  const offsets = duration === "5m" && demo ? [FAST_OFFSET, ...BUCKET_OFFSETS] : BUCKET_OFFSETS;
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
 * liquidated but unpaid). With `live`, also only those a new live pool may open
 * at (REGIME_BACKTEST §5 item 2: outside the 1% halt zone, 1.5% for 5m Fast).
 */
export function moveOptions(side: Side, spot: number, liqPrice: number | null, live?: { duration: DurationPreset }): MovePct[] {
  const d = liqDistance(side, spot, liqPrice);
  const opts = live ? MOVE_OPTIONS.filter((m) => newStrikeDistanceOk(live.duration, false, m / 100)) : [...MOVE_OPTIONS];
  if (d == null) return opts;
  const limit = (d - LIQ_BUFFER) * 100;
  return opts.filter((m) => m < limit - 1e-9);
}

/** The trigger a freshly loaded position should start on. */
export function defaultTrigger(side: Side, spot: number, liqPrice: number | null): Trigger {
  const d = liqDistance(side, spot, liqPrice);
  if (d != null && d > 0 && d <= MAX_LIQ_DISTANCE) return "liq";
  return 3;
}

/**
 * Sandbox pool reuse (MASTER_DEV_HANDOFF §2 B2, FINAL_SWEEP_e2ac717 B2 fix 2). Each new pool costs the
 * keeper about 0.028 SOL of rent the program never returns, and a sandbox request used to open a pool of
 * its own whenever no open pool met the join rule above exactly: the simulated position's liquidation
 * line follows the live price, so a few cents of drift was a new pool. Before a sandbox request opens one,
 * it joins an open sandbox pool on the same asset, side and window that is untouched, has at least
 * SANDBOX_REUSE_MIN_LEFT of its window left, and has its strike within SANDBOX_REUSE_STRIKE_TOL of the
 * line the new pool would open at. A liquidation trigger's barrier must still sit before the simulated
 * position's liquidation line, so the cover still pays before the position would die. (The 0.5% buffer
 * a live join keeps is for a real position's mark-vs-oracle gap; ±0.5% around a strike that sits on that
 * buffer would otherwise only ever reach one way.) Live (non-sandbox) requests never take this path.
 */
export const SANDBOX_REUSE_MIN_LEFT = 0.7;
/** ±0.5% of the requested line. */
export const SANDBOX_REUSE_STRIKE_TOL = 0.005;

export interface SandboxReuseRequest {
  symbol: Sym;
  side: Side;
  duration: DurationPreset;
  spot: number;
  now: number;
  /** The strike a new pool for this request would open at (chooseStrike's bucket or custom strike). */
  strike: number;
  /** The position's liquidation line, when the trigger is liquidation (null for a price-move trigger). */
  liqPrice: number | null;
}

/** Open sandbox pools this request may join instead of opening one: nearest strike first, then most time left. */
export function sandboxReusable(pools: PoolCandidate[], r: SandboxReuseRequest): PoolCandidate[] {
  if (!(r.spot > 0) || !(r.strike > 0)) return [];
  const dir: Dir = r.side === "long" ? "DN" : "UP";
  const window = DURATION_SECS[r.duration];
  const minLeft = Math.max(MIN_REMAINING_SECS, window * SANDBOX_REUSE_MIN_LEFT);
  const liq = r.liqPrice != null && r.liqPrice > 0 ? r.liqPrice : null;
  return pools
    .filter(
      (p) =>
        p.demo &&
        p.symbol === r.symbol &&
        p.dir === dir &&
        !p.resolved &&
        !p.touched &&
        p.endTs - r.now >= minLeft &&
        p.endTs - r.now <= maxJoinableLeft(window) &&
        (r.side === "long" ? p.strike < r.spot : p.strike > r.spot) &&
        Math.abs(p.strike - r.strike) <= r.strike * SANDBOX_REUSE_STRIKE_TOL + 1e-9 &&
        (liq == null || (r.side === "long" ? p.strike > liq : p.strike < liq)),
    )
    .sort((a, b) => Math.abs(a.strike - r.strike) - Math.abs(b.strike - r.strike) || b.endTs - a.endTs);
}

export function chooseStrike(req: StrikeRequest): StrikeChoice {
  const { symbol, side, liqPrice, spot, duration, demo, now, pools } = req;
  if (!(spot > 0)) return { kind: "uninsurable", reason: "No live price." };

  const dir: Dir = side === "long" ? "DN" : "UP";
  const window = DURATION_SECS[duration];
  const join = joinRule(demo);
  const minLeft = Math.max(MIN_REMAINING_SECS, window * join.minRemainingFraction);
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
        .filter((p) => open(p) && Math.abs(moveOf(p.strike) - m) <= m * join.moveJoinTolerance)
        .filter((p) => !hasLiq || (side === "long" ? p.strike >= strikeBounds(side, liqPrice).lo : p.strike <= strikeBounds(side, liqPrice).hi))
        .sort((a, b) => Math.abs(moveOf(a.strike) - m) - Math.abs(moveOf(b.strike) - m));
      if (joinable.length > 0) return { kind: "existing", pool: joinable[0], strike: joinable[0].strike };
      const strike = roundStrike(symbol, target, side);
      const tooClose = newStrikeRefusal(duration, demo, strikeDistance(side, spot, strike));
      if (tooClose) return { kind: "uninsurable", reason: tooClose };
      return { kind: "custom", strike };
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
    .filter((p) => open(p) && strikeQualifies(side, liqPrice, p.strike, join.maxStrikeGap))
    .sort(byCloseness(side));
  if (joinable.length > 0) {
    return { kind: "existing", pool: joinable[0], strike: joinable[0].strike };
  }

  const buckets = bucketStrikes(symbol, side, spot, duration, demo)
    .filter((b) => strikeQualifies(side, liqPrice, b.strike) && newStrikeDistanceOk(duration, demo, strikeDistance(side, spot, b.strike)))
    .sort(byCloseness(side));
  if (buckets.length > 0) return { kind: "bucket", ...buckets[0] };

  // A new pool's strike: a live one sits outside the 1% halt zone, and 1.5% away for 5m Fast (§5 item 2).
  const custom = roundStrike(symbol, side === "long" ? lo : hi, side);
  const tooClose = newStrikeRefusal(duration, demo, strikeDistance(side, spot, custom));
  if (tooClose) return { kind: "uninsurable", reason: tooClose };
  return { kind: "custom", strike: custom };
}

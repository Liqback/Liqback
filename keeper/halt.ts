/**
 * When a pool must stop selling cover and lose the keeper's liquidity before a touch can be
 * sniped (REAL_MONEY_TEST_PLAN §1.2; SOLVENCY_ANTIGAMING_SPEC R-HALT, R-VOL, R-PRICE). Pure: no
 * chain, no network, no clock of its own. keeper/pull.ts acts on the answers.
 *
 * Halt zone. A pool halts when spot comes within its halt distance of the strike. The reference
 * is the feed furthest from the strike (DN: max(mark, oracle); UP: min), so one feed alone cannot
 * halt a pool. The halt distance is
 *
 *     min(HALT_PCT, HALT_OPEN_SHARE × the strike's distance from spot when the pool opened)
 *
 * so no pool is ever born halted: a pool 2% or more from spot at open gets the full HALT_PCT
 * (1% by default, the backtest's FIX_ALL setting), and a tighter one (the 5m Fast bucket at 0.25%,
 * a 1% price-move trigger, a strike just past a nearby liquidation price) halts once spot has
 * covered half the way to its trigger. A flat 1% would halt those pools the moment they open.
 * A pool whose opening distance is unknown (adopted from chain) gets the flat HALT_PCT.
 *
 * Crisis. Any feed (mark, oracle, Pyth) that ranges ≥ 2.5% within 5 minutes puts the asset in
 * crisis: every pool on it is pulled and none opens until 15 minutes pass with no such move.
 *
 * Effective volatility. σ_eff = max(base σ, 1.25 × 15-minute realized σ), from the keeper's own
 * price log thinned to 10-second steps. New pools are seeded at σ_eff and the buy page refuses a
 * pool priced under the touch probability at σ_eff (src/lib/engine/model-floor.ts).
 */
import { DEFAULT_VOL, SECONDS_PER_YEAR } from "../src/lib/engine/barrier";
import type { AssetRisk, Dir, Sym } from "../src/lib/types";

/** Default halt distance, % of the strike (env HALT_PCT). */
export const HALT_PCT_DEFAULT = 1.0;
/** A pool closer than 2 × HALT_PCT at open halts at this share of its opening distance. */
export const HALT_OPEN_SHARE = 0.5;
/** A feed that ranges this much (%) inside CRISIS_WINDOW_SECS puts the asset in crisis. */
export const CRISIS_MOVE_PCT = 2.5;
export const CRISIS_WINDOW_SECS = 300;
/** Crisis ends after this long without another such move. */
export const CRISIS_CALM_SECS = 900;
/** Realized volatility window and step. */
export const VOL_WINDOW_SECS = 900;
export const VOL_STEP_SECS = 10;
/** Fewer 10-second returns than this (about 5 minutes) and realized σ is not reported. */
export const VOL_MIN_RETURNS = 30;
export const SIGMA_EFF_MULT = 1.25;
/** Samples older than this are dropped from the log. */
export const LOG_KEEP_SECS = 1200;

/** HALT_PCT from the environment: a positive number of percent up to 10, else the default. */
export function parseHaltPct(raw: string | undefined | null): number {
  if (raw == null || raw.trim() === "") return HALT_PCT_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 10 ? n : HALT_PCT_DEFAULT;
}

export const haltPctFromEnv = (): number => parseHaltPct(process.env.HALT_PCT);

/** The strike's distance from spot, % of the strike: what a pool records when it opens. */
export function openDistancePct(spot: number, strike: number): number | null {
  if (!(spot > 0) || !(strike > 0)) return null;
  return (Math.abs(spot - strike) / strike) * 100;
}

/** How close (% of the strike) spot may come to this pool's strike before it halts. */
export function haltDistancePct(openDistPct: number | null | undefined, haltPct: number): number {
  if (openDistPct == null || !Number.isFinite(openDistPct) || !(openDistPct > 0)) return haltPct;
  return Math.min(haltPct, HALT_OPEN_SHARE * openDistPct);
}

const usable = (x: number | undefined | null): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/**
 * Spot's distance from the strike on the side the cover pays (% of the strike; ≤ 0 once through).
 * DN uses max(mark, oracle) and UP min(mark, oracle): the feed furthest from the strike.
 * Null when neither feed is usable.
 */
export function distanceToStrikePct(dir: Dir, strike: number, tick: { mark: number; oracle: number }): number | null {
  if (!(strike > 0)) return null;
  const feeds = [tick.mark, tick.oracle].filter(usable);
  if (feeds.length === 0) return null;
  const ref = dir === "DN" ? Math.max(...feeds) : Math.min(...feeds);
  return dir === "DN" ? ((ref - strike) / strike) * 100 : ((strike - ref) / strike) * 100;
}

export interface HaltCheck {
  halt: boolean;
  distPct: number;
  haltPct: number;
}

/** Is this pool in its halt zone right now? Null when there is no usable price. */
export function haltCheck(
  pool: { dir: Dir; strike: number; openDistPct?: number | null },
  tick: { mark: number; oracle: number },
  haltPct: number,
): HaltCheck | null {
  const distPct = distanceToStrikePct(pool.dir, pool.strike, tick);
  if (distPct == null) return null;
  const limit = haltDistancePct(pool.openDistPct, haltPct);
  return { halt: distPct <= limit + 1e-12, distPct, haltPct: limit };
}

// ---- price log, realized volatility, crisis ------------------------------------------------

export interface PriceSample {
  /** Milliseconds. */
  t: number;
  mark: number;
  oracle: number;
  pyth?: number;
}

/** Append a sample (ignored if it is not newer than the last), and drop what is older than LOG_KEEP_SECS. */
export function recordSample(log: PriceSample[], s: PriceSample, keepSecs: number = LOG_KEEP_SECS): PriceSample[] {
  if (!usable(s.mark) && !usable(s.oracle)) return log;
  const last = log[log.length - 1];
  if (last && s.t <= last.t) return log;
  log.push(s);
  const cutoff = s.t - keepSecs * 1000;
  let drop = 0;
  while (drop < log.length && log[drop].t < cutoff) drop++;
  if (drop > 0) log.splice(0, drop);
  return log;
}

/**
 * 15-minute realized volatility of the mark, annualised: Σ r² / Σ Δt over log returns between
 * samples at least VOL_STEP_SECS apart. Null with fewer than VOL_MIN_RETURNS returns.
 */
export function realizedSigma(log: PriceSample[], nowMs: number, windowSecs: number = VOL_WINDOW_SECS): number | null {
  const from = nowMs - windowSecs * 1000;
  let prev: PriceSample | null = null;
  let sumSq = 0;
  let sumDt = 0;
  let n = 0;
  for (const s of log) {
    if (s.t < from || s.t > nowMs || !usable(s.mark)) continue;
    if (!prev) {
      prev = s;
      continue;
    }
    const dt = (s.t - prev.t) / 1000;
    if (dt < VOL_STEP_SECS) continue;
    const r = Math.log(s.mark / prev.mark);
    sumSq += r * r;
    sumDt += dt;
    n++;
    prev = s;
  }
  if (n < VOL_MIN_RETURNS || !(sumDt > 0)) return null;
  return Math.sqrt((sumSq / sumDt) * SECONDS_PER_YEAR);
}

/** σ_eff = max(base σ, SIGMA_EFF_MULT × realized σ). */
export function sigmaEffective(symbol: Sym, realized: number | null): number {
  const base = DEFAULT_VOL[symbol];
  return realized != null && Number.isFinite(realized) ? Math.max(base, SIGMA_EFF_MULT * realized) : base;
}

/** The largest range (max − min) / min, in %, of any feed over the last CRISIS_WINDOW_SECS. */
export function largestMove(log: PriceSample[], nowMs: number, windowSecs: number = CRISIS_WINDOW_SECS): { feed: string; movePct: number } | null {
  const from = nowMs - windowSecs * 1000;
  let best: { feed: string; movePct: number } | null = null;
  for (const feed of ["mark", "oracle", "pyth"] as const) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of log) {
      if (s.t < from || s.t > nowMs) continue;
      const v = s[feed];
      if (!usable(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (!(lo > 0) || !(hi >= lo)) continue;
    const movePct = ((hi - lo) / lo) * 100;
    if (!best || movePct > best.movePct) best = { feed, movePct };
  }
  return best;
}

/** Persisted per asset: the last move that crossed the crisis line. */
export interface CrisisMark {
  /** Unix seconds the current crisis began. */
  since: number;
  /** Unix seconds of the latest move at or over CRISIS_MOVE_PCT. */
  lastBreach: number;
  movePct: number;
  feed: string;
}

/** Fold this tick's largest 5-minute move into the asset's crisis mark. */
export function updateCrisis(prev: CrisisMark | null | undefined, move: { feed: string; movePct: number } | null, nowSecs: number): CrisisMark | null {
  const active = inCrisis(prev, nowSecs) ? prev! : null;
  if (move && move.movePct >= CRISIS_MOVE_PCT) {
    return {
      since: active?.since ?? nowSecs,
      lastBreach: nowSecs,
      movePct: active ? Math.max(active.movePct, move.movePct) : move.movePct,
      feed: active && active.movePct >= move.movePct ? active.feed : move.feed,
    };
  }
  return active;
}

export const inCrisis = (c: CrisisMark | null | undefined, nowSecs: number): boolean =>
  c != null && Number.isFinite(c.lastBreach) && nowSecs - c.lastBreach < CRISIS_CALM_SECS;

export const crisisCalmAt = (c: CrisisMark): number => c.lastBreach + CRISIS_CALM_SECS;

/** The words a refused buyer sees while the asset is in crisis. */
export function crisisRefusal(symbol: Sym, c: CrisisMark, nowSecs: number): string {
  const mins = Math.max(1, Math.ceil((crisisCalmAt(c) - nowSecs) / 60));
  return `Cover on ${symbol} is paused: a price feed moved ${c.movePct.toFixed(1)}% within 5 minutes. New pools open after 15 calm minutes (about ${mins} min from now).`;
}

/** The public risk view of one asset. */
export function assetRisk(symbol: Sym, log: PriceSample[], crisis: CrisisMark | null | undefined, nowMs: number): AssetRisk {
  const nowSecs = Math.floor(nowMs / 1000);
  const realized = realizedSigma(log, nowMs);
  const c = inCrisis(crisis, nowSecs) ? crisis! : null;
  return {
    sigmaEff: sigmaEffective(symbol, realized),
    realizedSigma: realized,
    crisis: c ? { movePct: Number(c.movePct.toFixed(2)), feed: c.feed, calmAt: crisisCalmAt(c) } : null,
  };
}

/**
 * When a pool must stop selling cover and lose the keeper's liquidity before a touch can be
 * sniped (REAL_MONEY_TEST_PLAN §1.2; SOLVENCY_ANTIGAMING_SPEC R-HALT, R-VOL, R-PRICE). Pure: no
 * chain, no network, no clock of its own. keeper/pull.ts acts on the answers.
 *
 * Halt zone. A pool halts when spot comes within its halt distance of the strike. The reference
 * is the feed furthest from the strike (DN: max(mark, oracle); UP: min), so one feed alone cannot
 * halt a pool. The halt distance of a live pool is a flat HALT_PCT (1%, REGIME_BACKTEST §5 item 2:
 * no live pool sells within 1% of its strike), and a live pool only opens outside it
 * (src/lib/engine/strikes.ts: more than 1% away, and at least 1.5% for 5m Fast). A demo pool's is
 *
 *     min(HALT_PCT, HALT_OPEN_SHARE × the strike's distance from spot when the pool opened)
 *
 * so the demo-grade 5m Fast pool at 0.25% is not born halted: it halts once spot has covered half
 * the way to its trigger. A pool whose opening distance is unknown (adopted from chain) gets the
 * flat HALT_PCT.
 *
 * Crisis (REGIME_BACKTEST §5 item 3). Any feed (mark, oracle, Pyth) whose high-to-low range is
 * ≥ 1.5% within 5 minutes, or ≥ 4% within 60 minutes, puts the asset in crisis: every pool on it is
 * pulled and none opens until 20 minutes pass with no such move (the 5-minute hysteresis plus the
 * 15-minute cooldown, CRISIS_CLEAR_SECS).
 *
 * Effective volatility. σ_eff = max(base σ, 1.25 × 15-minute realized σ), from the keeper's own
 * price log read as 1-minute closes: the 1-minute returns REGIME_BACKTEST set its 1.5×/2.0× lines on
 * (it measured 1-minute Binance bars). At the 10-second steps used before, the mark's sub-minute
 * noise was read as volatility, six times as heavily as at 1 minute (BUILD_REVIEW_02671a5 decision f;
 * tests/vol-estimator.test.ts). New pools are seeded at σ_eff and the buy page refuses a pool priced
 * under the touch probability at σ_eff (src/lib/engine/model-floor.ts).
 */
import { DEFAULT_VOL, SECONDS_PER_YEAR } from "../src/lib/engine/barrier";
import { CRISIS_CLEAR_SECS, RISK } from "../src/lib/risk/config";
import type { AssetRisk, Dir, Sym } from "../src/lib/types";

/** Default halt distance, % of the strike (env HALT_PCT): REGIME_BACKTEST §5 item 2's 1.0%. */
export const HALT_PCT_DEFAULT = RISK.HALT_ZONE_PCT;
/** A pool closer than 2 × HALT_PCT at open halts at this share of its opening distance. */
export const HALT_OPEN_SHARE = 0.5;
/** A feed that ranges this much (%, high to low) inside CRISIS_WINDOW_SECS puts the asset in crisis (was 2.5)... */
export const CRISIS_MOVE_PCT = RISK.CRISIS_MOVE_5M_PCT;
export const CRISIS_WINDOW_SECS = 300;
/** ...and so does this much inside CRISIS_LONG_WINDOW_SECS. */
export const CRISIS_MOVE_LONG_PCT = RISK.CRISIS_MOVE_60M_PCT;
export const CRISIS_LONG_WINDOW_SECS = 3600;
/** Crisis ends after this long without another such move: the 5-minute hysteresis plus the 15-minute cooldown (was 900). */
export const CRISIS_CALM_SECS = CRISIS_CLEAR_SECS;
/** Realized volatility window: 15 minutes... */
export const VOL_WINDOW_SECS = 900;
/** ...of 1-minute returns (was 10 s): the bars the 1.5×/2.0× lines were calibrated on. */
export const VOL_STEP_SECS = 60;
/** Fewer 1-minute returns than this and realized σ is not reported... */
export const VOL_MIN_RETURNS = 5;
/**
 * ...nor before the window holds VOL_READY_STEPS steps of at least VOL_READY_STEP_SECS between samples:
 * the start-up rule of the 10-second estimator, kept as it was (about 5 minutes of the keeper's own
 * ticks), so σ starts being reported when it always did, after a restart as on a sparse log.
 */
export const VOL_READY_STEPS = 30;
export const VOL_READY_STEP_SECS = 10;
export const SIGMA_EFF_MULT = 1.25;
/** Samples older than this are dropped from the log: the 60-minute crisis window and the busy-side move need an hour. */
export const LOG_KEEP_SECS = CRISIS_LONG_WINDOW_SECS + 300;

/**
 * HALT_PCT from the environment: a number of percent up to 10, else the default. It can only widen
 * the zone: anything under REGIME_BACKTEST §5's 1.0% reads as 1.0% (it was taken as low as 0.01%).
 */
export function parseHaltPct(raw: string | undefined | null): number {
  if (raw == null || raw.trim() === "") return HALT_PCT_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 10 ? Math.max(RISK.HALT_ZONE_PCT, n) : HALT_PCT_DEFAULT;
}

export const haltPctFromEnv = (): number => parseHaltPct(process.env.HALT_PCT);

/** The strike's distance from spot, % of the strike: what a pool records when it opens. */
export function openDistancePct(spot: number, strike: number): number | null {
  if (!(spot > 0) || !(strike > 0)) return null;
  return (Math.abs(spot - strike) / strike) * 100;
}

/**
 * How close (% of the strike) spot may come to this pool's strike before it halts: HALT_PCT for a
 * live pool; for a demo pool, min(HALT_PCT, half its opening distance).
 */
export function haltDistancePct(openDistPct: number | null | undefined, haltPct: number, live = false): number {
  if (live) return haltPct;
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
  pool: { dir: Dir; strike: number; openDistPct?: number | null; demo: boolean },
  tick: { mark: number; oracle: number },
  haltPct: number,
): HaltCheck | null {
  const distPct = distanceToStrikePct(pool.dir, pool.strike, tick);
  if (distPct == null) return null;
  const limit = haltDistancePct(pool.openDistPct, haltPct, !pool.demo);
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
 * 1-minute closes, as REGIME_BACKTEST measured it on 1-minute bars.
 *
 * A step's close is its last sample with a usable mark, in (b − step, b] for a boundary b on the
 * clock's step grid. Only whole steps count: the newest boundary is the last one at or before
 * `nowMs` and the window opens on the close of the one `windowSecs` earlier, so a full log gives 15
 * returns and the figure moves once a minute, not with each tick's phase against the grid. A step
 * with no sample is skipped (the next return spans the gap, and Σ Δt counts it), and so is a close
 * less than half a step after the one before, so no return is much shorter than a step.
 * Null with fewer than VOL_MIN_RETURNS returns, or before the start-up rule (VOL_READY_STEPS) is met.
 *
 * `stepSecs` is for tests and the calibration script; the keeper uses VOL_STEP_SECS.
 */
export function realizedSigma(
  log: PriceSample[],
  nowMs: number,
  windowSecs: number = VOL_WINDOW_SECS,
  stepSecs: number = VOL_STEP_SECS,
): number | null {
  const stepMs = stepSecs * 1000;
  const end = Math.floor(nowMs / stepMs) * stepMs;
  const start = end - windowSecs * 1000;
  const closes: PriceSample[] = [];
  for (const s of log) {
    if (s.t <= start - stepMs || s.t > end || !usable(s.mark)) continue;
    const last = closes[closes.length - 1];
    if (last && Math.ceil(last.t / stepMs) === Math.ceil(s.t / stepMs)) closes[closes.length - 1] = s;
    else closes.push(s);
  }
  let prev: PriceSample | null = null;
  let sumSq = 0;
  let sumDt = 0;
  let n = 0;
  for (const c of closes) {
    if (prev) {
      const dt = (c.t - prev.t) / 1000;
      if (dt < stepSecs / 2) continue;
      const r = Math.log(c.mark / prev.mark);
      sumSq += r * r;
      sumDt += dt;
      n++;
    }
    prev = c;
  }
  if (n < VOL_MIN_RETURNS || !(sumDt > 0)) return null;
  // The start-up rule, as the 10-second estimator had it: steps of at least VOL_READY_STEP_SECS inside [now − window, now].
  const from = nowMs - windowSecs * 1000;
  let steps = 0;
  let lastT: number | null = null;
  for (const s of log) {
    if (s.t < from || s.t > nowMs || !usable(s.mark)) continue;
    if (lastT != null && s.t - lastT < VOL_READY_STEP_SECS * 1000) continue;
    if (lastT != null) steps++;
    lastT = s.t;
  }
  if (steps < VOL_READY_STEPS) return null;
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
  /** Unix seconds of the latest move at or over its line (CRISIS_MOVE_PCT in 5 min, CRISIS_MOVE_LONG_PCT in 60). */
  lastBreach: number;
  movePct: number;
  feed: string;
  /** The window of the move shown (5 or 60 minutes). Absent on marks stored before the 60-minute rule: 5. */
  windowMins?: number;
}

export interface CrisisMove {
  feed: string;
  movePct: number;
  /** 5 unless given. */
  windowMins?: number;
}

/** The move that crosses its line, if either does: the 5-minute move at CRISIS_MOVE_PCT, else the 60-minute one at CRISIS_MOVE_LONG_PCT. */
export function crisisBreach(move5: { feed: string; movePct: number } | null, move60?: { feed: string; movePct: number } | null): CrisisMove | null {
  if (move5 && move5.movePct >= CRISIS_MOVE_PCT) return { ...move5, windowMins: 5 };
  if (move60 && move60.movePct >= CRISIS_MOVE_LONG_PCT) return { ...move60, windowMins: 60 };
  return null;
}

/**
 * Fold this tick's moves into the asset's crisis mark: the largest 5-minute move, and optionally the
 * largest 60-minute move (keeper/pull.ts passes both).
 */
export function updateCrisis(
  prev: CrisisMark | null | undefined,
  move: { feed: string; movePct: number } | null,
  nowSecs: number,
  move60?: { feed: string; movePct: number } | null,
): CrisisMark | null {
  const active = inCrisis(prev, nowSecs) ? prev! : null;
  const hit = crisisBreach(move, move60);
  if (hit) {
    const keepOld = active != null && active.movePct >= hit.movePct;
    return {
      since: active?.since ?? nowSecs,
      lastBreach: nowSecs,
      movePct: keepOld ? active!.movePct : hit.movePct,
      feed: keepOld ? active!.feed : hit.feed,
      windowMins: keepOld ? (active!.windowMins ?? 5) : (hit.windowMins ?? 5),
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
  return `Cover on ${symbol} is paused: a price feed moved ${c.movePct.toFixed(1)}% within ${c.windowMins ?? 5} minutes. New pools open after ${Math.round(CRISIS_CALM_SECS / 60)} calm minutes (about ${mins} min from now).`;
}

/** The public risk view of one asset. */
export function assetRisk(symbol: Sym, log: PriceSample[], crisis: CrisisMark | null | undefined, nowMs: number): AssetRisk {
  const nowSecs = Math.floor(nowMs / 1000);
  const realized = realizedSigma(log, nowMs);
  const c = inCrisis(crisis, nowSecs) ? crisis! : null;
  return {
    sigmaEff: sigmaEffective(symbol, realized),
    realizedSigma: realized,
    crisis: c ? { movePct: Number(c.movePct.toFixed(2)), feed: c.feed, calmAt: crisisCalmAt(c), windowMins: c.windowMins ?? 5 } : null,
  };
}

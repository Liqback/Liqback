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
import { CRISIS_CLEAR_SECS, RISK, RISK_MODES, VOL_WARMUP_SECS } from "../src/lib/risk/config";
import type { AssetMode, AssetRisk, Dir, RiskMode, Sym } from "../src/lib/types";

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
  /** Absent on a candle close: Phoenix's candles carry the mark only. */
  oracle?: number;
  pyth?: number;
  /**
   * A 1-minute mark close read from Phoenix's candles at start-up (`candleCloses`, keeper/pull.ts
   * `backfillPriceLog`), not a price the keeper saw. It counts for the move rules (5 and 60 minutes) and the
   * busy-side move, and never for realized σ, its start-up rule, `measuringUntilOf` or the feed's age.
   */
  candle?: true;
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
 * Candle closes from a start-up backfill are not read: σ comes from prices the keeper saw itself, so it
 * takes as long to measure after a restart with a backfill as without one.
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
    if (s.t <= start - stepMs || s.t > end || !usable(s.mark) || s.candle) continue;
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
    if (s.t < from || s.t > nowMs || !usable(s.mark) || s.candle) continue;
    if (lastT != null && s.t - lastT < VOL_READY_STEP_SECS * 1000) continue;
    if (lastT != null) steps++;
    lastT = s.t;
  }
  if (steps < VOL_READY_STEPS) return null;
  return Math.sqrt((sumSq / sumDt) * SECONDS_PER_YEAR);
}

/**
 * While realized σ is not measured (`realizedSigma` null, as after a restart): when it should be, in unix
 * seconds, the first price the keeper saw in the σ window + VOL_WARMUP_SECS (a candle close does not count).
 * Null with no such price in the window.
 */
export function measuringUntilOf(log: PriceSample[], nowMs: number, windowSecs: number = VOL_WINDOW_SECS): number | null {
  const from = nowMs - windowSecs * 1000;
  const first = log.find((s) => s.t >= from && s.t <= nowMs && usable(s.mark) && !s.candle);
  return first ? Math.floor(first.t / 1000) + VOL_WARMUP_SECS : null;
}

/**
 * Phoenix's 1-minute mark candles as the keeper's log would have kept them, for a start-up backfill: one
 * sample per complete minute, stamped at the minute's last millisecond, with the minute's close. Closes only:
 * no high or low, no oracle and nothing finer than the minute. A candle still open at `endSec`, or one with
 * no usable close, is left out.
 */
export function candleCloses(rows: readonly { time: number; markClose?: number }[], endSec: number): PriceSample[] {
  const out: PriceSample[] = [];
  for (const c of rows) {
    const startMs = Number(c?.time);
    const close = Number(c?.markClose);
    if (!Number.isFinite(startMs) || !usable(close) || startMs / 1000 + 60 > endSec) continue;
    out.push({ t: startMs + 59_999, mark: close, candle: true });
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Put candle closes in front of the log the keeper has been filling since it started. Only closes older
 * than its first sample go in, so a minute the keeper priced itself is never doubled, and none older than
 * `keepSecs` before the newest price. Returns how many went in.
 */
export function prependCloses(log: PriceSample[], closes: readonly PriceSample[], keepSecs: number = LOG_KEEP_SECS): number {
  const first = log[0]?.t ?? Infinity;
  const newest = Math.max(log[log.length - 1]?.t ?? -Infinity, closes[closes.length - 1]?.t ?? -Infinity);
  const add = closes.filter((s) => s.t < first && s.t >= newest - keepSecs * 1000);
  if (add.length > 0) log.unshift(...add);
  return add.length;
}

/**
 * How many minutes back the 60-minute move rule can see: from now to the oldest price in its window (a
 * candle close stands for its whole minute), up to 60. Short after a restart whose candle backfill failed
 * or came back short, until the keeper has an hour of its own prices.
 */
export function move60SeenMins(log: PriceSample[], nowMs: number, windowSecs: number = CRISIS_LONG_WINDOW_SECS): number {
  const from = nowMs - windowSecs * 1000;
  const oldest = log.find((s) => s.t >= from && s.t <= nowMs);
  if (!oldest) return 0;
  const start = oldest.candle ? oldest.t - 59_999 : oldest.t;
  return Math.min(Math.round(windowSecs / 60), Math.round((nowMs - start) / 60_000));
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

// ---- risk modes (PAUSE_REDUCTION_SPEC §4.2, design P3e; flag RISK_MODES_V2) -----------------------
//
// Four modes per asset instead of the one CRISIS line: NORMAL, ELEVATED, SURGE (cover still sells, on
// surge terms) and HARD (today's CRISIS). The numbers are src/lib/risk/config.ts RISK_MODES; what each
// mode does to a sale or a pool is src/lib/risk/modes.ts. Pure, like the rest of this file: the keeper
// (keeper/pull.ts) keeps the state, and scripts/pause-backtest.ts replays real history through the same
// functions. With the flag off nothing here runs.

/** RISK_MODES_V2: on for "true" or "1", off otherwise (the default). Off, every rule is exactly today's. */
export function riskModesOn(raw: string | undefined | null = process.env.RISK_MODES_V2): boolean {
  const v = raw?.trim().toLowerCase();
  return v === "true" || v === "1";
}

/** One set of triggers: a 5-minute range, a 60-minute range (fresh only, or any), and σ over base σ. */
export interface ModeRules {
  move5Pct: number;
  move60Pct: number;
  /** Count a 60-minute range only while its high or low is inside the last RISK_MODES.FRESH_60M_SECS. */
  fresh60: boolean;
  volX: number;
}

export const SURGE_RULES: ModeRules = Object.freeze({
  move5Pct: RISK_MODES.SURGE_5M_PCT,
  move60Pct: RISK_MODES.SURGE_60M_PCT,
  fresh60: true,
  volX: RISK_MODES.SURGE_VOL_X,
});
export const HARD_RULES: ModeRules = Object.freeze({
  move5Pct: RISK_MODES.HARD_5M_PCT,
  move60Pct: RISK_MODES.HARD_60M_PCT,
  fresh60: true,
  volX: RISK_MODES.HARD_VOL_X,
});
/** Under the crash guard, HARD is today's CRISIS: 1.5% / 5 min, 4% / 60 min (fresh or not), 2.0 × base. */
export const GUARD_HARD_RULES: ModeRules = Object.freeze({
  move5Pct: RISK.CRISIS_MOVE_5M_PCT,
  move60Pct: RISK.CRISIS_MOVE_60M_PCT,
  fresh60: false,
  volX: RISK.CRISIS_X,
});
export const HARD_CLEAR_SECS = RISK_MODES.HARD_CLEAR_MIN * 60;
/** Under the crash guard HARD clears as today's CRISIS does: 20 calm minutes. */
export const GUARD_HARD_CLEAR_SECS = CRISIS_CLEAR_SECS;
export const SURGE_CLEAR_SECS = RISK_MODES.SURGE_CLEAR_MIN * 60;

/** A range and when its winning feed first set its high and its low (ms). */
export interface MoveAt {
  feed: string;
  movePct: number;
  highAt: number;
  lowAt: number;
}

/**
 * `largestMove`, with the time the winning feed first set its high and its low: what the "fresh
 * 60-minute range" reads. The first sample at each extreme, so a price that stops and sits at its low
 * ages out of "fresh" five minutes later (pause-study/modes.cjs takes the first bar too); a new low or
 * high, however small, makes the range fresh again.
 */
export function largestMoveAt(log: PriceSample[], nowMs: number, windowSecs: number = CRISIS_LONG_WINDOW_SECS): MoveAt | null {
  const from = nowMs - windowSecs * 1000;
  let best: MoveAt | null = null;
  for (const feed of ["mark", "oracle", "pyth"] as const) {
    let lo = Infinity;
    let hi = -Infinity;
    let loAt = 0;
    let hiAt = 0;
    for (const s of log) {
      if (s.t < from || s.t > nowMs) continue;
      const v = s[feed];
      if (!usable(v)) continue;
      if (v < lo) {
        lo = v;
        loAt = s.t;
      }
      if (v > hi) {
        hi = v;
        hiAt = s.t;
      }
    }
    if (!(lo > 0) || !(hi >= lo)) continue;
    const movePct = ((hi - lo) / lo) * 100;
    if (!best || movePct > best.movePct) best = { feed, movePct, highAt: hiAt, lowAt: loAt };
  }
  return best;
}

/** Is a 60-minute range fresh at `nowMs`: its high or its low set within RISK_MODES.FRESH_60M_SECS? */
export const isFresh = (m: Pick<MoveAt, "highAt" | "lowAt">, nowMs: number): boolean =>
  nowMs - Math.max(m.highAt, m.lowAt) <= RISK_MODES.FRESH_60M_SECS * 1000;

// ---- the 24-hour crash guard: one bar a minute, in a ring --------------------------------------

/** Minutes in the crash guard's window. */
export const DAY_MINS = RISK_MODES.CRASH_GUARD_WINDOW_SECS / 60;
/**
 * The crash guard reads the 24-hour range only once the ring holds this many of the window's minutes
 * (23 h). Until then (a keeper just started and the candle backfill has not landed) it stays on: today's
 * strict triggers, never looser ones on a day it has not seen.
 */
export const DAY_MIN_COVERAGE = DAY_MINS - 60;

/**
 * 24 hours of 1-minute high/low bars, one slot per minute of the day: the crash guard's memory, so the
 * keeper never keeps 24 hours of raw ticks. Fed by every tick (`noteDayPrice`) and, after a restart, by
 * Phoenix's 1-minute candles (`noteDayBar`).
 */
export interface DayRing {
  /** The unix minute each slot holds (NaN: empty). */
  minute: Float64Array;
  hi: Float64Array;
  lo: Float64Array;
  /** The range over the complete minutes before `cacheMinute`, computed once a minute. */
  cacheMinute: number;
  cacheHi: number;
  cacheLo: number;
  cacheCount: number;
}

export function newDayRing(): DayRing {
  return {
    minute: new Float64Array(DAY_MINS).fill(NaN),
    hi: new Float64Array(DAY_MINS),
    lo: new Float64Array(DAY_MINS),
    cacheMinute: NaN,
    cacheHi: -Infinity,
    cacheLo: Infinity,
    cacheCount: 0,
  };
}

/** Fold a high and a low into the bar of the minute that starts at or before `tMs`. */
export function noteDayBar(ring: DayRing, tMs: number, hi: number, lo: number): void {
  if (!usable(hi) || !usable(lo) || !Number.isFinite(tMs)) return;
  const m = Math.floor(tMs / 60_000);
  const slot = ((m % DAY_MINS) + DAY_MINS) % DAY_MINS;
  if (ring.minute[slot] !== m) {
    // A slot from more than a day ago is overwritten; one from the future (a clock jump) as well.
    ring.minute[slot] = m;
    ring.hi[slot] = hi;
    ring.lo[slot] = lo;
  } else {
    if (hi > ring.hi[slot]) ring.hi[slot] = hi;
    if (lo < ring.lo[slot]) ring.lo[slot] = lo;
  }
  if (m < ring.cacheMinute) ring.cacheMinute = NaN;
}

/** Fold one tick's usable feeds into its minute's bar. */
export function noteDayPrice(ring: DayRing, s: PriceSample): void {
  const feeds = [s.mark, s.oracle, s.pyth].filter(usable);
  if (feeds.length === 0) return;
  noteDayBar(ring, s.t, Math.max(...feeds), Math.min(...feeds));
}

/**
 * The 24-hour high-to-low range (% of the low) over the minutes in (now − 24 h, now], and how many of
 * those minutes the ring holds. The range is null when it holds none.
 */
export function dayRange(ring: DayRing, nowMs: number): { rangePct: number | null; minutes: number } {
  const now = Math.floor(nowMs / 60_000);
  if (ring.cacheMinute !== now) {
    let hi = -Infinity;
    let lo = Infinity;
    let count = 0;
    for (let i = 0; i < DAY_MINS; i++) {
      const m = ring.minute[i];
      if (!(m > now - DAY_MINS && m < now)) continue;
      count++;
      if (ring.hi[i] > hi) hi = ring.hi[i];
      if (ring.lo[i] < lo) lo = ring.lo[i];
    }
    ring.cacheMinute = now;
    ring.cacheHi = hi;
    ring.cacheLo = lo;
    ring.cacheCount = count;
  }
  let hi = ring.cacheHi;
  let lo = ring.cacheLo;
  let minutes = ring.cacheCount;
  const slot = ((now % DAY_MINS) + DAY_MINS) % DAY_MINS;
  if (ring.minute[slot] === now) {
    minutes++;
    if (ring.hi[slot] > hi) hi = ring.hi[slot];
    if (ring.lo[slot] < lo) lo = ring.lo[slot];
  }
  return { rangePct: lo > 0 && hi >= lo ? ((hi - lo) / lo) * 100 : null, minutes };
}

/** Is the crash guard on: a 24-hour range ≥ CRASH_GUARD_24H_PCT, or less than DAY_MIN_COVERAGE minutes read? */
export const crashGuardOn = (day: { rangePct: number | null; minutes: number }): boolean =>
  day.minutes < DAY_MIN_COVERAGE || (day.rangePct != null && day.rangePct >= RISK_MODES.CRASH_GUARD_24H_PCT);

// ---- the mode state machine ------------------------------------------------------------------

/** What set a mode off: a 5- or 60-minute range on a feed, or volatility over base. */
export interface ModeHit {
  trigger: "move5" | "move60" | "vol";
  feed?: string;
  movePct?: number;
  windowMins?: number;
  sigmaRatio?: number;
}

/** One tick's inputs: the 5- and 60-minute ranges, σ over base σ, and the 24-hour range. */
export interface ModeInputs {
  move5: { feed: string; movePct: number } | null;
  move60: MoveAt | null;
  /** 15-minute realized σ over the asset's base σ; null until measured. */
  sigmaRatio: number | null;
  day: { rangePct: number | null; minutes: number };
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** The first of `rules`' triggers these inputs set off (5-minute range, then 60-minute, then volatility), or null. */
export function modeHit(rules: ModeRules, x: ModeInputs, nowMs: number): ModeHit | null {
  if (x.move5 && x.move5.movePct >= rules.move5Pct) return { trigger: "move5", feed: x.move5.feed, movePct: r2(x.move5.movePct), windowMins: 5 };
  if (x.move60 && x.move60.movePct >= rules.move60Pct && (!rules.fresh60 || isFresh(x.move60, nowMs))) {
    return { trigger: "move60", feed: x.move60.feed, movePct: r2(x.move60.movePct), windowMins: 60 };
  }
  if (x.sigmaRatio != null && Number.isFinite(x.sigmaRatio) && x.sigmaRatio > rules.volX) return { trigger: "vol", sigmaRatio: r2(x.sigmaRatio) };
  return null;
}

/** Persisted per asset (keeper/store.ts `modes`), so a restart does not cut a HARD pause's calm minutes short. */
export interface ModeMark {
  /** Unix seconds of the latest HARD trigger, what it was, and when the HARD spell began. */
  hardAt: number | null;
  hard: ModeHit | null;
  hardSince: number | null;
  /** HARD's clear in force: HARD_CLEAR_SECS, or GUARD_HARD_CLEAR_SECS under the crash guard. */
  hardClearSecs: number;
  /** The same for SURGE (a HARD trigger counts as a SURGE one too). */
  surgeAt: number | null;
  surge: ModeHit | null;
  surgeSince: number | null;
  /** The crash guard and the 24-hour range at the last update. */
  guard: boolean;
  dayRangePct: number | null;
  /** The mode at the last update, and since when (unix seconds). */
  mode: RiskMode;
  since: number;
  /** σ over base at the last update (ELEVATED reads it). */
  sigmaRatio: number | null;
}

/**
 * The mode a mark is in at `nowSecs`, with no new tick: HARD until its clear has passed since the last
 * HARD trigger, then SURGE until SURGE_CLEAR_SECS have passed since the last SURGE trigger, then ELEVATED
 * while σ is over RISK.ELEVATED_X × base, else NORMAL.
 */
export function modeAt(mark: ModeMark, nowSecs: number, sigmaRatio: number | null = mark.sigmaRatio): RiskMode {
  if (mark.hardAt != null && nowSecs - mark.hardAt < mark.hardClearSecs) return "HARD";
  if (mark.surgeAt != null && nowSecs - mark.surgeAt < SURGE_CLEAR_SECS) return "SURGE";
  return sigmaRatio != null && sigmaRatio > RISK.ELEVATED_X ? "ELEVATED" : "NORMAL";
}

/**
 * Fold one tick into an asset's mode (PAUSE_REDUCTION_SPEC §4.2; pause-study/modes.cjs at the keeper's
 * tick). HARD uses HARD_RULES and clears after HARD_CLEAR_SECS, or under the crash guard today's strict
 * triggers and 20-minute clear; anything that sets HARD off sets SURGE off too; SURGE uses SURGE_RULES
 * and clears after SURGE_CLEAR_SECS. A stale feed is not folded in here: `modeFor` reads it at the time
 * of asking, and it ends when the price is fresh again (as today).
 */
export function nextModeMark(prev: ModeMark | null | undefined, x: ModeInputs, nowMs: number): ModeMark {
  const now = Math.floor(nowMs / 1000);
  const guard = crashGuardOn(x.day);
  const was = prev ? modeAt(prev, now, x.sigmaRatio) : null;
  const hardClearSecs = guard ? GUARD_HARD_CLEAR_SECS : HARD_CLEAR_SECS;
  const h = modeHit(guard ? GUARD_HARD_RULES : HARD_RULES, x, nowMs);
  const s = h ?? modeHit(SURGE_RULES, x, nowMs);
  const hardOn = prev?.hardAt != null && now - prev.hardAt < hardClearSecs;
  const surgeOn = prev?.surgeAt != null && now - prev.surgeAt < SURGE_CLEAR_SECS;
  const next: ModeMark = {
    hardAt: h ? now : (prev?.hardAt ?? null),
    hard: h ?? prev?.hard ?? null,
    hardSince: h ? (hardOn ? (prev!.hardSince ?? now) : now) : (prev?.hardSince ?? null),
    hardClearSecs,
    surgeAt: s ? now : (prev?.surgeAt ?? null),
    surge: s ?? prev?.surge ?? null,
    surgeSince: s ? (surgeOn ? (prev!.surgeSince ?? now) : now) : (prev?.surgeSince ?? null),
    guard,
    dayRangePct: x.day.rangePct != null ? r2(x.day.rangePct) : null,
    mode: "NORMAL",
    since: now,
    sigmaRatio: x.sigmaRatio != null && Number.isFinite(x.sigmaRatio) ? r2(x.sigmaRatio) : null,
  };
  next.mode = modeAt(next, now, x.sigmaRatio);
  next.since = prev && was === next.mode && prev.mode === next.mode ? prev.since : now;
  return next;
}

/** The trigger's words: "a price feed moved 2.6% within 5 minutes" / "volatility is 3.2x its usual level". */
function hitWords(h: ModeHit | null): string {
  if (!h) return "the market moved fast";
  if (h.trigger === "vol") return `volatility is ${h.sigmaRatio != null ? `${h.sigmaRatio.toFixed(1)}x` : "far over"} its usual level`;
  return `a price feed moved ${(h.movePct ?? 0).toFixed(1)}% within ${h.windowMins ?? 5} minutes`;
}

/** Inputs for one asset's mode at the time of asking. */
export interface ModeForInput {
  /** The asset's mark, null before its first tick. */
  mark: ModeMark | null | undefined;
  nowSecs: number;
  /** Seconds since the keeper last had a fresh price for the asset; null when it never had one. */
  feedAgeSecs: number | null;
  /** σ over base now (null: as of the mark's last update). */
  sigmaRatio?: number | null;
}

/**
 * One asset's risk mode now, as `/state` publishes it and the gates read it: NORMAL, ELEVATED, SURGE or
 * HARD, with the trigger, when it began, when it ends if calm, the crash guard and one sentence. A price
 * older than RISK.STALE_CRISIS_SECS is HARD ("stale") until it is fresh again. Null when the keeper has
 * never had a price for the asset.
 */
export function modeFor(symbol: Sym, a: ModeForInput): AssetMode | null {
  const stale = a.feedAgeSecs != null && a.feedAgeSecs > RISK.STALE_CRISIS_SECS;
  const mark = a.mark ?? null;
  const guard = mark?.guard ?? true;
  const dayRangePct = mark?.dayRangePct ?? null;
  if (stale) {
    return {
      mode: "HARD",
      trigger: "stale",
      since: a.nowSecs - Math.round(a.feedAgeSecs! - RISK.STALE_CRISIS_SECS),
      calmAt: null,
      crashGuard: guard,
      dayRangePct,
      reason: `The ${symbol} price is ${Math.round(a.feedAgeSecs!)} s old: Phoenix has stopped answering. Cover resumes when the price is fresh again.`,
    };
  }
  if (a.feedAgeSecs == null && !mark) return null;
  const ratio = a.sigmaRatio !== undefined ? a.sigmaRatio : (mark?.sigmaRatio ?? null);
  const mode = mark ? modeAt(mark, a.nowSecs, ratio) : ratio != null && ratio > RISK.ELEVATED_X ? "ELEVATED" : "NORMAL";
  const since = mark && mark.mode === mode ? mark.since : a.nowSecs;
  const guardWords = guard
    ? dayRangePct != null && dayRangePct >= RISK_MODES.CRASH_GUARD_24H_PCT
      ? ` The crash guard is on (${symbol} ranged ${dayRangePct.toFixed(1)}% in 24 hours), so the strict pause rules apply.`
      : ""
    : "";
  if (mode === "HARD" && mark?.hardAt != null) {
    const h = mark.hard;
    const calmAt = mark.hardAt + mark.hardClearSecs;
    const mins = Math.max(1, Math.ceil((calmAt - a.nowSecs) / 60));
    return {
      mode,
      trigger: h?.trigger ?? null,
      since: mark.hardSince ?? since,
      calmAt,
      crashGuard: guard,
      dayRangePct,
      ...detail(h),
      reason: `Cover on ${symbol} is paused: ${hitWords(h)}. New cover resumes after ${Math.round(mark.hardClearSecs / 60)} calm minutes (about ${mins} min from now).${guardWords}`,
    };
  }
  if (mode === "SURGE" && mark?.surgeAt != null) {
    const h = mark.surge;
    return {
      mode,
      trigger: h?.trigger ?? null,
      since,
      calmAt: mark.surgeAt + SURGE_CLEAR_SECS,
      crashGuard: guard,
      dayRangePct,
      ...detail(h),
      reason: `${symbol}: surge terms (${hitWords(h)}): 1-hour cover only, strikes at least ${RISK_MODES.SURGE_MIN_STRIKE_PCT}% away, one-third size, and the price includes a fast-market premium.`,
    };
  }
  return {
    mode,
    trigger: null,
    since,
    calmAt: null,
    crashGuard: guard,
    dayRangePct,
    ...(ratio != null ? { sigmaRatio: r2(ratio) } : {}),
    reason:
      mode === "ELEVATED"
        ? `${symbol} volatility is ${ratio != null ? `${ratio.toFixed(1)}x` : "above"} its usual level: no 24-hour cover, and pools stop selling ${RISK_MODES.ELEVATED_HALT_PCT}% from their trigger.`
        : null,
  };
}

function detail(h: ModeHit | null): Pick<AssetMode, "movePct" | "windowMins" | "sigmaRatio"> {
  if (!h) return {};
  if (h.trigger === "vol") return h.sigmaRatio != null ? { sigmaRatio: h.sigmaRatio } : {};
  return { ...(h.movePct != null ? { movePct: h.movePct } : {}), ...(h.windowMins != null ? { windowMins: h.windowMins } : {}) };
}

/** One tick's mode inputs from the keeper's price log and day ring: what keeper/pull.ts and the replays feed `nextModeMark`. */
export function modeInputs(log: PriceSample[], ring: DayRing, nowMs: number, base: number): ModeInputs {
  const realized = realizedSigma(log, nowMs);
  return {
    move5: largestMove(log, nowMs),
    move60: largestMoveAt(log, nowMs, CRISIS_LONG_WINDOW_SECS),
    sigmaRatio: realized != null && base > 0 ? realized / base : null,
    day: dayRange(ring, nowMs),
  };
}

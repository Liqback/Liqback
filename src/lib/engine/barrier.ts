/**
 * One-touch barrier logic: the touch rule the keeper enforces, and the
 * reflection-principle probability used to seed a new cover pool.
 */
import { capitalPhi } from "@pm-amm/sdk/math";
import { RISK } from "../risk/config";
import type { Dir, PriceSource, Sym, TouchRule } from "../types";

/**
 * Base σ per asset, annualised: the floor of σ_eff that seeds pools and the model floor, and the base
 * the volatility regime divides realized σ by (ELEVATED over 1.5×, CRISIS over 2.0×; keeper/halt.ts reads
 * realized σ on 1-minute returns, as these lines were set).
 *
 * SOL's 0.85 is REGIME_BACKTEST's, calibrated on Binance SOL 1-minute bars. BTC's 0.75 and ETH's 0.80
 * (were 0.55 and 0.65, never calibrated) are FINAL_SWEEP_e2ac717 §6's and PAUSE_REDUCTION_SPEC P1's, set
 * so that over the last 90 days (2026-09-07 to 2026-12-05) BTC and ETH spend about SOL's share of minutes
 * over 2× base (BTC 1.9%, ETH 2.1%, SOL 2.1%) and are paused by volatility alone about as often as SOL
 * (2.7% and 2.9% of minutes against SOL's 3.2%; 6.4% and 6.8% at the old bases). Every §6 check passed on Binance
 * 1-minute data run through the keeper's own estimator (`scripts/vol-calibration.ts`, the replay in
 * `scripts/regime-replay-real.ts`); the files, their sha256 and the figures are in
 * `scripts/vol-calibration.data.txt`, and tests/vol-bases.test.ts pins the values. The move rule
 * (1.5% in 5 minutes, 4% in 60) never reads this base.
 */
export const DEFAULT_VOL: Record<Sym, number> = { SOL: 0.85, BTC: 0.75, ETH: 0.8 };

export const SECONDS_PER_YEAR = 365 * 24 * 3600;
export const SEED_BPS_MIN = RISK.SEED_BPS_MIN; // 3% floor so LPs never underprice tail risk
export const SEED_BPS_MAX = RISK.SEED_BPS_MAX;
/** A Pyth price whose conf/price is above this does not count (Phoenix is still used). */
export const PYTH_MAX_CONF_RATIO = 0.005;
/** A Pyth price published longer ago than this does not count. */
export const PYTH_MAX_AGE_MS = 10_000;
/** Rule (b): two feeds at or through K count together only when they are this close to each other. */
export const AGREE_RATIO = 0.003;
/** A cross becomes a touch once it has held over consecutive samples spanning at least this long. */
export const PERSIST_MS = 2_000;
/**
 * Two samples further apart than this are not treated as consecutive: the cross starts over. The watcher
 * rebuilds a gap this long from 1-minute mark candles instead.
 */
export const PERSIST_MAX_GAP_MS = 90_000;

/** P(path touches K before T) for a driftless lognormal: 2·Φ(−|ln(S0/K)| / (σ√T)). */
export function touchProbability(
  spot: number,
  strike: number,
  sigma: number,
  secs: number,
): number {
  if (!(spot > 0) || !(strike > 0) || !(sigma > 0) || !(secs > 0)) return 0;
  const d = Math.abs(Math.log(spot / strike)) / (sigma * Math.sqrt(secs / SECONDS_PER_YEAR));
  return Math.min(1, 2 * capitalPhi(-d));
}

/**
 * A new pool's opening price: clamp(mult × p_model, SEED_BPS_MIN..SEED_BPS_MAX), in basis points.
 * `mult` is SANDBOX_SEED_MULT (1.05) for a demo pool and PRICE_MULT × the busy-side multiplier for a live one
 * (REGIME_BACKTEST §5 items 1 and 5; src/lib/risk/pricing.ts `seedMult`).
 */
export function seedPriceBps(spot: number, strike: number, sigma: number, secs: number, mult = 1): number {
  const m = Number.isFinite(mult) && mult > 0 ? mult : 1;
  const bps = Math.round(touchProbability(spot, strike, sigma, secs) * m * 10_000);
  return Math.max(SEED_BPS_MIN, Math.min(SEED_BPS_MAX, bps));
}

export interface PriceSample {
  mark: number;
  oracle: number;
  pyth?: number;
  /** Pyth confidence interval, same units as price. */
  pythConf?: number;
  /** Pyth's publish_time for `pyth`, unix ms. Without it a Pyth price cannot be shown to be fresh, so it does not count. */
  pythMs?: number;
  /**
   * The keeper holds Phoenix's mark stuck (src/lib/risk/stuck-mark.ts): it does not count, as if Phoenix had
   * not sent it. Rule (a) cannot fire; rule (b) pairs the oracle and Pyth.
   */
  markStuck?: boolean;
}

export type Feed = { source: PriceSource; price: number };

const positive = (x: number | undefined): x is number => x != null && Number.isFinite(x) && x > 0;

/** True when the Pyth price in this sample counts at `nowMs`: published within 10 s, conf/price within 0.5%. */
export function pythUsable(s: PriceSample, nowMs: number): boolean {
  if (!positive(s.pyth) || !positive(s.pythMs)) return false;
  // A publish time well ahead of our clock is as suspect as one well behind it.
  if (Math.abs(nowMs - s.pythMs) > PYTH_MAX_AGE_MS) return false;
  if (s.pythConf != null && !(Number.isFinite(s.pythConf) && s.pythConf >= 0)) return false;
  return s.pythConf == null || s.pythConf / s.pyth <= PYTH_MAX_CONF_RATIO;
}

/** Feeds that count for this sample at `nowMs` (drops a stale or wide Pyth price). */
export function usableSources(s: PriceSample, nowMs: number): Feed[] {
  const out: Feed[] = [];
  if (positive(s.mark) && !s.markStuck) out.push({ source: "phoenix-mark", price: s.mark });
  if (positive(s.oracle)) out.push({ source: "phoenix-oracle", price: s.oracle });
  if (pythUsable(s, nowMs)) out.push({ source: "pyth", price: s.pyth! });
  return out;
}

export interface TouchCheck {
  /** Rule (a): the Phoenix mark is at or through K in this sample. */
  mark: boolean;
  /** Rule (b): two feeds at or through K within AGREE_RATIO of each other (the more extreme of the pair). */
  agree: Feed | null;
  /** This sample qualifies under (a) or (b). One sample is not a touch: see `stepTouch`. */
  crossed: boolean;
  /** The extreme price in the protective direction across the usable feeds. */
  price: number;
  source: PriceSource;
  sampleMin: number;
  sampleMax: number;
}

/**
 * One sample against the touch rule (REAL_MONEY_TEST_PLAN §1.5). A sample qualifies when either
 *   (a) the Phoenix mark is at or through K (≤ K for DN, ≥ K for UP): Phoenix liquidates on mark, so that is
 *       the event the cover insures; or
 *   (b) two of mark, oracle and Pyth are at or through K and within 0.3% of each other.
 * A lone oracle or Pyth print through K is not enough: one bad feed must not pay every pool on that side.
 * A mark the keeper holds stuck (`markStuck`) counts for neither rule: the oracle and Pyth can still agree.
 * Returns null when no feed is usable.
 */
export function checkTouch(dir: Dir, strike: number, sample: PriceSample, nowMs: number): TouchCheck | null {
  const srcs = usableSources(sample, nowMs);
  if (srcs.length === 0) return null;
  const through = (p: number) => (dir === "DN" ? p <= strike : p >= strike);
  const beyond = (a: Feed, b: Feed) => (dir === "DN" ? a.price < b.price : a.price > b.price);
  let lo = srcs[0];
  let hi = srcs[0];
  for (const s of srcs) {
    if (s.price < lo.price) lo = s;
    if (s.price > hi.price) hi = s;
  }
  const pick = dir === "DN" ? lo : hi;
  const mark = srcs.some((s) => s.source === "phoenix-mark" && through(s.price));
  const crossing = srcs.filter((s) => through(s.price));
  let agree: Feed | null = null;
  for (let i = 0; i < crossing.length; i++) {
    for (let j = i + 1; j < crossing.length; j++) {
      const a = crossing[i];
      const b = crossing[j];
      if (Math.abs(a.price - b.price) > AGREE_RATIO * Math.min(a.price, b.price)) continue;
      const more = beyond(b, a) ? b : a;
      if (!agree || beyond(more, agree)) agree = more;
    }
  }
  return {
    mark,
    agree,
    crossed: mark || agree != null,
    price: pick.price,
    source: pick.source,
    sampleMin: lo.price,
    sampleMax: hi.price,
  };
}

/** A sample as the watcher sees it: the prices, plus when it was taken. */
export interface TimedSample extends PriceSample {
  /**
   * When the sample was taken, unix ms: Phoenix's own snapshot time when it gave one, else when it was read.
   * A sample no later than the last one seen is a repeat (a cached or re-served snapshot) and is not counted again.
   */
  atMs: number;
  /** Phoenix's own time for mark and oracle, unix ms, when it gave one. */
  phoenixMs?: number;
}

/** The first sample of a cross that has not yet held for PERSIST_MS. */
export interface CrossStart {
  atMs: number;
  /** Keeper clock (unix s) at that sample. */
  ts: number;
  /** The deciding feed for the rule, at that sample. */
  price: number;
  source: PriceSource;
  mark: number;
  oracle: number;
  /** Present only when Pyth counted in that sample. */
  pyth?: number;
  pythMs?: number;
  phoenixMs?: number;
}

/** What the touch rule carries from one sample to the next (kept with the market, so a restart keeps it). */
export interface CrossState {
  /** Time of the last sample counted (unix ms). */
  lastMs?: number;
  /** Open cross under rule (a). */
  mark?: CrossStart;
  /** Open cross under rule (b). */
  agree?: CrossStart;
}

export interface TouchFired {
  rule: TouchRule;
  first: CrossStart;
  /** The deciding feed at the confirming sample. */
  confirm: Feed & { atMs: number };
}

/**
 * Fold one sample into the cross state. A touch fires when the same rule has held in every sample from the
 * first one that met it to a later one at least PERSIST_MS after it: at least two consecutive samples 2 s
 * apart. A sample where the rule does not hold ends that rule's cross. Both rules firing at once reports
 * "mark". `state` is not modified; the new state is returned.
 */
export function stepTouch(
  state: CrossState | undefined,
  dir: Dir,
  strike: number,
  sample: TimedSample,
  nowMs: number,
  nowSecs: number,
): { state: CrossState; check: TouchCheck | null; fired: TouchFired | null } {
  const prev = state ?? {};
  const check = checkTouch(dir, strike, sample, nowMs);
  if (!check || !Number.isFinite(sample.atMs)) return { state: prev, check, fired: null };
  if (prev.lastMs != null && sample.atMs <= prev.lastMs) return { state: prev, check, fired: null };
  const fresh = prev.lastMs == null || sample.atMs - prev.lastMs <= PERSIST_MAX_GAP_MS;
  const pythCounts = pythUsable(sample, nowMs);
  const next: CrossState = { lastMs: sample.atMs };
  let fired: TouchFired | null = null;
  for (const rule of ["mark", "agree"] as const) {
    const feed: Feed | null = rule === "mark" ? (check.mark ? { source: "phoenix-mark", price: sample.mark } : null) : check.agree;
    if (!feed) continue;
    const open = fresh ? prev[rule] : undefined;
    if (open) {
      next[rule] = open;
      if (!fired && sample.atMs - open.atMs >= PERSIST_MS) {
        fired = { rule: rule === "mark" ? "mark" : "2of3", first: open, confirm: { ...feed, atMs: sample.atMs } };
      }
    } else {
      next[rule] = {
        atMs: sample.atMs,
        ts: nowSecs,
        price: feed.price,
        source: feed.source,
        mark: sample.mark,
        oracle: sample.oracle,
        ...(pythCounts ? { pyth: sample.pyth, pythMs: sample.pythMs } : {}),
        ...(sample.phoenixMs != null ? { phoenixMs: sample.phoenixMs } : {}),
      };
    }
  }
  return { state: next, check, fired };
}

export function updateExtremes(
  prev: { minPx: number | null; maxPx: number | null },
  sampleMin: number,
  sampleMax: number,
): { minPx: number; maxPx: number } {
  return {
    minPx: prev.minPx == null ? sampleMin : Math.min(prev.minPx, sampleMin),
    maxPx: prev.maxPx == null ? sampleMax : Math.max(prev.maxPx, sampleMax),
  };
}

/**
 * One-touch barrier logic: the touch rule the keeper enforces, and the
 * reflection-principle probability used to seed a new cover pool.
 */
import { capitalPhi } from "@pm-amm/sdk/math";
import type { Dir, PriceSource, Sym } from "../types";

/** Default annualised vol used to seed pools. */
export const DEFAULT_VOL: Record<Sym, number> = { SOL: 0.85, BTC: 0.55, ETH: 0.65 };

export const SECONDS_PER_YEAR = 365 * 24 * 3600;
export const SEED_BPS_MIN = 300; // 3% floor so LPs never underprice tail risk
export const SEED_BPS_MAX = 9500;
/** Pyth samples with conf/price above this are skipped (Phoenix is still used). */
export const PYTH_MAX_CONF_RATIO = 0.02;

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

export function seedPriceBps(spot: number, strike: number, sigma: number, secs: number): number {
  const bps = Math.round(touchProbability(spot, strike, sigma, secs) * 10_000);
  return Math.max(SEED_BPS_MIN, Math.min(SEED_BPS_MAX, bps));
}

export interface PriceSample {
  mark: number;
  oracle: number;
  pyth?: number;
  /** Pyth confidence interval, same units as price. */
  pythConf?: number;
}

/** Sources that count for this sample (drops an untrustworthy Pyth tick). */
export function usableSources(s: PriceSample): { source: PriceSource; price: number }[] {
  const out: { source: PriceSource; price: number }[] = [];
  if (Number.isFinite(s.mark) && s.mark > 0) out.push({ source: "phoenix-mark", price: s.mark });
  if (Number.isFinite(s.oracle) && s.oracle > 0)
    out.push({ source: "phoenix-oracle", price: s.oracle });
  if (s.pyth != null && Number.isFinite(s.pyth) && s.pyth > 0) {
    const confOk = s.pythConf == null || s.pythConf / s.pyth <= PYTH_MAX_CONF_RATIO;
    if (confOk) out.push({ source: "pyth", price: s.pyth });
  }
  return out;
}

export interface TouchCheck {
  touched: boolean;
  /** The extreme price in the protective direction for this sample. */
  price: number;
  source: PriceSource;
  sampleMin: number;
  sampleMax: number;
}

/**
 * Conservative touch rule (protects the insured): a DN barrier is touched when
 * the LOWEST of mark/oracle/pyth is at or below K; an UP barrier when the
 * HIGHEST is at or above K. Phoenix liquidates on mark, so reading both mark
 * and oracle means a basis gap can never leave a liquidated trader unpaid.
 */
export function checkTouch(dir: Dir, strike: number, sample: PriceSample): TouchCheck | null {
  const srcs = usableSources(sample);
  if (srcs.length === 0) return null;
  let lo = srcs[0];
  let hi = srcs[0];
  for (const s of srcs) {
    if (s.price < lo.price) lo = s;
    if (s.price > hi.price) hi = s;
  }
  const pick = dir === "DN" ? lo : hi;
  const touched = dir === "DN" ? pick.price <= strike : pick.price >= strike;
  return {
    touched,
    price: pick.price,
    source: pick.source,
    sampleMin: lo.price,
    sampleMax: hi.price,
  };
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

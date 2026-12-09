/**
 * Premium sizing. Every number comes from `quoteSwap` in the Predict kit
 * (reserves rescaled to now, 2% fee included) — never from the fee-unaware
 * `estimateSwapOutput`, which over-promises and fails with SlippageExceeded.
 */
import type { MarketAccount } from "@pm-amm/sdk";
import { phi, phiInv } from "@pm-amm/sdk/math";
import { marketState, minOutput, quoteSwap } from "../pmamm-kit/pm-amm-helpers";

export const SLIPPAGE_BPS = 100;
export const SEARCH_STEPS = 15;
/** A quote is stale after this long: L_eff decays and price moves. */
export const QUOTE_TTL_MS = 20_000;

export interface PremiumSolution {
  /** mUSDC the trader pays, raw 6dp. */
  premiumRaw: number;
  /** YES the trader receives, raw 6dp (>= the target). */
  outRaw: number;
  feeRaw: number;
  /** Slippage-protected floor passed to send.swap. */
  minOutRaw: number;
}

/**
 * Smallest mUSDC input whose quote delivers at least `yStarRaw` YES.
 *
 * A YES token can never cost more than $1 plus the 2% fee, so the answer lies
 * in (0, yStar·1.03]. A coarse geometric scan finds the first input that fills
 * the order, then 15 bisection steps tighten it. Returns null when the pool
 * cannot fill the order at any price (too thin / about to expire).
 */
export function solvePremium(
  market: MarketAccount,
  yStarRaw: number,
  now = Math.floor(Date.now() / 1000),
): PremiumSolution | null {
  if (!(yStarRaw > 0)) return null;
  const quote = (usdcIn: number) => quoteSwap(market, "usdcToYes", usdcIn, now);
  const cap = Math.ceil(yStarRaw * 1.03);

  let lo = 0;
  let hi = Math.max(1, Math.ceil(yStarRaw / 256));
  let filled = false;
  for (let i = 0; i < 12; i++) {
    if (quote(hi).out >= yStarRaw) {
      filled = true;
      break;
    }
    lo = hi;
    if (hi >= cap) break;
    hi = Math.min(cap, hi * 2);
  }
  if (!filled) return null;

  let best: PremiumSolution | null = null;
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const mid = Math.floor((lo + hi) / 2);
    if (mid <= lo) break;
    const q = quote(mid);
    if (q.out >= yStarRaw) {
      best = { premiumRaw: mid, outRaw: q.out, feeRaw: q.fee, minOutRaw: minOutput(q, SLIPPAGE_BPS) };
      hi = mid;
    } else {
      lo = mid;
    }
  }
  if (!best) {
    const q = quote(hi);
    best = { premiumRaw: hi, outRaw: q.out, feeRaw: q.fee, minOutRaw: minOutput(q, SLIPPAGE_BPS) };
  }
  return best;
}

/**
 * Largest mUSDC input whose quote at `now` delivers at most `yMaxRaw` YES (the per-cover cap). A fill
 * lands after it is quoted, and a pm-AMM pool's liquidity decays toward expiry, so the same input buys
 * fewer YES by then: sized at the real time, the landed payout stays at or under the cap. Null when the
 * pool cannot fill even the cap at any price.
 */
export function solvePremiumAtMost(
  market: MarketAccount,
  yMaxRaw: number,
  now = Math.floor(Date.now() / 1000),
): PremiumSolution | null {
  const over = solvePremium(market, yMaxRaw, now);
  if (!over) return null;
  if (over.outRaw <= yMaxRaw) return over;
  const quote = (usdcIn: number) => quoteSwap(market, "usdcToYes", usdcIn, now);
  // over.premiumRaw buys more than the cap; find the largest input under it that does not.
  let hi = over.premiumRaw;
  let lo = Math.max(0, Math.floor(hi * 0.97));
  while (lo > 0 && quote(lo).out > yMaxRaw) lo = Math.floor(lo / 2);
  for (let i = 0; i < 40 && hi - lo > 1; i++) {
    const mid = Math.floor((lo + hi) / 2);
    if (quote(mid).out <= yMaxRaw) lo = mid;
    else hi = mid;
  }
  if (!(lo > 0)) return null;
  const q = quote(lo);
  return { premiumRaw: lo, outRaw: q.out, feeRaw: q.fee, minOutRaw: minOutput(q, SLIPPAGE_BPS) };
}

export interface CoverQuote extends PremiumSolution {
  marginUsdc: number;
  /** What cover % applies to: the margin, or the loss at a price-move trigger. */
  coverBaseUsdc: number;
  coverPct: number;
  /** Fixed payout if the barrier is touched, human mUSDC ($1 per YES). */
  payoutUsdc: number;
  premiumUsdc: number;
  /** Premium as % of margin — the headline number. */
  premiumPctOfMargin: number;
  /** payout / premium. */
  payoutMultiple: number;
  /** notional / (margin + premium). */
  effectiveLeverage: number;
  /** Pool's marginal YES price before the trade, 0..1. */
  poolPrice: number;
  /** Average price actually paid per YES, 0..1 (fee + impact included). */
  avgPrice: number;
  /** True when the requested cover was reduced to what the pool can fill. */
  clamped: boolean;
  /** True when the reduction came from the fair-fill guard (pool depth), not the hard cap. */
  depthLimited: boolean;
  /** What was asked for before any cap, human mUSDC. */
  requestedUsdc: number;
  secondsLeft: number;
  quotedAt: number;
}

export interface CoverQuoteInput {
  market: MarketAccount;
  marginUsdc: number;
  /**
   * Price-move cover sizes against the loss at the trigger (notional x move)
   * instead of the margin. Defaults to the margin.
   */
  coverBaseUsdc?: number;
  /** 0.5 | 0.8 | 1.0 */
  alpha: number;
  notionalUsd: number;
  maxPayoutUsdc?: number;
  /** Fair-fill guard: average fill may be at most this multiple of the pool's marginal price. */
  maxImpact?: number;
  now?: number;
  /**
   * When the order is cut to maxPayoutUsdc, it is sized so the fill at this time stays at or under the
   * cap (default `now`). Pass the real time when `now` is a landing estimate (landingNow): the fill
   * lands later than the real time, and later buys fewer YES, so the payout never goes over the cap.
   */
  capAt?: number;
}

/**
 * Fair-fill guard. A pm-AMM pool can only sell about its own depth in YES, and
 * the average price climbs steeply as an order approaches that depth. Rather
 * than sell a trader cover at 2x when the pool's own odds say 30x, Liqback
 * shrinks the order to the largest size that still fills within this multiple
 * of the marginal price, and says so. Deeper pools lift the cap by themselves.
 */
export const MAX_FILL_IMPACT = 2.5;
const GUARD_STEPS = 12;

/** Y* = α · M (or α · loss-at-trigger). One YES pays $1, so shares ARE the payout in dollars. */
export function quoteCover(input: CoverQuoteInput): CoverQuote | null {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const state = marketState(input.market, now);
  if (state.resolved || state.expired) return null;

  const base = input.coverBaseUsdc ?? input.marginUsdc;
  if (!(base > 0)) return null;
  const requestedUsdc = input.alpha * base;
  let payout = requestedUsdc;
  let clamped = false;
  let depthLimited = false;
  if (input.maxPayoutUsdc != null && payout > input.maxPayoutUsdc) {
    payout = input.maxPayoutUsdc;
    clamped = true;
  }
  let yStarRaw = Math.floor(payout * 1_000_000);
  // At the cap the order is sized from above (at most the cap), never from below: the payout shown and the
  // payout that lands never go over MAX_PAYOUT_PER_COVER_USDC. Under it, from below (at least the target).
  // At it exactly counts too: Activate passes the signed payout as the cap, and nothing lands over it.
  const atCap = input.maxPayoutUsdc != null && requestedUsdc >= input.maxPayoutUsdc;
  let sol = atCap ? solvePremiumAtMost(input.market, yStarRaw, input.capAt ?? now) : solvePremium(input.market, yStarRaw, now);
  // Pool too thin for the full order: fall back to the deepest fill it supports.
  for (let i = 0; i < 8 && !sol; i++) {
    yStarRaw = Math.floor(yStarRaw * 0.75);
    clamped = true;
    if (yStarRaw < 1_000_000) return null;
    sol = solvePremium(input.market, yStarRaw, now);
  }
  if (!sol) return null;

  const cap = state.price * (input.maxImpact ?? MAX_FILL_IMPACT);
  const avgOf = (x: PremiumSolution) => (x.outRaw > 0 ? x.premiumRaw / x.outRaw : Infinity);
  if (Number.isFinite(cap) && cap > 0 && avgOf(sol) > cap) {
    // Largest order whose average fill stays inside the guard.
    let lo = 1_000_000;
    let hi = yStarRaw;
    let best: { y: number; sol: PremiumSolution } | null = null;
    for (let i = 0; i < GUARD_STEPS; i++) {
      const mid = Math.floor((lo + hi) / 2);
      const s = solvePremium(input.market, mid, now);
      if (s && avgOf(s) <= cap) {
        best = { y: mid, sol: s };
        lo = mid;
      } else {
        hi = mid;
      }
    }
    if (best) {
      // Round the payout down to a whole dollar: a cleaner promise to read.
      const whole = Math.floor(best.y / 1_000_000) * 1_000_000;
      const rounded = whole >= 1_000_000 ? solvePremium(input.market, whole, now) : null;
      yStarRaw = rounded ? whole : best.y;
      sol = rounded ?? best.sol;
      clamped = true;
      depthLimited = true;
    }
  }

  const premiumUsdc = sol.premiumRaw / 1_000_000;
  // At the cap the order buys at most yStarRaw (within a few micro-mUSDC of it), so the cap is the figure.
  const payoutUsdc = yStarRaw / 1_000_000;
  return {
    ...sol,
    marginUsdc: input.marginUsdc,
    coverBaseUsdc: base,
    coverPct: (payoutUsdc / base) * 100,
    payoutUsdc,
    premiumUsdc,
    premiumPctOfMargin: (premiumUsdc / input.marginUsdc) * 100,
    payoutMultiple: premiumUsdc > 0 ? payoutUsdc / premiumUsdc : 0,
    effectiveLeverage: input.notionalUsd / (input.marginUsdc + premiumUsdc),
    poolPrice: state.price,
    avgPrice: sol.outRaw > 0 ? sol.premiumRaw / sol.outRaw : 0,
    clamped,
    depthLimited,
    requestedUsdc,
    secondsLeft: state.secondsLeft,
    quotedAt: Date.now(),
  };
}

/** Exit quote: sell `yesRaw` YES back to the pool before expiry. */
/**
 * A swap lands a few seconds after it is quoted, and pm-AMM liquidity decays
 * with √(T−t) in between, so the same premium buys slightly fewer YES by then.
 * Quoting the executable order this far ahead makes the fill meet the payout
 * target instead of landing a fraction under it. Measured on a 5m devnet pool:
 * no allowance → −0.08% under target; 6s → +0.52% over. 3s lands just above.
 */
export const LANDING_ALLOWANCE_SECS = 3;
export const landingNow = () => Math.floor(Date.now() / 1000) + LANDING_ALLOWANCE_SECS;

export function quoteExit(market: MarketAccount, yesRaw: number, now?: number) {
  const q = quoteSwap(market, "yesToUsdc", yesRaw, now);
  return { outRaw: q.out, feeRaw: q.fee, minOutRaw: minOutput(q, SLIPPAGE_BPS) };
}

// ---- synthetic pool (indicative quotes before a pool exists) ---------------

const I80F48 = BigInt(1) << BigInt(48);
const toFixed = (v: number): bigint => {
  const whole = Math.floor(v);
  return BigInt(whole) * I80F48 + BigInt(Math.floor((v - whole) * 2 ** 48));
};
const ts = (n: number) => ({ toNumber: () => n });

/**
 * A MarketAccount-shaped object for a pool that would be created right now
 * with `seedUsdc` at `priceBps`. Mirrors the program: the first deposit sets
 * L_0 so that max(reserveYes, reserveNo) == deposit. Used only for an
 * "indicative" quote; the executed quote always reads the real account.
 */
export function syntheticMarket(opts: {
  seedUsdc: number;
  priceBps: number;
  durationSecs: number;
  now?: number;
}): MarketAccount {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const p = opts.priceBps / 10_000;
  const u = phiInv(p);
  const cY = u * p + phi(u);
  const cX = cY - u;
  const seedRaw = opts.seedUsdc * 1_000_000;
  const lEff = seedRaw / Math.max(cX, cY);
  const lZero = lEff / Math.sqrt(opts.durationSecs);
  return {
    endTs: ts(now + opts.durationSecs),
    lastAccrualTs: ts(now),
    lZero: toFixed(lZero),
    reserveYes: toFixed(lEff * cX),
    reserveNo: toFixed(lEff * cY),
    resolved: false,
    winningSide: 0,
  } as unknown as MarketAccount;
}

/** How long, by the pool's age, a pool that just opened keeps its opening price on the card while it is read. */
export const FRESH_POOL_BRIDGE_SECS = 60;

export type PoolSeed = { seedBps: number; seedUsdc: number };

/**
 * The seed an indicative quote is priced from, or null when there is none to use.
 *
 * A "no pool yet" answer carries the seed a new pool would open with. When the next lookup finds a pool
 * that has opened since (often from this wallet's own tap) and its account has not been read yet, the
 * last such seed still prices it: a pool under a minute old is at, or very near, the price it opened
 * at. Without this the quote vanished into "Pricing on pm-AMM…" for the read, the key went dark, and a
 * tap in that moment did nothing. Activate always re-quotes from the real account before signing.
 */
export function indicativeSeed(opts: {
  notFound: Partial<PoolSeed> | null | undefined;
  lastSeed: PoolSeed | null | undefined;
  pool: { createdAt: number } | null | undefined;
  poolRead: boolean;
  now: number;
}): PoolSeed | null {
  const { notFound, lastSeed, pool } = opts;
  if (notFound) return notFound.seedBps && notFound.seedUsdc ? { seedBps: notFound.seedBps, seedUsdc: notFound.seedUsdc } : null;
  if (!pool || opts.poolRead || !lastSeed) return null;
  return opts.now - pool.createdAt <= FRESH_POOL_BRIDGE_SECS ? lastSeed : null;
}

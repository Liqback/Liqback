/**
 * 24h exposure limit (REGIME_BACKTEST §5 item 4). Pure: keeper/core.ts checks it before it opens a
 * live 24h pool, the standing job's pools included.
 *
 *     Σ seed of unresolved live 24h pools + the new pool's seed ≤ MAX_24H_SEED_FRAC × capital
 *
 * The backtest found 24h covers sold in the calm hours between crisis pauses are what still loses
 * money in a multi-day crash, so their share of the book is capped. Capital is what the seed caps
 * use (keeper/limits.ts `seedCapBreach`): the keeper's free mUSDC plus the seed still in its open
 * pools, or the house book's tranche capacity when that is lower. A pool counts until it resolves,
 * even after the keeper has pulled its liquidity: the cover it sold is still outstanding. Demo
 * pools are exempt and do not count.
 */
import { DURATION_SECS } from "../engine/strikes";
import { RISK } from "./config";

/** A pool that lives longer than this is a 24h pool (the next window down is 1h, plus a 25 s pad). */
export const DAY_POOL_MIN_SECS = DURATION_SECS["1h"] * 2;

export const isDayPool = (m: { createdAt: number; endTs: number }): boolean =>
  Number.isFinite(m.createdAt) && Number.isFinite(m.endTs) && m.endTs - m.createdAt > DAY_POOL_MIN_SECS;

const toMicros = (usdc: number): bigint => BigInt(Math.round((Number.isFinite(usdc) ? Math.max(0, usdc) : 0) * 1_000_000));

/** The capital the caps are taken of: free + seeded, or the house book's capacity when lower (null: no book). */
export function capitalUsdc(a: { freeUsdc: number; seededOpenUsdc: number; capacityUsdc?: number | null }): number {
  const wallet = (Number.isFinite(a.freeUsdc) ? Math.max(0, a.freeUsdc) : 0) + (Number.isFinite(a.seededOpenUsdc) ? Math.max(0, a.seededOpenUsdc) : 0);
  if (a.capacityUsdc == null || !Number.isFinite(a.capacityUsdc)) return wallet;
  return Math.min(wallet, Math.max(0, a.capacityUsdc));
}

/** Seed already in unresolved live 24h pools (a pool with no recorded seed counts at `fallbackSeed`). */
export function daySeedOpen(
  pools: Iterable<{ createdAt: number; endTs: number; demo: boolean; resolved: unknown; seedUsdc?: number }>,
  fallbackSeed: number,
): number {
  let sum = 0;
  for (const p of pools) if (!p.demo && !p.resolved && isDayPool(p)) sum += p.seedUsdc ?? fallbackSeed;
  return sum;
}

/** Does a new live 24h pool of `nextSeedUsdc` fit? Exact to the micro-mUSDC, like the seed caps. */
export function dayExposureAllows(a: { daySeedOpenUsdc: number; nextSeedUsdc: number; capitalUsdc: number }): boolean {
  const cap = (toMicros(a.capitalUsdc) * BigInt(Math.round(RISK.MAX_24H_SEED_FRAC * 10_000))) / 10_000n;
  return toMicros(a.daySeedOpenUsdc) + toMicros(a.nextSeedUsdc) <= cap;
}

export const dayExposureRefusal = (): string =>
  `24-hour cover is at its limit: at most ${RISK.MAX_24H_SEED_FRAC * 100}% of the keeper's capital backs open 24h pools. Shorter windows still sell; try 24h again when one settles.`;

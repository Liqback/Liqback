/**
 * Proof of Solvency (F4): the per-pool ledger and the headline badge, as pure
 * functions of what was read from chain. No I/O here (see ./read for the reads).
 *
 * Per open ABG: pool:
 *   backing   mUSDC in the pool's own vault (`client.marketVault(market)`)
 *   owed      YES tokens held outside the pool: the YES mint's supply. pm-AMM keeps
 *             the pool's reserves as numbers, not minted tokens (probe V1), so every
 *             YES token that exists is outside it, and each pays 1 mUSDC on a touch.
 *             This includes any YES the keeper itself holds: conservative.
 *   seed      what the pool's LPs deposited (on-chain `LpPosition.collateralDeposited`)
 *   premiums  mUSDC in the vault beyond the seed (what cover buyers paid, net of fees)
 *   LP result if touched = vault − owed − seed (a loss is at most the seed)
 *
 * A pool is backed when its vault holds at least the larger of the YES and NO
 * supplies (REAL_MONEY_TEST_PLAN invariant I2: whichever way it settles, every
 * winning token outside the pool is paid). Owed-if-touched is the YES side.
 * A pool short by less than 0.01 mUSDC (DUST_MAX_RAW) is `dust`: pm-AMM's withdraw
 * rounding left an LP a few micro-tokens the vault never held. Its exact gap is
 * kept (`gapUsd`) and shown; 0.01 or more short is `underfunded`.
 *
 * Badge: FULLY BACKED only if the rule is confirmed, the pool list was read, every
 * pool was read, and every pool is backed. Any failed read is UNKNOWN, a pool
 * short of either side by 0.01 mUSDC or more is UNDERFUNDED. Otherwise, any dust
 * pool makes it BACKED · ROUNDING DUST, with the total gap and the cause in the
 * reason. Never green by default.
 *
 * A pool whose LPs have all left (the keeper pulls its liquidity after a touch)
 * has no LP exposure: its seed and LP figures are 0 and it is marked `pulled`.
 */
import { DUST_CAUSE, DUST_MAX_RAW } from "../../config/safety";
import type { Dir, PullReason, Sym } from "../types";

export const RAW_PER_USDC = 1_000_000;
const usd = (raw: number): number => Math.round(raw) / RAW_PER_USDC;

/** A gap in mUSDC to the micro-unit, without trailing zeros: 0.000119, 0.0099, 0.01. */
export const fmtGap = (gapUsd: number): string =>
  gapUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** Backed, rounding dust (short by less than DUST_MAX_RAW raw units) or underfunded, from raw 6-dp integers. */
export function backingStatus(vaultRaw: number, owedRaw: number): "backed" | "dust" | "underfunded" {
  const gap = Math.round(owedRaw) - Math.round(vaultRaw);
  return gap <= 0 ? "backed" : gap < DUST_MAX_RAW ? "dust" : "underfunded";
}

/** The keeper's view of a pool (from /api/keeper/state). */
export interface PoolMeta {
  pda: string;
  name: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  endTs: number;
  demo: boolean;
  /** The keeper recorded a touch: the pool will settle YES. */
  touched: boolean;
  /** Why the keeper pulled its liquidity, and when (unix seconds): B7's line above a ledger of pulled pools. */
  pullReason?: PullReason | null;
  pulledAt?: number | null;
}

/** What one batched chain read found for a pool (raw 6-dp integers). */
export interface PoolChain {
  vault: string;
  yesMint: string;
  noMint: string;
  vaultRaw: number;
  yesSupplyRaw: number;
  noSupplyRaw: number;
  resolved: boolean;
  /** Deposits of every LP still in the pool, or null when another LP's could not be read. */
  lpDepositRaw: number | null;
  /** No LP shares left in the pool (all liquidity withdrawn). */
  lpPulled: boolean;
  /** The keeper's own deposit (0 when it holds no shares, e.g. after pulling its liquidity). */
  keeperDepositRaw: number;
  /** Keeper LP shares ÷ all LP shares, 0..1. */
  keeperShareFrac: number;
}

export type PoolRead = { ok: true; chain: PoolChain } | { ok: false; error: string };

export type PoolStatus = "backed" | "dust" | "underfunded" | "unknown";

export interface LedgerPool extends PoolMeta {
  status: PoolStatus;
  /** Past its end and waiting for resolution. */
  ended: boolean;
  /** Every LP has withdrawn: no LP exposure left (see the header). */
  pulled: boolean;
  vault: string | null;
  yesMint: string | null;
  backingUsd: number | null;
  owedUsd: number | null;
  /** NO tokens held outside the pool (owed if it settles NO). */
  owedIfNotUsd: number | null;
  /** How much less mUSDC the vault holds than the larger token supply: 0 when backed, null when unknown. */
  gapUsd: number | null;
  /** All LPs' deposits. */
  seedUsd: number | null;
  keeperSeedUsd: number | null;
  premiumsUsd: number | null;
  /** What the LPs get back minus what they put in, if the pool settles YES (negative = loss). */
  lpIfTouchedUsd: number | null;
  maxLpLossUsd: number | null;
  keeperShare: number | null;
  error?: string;
}

export function ledgerPool(meta: PoolMeta, read: PoolRead, now: number): LedgerPool {
  const ended = meta.endTs <= now;
  if (!read.ok) {
    return {
      ...meta,
      status: "unknown",
      ended,
      pulled: false,
      vault: null,
      yesMint: null,
      backingUsd: null,
      owedUsd: null,
      owedIfNotUsd: null,
      gapUsd: null,
      seedUsd: null,
      keeperSeedUsd: null,
      premiumsUsd: null,
      lpIfTouchedUsd: null,
      maxLpLossUsd: null,
      keeperShare: null,
      error: read.error,
    };
  }
  const c = read.chain;
  const valid = [c.vaultRaw, c.yesSupplyRaw, c.noSupplyRaw].every((n) => Number.isFinite(n) && n >= 0);
  if (!valid) return ledgerPool(meta, { ok: false, error: "vault or mint read was not a number" }, now);
  const owed = c.yesSupplyRaw;
  const worst = Math.max(c.yesSupplyRaw, c.noSupplyRaw);
  const base = {
    ...meta,
    status: backingStatus(c.vaultRaw, worst) as PoolStatus,
    ended,
    vault: c.vault,
    yesMint: c.yesMint,
    backingUsd: usd(c.vaultRaw),
    owedUsd: usd(owed),
    owedIfNotUsd: usd(c.noSupplyRaw),
    gapUsd: usd(Math.max(0, worst - c.vaultRaw)),
    keeperShare: c.keeperShareFrac,
  };
  if (c.lpPulled) {
    return { ...base, pulled: true, seedUsd: 0, keeperSeedUsd: 0, premiumsUsd: null, lpIfTouchedUsd: 0, maxLpLossUsd: 0 };
  }
  const seed = c.lpDepositRaw;
  const lpIfTouched = seed == null ? null : c.vaultRaw - owed - seed;
  return {
    ...base,
    pulled: false,
    seedUsd: seed == null ? null : usd(seed),
    keeperSeedUsd: usd(c.keeperDepositRaw),
    premiumsUsd: seed == null ? null : usd(Math.max(0, c.vaultRaw - seed)),
    lpIfTouchedUsd: lpIfTouched == null ? null : usd(lpIfTouched),
    maxLpLossUsd: lpIfTouched == null || seed == null ? null : usd(Math.min(seed, Math.max(0, -lpIfTouched))),
  };
}

const sum = (xs: (number | null)[]): number | null =>
  xs.some((x) => x == null) ? null : Math.round(xs.reduce<number>((a, x) => a + (x as number), 0) * 1e6) / 1e6;

/**
 * "FULLY BACKED · SAFETY PAUSE" is FULLY BACKED while the keeper reports a safety pause (FINAL_SWEEP J5):
 * every pool is backed, and new cover is paused on purpose.
 */
export type Badge = "FULLY BACKED" | "FULLY BACKED · SAFETY PAUSE" | "BACKED · ROUNDING DUST" | "UNDERFUNDED" | "UNKNOWN" | "NO OPEN POOLS";

/**
 * The FULLY BACKED reason, worded for the count: none ("nothing is owed"), the one pool ("holds", "it settles"),
 * or all N ("hold", "they settle"). Its holders are the pool's YES and NO holders: one side is paid at settlement.
 */
export function backedLine(openPools: number): string {
  if (openPools <= 0) return "No cover pool is open right now, so nothing is owed.";
  if (openPools === 1) return "The one open pool holds at least the mUSDC its YES and NO holders would be paid, whichever way it settles.";
  return `All ${openPools} open pools hold at least the mUSDC their YES and NO holders would be paid, whichever way they settle.`;
}

export function ledgerBadge(
  pools: Pick<LedgerPool, "status" | "gapUsd">[],
  o: { listOk: boolean; ruleConfirmed: boolean },
): { badge: Badge; reason: string } {
  if (!o.ruleConfirmed) return { badge: "UNKNOWN", reason: "The backing rule has not been confirmed on chain (probe V1)." };
  if (!o.listOk) return { badge: "UNKNOWN", reason: "The keeper's list of open pools could not be read." };
  const unknown = pools.filter((p) => p.status === "unknown").length;
  if (unknown > 0) return { badge: "UNKNOWN", reason: `${unknown} of ${pools.length} pool${pools.length === 1 ? "" : "s"} could not be read from chain.` };
  if (pools.length === 0) return { badge: "NO OPEN POOLS", reason: backedLine(0) };
  const short = pools.filter((p) => p.status === "underfunded").length;
  if (short > 0) return { badge: "UNDERFUNDED", reason: `${short} of ${pools.length} pool${pools.length === 1 ? "" : "s"} hold less mUSDC than the tokens they could owe.` };
  const dust = pools.filter((p) => p.status === "dust");
  if (dust.length > 0) {
    const gap = sum(dust.map((p) => p.gapUsd));
    return {
      badge: "BACKED · ROUNDING DUST",
      reason:
        `${pools.length === 1 ? "The one open pool holds the mUSDC its" : `All ${pools.length} open pools hold the mUSDC their`} YES and NO holders would be paid, except ` +
        `${gap == null ? "less than 0.01" : fmtGap(gap)} mUSDC of rounding dust in ${dust.length} pool${dust.length === 1 ? "" : "s"}: ${DUST_CAUSE}`,
    };
  }
  return {
    badge: "FULLY BACKED",
    reason: backedLine(pools.length),
  };
}

export interface LedgerTotals {
  pools: number;
  backingUsd: number | null;
  owedUsd: number | null;
  seedUsd: number | null;
  premiumsUsd: number | null;
  maxLpLossUsd: number | null;
}

export function ledgerTotals(pools: LedgerPool[]): LedgerTotals {
  return {
    pools: pools.length,
    backingUsd: sum(pools.map((p) => p.backingUsd)),
    owedUsd: sum(pools.map((p) => p.owedUsd)),
    seedUsd: sum(pools.map((p) => p.seedUsd)),
    // A pulled pool's premiums left with the keeper's tokens: they are not in the pool any more.
    premiumsUsd: sum(pools.map((p) => (p.pulled ? 0 : p.premiumsUsd))),
    maxLpLossUsd: sum(pools.map((p) => p.maxLpLossUsd)),
  };
}

export interface SideShare {
  side: string;
  pools: number;
  /** null when a pool on this side could not be read. */
  seedUsd: number | null;
  /** Share of keeper capital, 0..1 (null when capital or the seed is unknown). */
  share: number | null;
}

export interface KeeperCapital {
  /** Free keeper mUSDC + what it has seeded into the open pools. */
  capitalUsd: number | null;
  deployedUsd: number | null;
  deployedShare: number | null;
  /** Pools of one asset and direction touch together: their seeds are one correlated position. */
  sides: SideShare[];
}

export function keeperCapital(pools: LedgerPool[], keeperUsdc: number | null): KeeperCapital {
  const deployed = sum(pools.map((p) => p.keeperSeedUsd));
  const capital = deployed == null || keeperUsdc == null ? null : Math.round((keeperUsdc + deployed) * 1e6) / 1e6;
  const bySide = new Map<string, { pools: number; seeds: (number | null)[] }>();
  for (const p of pools) {
    const key = `${p.symbol} ${p.dir === "DN" ? "long cover" : "short cover"}`;
    const s = bySide.get(key) ?? { pools: 0, seeds: [] };
    s.pools += 1;
    s.seeds.push(p.keeperSeedUsd);
    bySide.set(key, s);
  }
  const share = (x: number | null) => (x != null && capital && capital > 0 ? x / capital : null);
  return {
    capitalUsd: capital,
    deployedUsd: deployed,
    deployedShare: share(deployed),
    sides: [...bySide.entries()]
      .map(([side, s]) => {
        const seed = sum(s.seeds);
        return { side, pools: s.pools, seedUsd: seed, share: share(seed) };
      })
      .sort((a, b) => (b.seedUsd ?? -1) - (a.seedUsd ?? -1) || a.side.localeCompare(b.side)),
  };
}

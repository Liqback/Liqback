/**
 * `/proof`: every figure the page derives, as pure functions of the three answers the site already
 * reads. Nothing here fetches, and nothing is typed in: a figure that could not be read is null, and
 * the page says "unavailable" for it. A zero stays 0.
 *
 *   /api/stats            keeper GET /stats (keeper/stats.ts PublicStats): pools, settlement, swaps, claims
 *   /api/safety           the solvency ledger (src/lib/safety/report.ts SafetyReport): every open pool's
 *                         vault against what it owes, read from devnet, plus the keeper's balances and runway
 *   /api/keeper/state     keeper GET /state (KeeperState): its recent pools and trades, for the explorer links
 */
import type { PublicStats } from "@keeper/stats";
import type { SafetyReport } from "../safety/report";
import type { KeeperMarket, PolicyEvent } from "../types";

const count = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
const amount = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
const stamp = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null);

// ---- markets -------------------------------------------------------------------

export interface MarketFigures {
  /** The keeper's clock when it answered (unix seconds). */
  asOf: number | null;
  /** "recent": an older keeper answered with its last pools only; settlement is then over `counted` pools. */
  scope: PublicStats["scope"];
  counted: number | null;
  created: number | null;
  settled: number | null;
  settledYes: number | null;
  settledNo: number | null;
  open: number | null;
  /** Mean seconds from a pool's end to its resolve transaction; null when no pool has one on record. */
  lagSecs: number | null;
  lagSamples: number | null;
}

/** Markets created and settled, and the settle lag; null when /api/stats was not read. */
export function marketFigures(s: PublicStats | null | undefined): MarketFigures | null {
  if (!s || !s.pools) return null;
  const p = s.pools;
  const lagSamples = count(p.lagSamples);
  return {
    asOf: stamp(s.now),
    scope: s.scope === "recent" ? "recent" : "all-time",
    counted: count(p.counted),
    created: count(p.created),
    settled: count(p.settled),
    settledYes: count(p.settledYes),
    settledNo: count(p.settledNo),
    open: count(p.open),
    // No sample is "none yet", never a lag of 0.
    lagSecs: lagSamples != null && lagSamples > 0 ? amount(p.avgSettleLagSecs) : null,
    lagSamples,
  };
}

// ---- payouts -------------------------------------------------------------------

export interface PayoutFigures {
  /** Pools that settled YES: the price touched the strike, so cover in them paid 1 mUSDC a token. */
  poolsPaid: number | null;
  /** Claims by outside wallets on live pools (the claims traction counts), and their mUSDC. */
  outsideClaims: number | null;
  outsideClaimedUsd: number | null;
  /** Cover outside wallets held on live pools when the price touched (mUSDC). */
  outsideLockedUsd: number | null;
}

/** Payouts; null when /api/stats was not read. */
export function payoutFigures(s: PublicStats | null | undefined): PayoutFigures | null {
  if (!s || !s.pools) return null;
  return {
    poolsPaid: count(s.pools.settledYes),
    outsideClaims: count(s.lists?.claims?.total),
    outsideClaimedUsd: amount(s.traction?.payoutsClaimedUsd),
    outsideLockedUsd: amount(s.traction?.payoutsLockedUsd),
  };
}

// ---- solvency, live ------------------------------------------------------------

export interface SolvencyNow {
  /** When the ledger was built (unix seconds). */
  asOf: number | null;
  /**
   * False when the count cannot be stated at all: the keeper's list of open pools was not read, or
   * the backing rule is not confirmed. Every count below is then null.
   */
  counted: boolean;
  /** Why not, in the ledger's own words. */
  reason: string | null;
  open: number | null;
  backed: number | null;
  /** Short by less than 0.01 mUSDC: pm-AMM's withdraw rounding (src/config/safety.ts DUST_MAX_RAW). */
  dust: number | null;
  /** Short by 0.01 mUSDC or more. */
  underfunded: number | null;
  /** Listed by the keeper but not read from chain: their state is not known, so they are in no other count. */
  unread: number | null;
  /** What the underfunded pools are short in total (mUSDC); null when a gap was not given. */
  shortUsd: number | null;
  dustUsd: number | null;
}

/** The live count of underfunded open pools, from the ledger; null when /api/safety was not read. */
export function solvencyNow(r: SafetyReport | null | undefined): SolvencyNow | null {
  if (!r || !Array.isArray(r.pools)) return null;
  const asOf = stamp(r.asOf);
  const unread = r.pools.filter((p) => p.status === "unknown").length;
  // UNKNOWN with every listed pool read: the list itself failed or the rule is unconfirmed.
  if (r.badge === "UNKNOWN" && unread === 0) {
    return { asOf, counted: false, reason: r.reason || null, open: null, backed: null, dust: null, underfunded: null, unread: null, shortUsd: null, dustUsd: null };
  }
  const gaps = (status: "underfunded" | "dust"): number | null => {
    const pools = r.pools.filter((p) => p.status === status);
    if (pools.some((p) => amount(p.gapUsd) == null)) return null;
    return Math.round(pools.reduce((t, p) => t + (p.gapUsd as number), 0) * 1e6) / 1e6;
  };
  return {
    asOf,
    counted: true,
    reason: r.reason || null,
    open: r.pools.length,
    backed: r.pools.filter((p) => p.status === "backed").length,
    dust: r.pools.filter((p) => p.status === "dust").length,
    underfunded: r.pools.filter((p) => p.status === "underfunded").length,
    unread,
    shortUsd: gaps("underfunded"),
    dustUsd: gaps("dust"),
  };
}

/** The underfunded count as the page prints it: the number, with the pools it could not include named. */
export function underfundedText(n: SolvencyNow | null): string {
  if (!n || !n.counted || n.underfunded == null) return "unavailable";
  if (n.unread) return `${n.underfunded} of the ${(n.open ?? 0) - n.unread} pools read`;
  return String(n.underfunded);
}

// ---- explorer links for real events ----------------------------------------------

export interface EventLinks {
  pda: string;
  name: string;
  symbol: KeeperMarket["symbol"];
  dir: KeeperMarket["dir"];
  strike: number;
  endTs: number;
  /** The pool's create transaction. */
  open: string | null;
  /** The keeper's touch receipt (a memo transaction) for a real price touch. */
  touch: string | null;
  /** The resolve transaction. */
  settle: string | null;
  /** A claim on this pool, and whether the claiming wallet is one of ours (the keeper's `test` flag). */
  payout: string | null;
  payoutByOurs: boolean | null;
}

/**
 * One live pool from the keeper's recent window whose events are all real: never a demo pool, and
 * never a pool whose touch came from the demo wick tool. The pool with the most of the four links
 * wins (a pool that touched before one that only opened), then the newest. A claim by an outside
 * wallet is shown before one of ours. Null when the window holds no such pool.
 */
export function pickLivePool(markets: KeeperMarket[] | null | undefined, events: PolicyEvent[] | null | undefined): EventLinks | null {
  if (!Array.isArray(markets)) return null;
  const claims = new Map<string, PolicyEvent>();
  for (const e of Array.isArray(events) ? events : []) {
    if (e.kind !== "claim" || !e.sig) continue;
    const have = claims.get(e.market);
    const better = !have || (Boolean(have.test) && !e.test) || (Boolean(have.test) === Boolean(e.test) && e.ts > have.ts);
    if (better) claims.set(e.market, e);
  }
  let best: { links: EventLinks; score: number } | null = null;
  for (const m of markets) {
    if (m.demo || m.touch?.simulated) continue;
    const claim = claims.get(m.pda) ?? null;
    const links: EventLinks = {
      pda: m.pda,
      name: m.name,
      symbol: m.symbol,
      dir: m.dir,
      strike: m.strike,
      endTs: m.endTs,
      open: m.createSig ?? null,
      touch: m.touch?.memoSig ?? null,
      settle: m.resolved?.sig ?? null,
      payout: claim?.sig ?? null,
      payoutByOurs: claim ? Boolean(claim.test) : null,
    };
    const n = [links.open, links.touch, links.settle, links.payout].filter(Boolean).length;
    if (n === 0) continue;
    const score = n * 1e12 + (Number.isFinite(m.endTs) ? m.endTs : 0);
    if (!best || score > best.score) best = { links, score };
  }
  return best?.links ?? null;
}

// ---- the keeper ----------------------------------------------------------------

export interface KeeperFigures {
  asOf: number | null;
  address: string | null;
  sol: number | null;
  usdc: number | null;
}

/** The keeper's balances as the ledger read them; null when /api/safety was not read. */
export function keeperFigures(r: SafetyReport | null | undefined): KeeperFigures | null {
  if (!r || !r.keeper) return null;
  return { asOf: stamp(r.asOf), address: r.keeper.address ?? null, sol: amount(r.keeper.sol), usdc: amount(r.keeper.usdc) };
}

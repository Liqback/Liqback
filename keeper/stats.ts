/**
 * The public numbers: the home page's devnet proof strip, the traction bar and the /stats page
 * (GET /stats on the worker, /api/stats on the site). Pure: no chain, no SDK, no environment.
 * Everything is computed from what the keeper indexed from chain (its ABG: pools and the
 * transactions on them), so every rule here is unit-tested.
 *
 * Traction (R-TRACT-1, SOLVENCY_ANTIGAMING_SPEC §2.9) counts a trade only when all of these hold:
 *   - the wallet is a user: never the keeper, the test family derived from its key or a wallet
 *     listed in TRACTION_EXCLUDE_WALLETS                                      → else "not-user"
 *   - the pool is one the keeper knows (its own ABG: pool)                    → else "unknown-pool"
 *   - the pool is live, not a ":D" demo pool (the wick there is simulated)    → else "demo"
 *   - the wallet never held more cover in that pool than the per-policy cap
 *     plus the 1% fill allowance (a buyer straight on-chain, past the site)   → else "over-insured"
 * The spec's fuller over-insured test (cover ≤ α × the wallet's recorded Phoenix collateral)
 * needs a per-wallet collateral record the server does not keep yet; this is the cap check only.
 *
 * Pools are on-chain facts whoever traded in them, so pool counts, settlement and the proof
 * signatures cover every pool, demo pools included (and say which are demo).
 */
import { shareAmountCeiling } from "../src/lib/engine/guards";
import type { Dir, KeeperMarket, PolicyEvent, Sym, Traction } from "../src/lib/types";
import { computeTraction } from "./public";

export type Exclusion = "not-user" | "unknown-pool" | "demo" | "over-insured";
export const EXCLUSIONS: Exclusion[] = ["not-user", "unknown-pool", "demo", "over-insured"];

/**
 * pm-AMM's swap fee on the USDC leg, in basis points (YES↔NO is free). The program splits it
 * 50% to Predict's protocol DAO and 50% to the market creator (for an ABG: pool, the keeper).
 * The SDK's SWAP_FEE_BPS and PROTOCOL_DAO, copied so this module stays free of the SDK
 * (tests/stats.test.ts checks them against the installed build).
 */
export const PM_AMM_FEE_BPS = 200;
/** Predict's protocol DAO, which receives half of every swap fee. */
export const PM_AMM_DAO = "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph";
/** How many links each list on /stats carries (newest first); the total is always given. */
export const STAT_LIST_CAP = 30;

export interface TractionRules {
  /** Wallets that are not users. */
  exclude: Iterable<string | null | undefined>;
  /** The keeper's pools by address (only `demo` is read). */
  markets: Record<string, Pick<KeeperMarket, "demo">>;
  /** The per-policy payout cap the keeper sells (COVER_MAX_PAYOUT_USDC). 0 or less: no over-insured check. */
  maxPayoutUsdc: number;
}

const isTrade = (e: PolicyEvent) => e.kind === "buy" || e.kind === "sell";
const key = (e: Pick<PolicyEvent, "wallet" | "market">) => `${e.wallet}:${e.market}`;

/** Wallet-in-pool pairs whose YES position ever went past the cap (trades taken in time order). */
export function overInsuredPairs(events: PolicyEvent[], maxPayoutUsdc: number): Set<string> {
  const out = new Set<string>();
  const ceiling = shareAmountCeiling(maxPayoutUsdc);
  if (!(ceiling > 0)) return out;
  const held = new Map<string, number>();
  const trades = events.filter(isTrade).slice().sort((a, b) => a.ts - b.ts);
  for (const e of trades) {
    const k = key(e);
    const next = (held.get(k) ?? 0) + (e.kind === "buy" ? e.yes : -e.yes);
    held.set(k, next);
    if (next > ceiling) out.add(k);
  }
  return out;
}

/** Why each event is left out of traction (null: counted), in the events' own order. */
export function exclusions(events: PolicyEvent[], rules: TractionRules): (Exclusion | null)[] {
  const skip = new Set<string>();
  for (const w of rules.exclude) if (w) skip.add(w);
  const over = overInsuredPairs(events, rules.maxPayoutUsdc);
  return events.map((e) => {
    if (skip.has(e.wallet)) return "not-user";
    if (!Object.prototype.hasOwnProperty.call(rules.markets, e.market)) return "unknown-pool";
    if (rules.markets[e.market].demo) return "demo";
    if (over.has(key(e))) return "over-insured";
    return null;
  });
}

/** The events traction counts. */
export function countedEvents(events: PolicyEvent[], rules: TractionRules): PolicyEvent[] {
  const why = exclusions(events, rules);
  return events.filter((_, i) => why[i] === null);
}

/** The traction bar under R-TRACT-1: zero when nothing counts. */
export function countedTraction(events: PolicyEvent[], pools: number, rules: TractionRules): Traction {
  return computeTraction(countedEvents(events, rules), pools, []);
}

/**
 * The feed's events with every left-out one flagged, so a row can say why it is not counted:
 * `test` for a wallet that is not a user (as before), `excluded` for the other reasons.
 * The stored events are not changed.
 */
export function markExcluded(events: PolicyEvent[], rules: TractionRules): PolicyEvent[] {
  const why = exclusions(events, rules);
  return events.map((e, i) => {
    const w = why[i];
    if (w === null) return e;
    if (w === "not-user") return { ...e, test: true };
    return { ...e, excluded: w };
  });
}

/** pm-AMM's fee on one swap, from its on-chain USDC leg: 2% of a buy's input, 2% of a sale's gross. */
export function swapFeeUsd(e: Pick<PolicyEvent, "kind" | "usdc">): number {
  if (e.kind === "buy") return (e.usdc * PM_AMM_FEE_BPS) / 10_000;
  if (e.kind === "sell") return (e.usdc * PM_AMM_FEE_BPS) / (10_000 - PM_AMM_FEE_BPS);
  return 0;
}

// ---- the public answer --------------------------------------------------------

/** One item of a /stats list: a transaction or an account, each a devnet Solscan link. */
export interface StatLink {
  sig?: string;
  account?: string;
  ts: number;
  /** A short note for the row, e.g. "$500.29" or "SOL ↓ 54.21 · YES". */
  note?: string;
  demo?: boolean;
}

export interface StatList {
  total: number;
  /** Newest first, at most STAT_LIST_CAP. */
  items: StatLink[];
}

/** One real recent pool with the four signatures a visitor can check on Solscan. */
export interface ProofPool {
  pda: string;
  name: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  demo: boolean;
  endTs: number;
  side: "yes" | "no" | null;
  /** The touch came from the demo wick tool, not a real price. */
  touchSimulated: boolean;
  create: string | null;
  touch: string | null;
  resolve: string | null;
  claim: string | null;
}

export interface PublicStats {
  ok: true;
  now: number;
  /**
   * "all-time": every pool and trade the keeper has indexed. "recent": an older keeper without
   * GET /stats answered, so pool settlement and traction are over its /state window only.
   */
  scope: "all-time" | "recent";
  /** When the oldest pool counted here was opened (unix seconds). */
  since: number | null;
  keeper: string | null;
  keeperSol: number | null;
  pools: {
    /** Every ABG: pool the keeper opened (demo pools included). */
    created: number;
    demo: number;
    open: number;
    /** Pools in the window these counts are over (all of them for "all-time"). */
    counted: number;
    settled: number;
    settledYes: number;
    settledNo: number;
    /** Mean seconds from expiry to the resolve transaction, over pools with one on record. */
    avgSettleLagSecs: number | null;
    lagSamples: number;
  };
  traction: Traction & {
    premiumsUsd: number;
    feesUsd: number;
    payoutsLockedUsd: number;
    payoutsClaimedUsd: number;
    underwriters: number;
  };
  excluded: { trades: number; byReason: Record<Exclusion, number> };
  pmAmm: {
    markets: number;
    swaps: number;
    volumeUsd: number;
    feesUsd: number;
    /** Half of the counted fees: what went to Predict's protocol DAO (`dao`). */
    feesToDaoUsd: number;
    dao: string;
    /** Every swap in these markets, our own test and demo trades included (not traction). */
    allSwaps: number;
    allVolumeUsd: number;
    allFeesUsd: number;
  };
  proof: ProofPool | null;
  lists: {
    pools: StatList;
    settled: StatList;
    wallets: StatList;
    covers: StatList;
    locked: StatList;
    claims: StatList;
    swaps: StatList;
  };
  rules: { maxPayoutUsdc: number; overInsuredAboveUsdc: number; feeBps: number };
}

export interface StatsInput {
  markets: Record<string, KeeperMarket>;
  events: PolicyEvent[];
  now: number;
  keeper: string | null;
  keeperSol: number | null;
  exclude: Iterable<string | null | undefined>;
  maxPayoutUsdc: number;
  scope?: PublicStats["scope"];
  /** All-time pools created, when `markets` is only a window of them (an older keeper's /state). */
  poolsCreated?: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);

function list(items: StatLink[]): StatList {
  const sorted = items.slice().sort((a, b) => b.ts - a.ts);
  return { total: items.length, items: sorted.slice(0, STAT_LIST_CAP) };
}

const poolNote = (m: Pick<KeeperMarket, "symbol" | "dir" | "strike">) => `${m.symbol} ${m.dir === "DN" ? "↓" : "↑"} ${m.strike}`;

/**
 * The pool whose four signatures the proof strip links: as many of create, touch memo, resolve
 * and claim as one pool has (all four first), a live pool before a demo one, then the newest.
 * A claim by a visitor is shown before the keeper's own seed claim on the same pool.
 */
export function pickProofPool(markets: KeeperMarket[], events: PolicyEvent[], keeper: string | null): ProofPool | null {
  const claims = new Map<string, PolicyEvent>();
  for (const e of events) {
    if (e.kind !== "claim") continue;
    const have = claims.get(e.market);
    const better = !have || (have.wallet === keeper && e.wallet !== keeper) || ((have.wallet === keeper) === (e.wallet === keeper) && e.ts > have.ts);
    if (better) claims.set(e.market, e);
  }
  let best: { p: ProofPool; score: number } | null = null;
  for (const m of markets) {
    const p: ProofPool = {
      pda: m.pda,
      name: m.name,
      symbol: m.symbol,
      dir: m.dir,
      strike: m.strike,
      demo: m.demo,
      endTs: m.endTs,
      side: m.resolved?.side ?? null,
      touchSimulated: Boolean(m.touch?.simulated),
      create: m.createSig ?? null,
      touch: m.touch?.memoSig ?? null,
      resolve: m.resolved?.sig ?? null,
      claim: claims.get(m.pda)?.sig ?? null,
    };
    const links = [p.create, p.touch, p.resolve, p.claim].filter(Boolean).length;
    if (links === 0) continue;
    // links first, then live over demo, then the newest expiry.
    const score = links * 1e12 + (m.demo ? 0 : 1e11) + m.endTs;
    if (!best || score > best.score) best = { p, score };
  }
  return best?.p ?? null;
}

export function computeStats(input: StatsInput): PublicStats {
  const markets = Object.values(input.markets);
  const rules: TractionRules = { exclude: input.exclude, markets: input.markets, maxPayoutUsdc: input.maxPayoutUsdc };
  const why = exclusions(input.events, rules);
  const counted = input.events.filter((_, i) => why[i] === null);
  const byReason = Object.fromEntries(EXCLUSIONS.map((r) => [r, 0])) as Record<Exclusion, number>;
  let excludedTrades = 0;
  input.events.forEach((e, i) => {
    const w = why[i];
    if (w && isTrade(e)) {
      excludedTrades++;
      byReason[w]++;
    }
  });

  // Pools: on-chain facts, every pool counted.
  const settled = markets.filter((m) => m.resolved);
  const lags = settled
    .filter((m) => m.resolved!.sig && m.resolved!.ts >= m.endTs)
    .map((m) => m.resolved!.ts - m.endTs);
  const poolsCreated = input.poolsCreated ?? markets.length;

  // Traction: counted events only.
  const buys = counted.filter((e) => e.kind === "buy");
  const countedFees = sum(counted.filter(isTrade).map(swapFeeUsd));
  const swaps = counted.filter(isTrade);
  const claims = counted.filter((e) => e.kind === "claim");
  const traction = computeTraction(counted, poolsCreated, []);

  // Payouts locked: what each counted wallet still held in a pool when the price touched its strike.
  const held = new Map<string, { wallet: string; market: string; yes: number; ts: number; sig: string }>();
  for (const e of swaps.slice().sort((a, b) => a.ts - b.ts)) {
    const k = key(e);
    const h = held.get(k) ?? { wallet: e.wallet, market: e.market, yes: 0, ts: e.ts, sig: e.sig };
    h.yes += e.kind === "buy" ? e.yes : -e.yes;
    if (e.kind === "buy") {
      h.ts = e.ts;
      h.sig = e.sig;
    }
    held.set(k, h);
  }
  const locked = [...held.values()].filter((h) => {
    const m = input.markets[h.market];
    return h.yes > 1e-6 && m && (m.touch || m.resolved?.side === "yes");
  });

  // Unique wallets: newest activity per counted buyer.
  const lastBuy = new Map<string, number>();
  for (const e of buys) lastBuy.set(e.wallet, Math.max(lastBuy.get(e.wallet) ?? 0, e.ts));
  const underwriters = new Set(counted.filter((e) => e.kind === "lp-deposit").map((e) => e.wallet));

  const allSwaps = input.events.filter(isTrade);
  const since = markets.length ? Math.min(...markets.map((m) => m.createdAt).filter((t) => Number.isFinite(t))) : null;

  return {
    ok: true,
    now: input.now,
    scope: input.scope ?? "all-time",
    since: since != null && Number.isFinite(since) ? since : null,
    keeper: input.keeper,
    keeperSol: input.keeperSol,
    pools: {
      created: poolsCreated,
      demo: markets.filter((m) => m.demo).length,
      open: markets.filter((m) => !m.resolved).length,
      counted: markets.length,
      settled: settled.length,
      settledYes: settled.filter((m) => m.resolved!.side === "yes").length,
      settledNo: settled.filter((m) => m.resolved!.side === "no").length,
      avgSettleLagSecs: lags.length ? Math.round((sum(lags) / lags.length) * 10) / 10 : null,
      lagSamples: lags.length,
    },
    traction: {
      ...traction,
      premiumsUsd: round2(sum(buys.map((e) => e.usdc))),
      feesUsd: round2(countedFees),
      payoutsLockedUsd: round2(sum(locked.map((h) => h.yes))),
      payoutsClaimedUsd: round2(sum(claims.map((e) => e.usdc))),
      underwriters: underwriters.size,
    },
    excluded: { trades: excludedTrades, byReason },
    pmAmm: {
      markets: poolsCreated,
      swaps: swaps.length,
      volumeUsd: round2(sum(swaps.map((e) => e.usdc))),
      feesUsd: round2(countedFees),
      feesToDaoUsd: round2(countedFees / 2),
      dao: PM_AMM_DAO,
      allSwaps: allSwaps.length,
      allVolumeUsd: round2(sum(allSwaps.map((e) => e.usdc))),
      allFeesUsd: round2(sum(allSwaps.map(swapFeeUsd))),
    },
    proof: pickProofPool(markets, input.events, input.keeper),
    lists: {
      pools: list(markets.map((m) => ({ ...(m.createSig ? { sig: m.createSig } : { account: m.pda }), ts: m.createdAt, note: poolNote(m), demo: m.demo }))),
      settled: list(
        settled.map((m) => ({
          ...(m.resolved!.sig ? { sig: m.resolved!.sig } : { account: m.pda }),
          ts: m.resolved!.ts,
          note: `${poolNote(m)} · ${m.resolved!.side.toUpperCase()}`,
          demo: m.demo,
        })),
      ),
      wallets: list([...lastBuy.entries()].map(([wallet, ts]) => ({ account: wallet, ts }))),
      covers: list(buys.map((e) => ({ sig: e.sig, ts: e.ts, note: `$${e.yes.toFixed(2)} cover` }))),
      locked: list(locked.map((h) => ({ sig: h.sig, ts: h.ts, note: `$${h.yes.toFixed(2)} locked` }))),
      claims: list(claims.map((e) => ({ sig: e.sig, ts: e.ts, note: `$${e.usdc.toFixed(2)} claimed` }))),
      swaps: list(swaps.map((e) => ({ sig: e.sig, ts: e.ts, note: `${e.kind} $${e.usdc.toFixed(2)}` }))),
    },
    rules: {
      maxPayoutUsdc: input.maxPayoutUsdc,
      overInsuredAboveUsdc: shareAmountCeiling(input.maxPayoutUsdc),
      feeBps: PM_AMM_FEE_BPS,
    },
  };
}

/** True for a body that is a /stats answer. */
export function isPublicStats(body: unknown): body is PublicStats {
  if (!body || typeof body !== "object") return false;
  const b = body as Partial<PublicStats>;
  return (
    b.ok === true &&
    (b.scope === "all-time" || b.scope === "recent") &&
    typeof b.now === "number" &&
    typeof b.pools === "object" &&
    b.pools !== null &&
    typeof b.traction === "object" &&
    b.traction !== null &&
    typeof b.lists === "object" &&
    b.lists !== null
  );
}

/**
 * Stats from an older keeper's /state (it has no GET /stats): its window of pools and its newest
 * trades, marked "recent". Pools created is still all-time (its traction carries that count).
 * Not-users are the keeper and the wallets it flagged `test`.
 */
export function statsFromState(state: {
  now: number;
  keeper: string | null;
  keeperSol?: number;
  markets: KeeperMarket[];
  events: PolicyEvent[];
  traction: Traction;
  maxPayoutUsdc: number;
}): PublicStats {
  const markets: Record<string, KeeperMarket> = {};
  for (const m of state.markets) markets[m.pda] = m;
  const exclude = [state.keeper, ...state.events.filter((e) => e.test).map((e) => e.wallet)];
  const events = state.events.map(({ test: _t, excluded: _x, ...e }) => e);
  return computeStats({
    markets,
    events,
    now: state.now,
    keeper: state.keeper,
    keeperSol: typeof state.keeperSol === "number" && Number.isFinite(state.keeperSol) ? state.keeperSol : null,
    exclude,
    maxPayoutUsdc: state.maxPayoutUsdc,
    scope: "recent",
    poolsCreated: Math.max(state.traction.pools, state.markets.length),
  });
}

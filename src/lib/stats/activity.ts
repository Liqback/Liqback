/**
 * Wallet profiles and the leaderboard, from what the keeper indexed from chain: its pools (with their touch
 * memos and resolutions) and the trades and claims on them it keeps: its newest EVENT_WINDOW events across all
 * wallets (keeper/store.ts MAX_EVENTS), so an older wallet's first covers can drop out. Pure: the server loads an `Activity`
 * (src/lib/server/activity.ts), these functions shape it.
 *
 * Which wallets count is decided by the keeper, with the same rule /stats uses for traction
 * (keeper/stats.ts `exclusions`, R-TRACT-1): each event arrives flagged by `markExcluded`, `test` when the
 * wallet is not a user (the keeper, the test family derived from its key, TRACTION_EXCLUDE_WALLETS in
 * fly.toml) and `excluded` for a sandbox (":D") pool, a pool the keeper does not know, or an over-insured
 * wallet. The leaderboard reads counted events only, so it ranks exactly the wallets /stats counts.
 * A profile shows its wallet's covers in that window, each one labelled when it is sandbox or not counted.
 */
import type { Dir, KeeperMarket, KeeperState, PolicyEvent, Sym } from "../types";

/** The events the keeper keeps, newest first, across all wallets (keeper/store.ts MAX_EVENTS). */
export const EVENT_WINDOW = 2000;
/** How the pages name that window. */
export const WINDOW_WORDS = `last ${EVENT_WINDOW.toLocaleString("en-US")} events across all wallets`;

/** One pool, as much of it as a profile row needs. */
export interface ActivityMarket {
  pda: string;
  name: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  /** A sandbox pool (":D"): simulated positions, test mUSDC, the wick can be simulated. */
  demo: boolean;
  createdAt: number;
  endTs: number;
  createSig: string | null;
  touch: { ts: number; memoSig: string | null; simulated: boolean } | null;
  resolved: { side: "yes" | "no"; sig: string | null; ts: number } | null;
}

/** A display name and colour a wallet set by signing (src/lib/profile). */
export interface PublicProfile {
  name: string | null;
  colour: string | null;
  issuedAt: number;
}

export interface Activity {
  ok: true;
  now: number;
  /** "window": the keeper's kept events (EVENT_WINDOW). "recent": an older keeper's smaller /state window only. */
  scope: "window" | "recent";
  keeper: string | null;
  markets: Record<string, ActivityMarket>;
  /** Oldest first, each flagged by the keeper's traction rule (see above). */
  events: PolicyEvent[];
  /** Wallets that set a name or colour; hidden ones are left out by the keeper. */
  profiles: Record<string, PublicProfile>;
}

export function slimMarket(m: KeeperMarket): ActivityMarket {
  return {
    pda: m.pda,
    name: m.name,
    symbol: m.symbol,
    dir: m.dir,
    strike: m.strike,
    demo: Boolean(m.demo),
    createdAt: m.createdAt,
    endTs: m.endTs,
    createSig: m.createSig ?? null,
    touch: m.touch ? { ts: m.touch.ts, memoSig: m.touch.memoSig ?? null, simulated: Boolean(m.touch.simulated) } : null,
    resolved: m.resolved ?? null,
  };
}

export function isActivity(body: unknown): body is Activity {
  if (!body || typeof body !== "object") return false;
  const b = body as Partial<Activity>;
  return (
    b.ok === true &&
    (b.scope === "window" || b.scope === "recent") &&
    typeof b.now === "number" &&
    typeof b.markets === "object" &&
    b.markets !== null &&
    Array.isArray(b.events) &&
    typeof b.profiles === "object" &&
    b.profiles !== null
  );
}

/** From an older keeper without GET /activity: its /state window (newest 40 events, already flagged). */
export function activityFromState(state: Pick<KeeperState, "now" | "keeper" | "markets" | "events">): Activity {
  const markets: Record<string, ActivityMarket> = {};
  for (const m of state.markets) markets[m.pda] = slimMarket(m);
  return { ok: true, now: state.now, scope: "recent", keeper: state.keeper, markets, events: state.events.slice().sort((a, b) => a.ts - b.ts), profiles: {} };
}

/** Counted by traction (and so by the leaderboard): not a test wallet, not left out for another reason. */
export const isCounted = (e: Pick<PolicyEvent, "test" | "excluded">): boolean => !e.test && !e.excluded;

const isTrade = (e: PolicyEvent) => e.kind === "buy" || e.kind === "sell";
const round2 = (v: number) => Math.round(v * 100) / 100;
/** A position below this many YES shares is closed (as keeper/stats.ts). */
const DUST = 1e-6;

// ---- one wallet's covers ------------------------------------------------------------------------------------

export type CoverState = "open" | "locked" | "claimed" | "expired" | "sold";

export interface CoverRow {
  market: string;
  /** First buy in this pool (unix seconds). */
  ts: number;
  symbol: Sym | null;
  /** The position it covers: a long (pool pays when the price falls to the strike) or a short. */
  side: "long" | "short" | null;
  strike: number | null;
  /** The pool's window: opened and ends (unix seconds). */
  windowStart: number | null;
  windowEnd: number | null;
  /** mUSDC paid for the cover (every buy in the pool). */
  premium: number;
  /** mUSDC back from selling cover early. */
  soldFor: number;
  /** YES shares bought: what the cover pays if the pool is touched. */
  cover: number;
  /** YES still held now. */
  held: number;
  /** The pool was touched (or resolved YES) while this wallet held cover: its payout is locked. */
  locked: boolean;
  /** What the payout is worth: the YES held (1 mUSDC each) when locked, else 0. */
  lockedUsd: number;
  claimedUsd: number;
  state: CoverState;
  sandbox: boolean;
  /** The touch came from the sandbox's simulated wick, not a real price. */
  simulatedTouch: boolean;
  /** Left out of traction and the leaderboard (a test wallet, a sandbox pool, an unknown pool, over the cap). */
  counted: boolean;
  /** Why it is not counted, in a few words. */
  notCounted: string | null;
  buySigs: string[];
  sellSigs: string[];
  claimSigs: string[];
  touchSig: string | null;
  resolveSig: string | null;
}

export interface WalletTotals {
  covers: number;
  premium: number;
  cover: number;
  lockedUsd: number;
  lockedCount: number;
  claimedUsd: number;
  claimedCount: number;
  /** Rows that are sandbox or otherwise not counted (included in the totals above). */
  notCounted: number;
  sandbox: number;
}

const NOT_COUNTED_WORDS: Record<NonNullable<PolicyEvent["excluded"]> | "test", string> = {
  test: "test wallet, not counted",
  demo: "sandbox, not counted",
  "unknown-pool": "pool not indexed, not counted",
  "over-insured": "over the cover cap, not counted",
};

/** This wallet's covers in the window, newest first, with their totals. Zero covers: zero totals. */
export function walletHistory(a: Pick<Activity, "markets" | "events" | "now">, wallet: string): { rows: CoverRow[]; totals: WalletTotals } {
  const mine = a.events.filter((e) => e.wallet === wallet).slice().sort((x, y) => x.ts - y.ts);
  const byMarket = new Map<string, PolicyEvent[]>();
  for (const e of mine) {
    if (e.kind === "lp-deposit" || e.kind === "lp-withdraw") continue;
    const list = byMarket.get(e.market) ?? [];
    list.push(e);
    byMarket.set(e.market, list);
  }
  const rows: CoverRow[] = [];
  for (const [market, evs] of byMarket) {
    const buys = evs.filter((e) => e.kind === "buy");
    if (buys.length === 0) continue; // a claim or sale with no buy on record: not a cover this index can show
    const m = a.markets[market] ?? null;
    let held = 0;
    for (const e of evs) if (isTrade(e)) held += e.kind === "buy" ? e.yes : -e.yes;
    held = Math.max(0, held);
    const claims = evs.filter((e) => e.kind === "claim");
    const claimedUsd = claims.reduce((t, e) => t + e.usdc, 0);
    const touched = Boolean(m && (m.touch || m.resolved?.side === "yes"));
    // As keeper/stats.ts: a payout is locked when the wallet holds cover in a touched pool (the index does not
    // take a claim off what is held). A claimed cover was locked at least at what it claimed.
    const locked = touched && (held > DUST || claimedUsd > 0);
    const lockedUsd = touched ? Math.max(held > DUST ? held : 0, claimedUsd) : 0;
    const flag = evs.find((e) => !isCounted(e));
    const notCounted = flag ? NOT_COUNTED_WORDS[flag.test ? "test" : flag.excluded!] : null;
    const sold = evs.filter((e) => e.kind === "sell");
    const ended = m ? a.now >= m.endTs || m.resolved != null : false;
    const state: CoverState =
      claimedUsd > 0 ? "claimed" : locked ? "locked" : held <= DUST && sold.length > 0 ? "sold" : ended ? "expired" : "open";
    rows.push({
      market,
      ts: buys[0].ts,
      symbol: m?.symbol ?? null,
      side: m ? (m.dir === "DN" ? "long" : "short") : null,
      strike: m?.strike ?? null,
      windowStart: m?.createdAt ?? null,
      windowEnd: m?.endTs ?? null,
      premium: round2(buys.reduce((t, e) => t + e.usdc, 0)),
      soldFor: round2(sold.reduce((t, e) => t + e.usdc, 0)),
      cover: round2(buys.reduce((t, e) => t + e.yes, 0)),
      held: round2(held),
      locked,
      lockedUsd: round2(lockedUsd),
      claimedUsd: round2(claimedUsd),
      state,
      sandbox: Boolean(m?.demo) || flag?.excluded === "demo",
      simulatedTouch: Boolean(m?.touch?.simulated),
      counted: !flag,
      notCounted,
      buySigs: buys.map((e) => e.sig),
      sellSigs: sold.map((e) => e.sig),
      claimSigs: claims.map((e) => e.sig),
      touchSig: m?.touch?.memoSig ?? null,
      resolveSig: m?.resolved?.sig ?? null,
    });
  }
  rows.sort((x, y) => y.ts - x.ts);
  const sum = (f: (r: CoverRow) => number) => round2(rows.reduce((t, r) => t + f(r), 0));
  return {
    rows,
    totals: {
      covers: rows.length,
      premium: sum((r) => r.premium),
      cover: sum((r) => r.cover),
      lockedUsd: sum((r) => r.lockedUsd),
      lockedCount: rows.filter((r) => r.locked).length,
      claimedUsd: sum((r) => r.claimedUsd),
      claimedCount: rows.filter((r) => r.claimedUsd > 0).length,
      notCounted: rows.filter((r) => !r.counted).length,
      sandbox: rows.filter((r) => r.sandbox).length,
    },
  };
}

// ---- the leaderboard ------------------------------------------------------------------------------------------

export interface LeaderRow {
  rank: number;
  wallet: string;
  /** Cover purchases (counted buys): what /stats calls policies. */
  covers: number;
  /** Sum of YES bought: what /stats calls cover. */
  coverUsd: number;
  /** As /stats: YES a wallet still held in a pool when it was touched. */
  lockedUsd: number;
  claimedUsd: number;
  firstTs: number;
  profile: PublicProfile | null;
}

/**
 * Counted wallets ranked by covers bought, then payouts locked and claimed, then total cover, then who came
 * first. Every figure is computed exactly as keeper/stats.ts computes its traction totals, over the same
 * counted events, so the columns add up to /stats's numbers (tests/leaderboard.test.ts). No counted wallet:
 * an empty list.
 */
export function leaderboard(a: Pick<Activity, "markets" | "events" | "profiles">): LeaderRow[] {
  const counted = a.events.filter(isCounted);
  const rows = new Map<string, Omit<LeaderRow, "rank">>();
  const row = (w: string) => {
    let r = rows.get(w);
    if (!r) {
      r = { wallet: w, covers: 0, coverUsd: 0, lockedUsd: 0, claimedUsd: 0, firstTs: Infinity, profile: a.profiles[w] ?? null };
      rows.set(w, r);
    }
    return r;
  };
  for (const e of counted) {
    if (e.kind === "buy") {
      const r = row(e.wallet);
      r.covers++;
      r.coverUsd += e.yes;
      r.firstTs = Math.min(r.firstTs, e.ts);
    }
  }
  // keeper/stats.ts: held YES per wallet and pool over counted trades in time order; locked when the pool was touched.
  const held = new Map<string, { wallet: string; market: string; yes: number }>();
  for (const e of counted.filter(isTrade).sort((x, y) => x.ts - y.ts)) {
    const k = `${e.wallet}:${e.market}`;
    const h = held.get(k) ?? { wallet: e.wallet, market: e.market, yes: 0 };
    h.yes += e.kind === "buy" ? e.yes : -e.yes;
    held.set(k, h);
  }
  for (const h of held.values()) {
    const m = a.markets[h.market];
    if (h.yes > DUST && m && (m.touch || m.resolved?.side === "yes")) row(h.wallet).lockedUsd += h.yes;
  }
  for (const e of counted) if (e.kind === "claim") row(e.wallet).claimedUsd += e.usdc;
  // A wallet that only claimed or only provided liquidity bought no cover: it is not ranked.
  return [...rows.values()]
    .filter((r) => r.covers > 0)
    .map((r) => ({ ...r, coverUsd: round2(r.coverUsd), lockedUsd: round2(r.lockedUsd), claimedUsd: round2(r.claimedUsd) }))
    .sort((x, y) => y.covers - x.covers || y.lockedUsd + y.claimedUsd - (x.lockedUsd + x.claimedUsd) || y.coverUsd - x.coverUsd || x.firstTs - y.firstTs)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** What the leaderboard leaves out, for its collapsed note: buys by wallets or in pools that are not counted. */
export function notCountedSummary(a: Pick<Activity, "events" | "markets">): { buys: number; wallets: number; sandboxBuys: number; testBuys: number } {
  const left = a.events.filter((e) => e.kind === "buy" && !isCounted(e));
  return {
    buys: left.length,
    wallets: new Set(left.map((e) => e.wallet)).size,
    sandboxBuys: left.filter((e) => e.excluded === "demo" || (!e.test && a.markets[e.market]?.demo)).length,
    testBuys: left.filter((e) => e.test).length,
  };
}

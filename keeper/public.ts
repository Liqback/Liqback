/**
 * What the keeper says about its store to the outside world (pure: no chain,
 * no SDK, no environment), so every rule here can be unit-tested.
 *
 *   listMarkets     the newest `STATE_MARKETS` pools by expiry
 *   stateMarkets    the pool list in `/state`: open and recent pools, and those the feed names
 *   lookupMarket    one pool by address, for pools that have aged out of that list
 *   computeTraction the traction bar, from indexed on-chain events only
 *   markTestEvents  the feed's events, with the ones traction leaves out flagged
 *   pathExtremes    a pool's lowest and highest price, its touch receipt included
 *   coverMarketStatus / isCoverMarketAnswer
 *                   the HTTP status of a find-or-create answer
 */
import type { CoverMarketResponse, KeeperMarket, PolicyEvent, PoolPull, Traction } from "../src/lib/types";

/** How many pools `/state` carries. It is polled every 3 seconds, so it stays small. */
export const STATE_MARKETS = 80;

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const isAddress = (s: unknown): s is string => typeof s === "string" && BASE58_ADDRESS.test(s);

const lowest = (...xs: Array<number | null | undefined>): number | null => {
  const ok = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return ok.length ? Math.min(...ok) : null;
};
const highest = (...xs: Array<number | null | undefined>): number | null => {
  const ok = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return ok.length ? Math.max(...ok) : null;
};

/**
 * A pool's lowest and highest recorded price, with its touch receipt counted in.
 *
 * Normally the receipt is already inside the running min/max: the watcher and
 * the demo wick both fold it in. A touch adopted from the chain is the
 * exception. This process never sampled that price itself (another keeper
 * process with the same key recorded it, or this one lost its store), so its
 * own min/max can sit on the wrong side of a barrier that the receipt says was
 * touched. The receipt is keeper-signed evidence of the same path, so the
 * published path includes it.
 */
export function pathExtremes(m: Pick<KeeperMarket, "minPx" | "maxPx" | "touch">): { minPx: number | null; maxPx: number | null } {
  const t = m.touch;
  return {
    minPx: lowest(m.minPx, t?.min, t?.price),
    maxPx: highest(m.maxPx, t?.max, t?.price),
  };
}

/**
 * A keeper liquidity pull as `/state` shows it (see keeper/pull.ts). While the pull after a touch
 * is still in flight its reason and time are withheld: the state says the pool is closing, not why.
 */
export function publicPull(p: PoolPull): PoolPull {
  const hide = p.state === "pending" && p.reason === "touch";
  return {
    state: p.state,
    reason: hide ? null : p.reason,
    requestedAt: hide ? null : p.requestedAt,
    landedAt: p.landedAt,
    withdrawSig: p.withdrawSig,
    redeemSig: p.redeemSig,
    redeemedUsdc: p.redeemedUsdc,
    ...(p.distPct != null ? { distPct: p.distPct } : {}),
    ...(p.haltPct != null ? { haltPct: p.haltPct } : {}),
    ...(p.movePct != null ? { movePct: p.movePct } : {}),
  };
}

/**
 * Only the public fields: keeper bookkeeping (index cursors, retry counters) stays private.
 * A touch is published only once the keeper's liquidity is out of the pool (REAL_MONEY_TEST_PLAN
 * §1.1: withdraw first, then announce), so it is withheld while a pull is still pending.
 */
export const toPublic = (m: KeeperMarket): KeeperMarket => {
  const touch = m.pull?.state === "pending" ? null : m.touch;
  return {
    pda: m.pda,
    marketId: m.marketId,
    name: m.name,
    symbol: m.symbol,
    dir: m.dir,
    strike: m.strike,
    endTs: m.endTs,
    demo: m.demo,
    createdAt: m.createdAt,
    createSig: m.createSig,
    ...pathExtremes({ minPx: m.minPx, maxPx: m.maxPx, touch }),
    samples: m.samples,
    touch,
    resolved: m.resolved,
    residualsClaimed: m.residualsClaimed,
    ...(m.standing ? { standing: true } : {}),
    ...(m.pull ? { pull: publicPull(m.pull) } : {}),
    // Hyperliquid pools only (absent on every Phoenix pool, so its /state answer is unchanged).
    ...(m.venue ? { venue: m.venue } : {}),
    ...(m.crossCheck ? { crossCheck: m.crossCheck } : {}),
  };
};

/** Open pools first (latest expiry on top), then the most recently closed ones. */
export function listMarkets(markets: Record<string, KeeperMarket>, limit: number = STATE_MARKETS): KeeperMarket[] {
  return Object.values(markets)
    .sort((a, b) => b.endTs - a.endTs)
    .slice(0, limit)
    .map(toPublic);
}

/** A pool that closed less than this long ago stays in `/state`. */
export const STATE_RECENT_SECS = 2 * 3600;
/** `/state` always carries at least this many of the newest pools, however old. */
export const STATE_MIN_MARKETS = 12;

/**
 * The pools `/state` carries: every open one, those that closed in the last STATE_RECENT_SECS,
 * the pools the listed events point at (the feed names them), and never fewer than the newest
 * STATE_MIN_MARKETS. Capped at `limit`, open pools first. Anything older is one GET /market away.
 */
export function stateMarkets(
  markets: Record<string, KeeperMarket>,
  events: Pick<PolicyEvent, "market">[],
  now: number,
  limit: number = STATE_MARKETS,
): KeeperMarket[] {
  const named = new Set(events.map((e) => e.market));
  return Object.values(markets)
    .sort((a, b) => b.endTs - a.endTs)
    .filter((m, i) => i < STATE_MIN_MARKETS || !m.resolved || m.endTs > now - STATE_RECENT_SECS || named.has(m.pda))
    .slice(0, limit)
    .map(toPublic);
}

/**
 * One pool by address. `/state` only lists the newest pools, but a policy page
 * or a shared payout link can point at any pool the keeper still remembers.
 */
export function lookupMarket(markets: Record<string, KeeperMarket>, pda: unknown): KeeperMarket | null {
  if (!isAddress(pda)) return null;
  if (!Object.prototype.hasOwnProperty.call(markets, pda)) return null;
  return toPublic(markets[pda]);
}

type CoverMarketRefusal = Extract<CoverMarketResponse, { ok: false }>["code"];

/**
 * HTTP status of each find-or-create refusal.
 *
 * A refusal that answers the question asked is a 200 with `ok: false`: there is no pool yet
 * (`not-found`), or this position cannot be covered with that trigger (`uninsurable`: the price is
 * already at the liquidation buffer, liquidation is too far to touch in a window, there is no
 * liquidation price). The page reads the body and shows the reason; it never looks at the status.
 * As a 422, every browser logged it as a red "Failed to load resource" line, again on each
 * 10-second lookup, for as long as a position sat near its liquidation line (an insured position
 * after a real fall, or a pasted trader close to liquidation). Only a failure of the service gets
 * an error status.
 */
export const COVER_MARKET_STATUS: Record<CoverMarketRefusal, number> = {
  "not-found": 200,
  uninsurable: 200,
  // The kill switch is on (no sales), or this sale would break a per-policy or per-wallet cap.
  paused: 200,
  capped: 200,
  busy: 429,
  unconfigured: 503,
  underfunded: 503,
  // A sale whose signed quote is missing, forged, expired, or for another wallet or pool (R-API-3).
  quote: 409,
  error: 502,
};

export function coverMarketStatus(r: CoverMarketResponse): number {
  return r.ok ? 200 : (COVER_MARKET_STATUS[r.code] ?? 500);
}

/**
 * True for a body that is an answer, not a failure: a pool, or a refusal whose status is 200.
 * The web route uses it on what the keeper worker sends back, so an older worker's 422 still
 * reaches the browser as a 200.
 */
export function isCoverMarketAnswer(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const { ok, code } = body as { ok?: unknown; code?: unknown };
  if (ok === true) return true;
  return ok === false && typeof code === "string" && Object.prototype.hasOwnProperty.call(COVER_MARKET_STATUS, code) && COVER_MARKET_STATUS[code as CoverMarketRefusal] === 200;
}

/**
 * An error message fit to send to a browser: URLs (an RPC URL can carry an API key) and anything
 * that looks like a key or token are cut out, and it is kept short.
 */
export function redactError(msg: string): string {
  return msg
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(api[-_]?key|token|secret)\s*[=:]\s*\S+/gi, "$1=[hidden]")
    .slice(0, 200);
}

/** A comma / space separated list of wallet addresses from an env var. Anything that is not an address is dropped. */
export function parseWalletList(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(/[\s,]+/).filter(isAddress))];
}

/**
 * The feed's events, with the ones traction leaves out flagged `test`, so the
 * site can say so on the row. Without the flag a visitor sees trades in the
 * feed next to a traction bar that reads zero, and cannot tell why.
 * The stored events are not changed.
 */
export function markTestEvents(events: PolicyEvent[], exclude: Iterable<string | null | undefined>): PolicyEvent[] {
  const skip = new Set<string>();
  for (const w of exclude) if (w) skip.add(w);
  return events.map((e) => (skip.has(e.wallet) ? { ...e, test: true } : e));
}

/**
 * Traction, from indexed on-chain events only. If nothing has happened, it is zero.
 *
 * `exclude` holds wallets that are not users: the keeper itself (its seeding
 * and residual claims are plumbing) and any test wallets the operator lists in
 * TRACTION_EXCLUDE_WALLETS, so automated test runs do not read as adoption.
 * Pools are counted as they are: a pool exists on-chain whoever traded in it.
 */
export function computeTraction(events: PolicyEvent[], pools: number, exclude: Iterable<string | null | undefined>): Traction {
  const skip = new Set<string>();
  for (const w of exclude) if (w) skip.add(w);
  const buys = events.filter((e) => e.kind === "buy" && !skip.has(e.wallet));
  const trades = events.filter((e) => (e.kind === "buy" || e.kind === "sell") && !skip.has(e.wallet));
  return {
    wallets: new Set(buys.map((e) => e.wallet)).size,
    policies: buys.length,
    coverUsd: buys.reduce((t, e) => t + e.yes, 0),
    volumeUsd: trades.reduce((t, e) => t + e.usdc, 0),
    premiumsUsd: buys.reduce((t, e) => t + e.usdc, 0),
    pools,
  };
}

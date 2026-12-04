/**
 * What the keeper says about its store to the outside world (pure: no chain,
 * no SDK, no environment), so every rule here can be unit-tested.
 *
 *   listMarkets     the pool list in `/state`: newest `STATE_MARKETS` by expiry
 *   lookupMarket    one pool by address, for pools that have aged out of that list
 *   computeTraction the traction bar, from indexed on-chain events only
 *   markTestEvents  the feed's events, with the ones traction leaves out flagged
 *   pathExtremes    a pool's lowest and highest price, its touch receipt included
 */
import type { KeeperMarket, PolicyEvent, Traction } from "../src/lib/types";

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

/** Only the public fields: keeper bookkeeping (index cursors, retry counters) stays private. */
export const toPublic = (m: KeeperMarket): KeeperMarket => ({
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
  ...pathExtremes(m),
  samples: m.samples,
  touch: m.touch,
  resolved: m.resolved,
  residualsClaimed: m.residualsClaimed,
});

/** Open pools first (latest expiry on top), then the most recently closed ones. */
export function listMarkets(markets: Record<string, KeeperMarket>, limit: number = STATE_MARKETS): KeeperMarket[] {
  return Object.values(markets)
    .sort((a, b) => b.endTs - a.endTs)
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
    pools,
  };
}

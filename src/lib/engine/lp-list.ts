/**
 * Which pools the Underwrite screen reads from chain, and how the wallet's
 * settled pools are listed.
 *
 * The screen used to read the eight newest pools and nothing else. A pool the
 * wallet had underwritten therefore left the screen, claimed or not, as soon
 * as eight newer pools existed: money still to collect, and no row to collect
 * it from. Pools the wallet is known to have a position in are now always read.
 *
 * Which pools those are is asked of the chain, in one call: every LP position this wallet owns in
 * the program. The first version looked through the keeper's list instead, which carries the
 * newest 80 pools: the same hole, eighty pools further down.
 */

export interface ListedPool {
  pda: string;
  endTs: number;
  resolved?: unknown;
}

export const MAX_CARDS = 8;
/** Settled pools of the wallet's own that are read on every refresh (three batched RPC calls whatever the count). */
export const MAX_MINE = 24;
/**
 * Only when the RPC refuses the one-call search of the program (some plans do): settled pools from
 * the keeper's list looked through instead. That list carries the newest 80 pools, no more.
 */
export const MAX_SCAN = 200;
/** Where the owner's address sits in an LP position account: after the 8-byte account tag. */
export const LP_OWNER_OFFSET = 8;
/** Claimed pools shown before "Show all". */
export const CLAIMED_SHOWN = 3;

const isOpen = (m: ListedPool, now: number) => !m.resolved && m.endTs > now;

/** Settled pools, newest first: where the one-time scan for the wallet's positions looks. */
export function settledPools<T extends ListedPool>(all: T[], now: number, limit = MAX_SCAN): T[] {
  return all
    .filter((m) => !isOpen(m, now))
    .sort((a, b) => b.endTs - a.endTs)
    .slice(0, limit);
}

/**
 * The pools to read: open ones first (soonest to close first), then the newest
 * settled ones, up to eight in all; then every settled pool the wallet is known
 * to have a position in, newest first, that the eight did not already include.
 */
export function poolsToRead<T extends ListedPool>(all: T[], now: number, mine: ReadonlySet<string>): T[] {
  const open = all.filter((m) => isOpen(m, now)).sort((a, b) => a.endTs - b.endTs);
  const settled = settledPools(all, now, all.length);
  const base = [...open, ...settled].slice(0, MAX_CARDS);
  const seen = new Set(base.map((m) => m.pda));
  const own = settled.filter((m) => mine.has(m.pda) && !seen.has(m.pda)).slice(0, MAX_MINE);
  return [...base, ...own];
}

/**
 * Pools the wallet has a position in that the keeper's list does not carry (it lists the newest 80):
 * each is asked for by address. Sorted, so the same set always makes the same request; capped like
 * the wallet's own pools. Anything that is not an Airbag pool comes back unknown and is dropped.
 */
export function unlistedPools(mine: Iterable<string>, listed: ReadonlySet<string>, limit = MAX_MINE): string[] {
  return [...new Set(mine)]
    .filter((pda) => !listed.has(pda))
    .sort()
    .slice(0, limit);
}

/** The keeper's list with the pools asked for by address added, none twice. */
export function withUnlisted<T extends ListedPool>(listed: T[], found: (T | null | undefined)[]): T[] {
  const seen = new Set(listed.map((m) => m.pda));
  const extra: T[] = [];
  for (const m of found) {
    if (!m || seen.has(m.pda)) continue;
    seen.add(m.pda);
    extra.push(m);
  }
  return extra.length === 0 ? listed : [...listed, ...extra];
}

/**
 * The wallet's settled pools as listed: everything still to collect (or still
 * resolving) first and always, then the claimed ones, a few unless all are asked for.
 */
export function listSettled<T extends { claimed: boolean }>(rows: T[], showAll: boolean): { shown: T[]; hidden: number } {
  const todo = rows.filter((r) => !r.claimed);
  const done = rows.filter((r) => r.claimed);
  const kept = showAll ? done : done.slice(0, CLAIMED_SHOWN);
  return { shown: [...todo, ...kept], hidden: done.length - kept.length };
}

/** What came back to the wallet, for the receipt line: nothing is said for no change or an unread balance. */
export function returnedUsd(before: number | null, after: number | null): number | null {
  if (before == null || after == null) return null;
  const delta = Math.round((after - before) * 100) / 100;
  return delta > 0 ? delta : null;
}

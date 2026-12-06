/**
 * The keeper's seed in pools adopted from chain. `discover` (./core) adopts every keeper-owned ABG:
 * pool the store has no record of: one another store opened (the hosted keeper's, seen by an
 * in-process smoke keeper) or this keeper's own after its store was lost. Such a pool has no
 * `seedUsdc` and no `pull`, so it used to count at the configured seed toward every seed cap, even
 * when the keeper that opened it had long since pulled its liquidity (5 Dec 2026: eleven standing 24h
 * pools, eight of them pulled, read as about 55,000 mUSDC against a 38,561 cap, and the smoke could
 * not open its demo pool).
 *
 * So the keeper's LP position in each such pool is read (one getMultipleAccounts call per 50 pools,
 * each pool's market account in the same call, see ./chain `fetchKeeperLp`) and recorded on the pool
 * as `keeperLp` (store-only; `/state` never shows it, and it is not a pull). A pool the keeper holds no
 * shares in no longer counts toward the seed caps (./pull `keeperLiquidityIn`).
 *
 * The error only ever goes one way. Counting a seed that is not there is safe; missing one that is
 * could take the keeper past its caps. So a pool keeps counting at the configured seed while its read
 * says nothing for sure: the read failed, the node did not show the pool in the same read, or the pool
 * is younger than LP_SETTLE_SECS (a lagging node may not show its deposit yet). It is read again at the
 * next discover pass. Shares found are recorded as held and the pool keeps counting at the configured
 * seed (an upper bound on any pool's seed).
 */
import { fetchKeeperLp, type KeeperLpRead } from "./chain";
import type { StoredMarket } from "./store";

/** A pool younger than this is never judged empty: its create (and deposit) may not have reached every node yet. */
export const LP_SETTLE_SECS = 300;

/** A pool whose keeper LP is still to be read: open, no seed on record (adopted), not pulled by this store, unread. */
export const lpUnread = (m: Pick<StoredMarket, "resolved" | "seedUsdc" | "pull" | "keeperLp">): boolean =>
  !m.resolved && m.seedUsdc == null && m.pull == null && m.keeperLp == null;

/**
 * What one read says about a pool opened at `createdAt` (unix seconds): true, the keeper holds shares;
 * false, it holds none; null, nothing for sure (no read, the pool unseen, or an empty read of a pool
 * too new to trust it).
 */
export function lpHeld(read: KeeperLpRead | undefined, createdAt: number, now: number): boolean | null {
  if (!read || !read.seen) return null;
  if (read.shares != null && read.shares > 0n) return true;
  if (!Number.isFinite(createdAt) || createdAt <= 0) return null;
  return now - createdAt >= LP_SETTLE_SECS ? false : null;
}

/**
 * Read the keeper's LP in every adopted pool among `markets` that is still unread, and record what the
 * read settles on each pool (it mutates them). Returns how many pools it recorded; the caller marks
 * the store dirty. Throws when the read fails, leaving every pool as it was.
 */
export async function noteKeeperLp(markets: StoredMarket[], now: number, read?: typeof fetchKeeperLp): Promise<number> {
  const todo = markets.filter(lpUnread);
  if (todo.length === 0) return 0;
  const reads = await (read ?? fetchKeeperLp)(todo.map((m) => m.pda));
  let noted = 0;
  todo.forEach((m, i) => {
    const held = lpHeld(reads[i], m.createdAt, now);
    if (held == null) return;
    m.keeperLp = { held, readAt: now };
    noted++;
  });
  return noted;
}

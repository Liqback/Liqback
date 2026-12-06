/**
 * Pools adopted from chain. `discover` (./core) adopts every keeper-owned ABG: pool the store has no
 * record of. Such a pool was opened by another store (the hosted keeper's, seen by a keeper on another
 * disk), or is this keeper's own after its store was lost. The store knows nothing else about it: not the
 * seed it was opened with, not whether its liquidity was pulled, not whether it was touched.
 *
 * On 5 Dec 2026 eleven standing 24h pools, eight of them pulled, counted at the 5,000 fallback seed:
 * about 55,000 mUSDC against a 38,561 cap, so the smoke could not open its demo pool. Two reads now fill
 * in what the store lacks, and discover() makes both before the pool is offered to anyone.
 *
 * 1. The keeper's LP position (./chain `fetchKeeperLp`): one getMultipleAccounts call per 50 pools, with
 *    each pool's market account in the same call. It is recorded as `keeperLp`, store-only, so `/state`
 *    never shows it.
 *    - Shares held: the seed on record becomes the position's own deposit (`collateralDeposited`, the
 *      figure the house book's genesis already takes as its cost). So a standing pool counts its 1,000,
 *      not the 5,000 fallback (BUILD_REVIEW_02671a5 §4 item 1).
 *    - No shares: the keeper that opened it pulled its liquidity (`adoptedEmpty`). The pool counts toward
 *      no seed cap (./pull `keeperLiquidityIn`), is never pulled again, is never offered for sale, and
 *      adds nothing to the loss stop's book.
 *
 *    This is recorded on the pool, not as a pull. A `PoolPull` is public (`/state` and the policy page).
 *    Every field of one made up here would be invented: its reason, its time, its signatures. The real
 *    pull is in the store that made it, and `PullReason` has no value for "adopted".
 * 2. The keeper's touch receipt in the pool's history (./resolver `findTouchMemo`, §4 item 2). It is
 *    recorded as `touch` when found, and `touchReadAt` either way. Until that read comes back, the pool
 *    sells no cover (./core `saleClosed`): a touch this store never saw must not be sold through.
 *
 * The error only ever goes one way. Counting a seed that is not there is safe; missing one that is could
 * take the keeper past its caps. So a pool keeps counting at the configured seed while its read says
 * nothing for sure:
 * - the read failed;
 * - the node did not show the pool in the same read;
 * - the pool is younger than LP_SETTLE_SECS (a lagging node may not show its deposit yet);
 * - the position holds shares but records no usable deposit.
 * A failed history read leaves the pool unread, so it sells nothing. Both reads are tried again at the
 * next discover pass.
 */
import { fetchKeeperLp, type KeeperLpRead } from "./chain";
import { findTouchMemo } from "./resolver";
import type { StoredMarket } from "./store";

/** A pool younger than this is never judged empty: its create (and deposit) may not have reached every node yet. */
export const LP_SETTLE_SECS = 300;

/** A pool whose keeper LP is still to be read: open, no seed on record (adopted), not pulled by this store, unread. */
export const lpUnread = (m: Pick<StoredMarket, "resolved" | "seedUsdc" | "pull" | "keeperLp">): boolean =>
  !m.resolved && m.seedUsdc == null && m.pull == null && m.keeperLp == null;

/**
 * An adopted pool the keeper was read to hold no LP shares in: none of its seed is in it. It counts toward
 * no seed cap, is never pulled, and is never offered for sale. The keeper that opened it pulled it.
 */
export const adoptedEmpty = (m: Pick<StoredMarket, "seedUsdc" | "pull" | "keeperLp">): boolean =>
  m.pull == null && m.seedUsdc == null && m.keeperLp?.held === false;

/** An open pool adopted from chain whose history has not been read for a touch receipt yet. */
export const touchUnread = (m: Pick<StoredMarket, "resolved" | "endTs" | "adoptedAt" | "touch" | "touchReadAt">, now: number): boolean =>
  !m.resolved && now < m.endTs && m.adoptedAt != null && !m.touch && m.touchReadAt == null;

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

/** The seed a position says the keeper put in (mUSDC), or null when it records no usable figure. */
export function lpSeedUsdc(read: KeeperLpRead | undefined): number | null {
  const raw = read?.deposited;
  if (raw == null || raw <= 0n || raw > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(raw) / 1_000_000;
}

/**
 * Read the keeper's LP in every adopted pool among `markets` that is still unread, and record what the
 * read settles on each pool (it mutates them): `keeperLp`, and for shares held the seed the position
 * records. Returns how many pools it recorded; the caller marks the store dirty. Throws when the read
 * fails, leaving every pool as it was.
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
    const seed = held ? lpSeedUsdc(reads[i]) : null;
    if (seed != null) m.seedUsdc = seed;
    noted++;
  });
  return noted;
}

/**
 * Read the history of every open adopted pool among `markets` not read yet, for the keeper's touch
 * receipt (it mutates them). A receipt found becomes the pool's touch, with its
 * memo signature. A pool whose history could not be read stays unread, and sells nothing until it is.
 * Returns how many pools it read; the caller marks the store dirty.
 */
export async function noteAdoptedTouch(markets: StoredMarket[], now: number, find: typeof findTouchMemo = findTouchMemo): Promise<number> {
  let noted = 0;
  for (const m of markets.filter((x) => touchUnread(x, now))) {
    try {
      const proof = await find(m);
      if (proof && !m.touch) {
        m.touch = proof;
        console.error(`[keeper] ${m.name}: touch receipt recovered from chain (${proof.source} @ ${proof.price}, ${proof.memoSig ?? "no memo"})`);
      }
      m.touchReadAt = now;
      noted++;
    } catch (e) {
      console.warn(`[keeper] ${m.name}: history not readable, so no cover sold until it is (${errText(e)})`);
    }
  }
  return noted;
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e)).replace(/https?:\/\/\S+/gi, "[url]").slice(0, 200);

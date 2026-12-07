/**
 * An unsold sandbox pool gives its seed back early (Dec 7, 2026).
 *
 * A sandbox pool is opened for one visitor's sale. When that sale does not happen (the page's model floor
 * refused it, the visitor left, the tab closed), the pool used to keep the keeper's seed, 5,000 mUSDC, until
 * its window ended: an hour for a 1-hour pool, counted against the seed caps the whole time. On Dec 7 one
 * such pool held the SOL cap and the next request was refused.
 *
 * Now, once a sandbox pool is UNSOLD_SANDBOX_PULL_SECS old (src/lib/engine/strikes.ts says why seven
 * minutes) with nobody in it, the keeper withdraws its liquidity through the pull path every other pull
 * uses (./pull `pullKeeperLiquidity`), with the reason "unsold". A pulled pool counts 0 toward the seed
 * caps (`keeperLiquidityIn`) and is never handed out again (./core `candidates`), so the next request
 * opens a fresh pool. The pool itself still runs to its end and resolves as any pool does; it keeps its
 * place under the open-pool caps until then.
 *
 * A pool is left alone when any of these holds:
 * - it is not a sandbox pool (live and standing pools are never pulled by this rule);
 * - it is touched, resolved, already pulled, or in its last minute;
 * - it opened, or the keeper last admitted a sale on it (./reuse), less than the wait ago: a buyer may be
 *   between the keeper's answer and their swap landing;
 * - this process started less than the wait ago: the admissions are in memory, so after a restart the
 *   keeper does not know who was mid-buy;
 * - anyone but the keeper has an unsold buy or a deposit in it, by the indexed events;
 * - the chain says so: any YES outside the keeper's own account (./wick-guard, one read at one slot), or LP
 *   shares that are not the keeper's. This read is the one that decides; the events can lag it.
 *   A read that fails pulls nothing and is tried again a minute later.
 *
 * One pool per pass. Nothing here is urgent: no stale price is open to a snipe, so a slow withdraw is
 * retried by the tick (./pull `guardOpenPools`) and never raises the pull alert.
 */
import { PublicKey } from "@solana/web3.js";
import { UNSOLD_SANDBOX_PULL_SECS } from "../src/lib/engine/strikes";
import type { PolicyEvent } from "../src/lib/types";
import { keeperPubkey, withRpc } from "./chain";
import { pullKeeperLiquidity } from "./pull";
import { redactError } from "./public";
import { lastSandboxSaleAt, netYesByWallet } from "./reuse";
import { flushStore, loadStore, type StoredMarket } from "./store";
import { readYesHeldByOthers } from "./wick-guard";

/** With less than this left the pool sells nothing more anyway (R-HALT-3), and a pull frees its seed for under a minute. */
export const UNSOLD_MIN_LEFT_SECS = 60;
/** A chain read that failed is tried again after this long. */
export const UNSOLD_READ_RETRY_SECS = 60;
/** As ./reuse: below this net YES a wallet holds nothing. */
const DUST_YES = 1e-6;

const nowSecs = () => Math.floor(Date.now() / 1000);

const g = globalThis as unknown as {
  __airbagUnsold?: { since: number; held: Set<string>; retryAt: Map<string, number> };
};
/** `since`: when this process started. `held`: pools the chain showed someone in. `retryAt`: after a failed read. */
const rt = (g.__airbagUnsold ??= { since: nowSecs(), held: new Set<string>(), retryAt: new Map<string, number>() });

/** Tests only: a fresh process, started at `since`. */
export function forgetUnsold(since: number = nowSecs()): void {
  rt.since = since;
  rt.held.clear();
  rt.retryAt.clear();
}

type Event = Pick<PolicyEvent, "market" | "wallet" | "kind" | "yes">;
type Pool = Pick<StoredMarket, "pda" | "demo" | "standing" | "createdAt" | "endTs" | "touch" | "resolved" | "pull">;

/** Does anyone but the keeper have cover or a deposit in `pda`, by the indexed events? */
export function othersInPool(events: readonly Event[], pda: string, keeper: string | null): boolean {
  for (const [wallet, yes] of netYesByWallet(events, pda)) {
    if (wallet !== keeper && yes > DUST_YES) return true;
  }
  // A deposit by anyone else keeps the pool as it is, withdrawn again or not: the chain read decides the rest.
  return events.some((e) => e.market === pda && e.kind === "lp-deposit" && e.wallet !== keeper);
}

/**
 * Is sandbox pool `m` due to give its seed back, by everything the keeper knows without asking the chain?
 * `lastSaleAt`: the newest sale admitted on it (null: none); `upSince`: when this process started.
 */
export function unsoldDue(
  m: Pool,
  a: { now: number; lastSaleAt: number | null; upSince: number; events: readonly Event[]; keeper: string | null },
): boolean {
  if (!m.demo || m.standing || m.resolved || m.touch || m.pull) return false;
  const wait = UNSOLD_SANDBOX_PULL_SECS;
  if (!Number.isFinite(m.createdAt) || !(m.createdAt > 0) || a.now - m.createdAt < wait) return false;
  if (m.endTs - a.now <= UNSOLD_MIN_LEFT_SECS) return false;
  if (a.now - a.upSince < wait) return false;
  if (a.lastSaleAt != null && a.now - a.lastSaleAt < wait) return false;
  return !othersInPool(a.events, m.pda, a.keeper);
}

/**
 * What the chain says of who is in pool `pda`: YES held outside the keeper's own account (raw), and
 * whether any LP shares are not the keeper's. Throws when a read fails or the pool cannot be read.
 */
export async function readOthersOnChain(pda: string): Promise<{ yesRaw: bigint; otherLp: boolean }> {
  const keeper = keeperPubkey();
  if (!keeper) throw new Error("keeper wallet is not configured");
  const key = new PublicKey(pda);
  const yesRaw = await readYesHeldByOthers(pda, { requester: null, keeper: keeper.toBase58() });
  const [account, lp] = await withRpc(({ client }) => Promise.all([client.fetchMarket(key), client.fetchLpPosition(key, keeper)]));
  if (!account) throw new Error("the pool's account could not be read");
  const total = BigInt(account.totalLpShares.toString());
  const own = BigInt(lp?.shares?.toString() ?? "0");
  return { yesRaw, otherLp: total > own };
}

/**
 * Every tick: at most one sandbox pool nobody bought into gives its seed back. Returns the names of the
 * pools pulled (none or one). `markets` are the pools this process may write (./scope).
 */
export async function pullUnsoldSandbox(markets: StoredMarket[], now: number = nowSecs()): Promise<string[]> {
  const keeper = keeperPubkey()?.toBase58() ?? null;
  if (!keeper) return [];
  const due = (m: StoredMarket) =>
    unsoldDue(m, { now, lastSaleAt: lastSandboxSaleAt(m.pda), upSince: rt.since, events: loadStore().events, keeper });
  const m = markets
    .filter((x) => !rt.held.has(x.pda) && (rt.retryAt.get(x.pda) ?? 0) <= now && due(x))
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (!m) return [];
  let others: { yesRaw: bigint; otherLp: boolean };
  try {
    others = await readOthersOnChain(m.pda);
  } catch (e) {
    // Never pulled on a guess: read again in a minute.
    rt.retryAt.set(m.pda, now + UNSOLD_READ_RETRY_SECS);
    console.warn(`[keeper] unsold ${m.name}: could not read who holds it, trying again in ${UNSOLD_READ_RETRY_SECS} s: ${redactError(e instanceof Error ? e.message : String(e))}`);
    return [];
  }
  if (others.yesRaw > 0n || others.otherLp) {
    // Someone is in it (a buy the indexer has not read yet, or another underwriter): it stays as it is.
    rt.held.add(m.pda);
    return [];
  }
  // A sale admitted, a touch or a pull recorded while the chain was read: checked again, with no await after it.
  if (!due(m)) return [];
  console.log(`[keeper] UNSOLD ${m.name}: no buy ${Math.floor((now - m.createdAt) / 60)} min after it opened; the keeper takes its seed back`);
  const p = await pullKeeperLiquidity(m, "unsold").catch(() => null);
  // Not a pool this process pulls from (./pull `pullable`): not asked about again.
  if (!p) rt.held.add(m.pda);
  flushStore();
  return p ? [m.name] : [];
}

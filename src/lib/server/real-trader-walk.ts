/**
 * "Try a real trader", the walk down the list (src/config/real-traders.ts): which accounts one
 * press reads, in what order, and when it stops. The reads and the clock are handed in, so the
 * bound is tested without Phoenix.
 *
 * The bound, for one press that finds nothing cached:
 *  - accounts are read in list order, WALK_BATCH at a time, a batch starting no sooner than
 *    WALK_BATCH_EVERY_MS after the one before: under three Phoenix reads a second;
 *  - the first batch holding a position insurable at its liquidation line ends the walk;
 *  - a position with a real liquidation price that is only good for price-move cover ends it once
 *    WALK_SETTLE_MS have passed (the nearer ones had their chance first);
 *  - no batch starts after WALK_BUDGET_MS, and one read is given up on after WALK_READ_CAP_MS, so
 *    the walk answers within WALK_BUDGET_MS + WALK_READ_CAP_MS (20 s) whatever Phoenix does. An
 *    account left unread is reported unread, never as empty.
 * A list of WALK_MAX_ACCOUNTS fits inside the budget: 23 batches, the last starting at 15.4 s.
 */
import { pickRealTrader, type RealTraderPick, type TraderRead } from "../engine/real-trader";
import type { PerpPosition } from "../types";

export const WALK_BATCH = 2;
export const WALK_BATCH_EVERY_MS = 700;
export const WALK_SETTLE_MS = 5_000;
export const WALK_BUDGET_MS = 16_000;
export const WALK_READ_CAP_MS = 4_000;
/** The longest list one press can read in full: every batch starts inside WALK_BUDGET_MS. */
export const WALK_MAX_ACCOUNTS = 45;

export interface WalkDeps {
  /** One account's open positions, or null when it could not be read. Never throws. */
  read: (authority: string) => Promise<PerpPosition[] | null>;
  sleep?: (ms: number) => Promise<void>;
  /** Elapsed-time clock, in ms. */
  now?: () => number;
  batch?: number;
  batchEveryMs?: number;
  settleMs?: number;
  budgetMs?: number;
  readCapMs?: number;
}

export interface WalkResult {
  /** One entry per listed account, in list order; `positions: null` for one not read. */
  reads: TraderRead[];
  pick: RealTraderPick | null;
  /** Accounts a read was started for. */
  asked: number;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** `p`, or null once `ms` have passed. */
export function capped<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export async function walkList(list: readonly string[], deps: WalkDeps): Promise<WalkResult> {
  const sleep = deps.sleep ?? realSleep;
  const now = deps.now ?? (() => performance.now());
  const batch = Math.max(1, deps.batch ?? WALK_BATCH);
  const every = deps.batchEveryMs ?? WALK_BATCH_EVERY_MS;
  const settle = deps.settleMs ?? WALK_SETTLE_MS;
  const budget = deps.budgetMs ?? WALK_BUDGET_MS;
  const cap = deps.readCapMs ?? WALK_READ_CAP_MS;

  const started = now();
  const reads: TraderRead[] = list.map((authority) => ({ authority, positions: null }));
  let asked = 0;
  let pick: RealTraderPick | null = null;
  let batchStart = started;

  for (let i = 0; i < list.length; i += batch) {
    if (i > 0) {
      const wait = batchStart + every - now();
      if (wait > 0) await sleep(wait);
    }
    if (now() - started > budget) break;
    batchStart = now();
    const chunk = list.slice(i, i + batch);
    asked += chunk.length;
    const got = await Promise.all(chunk.map((a) => capped(deps.read(a), cap)));
    got.forEach((positions, k) => {
      reads[i + k] = { authority: chunk[k], positions };
    });
    pick = pickRealTrader(reads);
    if (pick?.tier === 1) break;
    if (pick && now() - started >= settle) break;
  }
  return { reads, pick, asked };
}

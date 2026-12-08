/**
 * Which pools this keeper process may write to (BUILD_REVIEW_02671a5 §4 item 3).
 *
 * The smoke runs an in-process keeper with the production keeper key. The owner, 5 Dec 2026: "Keep using
 * production". The smoke's store is its own, but the file lease (./lease) only keeps apart two processes
 * that share one disk. It does not keep the smoke on this PC away from the hosted keeper on Fly. Left as
 * a full keeper, the smoke adopted every keeper pool on chain, and could pull, resolve, recycle or sweep
 * the hosted keeper's pools while Fly did the same.
 *
 * `keepToOwnPools()` narrows a process to the pools its own store opened: the ones with a create
 * signature on record. The smoke calls it before its first tick. From then on:
 * - discover() adopts nothing;
 * - a tick works only on the process's own pools;
 * - every keeper write on a pool refuses any other pool: a liquidity pull, a touch receipt, a resolution,
 *   a recycle or a sweep.
 * Nothing else calls it, so the hosted keeper keeps adopting.
 */
import type { StoredMarket } from "./store";

const g = globalThis as unknown as { __airbagOwnPoolsOnly?: boolean };

/** From now on this process writes to the pools its own store opened, and to no other. */
export function keepToOwnPools(): void {
  g.__airbagOwnPoolsOnly = true;
}

/** Tests only: a fresh process again. */
export function forgetPoolScope(): void {
  delete g.__airbagOwnPoolsOnly;
}

export const ownPoolsOnly = (): boolean => g.__airbagOwnPoolsOnly === true;

/** This store opened the pool: createPool recorded its create signature. An adopted pool has none. */
export const openedHere = (m: Pick<StoredMarket, "createSig">): boolean => typeof m.createSig === "string" && m.createSig.length > 0;

/** May this process write to `m`? Any pool, unless it is kept to its own. */
export const mayWrite = (m: Pick<StoredMarket, "createSig">): boolean => !ownPoolsOnly() || openedHere(m);

/**
 * The guard at each keeper write. When this process is kept to its own pools and `m` is not one of
 * them, it logs one line and returns true; the caller then sends nothing and records nothing on the pool.
 */
export function refuseForeign(m: Pick<StoredMarket, "createSig" | "name">, what: string): boolean {
  if (mayWrite(m)) return false;
  console.error(`[keeper] refused: ${what} on ${m.name}, a pool this store did not open (this process is kept to its own pools)`);
  return true;
}

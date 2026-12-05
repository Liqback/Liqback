/**
 * Keeper SOL log (F4 `/safety`): sample the keeper's SOL balance every
 * SOL_LOG_EVERY_MS and keep 7 days of samples in the store, so `/state` can say
 * how fast the keeper spends SOL and how many days it has left
 * (src/lib/safety/runway.ts). One getBalance call per sample, on the worker's
 * own timer, never on a page load, and only while this keeper holds the tick
 * lease (./lease). A failed read is skipped, not recorded as 0.
 */
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { addSolSample, solSampleDueInMs } from "../src/lib/safety/runway";
import { keeperPubkey, withRpc } from "./chain";
import { flushStore, loadStore, markDirty } from "./store";
import { LEASE_RECHECK_MS, leaseHeldByMe } from "./tape";

export async function sampleKeeperSol(): Promise<void> {
  const pk = keeperPubkey();
  if (!pk) return;
  try {
    const lamports = await withRpc(({ connection }) => connection.getBalance(pk, "confirmed"));
    const d = loadStore();
    d.solLog = addSolSample(d.solLog, { ts: Math.floor(Date.now() / 1000), sol: lamports / LAMPORTS_PER_SOL });
    markDirty();
    flushStore();
  } catch (e) {
    console.error(`[keeper] SOL sample skipped: ${(e as Error).message.replace(/https?:\/\/\S+/gi, "[url]")}`);
  }
}

/** Start sampling on the worker's own timer. Returns a stop function. */
export function startSolLog(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const schedule = (delayMs?: number) => {
    if (stopped) return;
    const log = loadStore().solLog;
    const wait = delayMs ?? Math.max(15_000, solSampleDueInMs(log?.[log.length - 1]?.ts, Date.now()));
    timer = setTimeout(() => {
      // Only the keeper holding the tick lease writes the store from a timer (see leaseHeldByMe).
      if (!leaseHeldByMe()) return schedule(LEASE_RECHECK_MS);
      void sampleKeeperSol().finally(() => schedule());
    }, wait);
  };
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

/**
 * Keeper SOL log (F4 `/safety`): sample the keeper's SOL balance every
 * SOL_LOG_EVERY_MS and keep 7 days of samples in the store, so `/state` can say
 * how fast the keeper spends SOL and how many days it has left
 * (src/lib/safety/runway.ts, ./runway). One getBalance call per sample, on the
 * worker's own timer, never on a page load, and only while this keeper holds the
 * tick lease (./lease). A failed read is skipped, not recorded as 0.
 *
 * After each sample, the same timer reads the keeper's new transactions and
 * records where its SOL went (./sol-ledger), so every outflow is listed.
 */
import { Connection, LAMPORTS_PER_SOL, type ConnectionConfig } from "@solana/web3.js";
import { addSolSample, solSampleDueInMs } from "../src/lib/safety/runway";
import { chain, keeperPubkey, withRpc } from "./chain";
import { keeperEnv } from "./env";
import { addSolMoves, readSolMoves } from "./sol-ledger";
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

let ledgerRpc: { url: string; connection: Connection } | null = null;

/**
 * The ledger's own connection to the keeper's current RPC, with web3.js's automatic 429 retries off. The
 * keeper's resolver and indexer read transactions with the same method on the same per-IP budget (the live
 * keeper has only the public devnet RPC), so a refused ledger read ends its pass at once, keeping what it
 * read, instead of retrying for ~8 s and having the whole pass run again (Dec 6, 18:03 CST: 27 s of 429s,
 * with another keeper read backed off among them).
 */
export function ledgerConnection(): Connection {
  const url = chain().rpcUrl;
  if (ledgerRpc?.url !== url) ledgerRpc = { url, connection: new Connection(url, LEDGER_RPC_CONFIG) };
  return ledgerRpc.connection;
}

export const LEDGER_RPC_CONFIG: ConnectionConfig = { commitment: "confirmed", disableRetryOnRateLimit: true };

/** Record the keeper's SOL moves since the last pass (./sol-ledger). A failed read waits for the next pass. */
export async function recordSolMoves(): Promise<void> {
  const pk = keeperPubkey();
  if (!pk) return;
  try {
    const d = loadStore();
    const granted = new Set([...Object.keys(d.gas ?? {}), ...Object.keys(d.gasLifetime ?? {})]);
    const now = Math.floor(Date.now() / 1000);
    const r = await readSolMoves({
      connection: ledgerConnection(),
      keeper: pk,
      pmAmm: keeperEnv().programId,
      cursor: d.solMovesCursor ?? null,
      now,
      granted: (w) => granted.has(w),
    });
    const fresh = loadStore();
    fresh.solMoves = addSolMoves(fresh.solMoves, r.moves, now);
    fresh.solMovesCursor = r.cursor;
    // The first pass reads back a day and may stop short of it; only a gap after a cursor is a hole.
    if (!r.full && d.solMovesCursor) {
      fresh.solMovesGapAt = now;
      console.warn("[keeper] SOL ledger: more new transactions than one pass reads; the oldest are not listed");
    }
    // Transactions left for the next pass: /state says how far the sums go until it has caught up.
    if (r.waiting > 0) {
      fresh.solMovesBehind = { readTo: r.readTo ?? d.solMovesBehind?.readTo ?? null, waiting: r.waiting };
      const why = r.refused ? `a read was refused (${r.refused.replace(/https?:\/\/\S+/gi, "[url]").slice(0, 160)})` : "its read cap";
      console.warn(`[keeper] SOL ledger: read ${r.moves.length} transaction(s), ${r.waiting} left for the next pass: ${why}`);
    } else delete fresh.solMovesBehind;
    markDirty();
    flushStore();
  } catch (e) {
    console.error(`[keeper] SOL ledger pass skipped: ${(e as Error).message.replace(/https?:\/\/\S+/gi, "[url]")}`);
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
      void sampleKeeperSol()
        .then(() => recordSolMoves())
        .finally(() => schedule());
    }, wait);
  };
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

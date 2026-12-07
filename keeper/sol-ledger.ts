/**
 * Every SOL movement of the keeper's wallet, read from chain (MASTER_DEV_HANDOFF §2 B4).
 *
 * The SOL log (./sol-log) samples the balance every 20 minutes, which says how fast SOL goes but not
 * where. On Dec 6 0.048 SOL left the keeper between 6:59 and 7:08 AM CST with no event in `/state`: four
 * of the seven 0.012 SOL fee grants it sent new burner wallets from 6:58 to 7:00. Fee grants, pool rent,
 * token accounts and fees were never listed anywhere, so a drop could only be traced by hand.
 *
 * Only a transaction the keeper signs can take SOL out of its wallet, so its own signature history is
 * complete by construction. On the SOL log's timer (the lease holder only), this job reads the keeper's
 * signatures newer than the last one it read, then each transaction's balance change for the keeper's
 * account, and records one SolMove per transaction that changed the balance: what it was (a pool opened,
 * a fee grant, a transfer, a token account, a touch receipt, a resolution...), the SOL that moved, the
 * fee, and the wallet or pool it went to. `/state` lists them and sums them by kind over 24 h.
 *
 * A transaction the RPC cannot return yet, or a read it refuses, stops the pass there and keeps what it
 * read; the next pass starts from it, so nothing is skipped. Transactions are read oldest first, one
 * every SOL_LEDGER_READ_GAP_MS and at most SOL_LEDGER_MAX_READS a pass: on Dec 6 the first live pass
 * asked for ~500 back to back, the public devnet RPC refused one ("429 Too many requests for a specific
 * RPC call"; it allows about 40 calls of one method per 10 s, shared with the keeper's other reads), and
 * the pass kept nothing, so it would have started over every 20 minutes. While reads are waiting,
 * `/state` says how far the ledger has read (`behind`) instead of passing part of a day off as all of it.
 * A pass looks at most 500 new signatures back (about a day and a half of the Dec 5–6 keeper); past that
 * the oldest are out of reach and `/state` says when (`gapAt`). Reads only: it sends nothing.
 */
import type { Connection, ParsedTransactionWithMeta, PublicKey } from "@solana/web3.js";
import { MEMO_TAG } from "../src/lib/engine/proof";

export type SolMoveKind =
  | "pool-open"
  | "fee-grant"
  | "transfer"
  | "token-account"
  | "touch-receipt"
  | "resolve"
  | "liquidity"
  | "trade"
  | "claim"
  | "memo"
  | "other";

export interface SolMove {
  sig: string;
  /** Block time, unix seconds. */
  ts: number;
  /** Change in the keeper's SOL, fee included: negative is SOL out. */
  sol: number;
  /** The network fee the keeper paid (included in `sol`); 0 when another wallet paid it. */
  feeSol: number;
  kind: SolMoveKind;
  /** pm-AMM instructions in the transaction, in order (e.g. ["CreateMarket", "AddLiquidity"]). */
  ix?: string[];
  /** Where a transfer went (a fee grant's burner, a test wallet's top-up). */
  to?: string;
  /** The transaction failed on chain: only its fee moved. */
  failed?: boolean;
}

/** SOL moves kept: 7 days, like the SOL log, and never more than this many. */
export const SOL_MOVES_KEEP_SECS = 7 * 86_400;
export const SOL_MOVES_MAX = 4000;
/** Signatures read per page, and pages per pass (a pass catches up on 20 minutes of a busy keeper easily). */
export const SOL_LEDGER_PAGE = 100;
export const SOL_LEDGER_MAX_PAGES = 5;
/** The first pass, with no cursor yet, reads back this far. */
export const SOL_LEDGER_FIRST_SECS = 24 * 3600;
/**
 * Transactions read per pass, and the pause between two reads: under 2 calls a second (about 15 per 10 s),
 * well under half of what the public devnet RPC allows one method (40 per 10 s), which the keeper's
 * indexer and resolver share. A 20-minute pass of the Dec 6 keeper is a few dozen reads; a backlog takes a
 * few passes (200 reads is about 2 minutes).
 */
export const SOL_LEDGER_MAX_READS = 200;
export const SOL_LEDGER_READ_GAP_MS = 500;

const LAMPORTS = 1e9;
const round9 = (x: number) => Math.round(x * 1e9) / 1e9;

/** Instruction names a program logged, in order (`Program log: Instruction: X` under `Program <id> invoke`). */
export function programInstructions(logs: readonly string[] | null | undefined, programId: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const line of logs ?? []) {
    const invoke = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (invoke) {
      stack.push(invoke[1]);
      continue;
    }
    if (/^Program (\w+) (success|failed)/.test(line)) {
      stack.pop();
      continue;
    }
    const ix = /^Program log: Instruction: (\w+)$/.exec(line);
    if (ix && stack[stack.length - 1] === programId) out.push(ix[1]);
  }
  return out;
}

/** The kind of a keeper transaction from its pm-AMM instructions, memos and transfers (pure). */
export function moveKind(a: { ix: string[]; memos: string[]; transfersOut: number; createsTokenAccount: boolean }): SolMoveKind {
  const has = (re: RegExp) => a.ix.some((n) => re.test(n));
  if (has(/^(Create|Initialize)Market/i)) return "pool-open";
  if (has(/^Resolve/i)) return "resolve";
  if (has(/Claim/i)) return "claim";
  if (has(/Liquidity|Deposit|Withdraw|Redeem/i)) return "liquidity";
  if (has(/Swap|Buy|Sell/i)) return "trade";
  if (a.memos.some((m) => m.startsWith(MEMO_TAG))) return "touch-receipt";
  if (a.transfersOut > 0) return "transfer";
  if (a.createsTokenAccount) return "token-account";
  if (a.memos.length > 0) return "memo";
  return "other";
}

/**
 * One SolMove from a parsed transaction, or null when the keeper's SOL did not change (or it is not in
 * the transaction). `granted` says which wallets had a fee grant (./gas), so a transfer to one is named
 * as a grant; any other transfer stays a plain transfer, with its recipient.
 */
export function solMoveOf(
  sig: string,
  tx: Pick<ParsedTransactionWithMeta, "blockTime" | "meta" | "transaction">,
  keeper: string,
  pmAmm: string,
  granted: (wallet: string) => boolean,
): SolMove | null {
  const meta = tx.meta;
  if (!meta) return null;
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey.toBase58()));
  const i = keys.indexOf(keeper);
  if (i < 0) return null;
  const delta = (meta.postBalances[i] - meta.preBalances[i]) / LAMPORTS;
  if (delta === 0) return null;
  const feeSol = i === 0 ? meta.fee / LAMPORTS : 0;
  const memos: string[] = [];
  const transfers: { to: string; sol: number }[] = [];
  let createsTokenAccount = false;
  for (const ix of tx.transaction.message.instructions) {
    if (!("parsed" in ix)) continue;
    if (ix.program === "spl-memo" && typeof ix.parsed === "string") memos.push(ix.parsed);
    const p = ix.parsed as { type?: string; info?: { source?: string; destination?: string; lamports?: number } } | string;
    if (typeof p !== "object" || !p) continue;
    if (ix.program === "system" && p.type === "transfer" && p.info?.source === keeper && p.info.destination) {
      transfers.push({ to: p.info.destination, sol: (p.info.lamports ?? 0) / LAMPORTS });
    }
    if (ix.program === "spl-associated-token-account") createsTokenAccount = true;
  }
  const ix = programInstructions(meta.logMessages, pmAmm);
  let kind = moveKind({ ix, memos, transfersOut: transfers.length, createsTokenAccount });
  const to = transfers.length === 1 ? transfers[0].to : undefined;
  if (kind === "transfer" && to && granted(to)) kind = "fee-grant";
  return {
    sig,
    ts: tx.blockTime ?? 0,
    sol: round9(delta),
    feeSol: round9(feeSol),
    kind,
    ...(ix.length ? { ix } : {}),
    ...(to ? { to } : {}),
    ...(meta.err ? { failed: true } : {}),
  };
}

/** Add moves (any order), drop duplicates and those past the window; oldest first. */
export function addSolMoves(log: SolMove[] | undefined, moves: SolMove[], now: number): SolMove[] {
  const seen = new Set<string>();
  const all = [...(log ?? []), ...moves].filter((m) => {
    if (seen.has(m.sig) || now - m.ts > SOL_MOVES_KEEP_SECS) return false;
    seen.add(m.sig);
    return true;
  });
  all.sort((a, b) => a.ts - b.ts);
  return all.slice(-SOL_MOVES_MAX);
}

export interface SolSpend {
  /** Hours the sums cover (24, or less while the ledger is younger than a day). */
  hours: number;
  /** SOL out (positive) and in, over the window. */
  outSol: number;
  inSol: number;
  /** SOL out by kind: how many transactions, and how much. */
  byKind: Partial<Record<SolMoveKind, { count: number; sol: number }>>;
  /** The latest outflows, newest first. */
  recent: SolMove[];
  /** Unix seconds of the oldest move read (null while none has been). */
  since: number | null;
  /** A pass found more new transactions than it reads, so the window misses some (unix seconds of that pass). */
  gapAt?: number;
  /**
   * The last pass stopped with transactions still to read (its read cap, or a read the RPC refused): the
   * sums only go up to `readTo` (unix seconds of the newest transaction read, null if none yet), and
   * `waiting` more are left for the next passes.
   */
  behind?: SolLedgerBehind;
}

/** How far a ledger that has fallen behind has read (store `solMovesBehind`, `/state` solSpend.behind). */
export interface SolLedgerBehind {
  readTo: number | null;
  waiting: number;
}

/** The last day of SOL moves, summed by kind (what `/state` carries). */
export function solSpend(
  log: SolMove[] | undefined,
  now: number,
  opts: { windowSecs?: number; recent?: number; gapAt?: number | null; behind?: SolLedgerBehind | null } = {},
): SolSpend {
  const windowSecs = opts.windowSecs ?? 86_400;
  const all = log ?? [];
  const inWindow = all.filter((m) => m.ts > now - windowSecs && m.ts <= now);
  const byKind: SolSpend["byKind"] = {};
  let outSol = 0;
  let inSol = 0;
  for (const m of inWindow) {
    if (m.sol < 0) {
      outSol += -m.sol;
      const k = (byKind[m.kind] ??= { count: 0, sol: 0 });
      k.count++;
      k.sol = round9(k.sol - m.sol);
    } else inSol += m.sol;
  }
  const since = all.length ? Math.min(...all.map((m) => m.ts)) : null;
  const hours = since == null ? 0 : Math.round((Math.min(windowSecs, now - since) / 3600) * 10) / 10;
  const recent = inWindow.filter((m) => m.sol < 0).slice(-(opts.recent ?? 12)).reverse();
  const gap = opts.gapAt != null && opts.gapAt > now - windowSecs ? { gapAt: opts.gapAt } : {};
  const behind = opts.behind ? { behind: { readTo: opts.behind.readTo, waiting: opts.behind.waiting } } : {};
  return { hours, outSol: round9(outSol), inSol: round9(inSol), byKind, recent, since, ...gap, ...behind };
}

/**
 * Read the keeper's transactions since `cursor` and turn them into SolMoves. Returns the moves and the
 * new cursor (the newest signature fully read), with `readTo` (that transaction's time) and `waiting`
 * (how many were found and left for the next pass). Reads oldest first, at most SOL_LEDGER_MAX_READS,
 * pausing between reads, and stops at the first transaction the RPC does not return or refuses to read
 * (`refused`), keeping what it read, so the next pass resumes there.
 */
export async function readSolMoves(opts: {
  connection: Connection;
  keeper: PublicKey;
  pmAmm: string;
  cursor: string | null;
  now: number;
  granted: (wallet: string) => boolean;
  /** The pause between two reads (tests pass a no-op). */
  pause?: (ms: number) => Promise<void>;
}): Promise<{ moves: SolMove[]; cursor: string | null; full: boolean; readTo: number | null; waiting: number; refused?: string }> {
  const { connection, keeper } = opts;
  const pause = opts.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const sigs: { signature: string; blockTime?: number | null }[] = [];
  let before: string | undefined;
  // `full` turns false when more signatures were waiting than a pass reads (SOL_LEDGER_PAGE ×
  // SOL_LEDGER_MAX_PAGES): the oldest of them are past reach and the caller says so.
  let full = true;
  for (let page = 0; page < SOL_LEDGER_MAX_PAGES; page++) {
    const got = await connection.getSignaturesForAddress(keeper, { limit: SOL_LEDGER_PAGE, before, until: opts.cursor ?? undefined }, "confirmed");
    const recent = opts.cursor ? got : got.filter((s) => (s.blockTime ?? opts.now) >= opts.now - SOL_LEDGER_FIRST_SECS);
    sigs.push(...recent);
    if (got.length < SOL_LEDGER_PAGE || recent.length < got.length) break;
    before = got[got.length - 1].signature;
    if (page === SOL_LEDGER_MAX_PAGES - 1) full = false;
  }
  // Oldest first, so the cursor only ever moves past transactions that were read.
  sigs.reverse();
  const moves: SolMove[] = [];
  let cursor = opts.cursor;
  let readTo: number | null = null;
  let read = 0;
  const keeperB58 = keeper.toBase58();
  const stop = (refused?: string) => ({ moves, cursor, full, readTo, waiting: sigs.length - read, ...(refused ? { refused } : {}) });
  // One transaction per call, like the indexer and resolver (some RPC plans refuse batched requests),
  // spaced out: a busy 20 minutes is a few dozen calls, a backlog a few passes.
  for (const s of sigs) {
    if (read >= SOL_LEDGER_MAX_READS) return stop();
    if (read > 0) await pause(SOL_LEDGER_READ_GAP_MS);
    let tx: ParsedTransactionWithMeta | null;
    try {
      tx = await connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    } catch (e) {
      return stop((e as Error).message ?? String(e));
    }
    if (!tx) return stop();
    const m = solMoveOf(s.signature, tx, keeperB58, opts.pmAmm, opts.granted);
    if (m) moves.push(m);
    cursor = s.signature;
    readTo = tx.blockTime ?? s.blockTime ?? readTo;
    read++;
  }
  return stop();
}

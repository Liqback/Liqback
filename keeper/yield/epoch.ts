/**
 * The house book's clock and its chain I/O (YIELD_SPEC §2.2, §2.6). One `yieldStep()` per keeper
 * pass, at the end of the tick. Only the holder of the tick lease (../lease) runs it: the step checks
 * the lease again itself (it outlives the tick), and again before every memo it sends. The ledger
 * sits next to the store the lease guards, so one writer keeps it.
 *
 *   1. genesis, once: the wallet and the keeper's seed in its open pools, at cost, become the house book
 *   2. the book-wallet scan files new transactions (./book-scan, ./ledger `fileTx`)
 *   3. pools that are resolved and recycled, with the scan past that, settle (./ledger `settlePool`)
 *   4. every 00:00 UTC close since the last one runs, oldest first, each exactly once: the close is
 *      persisted (atomically, with `lastCloseTs`) before its memo is sent, so a crash or a missed
 *      close (worker down) is caught up on the next pass and never run twice
 *   5. one unposted epoch memo is sent (retried; a memo that landed unconfirmed is found by the scan)
 *
 * Reads (`getYieldState`, `houseCapacityUsdc`) never write and never touch the chain.
 */
import { PublicKey, type ConfirmedSignatureInfo } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { getTick } from "../../src/lib/adapters/price";
import { chain, cuIx, keeperPubkey, memoIx, referenceIx, withRpc } from "../chain";
import { keeperEnv } from "../env";
import { holdLease } from "../lease";
import { keeperLiquidityIn } from "../pull";
import { loadStore } from "../store";
import { newSignatures, txFacts } from "./book-scan";
import {
  closeEpoch,
  dueCloses,
  epochMemo,
  fileTx,
  houseCapacity,
  lastClose,
  LedgerUnreadable,
  pruneLedger,
  readLedgerFile,
  reconcile,
  round6,
  settlePool,
  startLedger,
  writeLedgerFile,
  yieldStateOf,
  type EpochEntry,
  type GenesisPool,
  type LedgerData,
  type Reconciliation,
} from "./ledger";
import { ledgerFile, type YieldRead } from "./read";

export { ledgerFile, readYieldStateFromDisk, type YieldRead } from "./read";

/** The scan asks for new book-wallet signatures at most this often when it has nothing queued. */
const SCAN_EVERY_MS = 8_000;
/** Transactions read and filed per pass (each is one RPC read; the tick should stay quick). */
const FILE_PER_STEP = 6;
/** A pm-AMM transaction on a pool the store has not discovered yet waits this long, then is filed as stray. */
const DEFER_MAX_MS = 10 * 60_000;
/** Seconds the scan must be past a pool's recycle (or a close) before it counts: signature indexing lags a little. */
const SETTLE_LAG_SECS = 20;
const CLOSE_LAG_SECS = 20;
/** The indexer reads a pool until 15 minutes after expiry; after that its premium is what it has. */
const INDEX_WINDOW_SECS = 900;
const MEMO_RETRY_MS = 30_000;
const MEMO_MAX_ATTEMPTS = 8;
const RECONCILE_EVERY_MS = 30_000;

interface Runtime {
  data: LedgerData | null;
  loaded: boolean;
  /** Why the ledger cannot be used (an unreadable file is never overwritten). */
  error: string | null;
  busy: Promise<void> | null;
  backlog: ConfirmedSignatureInfo[];
  backlogFetchTs: number;
  lastFetchMs: number;
  deferSince: Map<string, number>;
  lastReconcileMs: number;
  lastStepError: string | null;
  dirty: boolean;
}

const g = globalThis as unknown as { __airbagYield?: Runtime };
const rt: Runtime = (g.__airbagYield ??= {
  data: null,
  loaded: false,
  error: null,
  busy: null,
  backlog: [],
  backlogFetchTs: 0,
  lastFetchMs: 0,
  deferSince: new Map(),
  lastReconcileMs: 0,
  lastStepError: null,
  dirty: false,
});

const nowSecs = () => Math.floor(Date.now() / 1000);

/** The ledger as this process holds it (read from disk once). Null before genesis or when unreadable. */
export function loadLedger(): LedgerData | null {
  if (rt.loaded) return rt.data;
  try {
    rt.data = readLedgerFile(ledgerFile());
    rt.error = null;
  } catch (e) {
    rt.data = null;
    rt.error = e instanceof LedgerUnreadable ? e.message : `the house-book ledger could not be read: ${(e as Error).message}`;
  }
  rt.loaded = true;
  return rt.data;
}

function save(): void {
  if (!rt.data) return;
  writeLedgerFile(ledgerFile(), rt.data);
  rt.dirty = false;
}

/** Tests and the smoke: forget the in-memory ledger so the next read comes from disk, as after a restart. */
export function forgetLedgerCache(): void {
  rt.data = null;
  rt.loaded = false;
  rt.error = null;
  rt.backlog = [];
  rt.backlogFetchTs = 0;
  rt.lastFetchMs = 0;
  rt.deferSince.clear();
}

const bookAta = (): PublicKey => getAssociatedTokenAddressSync(new PublicKey(keeperEnv().usdcMint), keeperPubkey()!);

async function walletUsdc(): Promise<number> {
  return withRpc(async ({ connection }) => {
    const b = await connection.getTokenAccountBalance(bookAta(), "confirmed").catch((e: unknown) => {
      if (/could not find account|Invalid param/i.test(String((e as Error)?.message))) return null;
      throw e;
    });
    return b ? Number(b.value.uiAmountString ?? b.value.uiAmount ?? 0) : 0;
  });
}

const newestSig = async (): Promise<string | null> =>
  withRpc(({ connection }) => connection.getSignaturesForAddress(bookAta(), { limit: 1 }, "confirmed")).then((s) => s[0]?.signature ?? null);

/**
 * The wallet balance at a moment no book-wallet transaction is in flight: the newest signature is the
 * same before and after the read. Null when it moved (try again later).
 */
async function quietWallet(): Promise<{ usdc: number; newest: string | null } | null> {
  const a = await newestSig();
  const usdc = await walletUsdc();
  const b = await newestSig();
  return a === b ? { usdc, newest: a } : null;
}

// ---- 1. genesis --------------------------------------------------------------------

async function genesis(): Promise<boolean> {
  const env = keeperEnv();
  const keeper = keeperPubkey();
  const store = loadStore();
  // The open pools must be known first: discover() adopts every keeper pool on chain.
  if (!keeper || !store.lastDiscoverMs) return false;
  const w = await quietWallet();
  if (!w) return false;
  const now = nowSecs();
  const open: GenesisPool[] = [];
  const names: Record<string, string> = {};
  for (const m of Object.values(store.markets)) {
    // The keeper's own seed still in the pool: unresolved and not pulled (../pull). A pool past a
    // landed pull holds nothing of the book's; what the pull returned is already in the wallet.
    if (!keeperLiquidityIn(m)) continue;
    if (m.seedUsdc != null && m.seedUsdc > 0) {
      // At cost, as the store recorded it when this keeper opened the pool (no chain read).
      open.push({ pda: m.pda, cost: m.seedUsdc, source: "store-seed" });
    } else {
      // Adopted from chain (another store opened it): the keeper's LP position; no shares, nothing in it.
      const lp = await withRpc(({ client: c }) => c.fetchLpPosition(new PublicKey(m.pda), keeper));
      if (!lp || lp.shares.isZero()) continue;
      const cost = Number(lp.collateralDeposited.toString()) / 1e6;
      if (!(cost > 0)) continue;
      open.push({ pda: m.pda, cost, source: "lp-position" });
    }
    names[m.pda] = m.name;
  }
  rt.data = startLedger(
    { ts: now, keeper: keeper.toBase58(), mint: env.usdcMint, walletUsdc: w.usdc, cursor: w.newest, open },
    names,
  );
  rt.loaded = true;
  rt.error = null;
  save();
  const b = rt.data.book;
  console.log(
    `[yield] house book ${rt.data.bookId} started: wallet ${w.usdc.toFixed(2)} + ${open.length} open pool(s) → Safe ${b.safe.nav.toFixed(2)} / Boost ${b.boost.nav.toFixed(2)}`,
  );
  return true;
}

// ---- 2. the scan -------------------------------------------------------------------

async function scan(d: LedgerData): Promise<void> {
  const env = keeperEnv();
  const keeper = keeperPubkey()!.toBase58();
  if (rt.backlog.length === 0) {
    if (Date.now() - rt.lastFetchMs < SCAN_EVERY_MS) return;
    rt.lastFetchMs = Date.now();
    const fetchTs = nowSecs();
    const ata = bookAta();
    const got = await newSignatures(
      (o) => withRpc(({ connection }) => connection.getSignaturesForAddress(ata, o, "confirmed")),
      d.scan.cursor,
    );
    if (!got.complete) throw new Error("the book-wallet backlog is too long to read in one pass");
    rt.backlog = got.sigs;
    rt.backlogFetchTs = fetchTs;
    if (rt.backlog.length === 0) {
      d.scan.caughtUpTs = fetchTs;
      rt.dirty = true;
      return;
    }
  }
  const known: Record<string, string> = {};
  for (const m of Object.values(loadStore().markets)) known[m.pda] = m.name;
  let filed = 0;
  while (rt.backlog.length && filed < FILE_PER_STEP) {
    const s = rt.backlog[0];
    if (!s.err) {
      const tx = await withRpc(({ connection }) => connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }));
      if (!tx) return; // not served yet: try again next pass
      const facts = txFacts(tx, s.signature, { keeper, usdcMint: env.usdcMint, programId: env.programId, memo: s.memo });
      if (!facts.ts) facts.ts = s.blockTime ?? nowSecs();
      let sol: { usd: number | null; ts: number | null } = { usd: null, ts: null };
      if (facts.create) {
        const t = await getTick("SOL").catch(() => null);
        sol = t && t.mark > 0 ? { usd: t.mark, ts: Math.floor(t.ts / 1000) } : sol;
      }
      if (fileTx(d, facts, known, sol) === "defer") {
        const since = rt.deferSince.get(s.signature) ?? Date.now();
        rt.deferSince.set(s.signature, since);
        if (Date.now() - since < DEFER_MAX_MS) return;
        // Still on no pool the store knows: the money is the house's all the same.
        d.outside.push({ sig: s.signature, ts: facts.ts, usdc: round6(facts.usdcDelta), why: "stray", close: null });
        rt.deferSince.delete(s.signature);
      }
    }
    d.scan.cursor = s.signature;
    d.scan.filed += 1;
    rt.backlog.shift();
    rt.dirty = true;
    filed += 1;
    // Each filed transaction is on disk with the cursor that passed it: a restart neither skips nor repeats it.
    save();
  }
  if (rt.backlog.length === 0) {
    d.scan.caughtUpTs = rt.backlogFetchTs;
    rt.dirty = true;
  }
}

// ---- 3. settlement -------------------------------------------------------------------

function settle(d: LedgerData, now: number): void {
  const store = loadStore();
  const keeper = keeperPubkey()!.toBase58();
  for (const p of Object.values(d.pools)) {
    if (p.close != null || p.settled) continue;
    const m = store.markets[p.pda];
    if (!m?.resolved || !m.residualsClaimed) continue;
    if (p.claimedSeenTs == null) {
      p.claimedSeenTs = now;
      rt.dirty = true;
    }
    if (d.scan.caughtUpTs < p.claimedSeenTs + SETTLE_LAG_SECS) continue;
    const indexed = (m.lastIndexMs ?? 0) >= m.endTs * 1000 || now - m.endTs >= INDEX_WINDOW_SECS;
    if (!indexed) continue;
    p.settled = settlePool(p, m, store.events, keeper, now);
    rt.dirty = true;
    const s = p.settled;
    console.log(
      `[yield] settled ${p.name}: seed ${s.seed} → recovered ${s.recovered}, fee ${s.fee}, inc ${s.input.inc.toFixed(6)}, pnl ${s.input.pnl.toFixed(6)}`,
    );
  }
}

// ---- 4. closes ---------------------------------------------------------------------

async function reconcileNow(d: LedgerData): Promise<Reconciliation | null> {
  if (rt.backlog.length) return null;
  const w = await quietWallet();
  if (!w || w.newest !== d.scan.cursor) return null;
  return reconcile(d, w.usdc, nowSecs());
}

function runClose(d: LedgerData, closeTs: number, forced: boolean): EpochEntry {
  const e = closeEpoch(d, closeTs, { forced });
  pruneLedger(d, closeTs);
  save();
  const t = e.record.totals;
  console.log(
    `[yield] epoch ${e.record.epoch} closed at ${new Date(closeTs * 1000).toISOString()}${forced ? " (forced)" : ""}: ${e.record.settled.length} pool(s), inc ${t.inc.toFixed(4)}, owe ${t.owe.toFixed(4)}, coupon ${t.coupon.toFixed(4)} → ${e.hash.slice(0, 16)}…`,
  );
  return e;
}

async function closes(d: LedgerData, now: number): Promise<void> {
  for (const closeTs of dueCloses(lastClose(d), now)) {
    if (d.scan.caughtUpTs < closeTs + CLOSE_LAG_SECS) return; // the scan has not read up to the close yet
    runClose(d, closeTs, false);
  }
}

/** Fill in the newest close's reconciliation at the first quiet moment after it. */
async function reconcileLatest(d: LedgerData): Promise<void> {
  const e = d.epochs[d.epochs.length - 1];
  if (!e || e.reconciliation || Date.now() - rt.lastReconcileMs < RECONCILE_EVERY_MS) return;
  rt.lastReconcileMs = Date.now();
  const r = await reconcileNow(d);
  if (!r) return;
  e.reconciliation = r;
  save();
  const level = Math.abs(r.diff) <= 0.01 ? "log" : "error";
  console[level](`[yield] reconciliation after epoch ${e.record.epoch}: ledger ${r.ledgerUsdc} vs wallet ${r.walletUsdc} + pools ${r.inPoolsUsdc} → diff ${r.diff}`);
}

// ---- 5. memos ----------------------------------------------------------------------

async function postMemo(d: LedgerData, e: EpochEntry): Promise<string | null> {
  const signer = keeperPubkey();
  if (!signer) return null;
  // Refreshed before every send, as the resolver does: a keeper that lost the lease sends nothing.
  if (!holdLease().held) return null;
  // A retry waits until the scan has read past the last attempt: a memo that landed without its
  // confirmation reaching us is adopted by the scan (it references the book wallet), not sent twice.
  if (e.memoAttempts > 0 && d.scan.caughtUpTs < Math.floor(e.lastMemoAttemptMs / 1000) + CLOSE_LAG_SECS) return null;
  e.memoAttempts += 1;
  e.lastMemoAttemptMs = Date.now();
  save();
  try {
    const sig = await chain().client.sendIxs([
      cuIx(150_000),
      memoIx(epochMemo(d.bookId, e.record.closeTs, e.hash, e.forced), signer),
      referenceIx(signer, bookAta()),
    ]);
    e.memoSig = sig;
    save();
    console.log(`[yield] epoch ${e.record.epoch} memo ${sig}`);
    return sig;
  } catch (err) {
    console.error(`[yield] epoch memo failed (attempt ${e.memoAttempts}): ${(err as Error).message}`);
    return null;
  }
}

async function memos(d: LedgerData): Promise<void> {
  const e = d.epochs.find((x) => !x.memoSig && x.memoAttempts < MEMO_MAX_ATTEMPTS);
  if (!e || Date.now() - e.lastMemoAttemptMs < MEMO_RETRY_MS) return;
  await postMemo(d, e);
}

// ---- the step --------------------------------------------------------------------

async function step(): Promise<void> {
  const env = keeperEnv();
  if (!env.keypair) return;
  if (!holdLease().held) return; // another keeper writes this book
  let d = loadLedger();
  if (rt.error) return; // an unreadable ledger is left as it is for an operator to look at
  if (!d) {
    if (!(await genesis())) return;
    d = rt.data!;
  }
  const now = nowSecs();
  try {
    await scan(d);
    settle(d, now);
    await closes(d, now);
    await reconcileLatest(d);
    await memos(d);
    rt.lastStepError = null;
  } finally {
    if (rt.dirty) save();
  }
}

/** One house-book pass. Concurrent callers share the pass in flight; errors are kept, never thrown. */
export function yieldStep(): Promise<void> {
  if (rt.busy) return rt.busy;
  rt.busy = step()
    .catch((e: unknown) => {
      rt.lastStepError = (e as Error).message;
      console.error(`[yield] ${rt.lastStepError}`);
    })
    .finally(() => {
      rt.busy = null;
    });
  return rt.busy;
}

// ---- operator tools (the smoke) ------------------------------------------------------

/** Has the scan filed every book-wallet transaction up to now (and is nothing queued)? */
export const scanCaughtUp = (sinceTs: number): boolean => Boolean(rt.data && rt.backlog.length === 0 && rt.data.scan.caughtUpTs >= sinceTs);

/**
 * Close the current epoch now instead of at 00:00 UTC (marked `forced`, and "test" in its memo), then
 * post its memo. For the smoke, on its own ledger: it needs a close inside a six-minute run. Refused
 * unless the scan has caught up, so nothing in the epoch is missed.
 */
export async function forceClose(): Promise<{ entry: EpochEntry; memoSig: string | null; reconciliation: Reconciliation | null }> {
  if (rt.busy) await rt.busy;
  if (!holdLease().held) throw new Error("another keeper holds the tick lease");
  const d = loadLedger();
  if (!d) throw new Error(rt.error ?? "the house book has not started");
  const now = nowSecs();
  if (d.scan.caughtUpTs < now - 60 || rt.backlog.length) throw new Error("the book-wallet scan has not caught up");
  settle(d, now);
  const entry = runClose(d, now, true);
  const reconciliation = await reconcileNow(d);
  entry.reconciliation = reconciliation;
  save();
  const memoSig = await postMemo(d, entry);
  return { entry, memoSig, reconciliation };
}

// ---- reads -------------------------------------------------------------------------

/** GET /yield/state: the house book, or why it is unavailable (never a book of zeros). */
export function getYieldState(): YieldRead {
  const d = loadLedger();
  if (!d) {
    return rt.error
      ? { ok: false, status: 503, error: `The house book is unavailable: ${rt.error}.` }
      : { ok: false, status: 503, error: "The house book has not started yet." };
  }
  // Deployed = the seed still in open pools, by the store's pull and resolve records: the figure
  // /api/health and /api/safety show. A pool the store no longer has was pruned once resolved: none.
  const markets = loadStore().markets;
  const holds = (pda: string): boolean => {
    const m = markets[pda];
    return m != null && keeperLiquidityIn(m);
  };
  return { ok: true, state: yieldStateOf(d, nowSecs(), holds) };
}

/**
 * The keeper's seed cap base (§2.4): the house book's capacity. Null before genesis (the first keeper
 * pass after a deploy), when the cap stays on the wallet as before. A ledger that exists but cannot be
 * read gives 0: no new pool opens until an operator looks (existing pools run to expiry).
 */
export function houseCapacityUsdc(): number | null {
  const d = loadLedger();
  if (d) return houseCapacity(d);
  return rt.error ? 0 : null;
}

/** Health/debug: what the ledger step last tripped over. */
export const yieldStepError = (): string | null => rt.error ?? rt.lastStepError;


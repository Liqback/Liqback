/**
 * House-book ledger (YIELD_SPEC §2.6, block Y2). Read-only accounting over the keeper's own devnet
 * mUSDC, labelled ⅔ Safe and ⅓ Boost. There is no deposit or withdraw endpoint and no user money, so
 * it adds no drain path; the only transaction it sends is the epoch memo (./epoch).
 *
 * The tranche book itself is Y1's (`src/lib/yield/waterfall.ts`: `BookState`, `epochClose`, share
 * accounting, canonical JSON, replay). This module feeds it from the chain:
 *
 * The book wallet is the keeper's mUSDC token account. Every transaction that changes it is read once
 * (./book-scan) and filed here as one of:
 *   - a pool flow: seed out (keeper-signed), liquidity back in (keeper-signed: pulls, residuals,
 *     winnings), creator fee in (someone else's swap on a keeper pool: pm-AMM pays it at swap time);
 *   - an outside flow: faucet top-ups, test funds coming back. These are house deposits, requested at
 *     the next close and activated by it at the post-waterfall share price (§2.5.1).
 * A pool settles once it is resolved, the keeper has its liquidity back (`residualsClaimed`), and the
 * scan has read past that. Its record is built from what the store already holds (seed at cost, the
 * resolution, indexed policy events) and the flows the scan filed: nothing is threaded through the
 * resolver.
 *
 * Reconciliation (T-I3). Whenever the scan has caught up:
 *   Safe + Boost + reserve + projectHeld + pending outside flows − queued house withdrawals
 *     + Σ unbooked pools' inflows  =  book wallet + Σ unbooked pools' seed at cost
 * where an unbooked pool is open, or settled after the last close. Creator fees and early pulls sit
 * in the wallet before their pool settles, hence the inflow term. `projectHeld` is the project's share
 * of creator fees that paid pool rent (§2.2 step 0): the project's money, in the same wallet. With
 * nothing in flight this is the spec's "Σ NAV + reserve = book wallet + open seed at cost".
 *
 * Pure apart from load/save (atomic temp file + rename, the store's pattern).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PolicyEvent } from "../../src/lib/types";
import { BOOST_TARGET, EPOCH_SECS, LP_FEE_SHARE } from "../../src/lib/yield/params";
import type { YieldEpochRecord, YieldReconciliation, YieldState } from "../../src/lib/yield/state-types";
import {
  canonicalJson,
  capacity,
  DEFAULT_PARAMS,
  epochClose,
  initialBook,
  replayLedger,
  requestDeposit,
  requestWithdrawal,
  safeDepositAllowed,
  safeDepositRoom,
  serializeRecord,
  serializeState,
  settledPoolFromChain,
  sharePrice,
  toYieldEpochRecord,
  toYieldTrancheState,
  type BookState,
  type CreatedPoolRent,
  type EpochRecord,
  type SettledPool,
  type WaterfallParams,
} from "../../src/lib/yield/waterfall";

export const LEDGER_VERSION = 1;
/**
 * The pm-AMM swap fee on the USDC leg (SWAP_FEE_BPS = 200 in @pm-amm/sdk and in
 * src/lib/pmamm-kit/pm-amm-helpers.ts): half to the protocol, half to the market creator, the keeper.
 * Only a fallback here: the creator fee in a swap is measured from the transaction itself.
 */
export const SWAP_FEE = 0.02;
export const MEMO_TAG = "ABG-EPOCH";
/** The owner of every share in the house book. */
export const HOUSE = "house";
/**
 * The house book's waterfall settings: the spec's, except the 10 USDC deposit minimum, which is a
 * rule for visitors (§2.5.6). A faucet top-up or a few cents of returned test funds is still capital
 * the house holds, and it is booked as such.
 */
export const HOUSE_PARAMS: Readonly<WaterfallParams> = Object.freeze({ ...DEFAULT_PARAMS, minDepositUsdc: 0 });

/** Amounts filed from chain are rounded to micro-USDC (mUSDC has 6 decimals). */
export const round6 = (x: number): number => {
  const r = Math.round(x * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

export const sha256Hex = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");
/** The epoch hash: sha256 of Y1's canonical record bytes. */
export const hashRecord = (r: EpochRecord): string => sha256Hex(serializeRecord(r));

// ---- types -------------------------------------------------------------------

export type FlowKind = "seed" | "recovered" | "fee";

/** One change to the book wallet caused by a pool. `usdc` is signed: a seed is negative. */
export interface PoolFlow {
  sig: string;
  ts: number;
  kind: FlowKind;
  usdc: number;
}

export interface PoolRent {
  sig: string;
  ts: number;
  /** Lamports the keeper spent on the create transaction beyond its fee, in SOL. */
  sol: number;
  /** The SOL price used, and when it was read (the scan reads it soon after creation). */
  solUsd: number | null;
  solUsdTs: number | null;
  usdc: number;
}

/** What the ledger measured for a settled pool, and the §2.2 inputs it gives Y1's waterfall. */
export interface PoolSettlement {
  settledTs: number;
  side: "yes" | "no";
  /** Seed at cost, liquidity recovered, creator fee (all since genesis for a genesis pool), USDC. */
  seed: number;
  recovered: number;
  fee: number;
  /** Buyers' net premium into the pool (net of the 2% swap fee), all LPs together. */
  premium: number;
  /** The keeper's share of the pool's liquidity: seed / (seed + other LPs' deposits). */
  lpShare: number;
  /** Net premium credited to the book: premium × lpShare, lifted when the indexed premium came out below the measured P&L. */
  netPremium: number;
  incRaised: boolean;
  /** Y1's input: inc = netPremium + LP_FEE_SHARE × fee, pnl = recovered − seed + LP_FEE_SHARE × fee. */
  input: SettledPool;
  sigs: { create: string | null; resolve: string | null; premium: string[]; recovered: string[]; fee: string[] };
}

export interface LedgerPool {
  pda: string;
  name: string;
  /** "genesis": open when the ledger started; "scanned": created later. */
  basis: "genesis" | "scanned";
  /** Seed at cost, USDC. */
  cost: number;
  /** Where the cost came from: the seed the store recorded at creation, the keeper's LP position (a pool adopted from chain), or the create transaction. */
  costSource: GenesisCostSource | "create-tx";
  /** Flows read since the ledger started (a genesis pool's seed is in `cost`, not here). */
  flows: PoolFlow[];
  rent: PoolRent | null;
  /** The close that booked this pool's rent / its settlement. */
  rentClose: number | null;
  close: number | null;
  /** First time the ledger saw the pool resolved and recycled (unix seconds). */
  claimedSeenTs: number | null;
  settled: PoolSettlement | null;
}

/** A book-wallet change that is not a pool's: a house deposit (or withdrawal), requested at the next close. */
export interface OutsideFlow {
  sig: string;
  ts: number;
  usdc: number;
  /** "outside": no pool involved (faucet, returned test funds). "stray": a pool flow the book does not carry (a pool closed before genesis, or a flow after its pool was booked). */
  why: "outside" | "stray";
  pda?: string;
  close: number | null;
}

export type GenesisCostSource = "store-seed" | "lp-position";

/** A pool holding keeper seed when the ledger started. `source` defaults to "lp-position". */
export interface GenesisPool {
  pda: string;
  cost: number;
  source?: GenesisCostSource;
}

export interface Genesis {
  ts: number;
  keeper: string;
  mint: string;
  walletUsdc: number;
  /** The newest book-wallet signature already reflected in `walletUsdc`; the scan starts after it. */
  cursor: string | null;
  open: GenesisPool[];
  /** Y1's book at genesis: `replayLedger(genesis.book, records)` rebuilds the book (P-W9). */
  book: BookState;
}

export type Reconciliation = YieldReconciliation;

export interface EpochEntry {
  record: EpochRecord;
  hash: string;
  /** Closed early by an operator script (the smoke); a normal close is at 00:00 UTC. */
  forced: boolean;
  memoSig: string | null;
  memoAttempts: number;
  lastMemoAttemptMs: number;
  /** Measured when the close ran (not hashed: it reads the wallet, which is not replayable). */
  reconciliation: Reconciliation | null;
}

export interface LedgerData {
  version: typeof LEDGER_VERSION;
  /** sha256 of the canonical genesis record, first 16 hex: names this book in every memo. */
  bookId: string;
  genesis: Genesis;
  book: BookState;
  /** Creator-fee project share that paid pool rent (and, with RENT_PAYER=lp, the book's rent): the project's, in the book wallet. */
  projectHeld: number;
  pools: Record<string, LedgerPool>;
  outside: OutsideFlow[];
  epochs: EpochEntry[];
  scan: {
    /** The newest book-wallet signature filed. */
    cursor: string | null;
    /** Every book-wallet transaction confirmed before this unix second has been filed. */
    caughtUpTs: number;
    filed: number;
  };
}

// ---- memos and time --------------------------------------------------------------

/** The memo for an epoch: tag, version, book id, close time, hash ("test" marks a forced close). */
export const epochMemo = (bookId: string, closeTs: number, hash: string, forced = false): string =>
  `${MEMO_TAG} v1 book=${bookId} close=${closeTs} sha256=${hash}${forced ? " test" : ""}`;

/** The book, close and hash an epoch memo carries, or null when the text is not one of ours. */
export function memoHash(text: string | null | undefined): { book: string; closeTs: number; hash: string } | null {
  const m = /ABG-EPOCH v1 book=([0-9a-f]{16}) close=(\d+) sha256=([0-9a-f]{64})/.exec(text ?? "");
  return m ? { book: m[1], closeTs: Number(m[2]), hash: m[3] } : null;
}

/** The grid close at or before `ts` (00:00 UTC). */
export const closeAtOrBefore = (ts: number): number => Math.floor(ts / EPOCH_SECS) * EPOCH_SECS;
/** The next grid close strictly after `ts`. */
export const nextClose = (ts: number): number => closeAtOrBefore(ts) + EPOCH_SECS;

/** The last close the book ran: the grid close before genesis until the first one. */
export const lastClose = (d: LedgerData): number => d.book.lastCloseTs ?? closeAtOrBefore(d.genesis.ts);

/** Grid closes after `lastCloseTs` up to `now`, oldest first: a worker that was down catches each up once. */
export function dueCloses(lastCloseTs: number, now: number): number[] {
  const out: number[] = [];
  for (let c = nextClose(lastCloseTs); c <= now; c += EPOCH_SECS) out.push(c);
  return out;
}

// ---- genesis -------------------------------------------------------------------

/**
 * Start the house book: everything the keeper holds (wallet plus seed at cost in its open pools),
 * labelled ⅔ Safe and ⅓ Boost at a share price of 1.
 */
export function startLedger(
  g: Omit<Genesis, "book">,
  names: Record<string, string> = {},
): LedgerData {
  const open = [...g.open]
    .sort((a, b) => (a.pda < b.pda ? -1 : 1))
    .map((p): GenesisPool => (p.source ? { pda: p.pda, cost: round6(p.cost), source: p.source } : { pda: p.pda, cost: round6(p.cost) }));
  const walletUsdc = round6(g.walletUsdc);
  const total = round6(walletUsdc + sum(open.map((p) => p.cost)));
  const boost = round6(total * BOOST_TARGET);
  const book = initialBook({ safeUsdc: round6(total - boost), boostUsdc: boost, owner: HOUSE });
  const genesis: Genesis = { ...g, walletUsdc, open, book };
  const pools: Record<string, LedgerPool> = {};
  for (const p of open) {
    pools[p.pda] = {
      pda: p.pda,
      name: names[p.pda] ?? p.pda,
      basis: "genesis",
      cost: p.cost,
      costSource: p.source ?? "lp-position",
      flows: [],
      rent: null,
      rentClose: null,
      close: null,
      claimedSeenTs: null,
      settled: null,
    };
  }
  return {
    version: LEDGER_VERSION,
    bookId: sha256Hex(canonicalJson(genesis)).slice(0, 16),
    genesis,
    book: JSON.parse(serializeState(book)) as BookState,
    projectHeld: 0,
    pools,
    outside: [],
    epochs: [],
    scan: { cursor: g.cursor, caughtUpTs: g.ts, filed: 0 },
  };
}

// ---- filing book-wallet transactions ---------------------------------------------

/** What the scan learned from one book-wallet transaction (./book-scan `txFacts`). */
export interface TxFacts {
  sig: string;
  ts: number;
  /** The keeper's mUSDC change in this transaction. */
  usdcDelta: number;
  keeperSigned: boolean;
  /** The transaction called the pm-AMM program. */
  pmAmm: boolean;
  /** It initialised a market (InitializeMarket in the logs). */
  create: boolean;
  accountKeys: string[];
  /** Lamports the keeper spent beyond the fee (account rent). */
  rentLamports: number;
  memo: string | null;
}

export type FileResult = "filed" | "defer";

/**
 * File one transaction. `known` names every keeper pool the store knows (pda → name): a pm-AMM
 * transaction on a pool the store has not discovered yet is deferred, not guessed at. `sol` prices a
 * create transaction's rent.
 */
export function fileTx(
  d: LedgerData,
  t: TxFacts,
  known: Record<string, string>,
  sol: { usd: number | null; ts: number | null },
): FileResult {
  const memo = memoHash(t.memo);
  if (memo && t.keeperSigned && memo.book === d.bookId) {
    const e = d.epochs.find((x) => x.hash === memo.hash && !x.memoSig);
    if (e) e.memoSig = t.sig;
  }
  if (Math.abs(t.usdcDelta) < 1e-9) return "filed";
  const usdc = round6(t.usdcDelta);

  if (!t.pmAmm) {
    d.outside.push({ sig: t.sig, ts: t.ts, usdc, why: "outside", close: null });
    return "filed";
  }
  const pda = t.accountKeys.find((k) => d.pools[k]) ?? t.accountKeys.find((k) => known[k]);
  if (!pda) return "defer";
  let pool = d.pools[pda];
  if (!pool) {
    if (!(t.keeperSigned && usdc < 0)) {
      d.outside.push({ sig: t.sig, ts: t.ts, usdc, why: "stray", pda, close: null });
      return "filed";
    }
    pool = d.pools[pda] = {
      pda,
      name: known[pda] ?? pda,
      basis: "scanned",
      cost: 0,
      costSource: "create-tx",
      flows: [],
      rent: null,
      rentClose: null,
      close: null,
      claimedSeenTs: null,
      settled: null,
    };
  }
  if (pool.close != null) {
    // Its settlement is already in a closed epoch: money arriving later is a house deposit.
    d.outside.push({ sig: t.sig, ts: t.ts, usdc, why: "stray", pda, close: null });
    return "filed";
  }
  const kind: FlowKind = t.keeperSigned ? (usdc < 0 ? "seed" : "recovered") : "fee";
  pool.flows.push({ sig: t.sig, ts: t.ts, kind, usdc });
  if (kind === "seed") pool.cost = round6(pool.cost - usdc);
  if (t.create && t.rentLamports > 0 && !pool.rent) {
    const solAmt = t.rentLamports / 1e9;
    pool.rent = {
      sig: t.sig,
      ts: t.ts,
      sol: round6(solAmt),
      solUsd: sol.usd,
      solUsdTs: sol.ts,
      usdc: sol.usd != null ? round6(solAmt * sol.usd) : 0,
    };
  }
  // A flow on a pool that settled but is not booked yet: it settles again with this flow in.
  if (pool.settled) pool.settled = null;
  return "filed";
}

// ---- settlement ----------------------------------------------------------------

/** The store's view of a pool that the settlement reads. */
export interface MarketView {
  pda: string;
  createSig?: string;
  resolved: { side: "yes" | "no"; sig: string | null; ts: number } | null;
}

/**
 * A settled pool (§2.6 "where the numbers come from"): seed at cost, the liquidity the keeper got
 * back and the creator fee from the flows the scan filed, and the buyers' net premium from the
 * store's indexed policy events. Y1's `settledPoolFromChain` turns them into the waterfall's input;
 * owe = inc − pnl is derived there.
 */
export function settlePool(pool: LedgerPool, m: MarketView, events: PolicyEvent[], keeper: string, now: number): PoolSettlement {
  const of = (k: FlowKind) => pool.flows.filter((f) => f.kind === k);
  const feeFlows = of("fee");
  const feeBySig = new Map<string, number>();
  for (const f of feeFlows) feeBySig.set(f.sig, (feeBySig.get(f.sig) ?? 0) + f.usdc);
  const fee = round6(sum(feeFlows.map((f) => f.usdc)));
  const recovered = round6(sum(of("recovered").map((f) => f.usdc)));
  const seed = round6(pool.cost);

  let premium = 0;
  let otherLp = 0;
  const premiumSigs: string[] = [];
  for (const e of events) {
    if (e.market !== pool.pda || e.wallet === keeper) continue;
    // The creator gets half the swap fee, so the pool's own share of a swap is the buyer's USDC less
    // twice the creator fee measured in that transaction (the nominal 2% when it was not read).
    const f = feeBySig.get(e.sig);
    if (e.kind === "buy") {
      premium += f != null ? e.usdc - 2 * f : e.usdc * (1 - SWAP_FEE);
      premiumSigs.push(e.sig);
    } else if (e.kind === "sell") {
      premium -= f != null ? e.usdc + 2 * f : e.usdc / (1 - SWAP_FEE);
      premiumSigs.push(e.sig);
    } else if (e.kind === "lp-deposit") {
      otherLp += e.usdc;
    }
  }
  premium = round6(premium);
  const lpShare = seed > 0 ? seed / (seed + otherLp) : otherLp > 0 ? 0 : 1;
  let netPremium = round6(Math.max(0, premium * lpShare));
  // owe = inc − pnl can only be negative if the indexed premium missed something (a swap the
  // indexer skipped): credit what the chain says the pool earned instead.
  const earned = round6(recovered - seed);
  const incRaised = netPremium < earned;
  if (incRaised) netPremium = earned;

  const sigs = {
    create: pool.rent?.sig ?? m.createSig ?? of("seed")[0]?.sig ?? null,
    resolve: m.resolved?.sig ?? null,
    premium: premiumSigs,
    recovered: of("recovered").map((f) => f.sig),
    fee: feeFlows.map((f) => f.sig),
  };
  const flat = [sigs.create, sigs.resolve, ...sigs.premium, ...sigs.recovered, ...sigs.fee].filter((s): s is string => Boolean(s));
  const input = settledPoolFromChain({
    pool: pool.pda,
    netPremiumUsdc: netPremium,
    seedUsdc: seed,
    recoveredUsdc: recovered,
    creatorFeeUsdc: Math.max(0, fee),
    sigs: [...new Set(flat)],
  });
  return {
    settledTs: now,
    side: m.resolved?.side ?? "no",
    seed,
    recovered,
    fee,
    premium,
    lpShare: round6(lpShare),
    netPremium,
    incRaised,
    input,
    sigs,
  };
}

// ---- the close -------------------------------------------------------------------

const byPda = (a: { pda: string }, b: { pda: string }) => (a.pda < b.pda ? -1 : a.pda > b.pda ? 1 : 0);

/** The house's free shares in a tranche. */
const houseShares = (b: BookState, t: "safe" | "boost"): number => b.holders.find((h) => h.owner === HOUSE)?.[t] ?? 0;

/**
 * Turn this epoch's outside flows into Y1 requests. A top-up is split ⅔ Safe / ⅓ Boost, with Safe
 * taking no more than the Safe-deposit gate allows (§2.4: Safe grows only behind enough Boost); the
 * rest goes to Boost. Money that left the wallet becomes one house withdrawal per tranche, pro rata
 * to NAV, in shares at `prices` (the post-waterfall prices it is paid at). A flow Y1 refuses stays
 * pending for the next close.
 */
function requestOutside(
  state: BookState,
  flows: OutsideFlow[],
  closeTs: number,
  after: number,
  prices: { safe: number; boost: number },
): { state: BookState; booked: OutsideFlow[] } {
  let s = state;
  const booked: OutsideFlow[] = [];
  const ts = (o: OutsideFlow) => Math.min(closeTs - 1, Math.max(o.ts, after));
  const deposit = (state: BookState, o: OutsideFlow, safe: number): BookState => {
    const boost = round6(o.usdc - safe);
    let next = state;
    if (boost > 0) next = requestDeposit(next, { id: `${o.sig}:boost`, tranche: "boost", owner: HOUSE, amount: boost, ts: ts(o), sig: o.sig }, HOUSE_PARAMS);
    if (safe > 0) next = requestDeposit(next, { id: `${o.sig}:safe`, tranche: "safe", owner: HOUSE, amount: safe, ts: ts(o), sig: o.sig }, HOUSE_PARAMS);
    return next;
  };
  for (const o of flows.filter((f) => f.usdc > 0)) {
    const want = o.usdc - o.usdc * BOOST_TARGET;
    // Floored to the micro-dollar so rounding never takes Safe a hair past its gate; if the gate
    // still says no (float noise), one micro-dollar less, then all of it to Boost.
    const micro = Math.max(0, Math.floor(Math.min(want, safeDepositRoom(s, HOUSE_PARAMS)) * 1e6));
    const tries = [...new Set([micro, Math.max(0, micro - 1), 0])].map((m) => m / 1e6);
    let error: unknown = null;
    for (const safe of tries) {
      try {
        s = deposit(s, o, safe);
        booked.push(o);
        error = null;
        break;
      } catch (e) {
        error = e;
      }
    }
    if (error) console.error(`[yield] top-up ${o.sig} left pending: ${(error as Error).message}`);
  }
  const out = flows.filter((f) => f.usdc < 0);
  if (out.length) {
    const w = -sum(out.map((o) => o.usdc));
    const navS = Math.max(0, s.safe.nav);
    const navJ = Math.max(0, s.boost.nav);
    const total = navS + navJ;
    const last = out.reduce((a, b) => (b.ts > a.ts ? b : a));
    try {
      let next = s;
      for (const [t, nav] of [["safe", navS], ["boost", navJ]] as const) {
        if (total <= 0 || nav <= 0 || !(prices[t] > 0)) continue;
        const shares = Math.min(houseShares(next, t), (w * nav) / total / prices[t]);
        if (shares > 0) {
          next = requestWithdrawal(next, { id: `${last.sig}:${t}`, tranche: t, owner: HOUSE, shares, ts: ts(last), openPools: [] }, HOUSE_PARAMS);
        }
      }
      s = next;
      booked.push(...out);
    } catch (e) {
      console.error(`[yield] house withdrawal left pending: ${(e as Error).message}`);
    }
  }
  return { state: s, booked };
}

/**
 * Run one close through Y1's `epochClose`: the pools settled before `closeTs`, the rent of pools
 * created before it, and this epoch's outside flows as house requests. Mutates `d` (marks what it
 * booked, moves the book) and returns the new epoch entry (memo not sent yet).
 */
export function closeEpoch(d: LedgerData, closeTs: number, opts: { forced?: boolean } = {}): EpochEntry {
  const prev = lastClose(d);
  if (closeTs <= prev) throw new Error(`close ${closeTs} is not after the last close ${prev}`);
  const pools = Object.values(d.pools)
    .filter((p) => p.settled && p.close == null && p.settled.settledTs < closeTs)
    .sort(byPda);
  const rents = Object.values(d.pools)
    .filter((p) => p.rent && p.rentClose == null && p.rent.ts < closeTs)
    .sort(byPda);
  const due = d.outside.filter((o) => o.close == null && o.ts < closeTs).sort((a, b) => a.ts - b.ts || (a.sig < b.sig ? -1 : 1));

  const settled = pools.map((p) => p.settled!.input);
  const created: CreatedPoolRent[] = rents.map((p) => ({ pool: p.pda, rent: p.rent!.usdc, sigs: [p.rent!.sig] }));
  // The waterfall alone first (it is pure): its share prices size any house withdrawal exactly.
  const dry = due.some((o) => o.usdc < 0) ? epochClose(d.book, settled, created, HOUSE_PARAMS, closeTs).record.afterWaterfall : null;
  const prices = { safe: dry?.safe.sharePrice ?? sharePrice(d.book.safe), boost: dry?.boost.sharePrice ?? sharePrice(d.book.boost) };
  const req = requestOutside(d.book, due, closeTs, prev, prices);
  const { state, record } = epochClose(req.state, settled, created, HOUSE_PARAMS, closeTs);
  d.book = state;
  // The project's rent share stays in the book wallet as the project's money (and the book's own rent
  // share too, with RENT_PAYER=lp: the keeper paid that rent in SOL).
  d.projectHeld = round6(d.projectHeld + record.totals.fromProj + record.totals.rentBook);
  for (const p of pools) p.close = closeTs;
  for (const p of rents) p.rentClose = closeTs;
  for (const o of req.booked) o.close = closeTs;

  const entry: EpochEntry = {
    record,
    hash: hashRecord(record),
    forced: Boolean(opts.forced),
    memoSig: null,
    memoAttempts: 0,
    lastMemoAttemptMs: 0,
    reconciliation: null,
  };
  d.epochs.push(entry);
  return entry;
}

/** Rebuild the book from genesis and every logged record (Y1's replay, P-W9); throws on any divergence. */
export function replayBook(d: LedgerData): BookState {
  return replayLedger(d.genesis.book, d.epochs.map((e) => e.record));
}

/** True when `hash` is the sha256 of the record's canonical bytes (T-I4's local recompute). */
export const recordMatches = (r: EpochRecord, hash: string): boolean => hashRecord(r) === hash;

// ---- reconciliation (T-I3) ---------------------------------------------------------

const inflow = (p: LedgerPool): number => sum(p.flows.filter((f) => f.kind !== "seed").map((f) => f.usdc));

/** Pools whose seed is still out of the book: not yet in a closed epoch. */
export const unbooked = (d: LedgerData): LedgerPool[] => Object.values(d.pools).filter((p) => p.close == null);

/**
 * Seed at cost in pools that have not settled: the book's own measure, which keeps a pool's seed until it
 * settles, after the keeper has pulled its liquidity out too. With `holds`, only the pools the keeper
 * still has its liquidity in (../pull `keeperLiquidityIn`: a pulled or resolved pool holds none of the
 * book's seed), the definition the seed caps and /api/health use.
 */
export const deployedUsdc = (d: LedgerData, holds?: (pda: string) => boolean): number =>
  round6(sum(Object.values(d.pools).filter((p) => p.close == null && !p.settled && (!holds || holds(p.pda))).map((p) => p.cost)));

export function reconcile(d: LedgerData, walletUsdc: number, ts: number): Reconciliation {
  const open = unbooked(d);
  const inPools = sum(open.map((p) => p.cost));
  const inflows = sum(open.map(inflow));
  const pendingFlows = sum(d.outside.filter((o) => o.close == null).map((o) => o.usdc));
  const pendingRequests = sum(d.book.pending.map((p) => p.amount));
  const queued = sum(d.book.withdrawals.map((w) => w.shares * sharePrice(d.book[w.tranche])));
  const b = d.book;
  const ledger = b.safe.nav + b.boost.nav + b.reserve + d.projectHeld + pendingFlows + pendingRequests - queued + inflows;
  return {
    ts,
    walletUsdc: round6(walletUsdc),
    inPoolsUsdc: round6(inPools),
    unbookedInflowsUsdc: round6(inflows),
    pendingUsdc: round6(pendingFlows + pendingRequests - queued),
    ledgerUsdc: round6(ledger),
    diff: round6(ledger - (walletUsdc + inPools)),
  };
}

// ---- the public view ---------------------------------------------------------------

/** Capacity for the keeper's seed cap (§2.4): Y1's `capacity` over the house book. */
export const houseCapacity = (d: LedgerData): number => capacity(d.book, HOUSE_PARAMS);

export function epochView(e: EpochEntry): YieldEpochRecord {
  return { ...toYieldEpochRecord(e.record, e.hash, e.memoSig), ...(e.forced ? { forced: true } : {}) };
}

/**
 * GET /api/yield/state from the ledger. With `holds` (the keeper's own store says which pools it still has
 * liquidity in) the deployed figure is the open seed, as /api/health and /api/safety count it; without it
 * (a reader with no store) it is the book's at-cost figure, and `capacity.basis` says which.
 */
export function yieldStateOf(d: LedgerData, now: number, holds?: (pda: string) => boolean): YieldState {
  const capacityUsdc = Math.max(0, houseCapacity(d));
  const deployed = deployedUsdc(d, holds);
  const last = [...d.epochs].reverse().find((e) => e.reconciliation);
  return {
    mode: "house-book",
    asOf: now,
    safe: toYieldTrancheState(d.book.safe),
    boost: toYieldTrancheState(d.book.boost),
    reserve: d.book.reserve,
    safeDebt: d.book.safeDebt,
    capacity: {
      capacityUsdc,
      deployedUsdc: deployed,
      usedFrac: capacityUsdc > 0 ? deployed / capacityUsdc : 0,
      basis: holds ? "open-seed" : "at-cost",
    },
    safeDepositsOpen: safeDepositAllowed(d.book, 0, HOUSE_PARAMS),
    params: {
      kappa: HOUSE_PARAMS.kappa,
      boostFloor: HOUSE_PARAMS.boostFloor,
      boostTarget: BOOST_TARGET,
      lpFeeShare: LP_FEE_SHARE,
      rentPayer: HOUSE_PARAMS.rentPayer,
    },
    epochs: [...d.epochs].reverse().slice(0, 7).map(epochView),
    nextCloseTs: nextClose(Math.max(now, lastClose(d))),
    bookId: d.bookId,
    genesisTs: d.genesis.ts,
    projectHeld: d.projectHeld,
    // Not outside deposits (switched off): the keeper's own wallet changes that no pool caused (faucet
    // top-ups, test funds coming back, net of any sent out), which join the book at the next close.
    pendingTopUpsUsdc: round6(sum(d.outside.filter((o) => o.close == null).map((o) => o.usdc))),
    scanCaughtUpTs: d.scan.caughtUpTs,
    reconciliation: last?.reconciliation ?? null,
  };
}

// ---- persistence -------------------------------------------------------------------

/** Next to the keeper store: `<store>.yield-ledger.json` (YIELD_LEDGER_PATH overrides it, for the smoke). */
export function ledgerPathFor(storePath: string, override?: string): string {
  if (override && override.trim()) return path.resolve(override.trim());
  return `${path.resolve(storePath).replace(/\.json$/i, "")}.yield-ledger.json`;
}

export class LedgerUnreadable extends Error {}

/** The ledger on disk, null when there is none yet. Throws LedgerUnreadable when it exists but cannot be used. */
export function readLedgerFile(file: string): LedgerData | null {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new LedgerUnreadable(`the house-book ledger could not be read (${(e as NodeJS.ErrnoException).code ?? "error"})`);
  }
  let d: LedgerData;
  try {
    d = JSON.parse(raw) as LedgerData;
  } catch {
    throw new LedgerUnreadable("the house-book ledger file is not valid JSON");
  }
  if (d?.version !== LEDGER_VERSION || typeof d.bookId !== "string" || !d.book || !d.pools || !Array.isArray(d.epochs) || !d.genesis?.book) {
    throw new LedgerUnreadable("the house-book ledger file is not a ledger this keeper can read");
  }
  return d;
}

/** Atomic: temp file + rename, as the store does. */
export function writeLedgerFile(file: string, d: LedgerData): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(d));
  fs.renameSync(tmp, file);
}

/** Booked pools older than this are dropped from the file (their inputs live on in the epoch log). */
const KEEP_BOOKED_SECS = 3 * 86_400;

export function pruneLedger(d: LedgerData, now: number): void {
  for (const [pda, p] of Object.entries(d.pools)) {
    if (p.close != null && (p.rent == null || p.rentClose != null) && now - p.close > KEEP_BOOKED_SECS) delete d.pools[pda];
  }
  d.outside = d.outside.filter((o) => o.close == null || now - o.close <= KEEP_BOOKED_SECS);
}

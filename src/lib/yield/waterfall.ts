/**
 * Safe/Boost tranche waterfall: YIELD_SPEC §2.2–2.5 (block Y1).
 *
 * Pure: no I/O, no clock, no randomness and no hashing. No function mutates its arguments; each
 * returns new objects. The ledger (Y2) persists `BookState`, hashes `serializeRecord(record)` with
 * whatever sha256 its runtime has, and anyone can rebuild the book from the genesis state and the
 * epoch records with `replayLedger` (P-W9).
 *
 * Amounts are USDC as plain numbers, like the reference backtest (`tranche_waterfall.cjs`). Times
 * are unix seconds.
 *
 * Share accounting is pooled per tranche, as §2.2 defines it: one NAV, one share supply and one
 * share price per tranche. So §2.2's seniority holds for the tranche as a whole: Safe loses only
 * after the reserve and all of Boost are gone. One consequence: an activated deposit shares pro
 * rata in pools that opened before it activated and settle after.
 */
import {
  BOOST_FLOOR,
  KAPPA,
  LP_FEE_SHARE,
  MAX_PAYOUT_FRAC_PER_EPOCH,
  MIN_DEPOSIT_USDC,
  RENT_PAYER,
  SAFE_DEPOSIT_MIN_BOOST_RATIO,
} from "./params";
import type { YieldEpochRecord, YieldTrancheState } from "./state-types";

export type Tranche = "safe" | "boost";
export type RentPayer = "project" | "lp";

const TRANCHES: readonly Tranche[] = ["safe", "boost"];

/**
 * A Safe NAV less than this share of the close's money below 0 is float rounding, and is set to 0.
 * Rounding in a close is around 1e-15 of its money, far below this; a real shortfall is far above.
 */
const NAV_DUST_REL = 1e-12;

/** The rules one epoch close runs under. They go into the epoch record, so the log replays. */
export interface WaterfallParams {
  /** Safe coupon: this share of Safe's pro-rata part of gross LP income (KAPPA). */
  kappa: number;
  /** capacity = min(Safe + Boost, Boost / boostFloor), active capital only (BOOST_FLOOR). */
  boostFloor: number;
  /** Who pays the pool rent the project's fee share doesn't cover (RENT_PAYER). */
  rentPayer: RentPayer;
  /** At most this share of a tranche's post-waterfall NAV is paid out per close (§2.5.5). */
  maxPayoutFrac: number;
  /** Safe deposits need Boost ≥ this × Safe, active capital, pending Safe deposits included. */
  safeDepositMinBoostRatio: number;
  /** Smallest deposit, USDC (§2.5.6). */
  minDepositUsdc: number;
}

export const DEFAULT_PARAMS: Readonly<WaterfallParams> = Object.freeze({
  kappa: KAPPA,
  boostFloor: BOOST_FLOOR,
  rentPayer: RENT_PAYER,
  maxPayoutFrac: MAX_PAYOUT_FRAC_PER_EPOCH,
  safeDepositMinBoostRatio: SAFE_DEPOSIT_MIN_BOOST_RATIO,
  minDepositUsdc: MIN_DEPOSIT_USDC,
});

/** Bad input: a non-finite amount, a duplicate id, a refused request, a close out of order. */
export class WaterfallInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WaterfallInputError";
  }
}

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

/** One tranche's books (§2.2 state). */
export interface TrancheBook {
  /** NAV: S or J. Shares queued for withdrawal stay in it (and stay liable) until they are paid. */
  nav: number;
  /** Principal: S0 or J0 = Σ deposits − Σ withdrawn principal, pro rata. */
  principal: number;
  /** Shares outstanding, queued ones included. */
  shares: number;
}

/** An owner's free shares: not queued for withdrawal. */
export interface HolderBalance {
  owner: string;
  safe: number;
  boost: number;
}

/** A deposit request (§2.5.1). Pending until the next close: not deployed, earns and bears nothing. */
export interface DepositRequest {
  kind: "deposit";
  id: string;
  tranche: Tranche;
  owner: string;
  /** USDC. */
  amount: number;
  /** When it was requested, unix s. */
  ts: number;
  /** The transfer into the book wallet (Y4); null for the house book. */
  sig: string | null;
}

/** A withdrawal request (§2.5.2), as made. */
export interface WithdrawRequest {
  kind: "withdraw";
  id: string;
  tranche: Tranche;
  owner: string;
  shares: number;
  /** When it was requested, unix s. */
  ts: number;
  /** Pools open when it was requested. The shares stay liable for every one of them. */
  openPools: string[];
}

export type LedgerRequest = DepositRequest | WithdrawRequest;

/** A queued withdrawal. Paid at the first close after every pool in `liableFor` has settled. */
export interface QueuedWithdrawal {
  id: string;
  tranche: Tranche;
  owner: string;
  /** Shares still to pay. */
  shares: number;
  /** When it was requested, unix s. */
  ts: number;
  /** Pools open at request time that have not settled yet, sorted. */
  liableFor: string[];
}

/** The book the ledger keeps between closes. Plain JSON: no Maps, no undefined, no class instances. */
export interface BookState {
  v: 1;
  /** Closes so far. */
  epoch: number;
  /** The last close, unix s; null before the first. */
  lastCloseTs: number | null;
  safe: TrancheBook;
  boost: TrancheBook;
  /** First-loss reserve R. */
  reserve: number;
  /** Safe impairment Sdebt: Boost's surplus repays it before Boost earns again. */
  safeDebt: number;
  /** Free shares per owner, sorted by owner; owners with none are dropped. */
  holders: HolderBalance[];
  /** Deposits waiting for the next close, in request order. */
  pending: DepositRequest[];
  /** Withdrawal queue, oldest first. */
  withdrawals: QueuedWithdrawal[];
  /** Requests accepted since the last close, in order. The next epoch record carries them. */
  journal: LedgerRequest[];
}

// ---------------------------------------------------------------------------------------------
// Epoch inputs and the epoch record
// ---------------------------------------------------------------------------------------------

/**
 * A pool that settled this epoch: resolved, and the keeper has pulled its remaining collateral.
 * Its rent is not here: rent is charged in the epoch the pool was created (`CreatedPoolRent`).
 */
export interface SettledPool {
  /** The pool (market PDA). Unique within an epoch. */
  pool: string;
  /** inc_p: premiums from buyers net of the 2% fee, plus LP_FEE_SHARE × the creator fee. ≥ 0. */
  inc: number;
  /** pnl_p: USDC recovered after settlement − seed + LP_FEE_SHARE × the creator fee. On-chain. */
  pnl: number;
  /** proj_p: (1 − LP_FEE_SHARE) × the creator fee, the project's share. ≥ 0. */
  proj: number;
  /** The transactions behind the numbers (sales, resolve, recycle, fee claim), in the ledger's order. */
  sigs: string[];
}

/** A pool created this epoch, for the rent step. */
export interface CreatedPoolRent {
  pool: string;
  /** rent_p: the pool's SOL rent at creation, in USDC at the creation-time SOL price. ≥ 0. */
  rent: number;
  /** The createMarket transaction(s). */
  sigs: string[];
}

/** A settled pool as recorded: `owe` = inc − pnl, derived so it can't be fudged. */
export interface SettledPoolRecord extends SettledPool {
  /** owe_p: claims paid to YES holders. */
  owe: number;
}

/** What the waterfall did (§2.2), every step. */
export interface WaterfallTotals {
  /** Σ inc_p. */
  inc: number;
  /** Σ owe_p. */
  owe: number;
  /** Σ proj_p. */
  proj: number;
  /** Σ rent_p of pools created this epoch. */
  rent: number;
  /** min(PROJ, RENT): rent the project's share paid. */
  fromProj: number;
  /** Rent charged to the book (RENT_PAYER = lp), Boost first. */
  rentBook: number;
  /** Rent the project paid on top of its share (RENT_PAYER = project). */
  rentProject: number;
  /** PROJ − fromProj: the project's surplus share, into the reserve. */
  reserveIn: number;
  /** Safe coupon, paid first. */
  coupon: number;
  /** Boost's residual before repaying Safe: INC − coupon − OWE − rentBook. */
  boostNet: number;
  /** Boost surplus that repaid Safe's impairment. */
  repaid: number;
  /** The shortfall, in loss order. */
  lossToReserve: number;
  lossToBoost: number;
  lossToSafe: number;
}

/** The book at one point of a close. Tranches use the /api/yield/state shape. */
export interface BookSnapshot {
  safe: YieldTrancheState;
  boost: YieldTrancheState;
  reserve: number;
  safeDebt: number;
}

export interface ActivatedDeposit {
  id: string;
  tranche: Tranche;
  owner: string;
  amount: number;
  /** Shares minted: amount / price. */
  shares: number;
  /** The post-waterfall share price it activated at. */
  price: number;
  sig: string | null;
}

export interface PaidWithdrawal {
  id: string;
  tranche: Tranche;
  owner: string;
  /** Shares burned this close. */
  shares: number;
  /** USDC paid: shares × price. */
  amount: number;
  /** The post-waterfall share price it was paid at (0 if that price is not positive). */
  price: number;
  /** Shares still queued (the per-close payout gate held them back); 0 when fully paid. */
  remainingShares: number;
}

/**
 * One epoch close. With the genesis state, the records are the whole ledger: `replayLedger`
 * rebuilds the book from them. Fill `/api/yield/state`'s `YieldEpochRecord` with
 * `toYieldEpochRecord`.
 */
export interface EpochRecord {
  v: 1;
  /** 1 for the first close. */
  epoch: number;
  closeTs: number;
  params: WaterfallParams;
  /** Requests accepted since the previous close, in order. */
  requests: LedgerRequest[];
  settled: SettledPoolRecord[];
  created: CreatedPoolRent[];
  totals: WaterfallTotals;
  /** The book when the close started. */
  before: BookSnapshot;
  /** After the waterfall, before any deposit or withdrawal: the epoch's share prices. */
  afterWaterfall: BookSnapshot;
  activated: ActivatedDeposit[];
  paid: PaidWithdrawal[];
  /** NAV left in a tranche with no shares, moved to the reserve. 0 in normal running. */
  sweptToReserve: { safe: number; boost: number };
  /** Shares cancelled because a deposit recapitalised a tranche whose NAV was 0. */
  cancelledShares: { safe: number; boost: number };
  /** The book after deposits and withdrawals. */
  after: BookSnapshot;
  /**
   * The book's money out in pools when the close began, if the caller gave it (`epochClose`'s
   * `deployedUsdc`): this close paid no withdrawal from it. Absent from closes run without it,
   * which replay exactly as before.
   */
  deployedUsdc?: number;
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

function fail(message: string): never {
  throw new WaterfallInputError(message);
}

function num(x: unknown, what: string): number {
  if (typeof x !== "number" || !Number.isFinite(x)) fail(`${what} must be a finite number`);
  return x;
}

function nonNeg(x: unknown, what: string): number {
  const n = num(x, what);
  if (n < 0) fail(`${what} must be ≥ 0`);
  return n;
}

function str(x: unknown, what: string): string {
  if (typeof x !== "string" || x.length === 0) fail(`${what} must be a non-empty string`);
  return x;
}

function sigList(x: unknown, what: string): string[] {
  if (!Array.isArray(x)) fail(`${what} must be an array of strings`);
  return x.map((s, i) => str(s, `${what}[${i}]`));
}

function tranche(x: unknown, what: string): Tranche {
  if (x !== "safe" && x !== "boost") fail(`${what} must be "safe" or "boost"`);
  return x;
}

function sum(xs: readonly number[]): number {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(x, hi));
}

function validateParams(p: WaterfallParams): void {
  const kappa = num(p.kappa, "params.kappa");
  if (kappa < 0 || kappa > 1) fail("params.kappa must be in [0, 1]");
  const floor = num(p.boostFloor, "params.boostFloor");
  if (!(floor > 0) || floor > 1) fail("params.boostFloor must be in (0, 1]");
  if (p.rentPayer !== "project" && p.rentPayer !== "lp") fail('params.rentPayer must be "project" or "lp"');
  const gate = num(p.maxPayoutFrac, "params.maxPayoutFrac");
  if (gate < 0 || gate > 1) fail("params.maxPayoutFrac must be in [0, 1]");
  if (!(num(p.safeDepositMinBoostRatio, "params.safeDepositMinBoostRatio") > 0)) fail("params.safeDepositMinBoostRatio must be > 0");
  nonNeg(p.minDepositUsdc, "params.minDepositUsdc");
}

function copyParams(p: WaterfallParams): WaterfallParams {
  return {
    kappa: p.kappa,
    boostFloor: p.boostFloor,
    rentPayer: p.rentPayer,
    maxPayoutFrac: p.maxPayoutFrac,
    safeDepositMinBoostRatio: p.safeDepositMinBoostRatio,
    minDepositUsdc: p.minDepositUsdc,
  };
}

function copyRequest(r: LedgerRequest): LedgerRequest {
  return r.kind === "deposit" ? { ...r } : { ...r, openPools: [...r.openPools] };
}

function copyState(s: BookState): BookState {
  return {
    v: 1,
    epoch: s.epoch,
    lastCloseTs: s.lastCloseTs,
    safe: { ...s.safe },
    boost: { ...s.boost },
    reserve: s.reserve,
    safeDebt: s.safeDebt,
    holders: s.holders.map((h) => ({ ...h })),
    pending: s.pending.map((d) => ({ ...d })),
    withdrawals: s.withdrawals.map((w) => ({ ...w, liableFor: [...w.liableFor] })),
    journal: s.journal.map(copyRequest),
  };
}

function byOwner(a: HolderBalance, b: HolderBalance): number {
  return a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0;
}

/** The share price of a tranche: NAV / shares, 1 for a tranche with no shares. */
export function sharePrice(book: TrancheBook): number {
  return book.shares > 0 ? book.nav / book.shares : 1;
}

/** One tranche in the /api/yield/state shape. */
export function toYieldTrancheState(book: TrancheBook): YieldTrancheState {
  return { nav: book.nav, principal: book.principal, shares: book.shares, sharePrice: sharePrice(book) };
}

function snapshot(safe: TrancheBook, boost: TrancheBook, reserve: number, safeDebt: number): BookSnapshot {
  return { safe: toYieldTrancheState(safe), boost: toYieldTrancheState(boost), reserve, safeDebt };
}

// ---------------------------------------------------------------------------------------------
// Genesis, capacity and the Safe deposit gate
// ---------------------------------------------------------------------------------------------

/** A new book: `owner`'s capital, active at once at share price 1 (the devnet house book, §2.6). */
export function initialBook(a: { safeUsdc: number; boostUsdc: number; owner: string }): BookState {
  const safe = nonNeg(a.safeUsdc, "safeUsdc");
  const boost = nonNeg(a.boostUsdc, "boostUsdc");
  const owner = str(a.owner, "owner");
  return {
    v: 1,
    epoch: 0,
    lastCloseTs: null,
    safe: { nav: safe, principal: safe, shares: safe },
    boost: { nav: boost, principal: boost, shares: boost },
    reserve: 0,
    safeDebt: 0,
    holders: safe > 0 || boost > 0 ? [{ owner, safe, boost }] : [],
    pending: [],
    withdrawals: [],
    journal: [],
  };
}

/** Shares of a tranche queued for withdrawal (out of capacity, still liable). */
export function queuedShares(state: BookState, t: Tranche): number {
  let q = 0;
  for (const w of state.withdrawals) if (w.tranche === t) q += w.shares;
  return q;
}

/** USDC of a tranche's pending deposits. */
export function pendingDeposits(state: BookState, t: Tranche): number {
  let p = 0;
  for (const d of state.pending) if (d.tranche === t) p += d.amount;
  return p;
}

/**
 * A tranche's active capital: its NAV less the part that belongs to shares queued for withdrawal.
 * A request takes its shares out of capacity at once (§2.5.2). Pending deposits are not active.
 */
export function activeNav(state: BookState, t: Tranche): number {
  const b = state[t];
  if (!(b.nav > 0)) return 0;
  const queued = queuedShares(state, t);
  if (queued <= 0) return b.nav;
  if (!(b.shares > queued)) return 0;
  return b.nav * ((b.shares - queued) / b.shares);
}

/**
 * §2.4: capacity = min(S_active + J_active, J_active / BOOST_FLOOR). The keeper's seed cap uses it
 * in place of its wallet balance, and at J_active = 0 no new pool opens.
 */
export function capacity(state: BookState, params: WaterfallParams = DEFAULT_PARAMS): number {
  const s = activeNav(state, "safe");
  const j = activeNav(state, "boost");
  return Math.max(0, Math.min(s + j, j / params.boostFloor));
}

/** Seed a new pool may still take: capacity − seed already in open pools, never below 0. */
export function seedRoom(state: BookState, deployedUsdc: number, params: WaterfallParams = DEFAULT_PARAMS): number {
  return Math.max(0, capacity(state, params) - num(deployedUsdc, "deployedUsdc"));
}

/** May a new pool take `newSeedUsdc`? Never more than capacity − deployed (P-W6). */
export function capacityAllows(
  state: BookState,
  deployedUsdc: number,
  newSeedUsdc: number,
  params: WaterfallParams = DEFAULT_PARAMS,
): boolean {
  const seed = num(newSeedUsdc, "newSeedUsdc");
  return seed > 0 && seed <= capacity(state, params) - num(deployedUsdc, "deployedUsdc");
}

/**
 * §2.4: Safe deposits are accepted while J_active ≥ 0.5 × S_active. Counted after this deposit
 * and the Safe deposits already pending, so Safe never activates past the ratio; and never with
 * no active Boost. "Safe is full. Boost is what lets Safe grow."
 */
export function safeDepositAllowed(
  state: BookState,
  amountUsdc = 0,
  params: WaterfallParams = DEFAULT_PARAMS,
): boolean {
  const amount = nonNeg(amountUsdc, "amountUsdc");
  const j = activeNav(state, "boost");
  const s = activeNav(state, "safe");
  return j > 0 && j >= params.safeDepositMinBoostRatio * (s + pendingDeposits(state, "safe") + amount);
}

/** USDC of Safe deposits the gate would still accept now. */
export function safeDepositRoom(state: BookState, params: WaterfallParams = DEFAULT_PARAMS): number {
  const j = activeNav(state, "boost");
  if (!(j > 0)) return 0;
  return Math.max(0, j / params.safeDepositMinBoostRatio - activeNav(state, "safe") - pendingDeposits(state, "safe"));
}

// ---------------------------------------------------------------------------------------------
// Requests between closes
// ---------------------------------------------------------------------------------------------

function idInUse(state: BookState, id: string): boolean {
  return state.pending.some((d) => d.id === id) || state.withdrawals.some((w) => w.id === id);
}

function requestTs(state: BookState, ts: unknown): number {
  const t = num(ts, "request ts");
  if (state.lastCloseTs !== null && t < state.lastCloseTs) fail("a request can't be older than the last close");
  return t;
}

/** Queue a deposit until the next close (§2.5.1). Refused under the minimum or past the Safe gate. */
export function requestDeposit(
  state: BookState,
  req: Omit<DepositRequest, "kind">,
  params: WaterfallParams = DEFAULT_PARAMS,
): BookState {
  validateParams(params);
  const d: DepositRequest = {
    kind: "deposit",
    id: str(req.id, "deposit id"),
    tranche: tranche(req.tranche, "deposit tranche"),
    owner: str(req.owner, "deposit owner"),
    amount: nonNeg(req.amount, "deposit amount"),
    ts: requestTs(state, req.ts),
    sig: req.sig === null ? null : str(req.sig, "deposit sig"),
  };
  if (idInUse(state, d.id)) fail(`request id ${d.id} is already in use`);
  if (!(d.amount >= params.minDepositUsdc)) fail(`deposits start at ${params.minDepositUsdc} USDC`);
  if (d.tranche === "safe" && !safeDepositAllowed(state, d.amount, params)) {
    fail("Safe is full. Boost is what lets Safe grow.");
  }
  const next = copyState(state);
  next.pending.push(d);
  next.journal.push({ ...d });
  return next;
}

/**
 * Queue a withdrawal (§2.5.2). The shares leave capacity at once, stay liable for every pool in
 * `openPools`, and are paid at the first close after all of those have settled. One open request
 * per owner per tranche.
 */
export function requestWithdrawal(
  state: BookState,
  req: Omit<WithdrawRequest, "kind">,
  params: WaterfallParams = DEFAULT_PARAMS,
): BookState {
  validateParams(params);
  if (!Array.isArray(req.openPools)) fail("openPools must be an array of pool ids");
  const w: WithdrawRequest = {
    kind: "withdraw",
    id: str(req.id, "withdrawal id"),
    tranche: tranche(req.tranche, "withdrawal tranche"),
    owner: str(req.owner, "withdrawal owner"),
    shares: num(req.shares, "withdrawal shares"),
    ts: requestTs(state, req.ts),
    openPools: [...new Set(req.openPools.map((p, i) => str(p, `openPools[${i}]`)))].sort(),
  };
  if (!(w.shares > 0)) fail("withdrawal shares must be > 0");
  if (idInUse(state, w.id)) fail(`request id ${w.id} is already in use`);
  if (state.withdrawals.some((q) => q.owner === w.owner && q.tranche === w.tranche)) {
    fail("one open withdrawal request per wallet per tranche");
  }
  const next = copyState(state);
  const holder = next.holders.find((h) => h.owner === w.owner);
  const free = holder ? holder[w.tranche] : 0;
  if (!holder || w.shares > free) fail(`${w.owner} holds ${free} free ${w.tranche} shares`);
  holder[w.tranche] = w.shares === free ? 0 : free - w.shares;
  next.holders = next.holders.filter((h) => h.safe > 0 || h.boost > 0);
  next.withdrawals.push({ id: w.id, tranche: w.tranche, owner: w.owner, shares: w.shares, ts: w.ts, liableFor: [...w.openPools] });
  next.journal.push(w);
  return next;
}

/** Apply a logged request: what `replayLedger` does with `EpochRecord.requests`. */
export function applyRequest(state: BookState, req: LedgerRequest, params: WaterfallParams = DEFAULT_PARAMS): BookState {
  if (req.kind === "deposit") {
    return requestDeposit(state, { id: req.id, tranche: req.tranche, owner: req.owner, amount: req.amount, ts: req.ts, sig: req.sig }, params);
  }
  if (req.kind === "withdraw") {
    return requestWithdrawal(
      state,
      { id: req.id, tranche: req.tranche, owner: req.owner, shares: req.shares, ts: req.ts, openPools: req.openPools },
      params,
    );
  }
  return fail("unknown request kind");
}

// ---------------------------------------------------------------------------------------------
// The epoch close
// ---------------------------------------------------------------------------------------------

/**
 * One epoch close (§2.2, then §2.5): the waterfall over the pools that settled this epoch and the
 * rent of the pools created this epoch, then pending deposits activate and eligible withdrawals
 * are paid, both at the post-waterfall share price.
 *
 * Waterfall, in this order:
 *   0. rent: the project's share pays pool rent first; the rest is the book's (RENT_PAYER = lp)
 *      or the project's (RENT_PAYER = project). The project's surplus goes to the reserve.
 *   1. Safe coupon, paid first: KAPPA × INC × wS / (wS + wJ), weights capped at principal.
 *   2. Boost gets the residual and pays every claim and the book's rent share. Its surplus first
 *      repays Safe's impairment; a shortfall hits the reserve, then Boost, then Safe (recorded as
 *      Sdebt).
 *
 * `deployedUsdc` is the book's money out when the close begins: seed in every pool still open
 * (those settling now included) plus the rent held for this epoch's pools, the number the seed
 * cap uses. When given, withdrawals are paid only from tranche money outside the pools (S + J −
 * deployed, plus the deposits activating now), and the rest rolls to the next close like the 50%
 * gate. Without it a queued withdrawal can draw on seed still in an open pool: a Safe withdrawal
 * is paid at a price that includes this close's coupon, which Boost pays out of capital backing
 * open pools, and if those pools then lose their whole seed Safe's NAV goes below 0. The limit is
 * set before the waterfall on purpose: what a withdrawal may take doesn't move with this close's
 * results (P-W4 holds after payouts too), and cash the settling pools return is free next close.
 * The house ledger leaves it out: its withdrawals are money that has already left the wallet.
 */
export function epochClose(
  state: BookState,
  settledPools: readonly SettledPool[],
  createdPoolsRent: readonly CreatedPoolRent[],
  params: WaterfallParams,
  closeTs: number,
  deployedUsdc?: number,
): { state: BookState; record: EpochRecord } {
  validateParams(params);
  const ts = num(closeTs, "closeTs");
  const deployed = deployedUsdc === undefined ? undefined : nonNeg(deployedUsdc, "deployedUsdc");
  if (state.lastCloseTs !== null && !(ts > state.lastCloseTs)) fail("closes must be in time order");
  if (state.journal.some((r) => r.ts > ts)) fail("a request is newer than this close");

  const seenSettled = new Set<string>();
  const settled: SettledPoolRecord[] = settledPools.map((p, i) => {
    const pool = str(p.pool, `settled[${i}].pool`);
    if (seenSettled.has(pool)) fail(`pool ${pool} settled twice in one epoch`);
    seenSettled.add(pool);
    const inc = nonNeg(p.inc, `settled[${i}].inc`);
    const pnl = num(p.pnl, `settled[${i}].pnl`);
    return { pool, inc, pnl, owe: inc - pnl, proj: nonNeg(p.proj, `settled[${i}].proj`), sigs: sigList(p.sigs, `settled[${i}].sigs`) };
  });
  const seenCreated = new Set<string>();
  const created: CreatedPoolRent[] = createdPoolsRent.map((c, i) => {
    const pool = str(c.pool, `created[${i}].pool`);
    if (seenCreated.has(pool)) fail(`pool ${pool} created twice in one epoch`);
    seenCreated.add(pool);
    return { pool, rent: nonNeg(c.rent, `created[${i}].rent`), sigs: sigList(c.sigs, `created[${i}].sigs`) };
  });

  const INC = sum(settled.map((p) => p.inc));
  const OWE = sum(settled.map((p) => p.owe));
  const PROJ = sum(settled.map((p) => p.proj));
  const RENT = sum(created.map((c) => c.rent));
  const closeScale = Math.max(1, Math.abs(state.safe.nav) + Math.abs(state.boost.nav) + Math.abs(state.reserve) + INC + Math.abs(OWE) + PROJ + RENT);
  // Payout liquidity: tranche money outside the pools as the close begins, plus the deposits that
  // activate now. Fixed before the waterfall (see above).
  let liquid =
    deployed === undefined ? Infinity : Math.max(0, state.safe.nav + state.boost.nav - deployed) + sum(state.pending.map((d) => d.amount));

  const before = snapshot(state.safe, state.boost, state.reserve, state.safeDebt);
  let S = state.safe.nav;
  let J = state.boost.nav;
  let R = state.reserve;
  let Sdebt = state.safeDebt;
  const S0 = state.safe.principal;
  const J0 = state.boost.principal;

  // 0. Rent.
  const fromProj = Math.min(PROJ, RENT);
  const rentBook = params.rentPayer === "lp" ? RENT - fromProj : 0;
  const rentProject = params.rentPayer === "project" ? RENT - fromProj : 0;
  const reserveIn = PROJ - fromProj;
  R += reserveIn;

  // 1. Safe coupon, first. (KAPPA × INC) × (wS / w) ≤ KAPPA × INC exactly, since wS / w ≤ 1.
  const wS = clamp(S, 0, S0);
  const wJ = clamp(J, 0, J0);
  const w = wS + wJ;
  const coupon = w > 0 ? params.kappa * INC * (wS / w) : 0;
  S += coupon;

  // 2. Boost: the residual, every claim, the book's rent share.
  const boostNet = INC - coupon - OWE - rentBook;
  let rem = boostNet;
  let repaid = 0;
  let lossToReserve = 0;
  let lossToBoost = 0;
  let lossToSafe = 0;
  if (rem > 0 && Sdebt > 0) {
    repaid = Math.min(Sdebt, rem);
    rem -= repaid;
    S += repaid;
    Sdebt -= repaid;
  }
  if (rem >= 0) {
    J += rem;
  } else {
    let loss = -rem;
    lossToReserve = Math.min(R, loss);
    R -= lossToReserve;
    loss -= lossToReserve;
    lossToBoost = Math.min(J, loss);
    J -= lossToBoost;
    loss -= lossToBoost;
    if (loss > 0) {
      S -= loss;
      Sdebt += loss;
      lossToSafe = loss;
      // A loss that takes Safe to exactly 0 can land a few float ulps below it. That is rounding,
      // not a claim on anyone, and no page may show it as a negative or "-0.00" NAV.
      if (S < 0 && S > -NAV_DUST_REL * closeScale) S = 0;
    }
  }

  const totals: WaterfallTotals = {
    inc: INC,
    owe: OWE,
    proj: PROJ,
    rent: RENT,
    fromProj,
    rentBook,
    rentProject,
    reserveIn,
    coupon,
    boostNet,
    repaid,
    lossToReserve,
    lossToBoost,
    lossToSafe,
  };

  // --- Deposits and withdrawals, at the post-waterfall price (§2.2 share accounting, §2.5). ---
  const book: Record<Tranche, TrancheBook> = {
    safe: { nav: S, principal: S0, shares: state.safe.shares },
    boost: { nav: J, principal: J0, shares: state.boost.shares },
  };
  const afterWaterfall = snapshot(book.safe, book.boost, R, Sdebt);
  const price: Record<Tranche, number> = { safe: sharePrice(book.safe), boost: sharePrice(book.boost) };
  const budget: Record<Tranche, number> = {
    safe: params.maxPayoutFrac * Math.max(0, book.safe.nav),
    boost: params.maxPayoutFrac * Math.max(0, book.boost.nav),
  };
  const holders = new Map(state.holders.map((h) => [h.owner, { ...h }]));
  const holder = (owner: string): HolderBalance => {
    let h = holders.get(owner);
    if (!h) holders.set(owner, (h = { owner, safe: 0, boost: 0 }));
    return h;
  };
  let queue: QueuedWithdrawal[] = state.withdrawals.map((q) => ({
    ...q,
    liableFor: q.liableFor.filter((p) => !seenSettled.has(p)),
  }));
  const activated: ActivatedDeposit[] = [];
  const paid: PaidWithdrawal[] = [];
  const sweptToReserve = { safe: 0, boost: 0 };
  const cancelledShares = { safe: 0, boost: 0 };

  // NAV with no shares behind it belongs to nobody: it joins the reserve.
  for (const t of TRANCHES) {
    if (book[t].shares === 0 && book[t].nav !== 0) {
      sweptToReserve[t] = book[t].nav;
      R += book[t].nav;
      book[t].nav = 0;
      book[t].principal = 0;
      if (t === "safe") Sdebt = 0;
    }
  }

  // Pending deposits activate (§2.5.1).
  for (const d of state.pending) {
    const t = d.tranche;
    const b = book[t];
    if (b.shares > 0 && !(b.nav > 0)) {
      // A deposit recapitalises a tranche whose NAV is 0: its old shares are worth 0 at this
      // price, so they are cancelled and their queued withdrawals close at 0. (A NAV below 0 can
      // only come from claims beyond the book's capital; it stays, and the new money absorbs it.)
      cancelledShares[t] += b.shares;
      for (const h of holders.values()) h[t] = 0;
      queue = queue.filter((q) => {
        if (q.tranche !== t) return true;
        paid.push({ id: q.id, tranche: t, owner: q.owner, shares: q.shares, amount: 0, price: 0, remainingShares: 0 });
        return false;
      });
      b.shares = 0;
      b.principal = 0;
      if (t === "safe") Sdebt = 0;
    }
    if (b.shares === 0) price[t] = 1;
    const minted = d.amount / price[t];
    b.nav += d.amount;
    b.principal += d.amount;
    b.shares += minted;
    holder(d.owner)[t] += minted;
    activated.push({ id: d.id, tranche: t, owner: d.owner, amount: d.amount, shares: minted, price: price[t], sig: d.sig });
  }

  // Eligible withdrawals are paid, oldest first, within the per-close payout gate (§2.5.2, §2.5.5)
  // and the money outside the pools.
  const nextQueue: QueuedWithdrawal[] = [];
  for (const q of queue) {
    if (q.liableFor.length > 0) {
      nextQueue.push(q);
      continue;
    }
    const t = q.tranche;
    const b = book[t];
    const p = Math.max(0, price[t]); // a payout is never negative
    const value = q.shares * p;
    const room = Math.min(budget[t], liquid);
    let burn: number;
    let amount: number;
    if (value <= room) {
      burn = q.shares;
      amount = value;
    } else if (room > 0 && p > 0) {
      burn = room / p;
      amount = room;
    } else {
      nextQueue.push(q);
      continue;
    }
    if (burn >= b.shares) {
      // The last shares out take exactly what is left.
      burn = b.shares;
      amount = Math.max(0, b.nav);
    }
    budget[t] -= amount;
    liquid -= amount;
    const kept = b.shares - burn;
    if (kept > 0) {
      b.principal -= b.principal * (burn / b.shares);
      if (t === "safe") Sdebt -= Sdebt * (burn / b.shares);
      b.nav -= amount;
      b.shares = kept;
    } else {
      b.principal = 0;
      if (t === "safe") Sdebt = 0;
      b.nav -= amount;
      b.shares = 0;
    }
    const remainingShares = burn >= q.shares ? 0 : q.shares - burn;
    paid.push({ id: q.id, tranche: t, owner: q.owner, shares: burn, amount, price: p, remainingShares });
    if (remainingShares > 0) nextQueue.push({ ...q, shares: remainingShares });
  }

  const after = snapshot(book.safe, book.boost, R, Sdebt);
  const nextState: BookState = {
    v: 1,
    epoch: state.epoch + 1,
    lastCloseTs: ts,
    safe: { ...book.safe },
    boost: { ...book.boost },
    reserve: R,
    safeDebt: Sdebt,
    holders: [...holders.values()].filter((h) => h.safe > 0 || h.boost > 0).sort(byOwner),
    pending: [],
    withdrawals: nextQueue,
    journal: [],
  };
  const record: EpochRecord = {
    v: 1,
    epoch: state.epoch + 1,
    closeTs: ts,
    params: copyParams(params),
    requests: state.journal.map(copyRequest),
    settled,
    created,
    totals,
    before,
    afterWaterfall,
    activated,
    paid,
    sweptToReserve,
    cancelledShares,
    after,
    ...(deployed === undefined ? {} : { deployedUsdc: deployed }),
  };
  return { state: nextState, record };
}

// ---------------------------------------------------------------------------------------------
// Chain values in, contract and proof out
// ---------------------------------------------------------------------------------------------

/**
 * A settled pool from what the keeper measures (§2.6): net premiums indexed per market, the seed,
 * the USDC recovered after settlement and the creator fee earned on the pool's swaps.
 */
export function settledPoolFromChain(
  a: { pool: string; netPremiumUsdc: number; seedUsdc: number; recoveredUsdc: number; creatorFeeUsdc: number; sigs: string[] },
  lpFeeShare: number = LP_FEE_SHARE,
): SettledPool {
  const fee = nonNeg(a.creatorFeeUsdc, "creatorFeeUsdc");
  const share = num(lpFeeShare, "lpFeeShare");
  if (share < 0 || share > 1) fail("lpFeeShare must be in [0, 1]");
  return {
    pool: str(a.pool, "pool"),
    inc: nonNeg(a.netPremiumUsdc, "netPremiumUsdc") + share * fee,
    pnl: num(a.recoveredUsdc, "recoveredUsdc") - nonNeg(a.seedUsdc, "seedUsdc") + share * fee,
    proj: (1 - share) * fee,
    sigs: sigList(a.sigs, "sigs"),
  };
}

/** The /api/yield/state epoch entry. `hash` is the ledger's sha256 of `serializeRecord(record)`. */
export function toYieldEpochRecord(record: EpochRecord, hash: string, memoSig: string | null = null): YieldEpochRecord {
  return {
    closeTs: record.closeTs,
    pools: record.settled.length,
    inc: record.totals.inc,
    owe: record.totals.owe,
    coupon: record.totals.coupon,
    boostNet: record.totals.boostNet,
    rent: record.totals.rent,
    reserveIn: record.totals.reserveIn,
    hash,
    memoSig,
  };
}

/**
 * Canonical JSON: object keys sorted (UTF-16 order), no whitespace, numbers as JavaScript prints
 * them (the shortest form that round-trips, the same in every engine), `undefined` object fields
 * left out. Non-finite numbers, `undefined` in arrays and anything but plain objects, arrays,
 * strings, numbers, booleans and null are refused, so equal books always give equal bytes.
 */
export function canonicalJson(value: unknown): string {
  return encode(value, []);
}

/** `path` is a stack of keys, joined only for an error message. */
function encode(v: unknown, path: (string | number)[]): string {
  if (v === null) return "null";
  switch (typeof v) {
    case "number":
      if (!Number.isFinite(v)) fail(`non-finite number at ${where(path)}`);
      return JSON.stringify(v);
    case "string":
      return JSON.stringify(v);
    case "boolean":
      return v ? "true" : "false";
    case "object": {
      if (Array.isArray(v)) {
        let out = "[";
        for (let i = 0; i < v.length; i++) {
          path.push(i);
          if (v[i] === undefined) fail(`undefined at ${where(path)}`);
          out += (i > 0 ? "," : "") + encode(v[i], path);
          path.pop();
        }
        return `${out}]`;
      }
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) fail(`not a plain object at ${where(path)}`);
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).sort();
      let out = "{";
      for (const k of keys) {
        if (o[k] === undefined) continue;
        path.push(k);
        out += (out.length > 1 ? "," : "") + JSON.stringify(k) + ":" + encode(o[k], path);
        path.pop();
      }
      return `${out}}`;
    }
    default:
      return fail(`can't serialise a ${typeof v} at ${where(path)}`);
  }
}

function where(path: (string | number)[]): string {
  return `$${path.map((p) => (typeof p === "number" ? `[${p}]` : `.${p}`)).join("")}`;
}

/** Canonical bytes of a book, for its state hash. */
export function serializeState(state: BookState): string {
  return canonicalJson(state);
}

/** Canonical bytes of an epoch record, for the epoch hash posted as a memo (§2.6). */
export function serializeRecord(record: EpochRecord): string {
  return canonicalJson(record);
}

/**
 * Rebuild the book from its genesis state and epoch records (P-W9): replay each record's requests,
 * then its close. Throws if any recomputed record differs from the logged one by a single byte.
 */
export function replayLedger(genesis: BookState, records: readonly EpochRecord[]): BookState {
  let state = copyState(genesis);
  for (const rec of records) {
    if (rec.epoch !== state.epoch + 1) fail(`epoch ${rec.epoch} doesn't follow epoch ${state.epoch}`);
    for (const req of rec.requests) state = applyRequest(state, req, rec.params);
    const out = epochClose(
      state,
      rec.settled.map((p) => ({ pool: p.pool, inc: p.inc, pnl: p.pnl, proj: p.proj, sigs: p.sigs })),
      rec.created,
      rec.params,
      rec.closeTs,
      rec.deployedUsdc,
    );
    if (serializeRecord(out.record) !== serializeRecord(rec)) fail(`replay diverges at epoch ${rec.epoch}`);
    state = out.state;
  }
  return state;
}

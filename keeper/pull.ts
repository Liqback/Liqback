/**
 * Pull on touch, halt zone and crisis: the keeper takes its own liquidity out of a pool before a
 * stale pool price can be sniped (REAL_MONEY_TEST_PLAN §1.1 and §1.2; SOLVENCY_ANTIGAMING_SPEC
 * R-GUARD-2, R-HALT, R-VOL).
 *
 * pm-AMM keeps selling YES at the last traded price until endTs, whatever the spot price does. So
 * once a pool is touched (or spot is in its halt zone, or its asset is in crisis) the keeper
 * withdraws all of its LP shares in one priority-fee transaction, then redeems the YES+NO pairs
 * that come back for mUSDC. With the keeper's liquidity gone, a buyer's swap fails with
 * InsufficientLiquidity (6004). Cover already sold still pays: every YES is backed by the pool
 * vault, and the pool still resolves at endTs.
 *
 * Order on a touch: the withdraw lands first, and only then do the touch receipt (the memo) and
 * `/state` announce the touch. Until it lands, `/state` shows the pool as closing without saying
 * why. A pull that has not landed is retried every tick, and logged as an ALERT once it is more
 * than PULL_ALERT_SECS late.
 *
 * Other LPs' liquidity stays in the pool: only the keeper's own shares are withdrawn.
 *
 * Entry points:
 *   pullKeeperLiquidity(market, reason)  any caller (kill switch, standing pools): idempotent
 *   pullThenPublish(touched, publish)    the touch step of runTick
 *   observePrices() / guardOpenPools()   every tick: price log, crisis marks, halt zone, retries
 *   recycleSteps(market)                 what recycleSeed still has to claim after a pull
 */
import { ComputeBudgetProgram, PublicKey, Transaction, TransactionExpiredTimeoutError, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { mapAnchorError } from "@pm-amm/sdk";
import { fetchCandleWindow, type PhoenixCandle } from "../src/lib/adapters/phoenix";
import { getTicksTogether, type ServerTick } from "../src/lib/adapters/price";
import { DEFAULT_VOL } from "../src/lib/engine/barrier";
import { RISK } from "../src/lib/risk/config";
import { modeHaltPct, modePriceMult, regimeOfMode } from "../src/lib/risk/modes";
import { busySide, floorMult, soldPayoutBySide, type BusySide } from "../src/lib/risk/pricing";
import { nextVolMark, regimeOf, regimeRefusal, unmeasuredLiveRefusal, volLevel, type RegimeView, type VolMark } from "../src/lib/risk/regime";
import { markStuckWords } from "../src/lib/risk/stuck-mark";
import { SYMBOLS, type AssetCrisis, type AssetMode, type AssetRisk, type PoolPull, type PullReason, type Side, type Sym, type TouchProof } from "../src/lib/types";
import { chain, cuIx, fetchMarketsBatch, keeperPubkey, sleep, withRpc } from "./chain";
import { CONFIRM_DEADLINE_MS, confirmSignature, TransactionFailedError } from "./confirm";
import { assetCrisisOf, crisisStateOfMode, noteCrisisHistory, openVolatilityMark } from "./crisis";
import { keeperEnv } from "./env";
import { sandboxRunsInCrisis } from "./profile";
import {
  assetRisk,
  candleCloses,
  CRISIS_CALM_SECS,
  CRISIS_LONG_WINDOW_SECS,
  crisisRefusal,
  haltCheck,
  haltPctFromEnv,
  inCrisis,
  largestMove,
  LOG_KEEP_SECS,
  measuringUntilOf,
  move60SeenMins,
  prependCloses,
  realizedSigma,
  recordSample,
  riskModesOn,
  sigmaEffective,
  updateCrisis,
  type PriceSample,
} from "./halt";
import { backfillShortRings, countModeMinutes, modeNow, noteModePrice, updateMode } from "./modes";
import { LP_LEVERS } from "../src/config/lp-levers";
import { sideSurcharges } from "../src/lib/risk/lead-floor";
import { leadCheckFor, pollLead } from "./cex-lead";
import { leadFloorBreaches, type FloorPool } from "./lead-floor";
import { redactError } from "./public";
import { adoptedEmpty } from "./adopt";
import { mayWrite, refuseForeign } from "./scope";
import { flushStore, loadStore, markDirty, type StoredMarket, type StoredPull } from "./store";
import { markStuckNow, noteStuckReading } from "./stuck";

/** Priority fee on the withdraw (micro-lamports per compute unit). Devnet is quiet; this buys the next slot when it is not. */
export const PULL_PRIORITY_MICROLAMPORTS = 50_000;
/**
 * Compute limit for the withdraw transaction: the SDK's own figure for withdrawLiquidity. Its cost
 * depends on the pool's state: 53,471 CU in D3's first run on 5 Dec, but more than the 172,872
 * left under a 200,000 limit in its second ("exceeded CUs meter"; the pull failed and the snipes
 * filled). Never trim it to a measured figure. At 50k µlamports the priority fee is 0.00007 SOL.
 */
export const PULL_CU = 1_400_000;
export const REDEEM_CU = 400_000;
/** A cached blockhash is refreshed this often and used for a first send while younger than BLOCKHASH_MAX_AGE_MS. */
const BLOCKHASH_REFRESH_MS = 20_000;
const BLOCKHASH_MAX_AGE_MS = 45_000;
/** Open pools whose withdraw is prepared per tick (one LP-position read each, once per pool). */
const PREPARE_PER_TICK = 4;
/** A pull that has not landed this long after its touch (or request) is logged as an ALERT. */
export const PULL_ALERT_SECS = 10;
/** Pools pulled at once (a crisis can pull every pool on an asset). */
const PULL_BATCH = 4;
/** A price older than this decides nothing. */
const STALE_TICK_MS = 15_000;

const nowSecs = () => Math.floor(Date.now() / 1000);
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));
const round2 = (x: number) => Math.round(x * 100) / 100;

/** A pull that is no longer in flight: its withdraw landed, there was nothing to withdraw, or the window closed. */
export const pullSettled = (p: PoolPull | null | undefined): boolean => p != null && p.state !== "pending";

/** The touch receipt (memo and `/state`) may go out: no pull is in flight on this pool. */
export const touchReleased = (m: Pick<StoredMarket, "pull">): boolean => !m.pull || m.pull.state !== "pending";

/**
 * The keeper's seed is still in this pool: it is open, the keeper has not taken its liquidity out,
 * and, for a pool adopted from chain with no seed on record, the read at adoption did not find the
 * keeper without shares in it (./adopt `adoptedEmpty`). A pool with a seed on record (opened by this
 * store, or adopted with shares and its deposit read) is judged by its own pull alone.
 */
export const keeperLiquidityIn = (m: Pick<StoredMarket, "resolved" | "pull" | "seedUsdc" | "keeperLp">): boolean =>
  !m.resolved && !(m.pull && (m.pull.state === "landed" || m.pull.state === "none")) && !adoptedEmpty(m);

/**
 * A pool this process pulls from: not an adopted pool the keeper holds nothing in (the keeper that
 * opened it pulled it already), and not another store's pool while this process is kept to its own
 * (./scope). Checked before anything is recorded or sent.
 */
function pullable(m: StoredMarket): boolean {
  if (adoptedEmpty(m)) return false;
  return !refuseForeign(m, "liquidity pull");
}

// ---- the pull itself ------------------------------------------------------------------------

export interface PullDetail {
  distPct?: number;
  haltPct?: number;
  movePct?: number;
  windowMins?: number;
  sigmaRatio?: number;
}

/** A withdraw built ahead of a touch (ixs null: the keeper held no shares in the pool when it was read). */
interface PreparedPull {
  ixs: TransactionInstruction[] | null;
  shares: string;
  at: number;
}
interface CachedBlockhash {
  blockhash: string;
  lastValidBlockHeight: number;
  at: number;
}

const g = globalThis as unknown as {
  __airbagPulls?: Map<string, Promise<PoolPull | null>>;
  __airbagPriceLog?: Partial<Record<Sym, PriceSample[]>>;
  __airbagPrepared?: Map<string, PreparedPull>;
  __airbagBlockhash?: CachedBlockhash;
};
const inflight = (g.__airbagPulls ??= new Map());
const prepared = (g.__airbagPrepared ??= new Map());
/** An empty read is checked again after this long (a pool read before its create transaction showed up). */
const EMPTY_RECHECK_MS = 60_000;

/** Record that the keeper is pulling from `m` (synchronously, so it is persisted with the touch). */
function startPull(m: StoredMarket, reason: PullReason, detail: PullDetail = {}): StoredPull {
  if (!m.pull) {
    m.pull = {
      state: "pending",
      reason,
      requestedAt: nowSecs(),
      landedAt: null,
      withdrawSig: null,
      redeemSig: null,
      redeemedUsdc: null,
      attempts: 0,
      ...detail,
    };
    markDirty();
  }
  return m.pull;
}

/**
 * Take all of the keeper's liquidity out of `m`: withdraw every keeper LP share (priority fee),
 * then redeem the YES+NO pairs that came back for mUSDC. Idempotent: a pool already pulled is
 * left alone (an unredeemed remainder is redeemed), and a concurrent call shares the one in
 * flight. The pull is recorded on the market (`m.pull`) with its reason, times and signatures.
 *
 * For callers outside the tick: the kill switch (session 9) and standing pools (session 1).
 * Returns the pull record, or null when the keeper has no key or the pool is not one to pull
 * (`pullable`: nothing is recorded on it then).
 */
export async function pullKeeperLiquidity(m: StoredMarket, reason: PullReason, detail: PullDetail = {}): Promise<PoolPull | null> {
  if (!keeperPubkey()) return null;
  if (!m.pull && !pullable(m)) return null;
  startPull(m, reason, detail);
  const running = inflight.get(m.pda);
  if (running) return running;
  const p = attempt(m).finally(() => inflight.delete(m.pda));
  inflight.set(m.pda, p);
  return p;
}

async function attempt(m: StoredMarket): Promise<PoolPull> {
  const p = m.pull!;
  if (p.state === "pending") {
    // No swap lands after endTs, and the program rejects a withdraw after resolution: recycleSeed takes over.
    if (m.resolved || nowSecs() >= m.endTs) {
      p.state = "expired";
      markDirty();
      return p;
    }
    await withdrawAll(m, p);
    // A prepared send that did not land is tried again at once the slow way (shares read fresh),
    // not a tick later: the pool is open to snipes until a withdraw lands.
    if (p.state === "pending" && p.attempts === 1) await withdrawAll(m, p);
  }
  if (p.state === "landed" && p.redeemedUsdc == null && !m.resolved) await redeemPairs(m, p);
  return p;
}

const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner);

/** Raw token balance; a missing account is 0, any other failure throws (never read as 0). */
async function rawBalance(connection: Connection, account: PublicKey): Promise<bigint> {
  try {
    const b = await connection.getTokenAccountBalance(account, "confirmed");
    return BigInt(b.value.amount);
  } catch (e) {
    if (/could not find account|Invalid param: could not find/i.test(errText(e))) return 0n;
    throw e;
  }
}

type Shares = Parameters<ReturnType<typeof chain>["client"]["ix"]["withdrawLiquidity"]>[0]["sharesToBurn"];

/** The withdraw transaction for `shares` of the keeper's LP shares in `pda` (pure: no reads). */
async function withdrawIxs(pda: PublicKey, shares: Shares): Promise<TransactionInstruction[]> {
  const signer = keeperPubkey()!;
  const { client } = chain();
  const yesMint = client.yesMint(pda);
  const noMint = client.noMint(pda);
  return [
    cuIx(PULL_CU),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PULL_PRIORITY_MICROLAMPORTS }),
    createAssociatedTokenAccountIdempotentInstruction(signer, ata(yesMint, signer), signer, yesMint),
    createAssociatedTokenAccountIdempotentInstruction(signer, ata(noMint, signer), signer, noMint),
    await client.ix.withdrawLiquidity({ signer, market: pda, sharesToBurn: shares }),
  ];
}

/** A transaction error from getSignatureStatuses, in the words mapAnchorError reads. */
function txErrText(err: unknown): string {
  const ie = (err as { InstructionError?: [number, unknown] } | null)?.InstructionError;
  const detail = ie?.[1];
  if (detail && typeof detail === "object" && "Custom" in detail) {
    return `custom program error: 0x${Number((detail as { Custom: number }).Custom).toString(16)}`;
  }
  return JSON.stringify(err);
}

/**
 * The first send of a pull: the withdraw prepared by an earlier tick, signed here with a cached
 * blockhash and sent raw (no preflight, no reads before it). Null when nothing usable is prepared
 * or the send itself fails; the caller then reads the shares and sends the slow way.
 */
async function sendPrepared(m: StoredMarket): Promise<string | null> {
  const prep = prepared.get(m.pda);
  const bh = g.__airbagBlockhash;
  const kp = keeperEnv().keypair;
  prepared.delete(m.pda);
  if (!prep?.ixs || !bh || Date.now() - bh.at > BLOCKHASH_MAX_AGE_MS || !kp) return null;
  const tx = new Transaction({ feePayer: kp.publicKey, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }).add(...prep.ixs);
  tx.sign(kp);
  const raw = tx.serialize();
  try {
    return await withRpc(({ connection }) => connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 }));
  } catch (e) {
    console.error(`[keeper] pull ${m.name}: prepared send failed, reading shares instead: ${errText(e).replace(/https?:\/\/\S+/gi, "[url]").slice(0, 160)}`);
    return null;
  }
}

/**
 * Wait for a sent withdraw to be confirmed, on the keeper's one paced status reader (./confirm): every
 * pull confirming at once shares its reads, a refused read waits out the RPC's retry-after, and the
 * wait ends CONFIRM_DEADLINE_MS after the send whatever the RPC does. Throws on a transaction error
 * or when that time is up; the caller then reads the keeper's shares, which tells a withdraw that
 * landed from one that did not. (Until Dec 7 this polled each withdraw every 400 ms by itself, each
 * poll retried by web3.js and by withRpc: under a 429 the "30 s" of polling ran for 20 minutes and
 * kept the RPC's limit full.)
 */
async function confirmSent(sig: string): Promise<void> {
  try {
    await confirmSignature({ chain, sleep }, sig);
  } catch (e) {
    if (e instanceof TransactionFailedError) throw new Error(txErrText(e.err));
    if (e instanceof TransactionExpiredTimeoutError) throw new Error(`withdraw ${sig} sent but not confirmed after ${Math.round(CONFIRM_DEADLINE_MS / 1000)} s`);
    throw e;
  }
}

/**
 * Every tick: build the withdraw for open pools ahead of time, and keep a recent blockhash, so a
 * touch costs one signed send and no reads. D3 on 5 Dec: with an LP read, a blockhash fetch, a
 * preflight and a websocket confirm in front of it, the withdraw landed two slots after a buy sent
 * one second after the touch. The keeper deposits only in a pool's create transaction, so its
 * share count does not change while the pool is open. Failures here only cost speed: a touch on
 * an unprepared pool reads its shares first, as before.
 */
export async function preparePulls(markets: StoredMarket[], now: number = nowSecs()): Promise<void> {
  const signer = keeperPubkey();
  if (!signer) return;
  const open = new Set<string>();
  const todo: StoredMarket[] = [];
  for (const m of markets) {
    // Nothing to prepare where nothing will be pulled (./adopt `adoptedEmpty`, ./scope).
    if (m.resolved || now >= m.endTs || m.pull || adoptedEmpty(m) || !mayWrite(m)) continue;
    open.add(m.pda);
    const prep = prepared.get(m.pda);
    if (!prep || (!prep.ixs && Date.now() - prep.at > EMPTY_RECHECK_MS)) todo.push(m);
  }
  for (const pda of [...prepared.keys()]) if (!open.has(pda)) prepared.delete(pda);
  if (open.size === 0) return;
  const bh = g.__airbagBlockhash;
  if (!bh || Date.now() - bh.at > BLOCKHASH_REFRESH_MS) {
    try {
      const fresh = await withRpc(({ connection }) => connection.getLatestBlockhash("confirmed"));
      g.__airbagBlockhash = { blockhash: fresh.blockhash, lastValidBlockHeight: fresh.lastValidBlockHeight, at: Date.now() };
    } catch {
      // tried again next tick; a touch meanwhile reads and sends the slow way
    }
  }
  todo.sort((a, b) => a.endTs - b.endTs);
  for (const m of todo.slice(0, PREPARE_PER_TICK)) {
    try {
      const pda = new PublicKey(m.pda);
      const lp = await withRpc(({ client }) => client.fetchLpPosition(pda, signer));
      const has = lp != null && !lp.shares.isZero();
      prepared.set(m.pda, { ixs: has ? await withdrawIxs(pda, lp.shares) : null, shares: has ? lp.shares.toString() : "0", at: Date.now() });
    } catch {
      // not prepared: tried again next tick
    }
  }
}

/** Whether a pool's withdraw is ready to send at once (for tests and the D3 script). */
export const pullPrepared = (pda: string): boolean => Boolean(prepared.get(pda)?.ixs) && g.__airbagBlockhash != null;

async function withdrawAll(m: StoredMarket, p: StoredPull): Promise<void> {
  const signer = keeperPubkey()!;
  const pda = new PublicKey(m.pda);
  p.attempts += 1;
  p.lastAttemptMs = Date.now();
  markDirty();
  // On disk before anything is sent: a keeper that dies after the withdraw lands restarts knowing a
  // pull was under way and that an attempt was made, so it finds the shares gone and records the
  // pull as landed (not lost, and not "none"). Session 9's P6 replay found both without this.
  flushStore(true);
  try {
    // First attempt: the withdraw prepared by an earlier tick, sent at once. A retry reads the
    // keeper's shares first, which also tells a send that landed unconfirmed from one that did not.
    let sig = p.attempts === 1 ? await sendPrepared(m) : null;
    const how = sig ? "prepared" : "read";
    if (sig) {
      await confirmSent(sig);
    } else {
      const lp = await withRpc(({ client }) => client.fetchLpPosition(pda, signer));
      const shares = lp?.shares;
      if (!shares || shares.isZero()) {
        // Nothing to withdraw: the keeper never had shares here, or an earlier send landed and only
        // its confirmation was lost.
        p.state = p.attempts > 1 ? "landed" : "none";
        p.landedAt = nowSecs();
        if (p.state === "none") p.redeemedUsdc = 0;
        delete p.lastError;
        markDirty();
        flushStore(true);
        return;
      }
      sig = await chain().client.sendIxs(await withdrawIxs(pda, shares));
    }
    p.state = "landed";
    p.withdrawSig = sig;
    p.landedAt = nowSecs();
    delete p.lastError;
    markDirty();
    flushStore(true);
    console.log(`[keeper] PULL ${m.name} (${p.reason}): keeper liquidity withdrawn in ${Date.now() - (p.lastAttemptMs ?? Date.now())} ms, ${how} (${sig})`);
  } catch (e) {
    const mapped = mapAnchorError(e);
    if (mapped?.name === "MarketAlreadyResolved" || mapped?.name === "MarketExpired") {
      p.state = "expired";
    }
    p.lastError = (mapped?.name ?? errText(e)).replace(/https?:\/\/\S+/gi, "[url]").slice(0, 200);
    markDirty();
    console.error(`[keeper] pull ${m.name} failed (attempt ${p.attempts}): ${p.lastError}`);
  }
}

/** Turn the YES+NO pairs the withdraw returned back into mUSDC. Not urgent: retried on later ticks. */
async function redeemPairs(m: StoredMarket, p: StoredPull): Promise<void> {
  const signer = keeperPubkey()!;
  const pda = new PublicKey(m.pda);
  try {
    const { client } = chain();
    const [yes, no] = await withRpc(({ connection }) =>
      Promise.all([rawBalance(connection, ata(client.yesMint(pda), signer)), rawBalance(connection, ata(client.noMint(pda), signer))]),
    );
    const pairs = yes < no ? yes : no;
    if (pairs <= 0n) {
      p.redeemedUsdc = 0;
      markDirty();
      return;
    }
    const sig = await client.sendIxs([
      cuIx(REDEEM_CU),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PULL_PRIORITY_MICROLAMPORTS }),
      await client.ix.redeemPair({ signer, market: pda, amount: pairs }),
    ]);
    p.redeemSig = sig;
    p.redeemedUsdc = Number(pairs) / 1_000_000;
    markDirty();
    flushStore(true);
    console.log(`[keeper] PULL ${m.name}: redeemed ${p.redeemedUsdc.toFixed(6)} YES+NO pairs for mUSDC (${sig})`);
  } catch (e) {
    p.lastError = `redeem: ${(mapAnchorError(e)?.name ?? errText(e)).replace(/https?:\/\/\S+/gi, "[url]")}`.slice(0, 200);
    markDirty();
    console.error(`[keeper] pull ${m.name}: redeem failed: ${p.lastError}`);
  }
}

/** Log one ALERT line for a pull still not landed PULL_ALERT_SECS after its touch (or request). */
export function alertIfLate(m: StoredMarket, now: number = nowSecs()): boolean {
  const p = m.pull;
  if (!p || p.state !== "pending" || p.alertedAt) return false;
  // An unsold sandbox pool giving its seed back (./unsold) races nothing: a slow withdraw is retried, not an alert.
  if (p.reason === "unsold") return false;
  const from =p.reason === "touch" && m.touch ? m.touch.ts : p.requestedAt;
  if (now - from <= PULL_ALERT_SECS) return false;
  p.alertedAt = now;
  markDirty();
  console.error(
    `[keeper] ALERT pull not landed on ${m.name}: keeper liquidity still in the pool ${now - from}s after the ${p.reason} (attempt ${p.attempts}${p.lastError ? `: ${p.lastError}` : ""})`,
  );
  return true;
}

// ---- the touch step ---------------------------------------------------------------------------

/**
 * The touch step of runTick (and of the demo wick): pull the keeper's liquidity from every newly
 * touched pool, and only once that has landed publish its touch receipt. A pull that does not land
 * leaves the receipt unpublished; the tick retries the pull, then publishes.
 */
export async function pullThenPublish(
  touched: StoredMarket[],
  publish: (m: StoredMarket, proof: TouchProof) => Promise<unknown>,
): Promise<void> {
  if (touched.length === 0) return;
  // An adopted pool the keeper holds nothing in has nothing to pull: its receipt goes out at once.
  for (const m of touched) if (m.pull || pullable(m)) startPull(m, "touch");
  flushStore(true); // the touch and its pending pull are on disk before any network call
  await Promise.all(touched.map((m) => pullKeeperLiquidity(m, "touch").catch(() => null)));
  for (const m of touched) {
    alertIfLate(m);
    if (m.touch && !m.touch.memoSig && touchReleased(m)) await publish(m, m.touch);
  }
}

// ---- every tick: prices, crisis, halt zone, retries --------------------------------------------

const priceLog = (g.__airbagPriceLog ??= {});
const logFor = (s: Sym): PriceSample[] => (priceLog[s] ??= []);
/** Each asset's volatility mark, on disk (store `volMarks`): a restart keeps a CRISIS, its calm clock and its record. */
const volMarkOf = (s: Sym): VolMark | null => loadStore().volMarks?.[s] ?? null;
const sameVolMark = (a: VolMark | null | undefined, b: VolMark | null | undefined): boolean =>
  (a?.level ?? null) === (b?.level ?? null) && (a?.since ?? null) === (b?.since ?? null) && (a?.calmSince ?? null) === (b?.calmSince ?? null);

/** Phoenix's 1-minute candles over [startSec, endSec] (its HTTP API, not the Solana RPC); tests pass their own. */
export type CloseSource = (symbol: Sym, startSec: number, endSec: number) => Promise<Pick<PhoenixCandle, "time" | "markClose">[]>;
const phoenixCloses: CloseSource = (symbol, startSec, endSec) => fetchCandleWindow(keeperEnv().phoenixUrl, symbol, startSec, endSec);

/**
 * At start-up (keeper/index.ts): the hour before it, from Phoenix's 1-minute mark candles, put in front of
 * each asset's price log, so the 60-minute move rule sees what the market did before the restart (the log
 * is in memory). One try per asset, in the background: the keeper does not wait for it. A failed or short
 * read leaves the log as it is (the rule sees only the time since the start, and /state's `move60SeenMins`
 * says how much) and logs one line. The closes never count towards realized σ (./halt `realizedSigma`), so
 * volatility stays "not measured" for its usual minutes. A move over a crisis line inside the hour read is
 * a crisis: the next tick pauses the asset and pulls its pools, as it would have without the restart.
 */
export async function backfillPriceLog(nowMs: number = Date.now(), candles: CloseSource = phoenixCloses): Promise<Partial<Record<Sym, number>>> {
  const end = Math.floor(nowMs / 1000);
  const seen: Partial<Record<Sym, number>> = {};
  const failed: string[] = [];
  await Promise.all(
    SYMBOLS.map(async (s) => {
      try {
        prependCloses(logFor(s), candleCloses(await candles(s, end - LOG_KEEP_SECS, end), end));
      } catch (e) {
        failed.push(`${s}: ${redactError(e instanceof Error ? e.message : String(e))}`);
      }
      seen[s] = move60SeenMins(logFor(s), nowMs);
    }),
  );
  const mins = SYMBOLS.map((s) => `${s} ${seen[s]}`).join(", ");
  const hour = Math.round(CRISIS_LONG_WINDOW_SECS / 60);
  if (SYMBOLS.every((s) => seen[s] === hour)) console.log(`[keeper] price log: the hour before start-up read from Phoenix candles (${mins} min)`);
  else {
    const why = failed.length > 0 ? ` (${failed.join("; ")})` : "";
    console.warn(`[keeper] price log: the candle backfill came back short${why}; the 60-minute move rule sees ${mins} min until the keeper has logged the hour`);
  }
  return seen;
}

/**
 * Read all three assets in one Phoenix request, add them to the keeper's price log, and update
 * each asset's crisis mark. Runs first in every tick; the touch watcher then reads the same
 * prices from the one-second cache.
 */
export async function observePrices(nowMs: number = Date.now()): Promise<Partial<Record<Sym, ServerTick>>> {
  const ticks = await getTicksTogether([...SYMBOLS], { waitMs: 3000 });
  const d = loadStore();
  const now = Math.floor(nowMs / 1000);
  const v2 = riskModesOn();
  // RISK_MODES_V2: the crash guard's 24-hour rings are read from Phoenix's candles while short (./modes; in the background).
  if (v2) backfillShortRings(nowMs);
  for (const sym of SYMBOLS) {
    const t = ticks[sym];
    if (!t || nowMs - t.ts > STALE_TICK_MS) continue;
    const sample: PriceSample = { t: t.ts, mark: t.mark, oracle: t.oracle, ...(t.pyth != null ? { pyth: t.pyth } : {}) };
    recordSample(logFor(sym), sample);
    // Is Phoenix's mark stuck (./stuck)? Read before the watcher and the guards use this tick.
    noteStuckReading(t, nowMs);
    if (v2) {
      // PAUSE_REDUCTION_SPEC §4.2: the asset's mode (./modes) replaces Block C's crisis marks and the
      // volatility regime. A crisis mark from before the flag is no longer updated: it runs out on its own.
      noteModePrice(sym, sample);
      updateMode(sym, logFor(sym), nowMs);
      if (d.volMarks?.[sym]) {
        delete d.volMarks[sym];
        markDirty();
      }
      // FINAL_SWEEP J5: the crisis record (./crisis) from the HARD mode, and any Block C mark still running.
      const legacy = d.crisis?.[sym] ?? null;
      const state = crisisStateOfMode(assetModeNow(sym, nowMs), legacy && inCrisis(legacy, now) ? legacy : null, d.modes?.[sym]?.hard?.feed);
      if (noteCrisisHistory((d.crisisHistory ??= []), sym, state, now)) markDirty();
      continue;
    }
    const prev = d.crisis?.[sym] ?? null;
    // REGIME_BACKTEST §5 item 3: the 5-minute and the 60-minute high-to-low range, any feed.
    const next = updateCrisis(prev, largestMove(logFor(sym), nowMs), now, largestMove(logFor(sym), nowMs, CRISIS_LONG_WINDOW_SECS));
    // The volatility regime (P0-3, src/lib/risk/regime.ts): σ against base σ, with its calm spell.
    const realized = realizedSigma(logFor(sym), nowMs);
    // FINAL_SWEEP J5: the keeper's own record of each crisis start and end (./crisis), for /safety's log.
    const history = (d.crisisHistory ??= []);
    // The mark on disk. A record left open with no mark (a store from before the marks were kept on disk)
    // is a CRISIS still on: a restart must not end it. While σ is not measured, a CRISIS mark holds.
    const prevVol = d.volMarks?.[sym] ?? openVolatilityMark(history, sym);
    const vol = nextVolMark(prevVol, volLevel(realized, DEFAULT_VOL[sym]), now);
    const sigmaRatio = realized != null ? realized / DEFAULT_VOL[sym] : null;
    if (noteCrisisHistory(history, sym, { move: next && inCrisis(next, now) ? next : null, volCrisis: vol?.level === "CRISIS", sigmaRatio }, now)) {
      markDirty();
    }
    if (vol?.level !== prevVol?.level) {
      if (vol?.level === "CRISIS") console.error(`[keeper] REGIME ${sym} CRISIS: realized volatility over ${DEFAULT_VOL[sym]} base`);
      else if (vol && prevVol) console.log(`[keeper] regime ${sym} ${vol.level}`);
    }
    if (!sameVolMark(vol, d.volMarks?.[sym])) {
      d.volMarks ??= {};
      if (vol) d.volMarks[sym] = vol;
      else delete d.volMarks[sym];
      markDirty();
    }
    if (next?.lastBreach !== prev?.lastBreach || (next == null) !== (prev == null)) {
      d.crisis ??= {};
      if (next) d.crisis[sym] = next;
      else delete d.crisis[sym];
      markDirty();
      if (next && !inCrisis(prev, now)) {
        console.error(`[keeper] CRISIS ${sym}: ${next.feed} moved ${next.movePct.toFixed(2)}% within ${next.windowMins ?? 5} minutes; pulling every ${sym} pool`);
      }
      if (!next && prev) console.log(`[keeper] crisis over on ${sym}: ${Math.round(CRISIS_CALM_SECS / 60)} calm minutes`);
    }
  }
  // RISK_MODES_V2: each asset's minute in its mode, a stale one included (/safety's "Risk modes" row).
  if (v2) countModeMinutes(nowMs, (s) => assetModeNow(s, nowMs)?.mode ?? null);
  return ticks;
}

/**
 * Every tick, for every pool still open: retry a pull that has not landed (and alert when it is
 * late), pull a touched pool that has no pull yet, pull every pool on an asset in crisis, pull every
 * live pool on an asset in a volatility CRISIS (REGIME_BACKTEST §5 item 3; demo pools are exempt),
 * and pull a pool whose spot is inside its halt zone. Then prepare the withdraw of pools not yet
 * prepared. Returns the names of pools pulled for the first time.
 */
export async function guardOpenPools(markets: StoredMarket[], ticks: Partial<Record<Sym, ServerTick>>, now: number = nowSecs()): Promise<string[]> {
  const haltPct = haltPctFromEnv();
  const crisis = loadStore().crisis ?? {};
  // RISK_MODES_V2: each asset's mode, read once for the pass (null with the flag off).
  const modes: Partial<Record<Sym, AssetMode | null>> = {};
  if (riskModesOn()) for (const s of SYMBOLS) modes[s] = assetModeNow(s, now * 1000);
  // FINAL_SWEEP J3: with the sandbox running during a circuit breaker (devnet only), demo pools are not
  // pulled by the crisis rule. Their halt zone, touch pull and wick guard still apply below.
  const sandboxInCrisis = sandboxRunsInCrisis(keeperEnv());
  const jobs: { m: StoredMarket; reason: PullReason; detail?: PullDetail }[] = [];
  const fresh: string[] = [];
  // LP levers 1 and 2 (off): the live pools the lead floor reads, and this pass's Binance read.
  const floorPools: StoredMarket[] = [];
  if (LP_LEVERS.CEX_LEAD.ENABLED) await pollLead().catch(() => undefined);
  for (const m of markets) {
    // A Hyperliquid pool is guarded on Hyperliquid's prices and risk state (./hl-watch `guardHlPools`), never on Phoenix's.
    if ((m.venue ?? "phoenix") !== "phoenix") continue;
    if (m.resolved || now >= m.endTs) {
      if (m.pull?.state === "pending") {
        m.pull.state = "expired";
        markDirty();
      }
      continue;
    }
    if (m.pull) {
      if (m.pull.state === "pending") alertIfLate(m, now);
      if (m.pull.state === "pending" || (m.pull.state === "landed" && m.pull.redeemedUsdc == null)) jobs.push({ m, reason: m.pull.reason });
      continue;
    }
    // Adopted with none of the keeper's liquidity in it (./adopt): already pulled by the keeper that opened it.
    if (adoptedEmpty(m)) continue;
    if (m.touch) {
      // A touch recorded before this keeper pulled on touch, or by another process with the same key.
      jobs.push({ m, reason: "touch" });
      fresh.push(m.name);
      continue;
    }
    const c = crisis[m.symbol];
    if (c && inCrisis(c, now) && !(m.demo && sandboxInCrisis)) {
      jobs.push({ m, reason: "crisis", detail: { movePct: round2(c.movePct), windowMins: c.windowMins ?? 5 } });
      fresh.push(m.name);
      continue;
    }
    const mode = modes[m.symbol] ?? null;
    // RISK_MODES_V2 HARD (PAUSE_REDUCTION_SPEC §4.2, today's CRISIS): a move pulls every pool on the
    // asset, demo ones too; volatility pulls the live ones (demo pools are exempt, as from every §5
    // rule). A stale price pulls nothing, as today: with no price there is no touch to race.
    // FINAL_SWEEP J3: while the sandbox runs during a circuit breaker, no crisis pull takes a demo pool.
    if (mode?.mode === "HARD" && mode.trigger !== "stale" && (mode.trigger !== "vol" || !m.demo) && !(m.demo && sandboxInCrisis)) {
      const detail: PullDetail =
        mode.trigger === "vol"
          ? mode.sigmaRatio != null
            ? { sigmaRatio: round2(mode.sigmaRatio) }
            : {}
          : { ...(mode.movePct != null ? { movePct: round2(mode.movePct) } : {}), windowMins: mode.windowMins ?? 5 };
      console.error(`[keeper] HARD pull ${m.name}: ${mode.reason ?? `${m.symbol} is in HARD mode`}`);
      jobs.push({ m, reason: "crisis", detail });
      fresh.push(m.name);
      continue;
    }
    if (!m.demo && volMarkOf(m.symbol)?.level === "CRISIS") {
      const realized = realizedSigma(logFor(m.symbol), Date.now());
      const ratio = realized != null ? round2(realized / DEFAULT_VOL[m.symbol]) : undefined;
      console.error(`[keeper] CRISIS pull ${m.name}: ${m.symbol} volatility${ratio != null ? ` ${ratio}x` : ""} over ${RISK.CRISIS_X}x base`);
      jobs.push({ m, reason: "crisis", detail: ratio != null ? { sigmaRatio: ratio } : {} });
      fresh.push(m.name);
      continue;
    }
    const t = ticks[m.symbol];
    if (!t || Date.now() - t.ts > STALE_TICK_MS) continue;
    // A stuck mark (./stuck) is not where the price is: the zone is measured from the oracle alone.
    const px = markStuckNow(m.symbol) ? { mark: Number.NaN, oracle: t.oracle } : t;
    // RISK_MODES_V2: a live pool's zone widens with its asset's mode (1.5% ELEVATED, 2.5% SURGE), never narrows.
    const h = haltCheck(m, px, mode && !m.demo ? modeHaltPct(mode.mode, haltPct) : haltPct);
    if (h?.halt) {
      console.log(`[keeper] HALT ${m.name}: spot ${h.distPct.toFixed(3)}% from the strike (halt distance ${h.haltPct.toFixed(3)}%)`);
      jobs.push({ m, reason: "halt-zone", detail: { distPct: round2(h.distPct), haltPct: round2(h.haltPct) } });
      fresh.push(m.name);
      continue;
    }
    // LP lever 2 (CEX_LEAD, off): Binance in the halt zone, or running toward the trigger ahead of Phoenix. Live pools only.
    if (h && !m.demo && LP_LEVERS.CEX_LEAD.ENABLED) {
      const lead = leadCheckFor(m, h.haltPct, logFor(m.symbol));
      if (lead.pull) {
        console.log(`[keeper] CEX-LEAD ${m.name}: ${lead.why} (Binance ${lead.leadDistPct?.toFixed(3)}% from the strike, moved ${lead.leadMovePct?.toFixed(3) ?? "?"}% toward it, Phoenix ${lead.feedMovePct?.toFixed(3) ?? "?"}%)`);
        jobs.push({ m, reason: "cex-lead", detail: { distPct: round2(lead.leadDistPct ?? h.distPct), haltPct: round2(h.haltPct) } });
        fresh.push(m.name);
        continue;
      }
    }
    if (h && !m.demo && LP_LEVERS.LEAD_FLOOR.ENABLED) floorPools.push(m);
  }
  // LP lever 1 (LEAD_FLOOR, off): live pools priced under the lead floor, read at most once per CHECK_SECS.
  if (floorPools.length > 0) {
    const byPda = new Map(floorPools.map((m) => [m.pda, m]));
    const breaches = await leadFloorBreaches(floorPools as FloorPool[], (s) => leadFloorInputs(s, ticks), fetchMarketsBatch).catch(() => []);
    for (const b of breaches) {
      const m = byPda.get(b.pda);
      if (!m) continue;
      console.log(`[keeper] LEAD-FLOOR ${m.name}: pool price ${b.price.toFixed(4)} under the lead floor ${b.floor.toFixed(4)}`);
      jobs.push({ m, reason: "lead-floor" });
      fresh.push(m.name);
    }
  }
  for (let i = 0; i < jobs.length; i += PULL_BATCH) {
    await Promise.all(jobs.slice(i, i + PULL_BATCH).map((j) => pullKeeperLiquidity(j.m, j.reason, j.detail).catch(() => null)));
  }
  if (jobs.length) flushStore();
  await preparePulls(markets, now).catch(() => undefined);
  return fresh;
}

/**
 * LP lever 1 (LEAD_FLOOR): the lead floor's inputs for an asset's live pools, as the buy page takes them: the
 * tick, σ_eff, the model floor multiplier (busy side and mode included) and the side's post-move surcharge.
 */
function leadFloorInputs(symbol: Sym, ticks: Partial<Record<Sym, ServerTick>>) {
  const nowMs = Date.now();
  const t = ticks[symbol];
  const mode = assetModeNow(symbol, nowMs)?.mode ?? null;
  const sur = sideSurcharges(movePoints(symbol), nowMs);
  const sideOf = (dir: "DN" | "UP"): Side => (dir === "DN" ? "long" : "short");
  return {
    tick: t && nowMs - t.ts <= STALE_TICK_MS ? (markStuckNow(symbol) ? { mark: Number.NaN, oracle: t.oracle } : t) : null,
    sigma: sigmaEffFor(symbol, nowMs),
    mult: (dir: "DN" | "UP") => floorMult(false, busyFor(symbol, sideOf(dir), nowMs).mult, modePriceMult(mode, false)),
    surcharge: (dir: "DN" | "UP") => sur[sideOf(dir)],
  };
}

/** The keeper's price log for an asset as move points (the mark, or the oracle where the mark is missing). */
function movePoints(symbol: Sym): { t: number; px: number }[] {
  const out: { t: number; px: number }[] = [];
  for (const x of logFor(symbol)) {
    const px = x.mark > 0 ? x.mark : (x.oracle ?? 0);
    if (px > 0) out.push({ t: x.t, px });
  }
  return out;
}

/** LP lever 2 (CEX_LEAD): the Binance rule for a pool at the sale boundary (keeper/core.ts `saleClosed`). */
export const cexLeadNow = (m: { symbol: Sym; dir: "DN" | "UP"; strike: number }, zonePct: number) => leadCheckFor(m, zonePct, logFor(m.symbol));

// ---- reads for the rest of the keeper -------------------------------------------------------------

/** σ_eff for an asset right now (seeds new pools; R-PRICE-2). */
export const sigmaEffFor = (symbol: Sym, nowMs: number = Date.now()): number => sigmaEffective(symbol, realizedSigma(logFor(symbol), nowMs));

/**
 * One asset's RISK_MODES_V2 mode now (./modes `modeNow`: NORMAL, ELEVATED, SURGE or HARD, with its
 * trigger and calmAt), as /state publishes it and the gates read it. Null with the flag off.
 */
export const assetModeNow = (symbol: Sym, nowMs: number = Date.now()): AssetMode | null => modeNow(symbol, logFor(symbol), nowMs);

/**
 * A HARD mode's words as the regime's reason: its cause and when it ends, without the opening "Cover on
 * X is paused:" that `regimeRefusal` says itself ("New X cover is paused (market volatility): …").
 */
function hardCause(symbol: Sym, reason: string | null): string | null {
  const lead = `Cover on ${symbol} is paused: `;
  if (!reason?.startsWith(lead)) return reason;
  const rest = reason.slice(lead.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/**
 * The words for a refused pool request while the asset is in crisis, or null. With RISK_MODES_V2 a
 * HARD mode set off by a price move is the crisis (volatility and a stale price are the CRISIS regime,
 * `regimeBlock`); a crisis mark from before the flag still counts until it runs out.
 */
export function crisisBlock(symbol: Sym, now: number = nowSecs()): string | null {
  const c = loadStore().crisis?.[symbol];
  const legacy = c && inCrisis(c, now) ? crisisRefusal(symbol, c, now) : null;
  if (legacy || !riskModesOn()) return legacy;
  const mode = assetModeNow(symbol, now * 1000);
  return mode?.mode === "HARD" && (mode.trigger === "move5" || mode.trigger === "move60") ? mode.reason : null;
}

/**
 * One asset's volatility regime now (P0-3): Block C's crisis, the volatility mark, and how old the
 * newest price in the keeper's log is. The log only takes fresh prices, so its newest sample is the
 * last time the keeper had one. With RISK_MODES_V2 it is the asset's mode as the older readers see it
 * (`regimeOfMode`: HARD is CRISIS, SURGE and ELEVATED are ELEVATED), with the mode's own words.
 */
export function regimeFor(symbol: Sym, nowMs: number = Date.now()): RegimeView {
  const now = Math.floor(nowMs / 1000);
  const log = logFor(symbol);
  const last = log[log.length - 1];
  const c = loadStore().crisis?.[symbol];
  const crisis = c && inCrisis(c, now) ? { movePct: c.movePct, feed: c.feed, windowMins: c.windowMins ?? 5 } : null;
  const realized = realizedSigma(log, nowMs);
  // A candle close from the start-up backfill is not a price the keeper read: with no price of its own yet, there is no feed age.
  const feedAgeSecs = last && !last.candle ? Math.max(0, Math.round((nowMs - last.t) / 1000)) : null;
  // A stuck Phoenix mark (./stuck) is a stale price: CRISIS, in its own words. A price that has stopped coming
  // at all says so first (below).
  const stuck = markStuckNow(symbol);
  if (stuck && !(feedAgeSecs != null && feedAgeSecs > RISK.STALE_CRISIS_SECS)) {
    return {
      regime: "CRISIS",
      reason: markStuckWords(symbol, stuck),
      since: stuck.since,
      feedAgeSecs,
      sigmaRatio: realized != null ? round2(realized / DEFAULT_VOL[symbol]) : null,
      markStuck: stuck,
    };
  }
  if (riskModesOn() && !crisis) {
    const mode = assetModeNow(symbol, nowMs);
    return {
      regime: regimeOfMode(mode?.mode),
      reason: mode?.mode === "HARD" ? hardCause(symbol, mode.reason) : (mode?.reason ?? null),
      since: mode?.since ?? null,
      feedAgeSecs,
      sigmaRatio: realized != null ? round2(realized / DEFAULT_VOL[symbol]) : null,
    };
  }
  return measuredRegimeFor(symbol, nowMs);
}

/**
 * The regime from measured volatility alone (`regimeOf`: Block C's crisis, the volatility mark, realized σ
 * and the feed's age), whatever RISK_MODES_V2 says: null ("not measured") until realized σ exists. With
 * RISK_MODES_V2 off it is `regimeFor`. MODEL_SEED_FLOOR reads both (src/lib/risk/seed-floor.ts
 * `seedFloorNow`): after a restart the mode can read NORMAL from a stored mark, or with none, before σ is
 * measured again.
 */
export function measuredRegimeFor(symbol: Sym, nowMs: number = Date.now()): RegimeView {
  const now = Math.floor(nowMs / 1000);
  const log = logFor(symbol);
  const last = log[log.length - 1];
  const c = loadStore().crisis?.[symbol];
  const crisis = c && inCrisis(c, now) ? { movePct: c.movePct, feed: c.feed, windowMins: c.windowMins ?? 5 } : null;
  const realized = realizedSigma(log, nowMs);
  const feedAgeSecs = last && !last.candle ? Math.max(0, Math.round((nowMs - last.t) / 1000)) : null;
  return regimeOf({
    symbol,
    crisis,
    vol: volMarkOf(symbol),
    realized,
    base: DEFAULT_VOL[symbol],
    feedAgeSecs,
    measuringUntil: realized == null ? measuringUntilOf(log, nowMs) : null,
  });
}

/**
 * A fresh price read outside the tick (POST /market reads its own) goes into the log too, so the
 * stale-feed CRISIS reflects the newest price the keeper has. With the keeper in-process, the tick
 * runs only while a page polls /state, so the log alone can be older than the price a sale just read.
 */
export function notePrice(t: ServerTick | null | undefined, nowMs: number = Date.now()): void {
  if (!t || nowMs - t.ts > STALE_TICK_MS) return;
  const sample: PriceSample = { t: t.ts, mark: t.mark, oracle: t.oracle, ...(t.pyth != null ? { pyth: t.pyth } : {}) };
  recordSample(logFor(t.symbol), sample);
  noteModePrice(t.symbol, sample);
  noteStuckReading(t, nowMs);
}

/**
 * One asset's crisis pause now (FINAL_SWEEP J2, ./crisis `assetCrisisOf`): since when, what set it off,
 * the pools the crisis rule pulled and how fast, and when new cover resumes if it stays calm.
 */
export function crisisNow(symbol: Sym, nowMs: number = Date.now()): AssetCrisis | null {
  const now = Math.floor(nowMs / 1000);
  const d = loadStore();
  const c = d.crisis?.[symbol];
  return assetCrisisOf({
    symbol,
    regime: regimeFor(symbol, nowMs),
    move: c && inCrisis(c, now) ? c : null,
    vol: volMarkOf(symbol),
    // Phoenix's crisis counts Phoenix's pools only: a Hyperliquid pool is pulled on Hyperliquid's own state (./hl-watch).
    pools: Object.values(d.markets).filter((m) => (m.venue ?? "phoenix") === "phoenix"),
    now,
    // RISK_MODES_V2: the HARD mode is the pause (null with the flag off).
    mode: assetModeNow(symbol, nowMs),
  });
}

export function crisesNow(nowMs: number = Date.now()): Partial<Record<Sym, AssetCrisis | null>> {
  const out: Partial<Record<Sym, AssetCrisis | null>> = {};
  for (const s of SYMBOLS) out[s] = crisisNow(s, nowMs);
  return out;
}

export function regimesNow(nowMs: number = Date.now()): Partial<Record<Sym, RegimeView>> {
  const out: Partial<Record<Sym, RegimeView>> = {};
  for (const s of SYMBOLS) out[s] = regimeFor(s, nowMs);
  return out;
}

/** The words for a refused sale or pool while the asset is in the CRISIS regime, or null. */
export const regimeBlock = (symbol: Sym, nowMs: number = Date.now()): string | null => regimeRefusal(symbol, regimeFor(symbol, nowMs));

/**
 * The words for a refused live sale or live pool while the asset's regime is not measured (after a restart
 * `regimeFor` says "not measured", never NORMAL), or null. Fails closed: any regime null refuses, with or
 * without a time to give. The sandbox is not held: callers skip it for demo pools.
 */
export const measuringBlock = (symbol: Sym, nowMs: number = Date.now()): string | null =>
  unmeasuredLiveRefusal(symbol, regimeFor(symbol, nowMs), Math.floor(nowMs / 1000));

/**
 * The mark at the start of the busy-side window (BUSY_MOVE_WINDOW_SECS, an hour) and now, from the
 * keeper's log. With less than an hour logged (a restart), the oldest sample stands in for the start.
 */
function busyWindowPrices(symbol: Sym, nowMs: number): { fromPx: number | null; nowPx: number | null } {
  const log = logFor(symbol);
  const from = nowMs - RISK.BUSY_MOVE_WINDOW_SECS * 1000;
  const first = log.find((x) => x.t >= from && x.t <= nowMs && x.mark > 0);
  let last: PriceSample | undefined;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].t <= nowMs && log[i].mark > 0) {
      last = log[i];
      break;
    }
  }
  return { fromPx: first?.mark ?? null, nowPx: last?.mark ?? null };
}

/**
 * Busy-side pricing for one side of an asset right now (REGIME_BACKTEST §5 item 5): cover sold on
 * each side of the asset's unresolved live pools (the indexed trades), and the last hour's move.
 */
export function busyFor(symbol: Sym, side: Side, nowMs: number = Date.now()): BusySide {
  const d = loadStore();
  const sold = soldPayoutBySide(Object.values(d.markets), d.events, symbol);
  return busySide({ side, sold, seedUsdc: keeperEnv().seedUsdc, ...busyWindowPrices(symbol, nowMs) });
}

/** The public risk view: per asset, σ_eff for the buy page's model floor, any crisis pause, the regime and busy-side pricing. */
export function riskView(nowMs: number = Date.now()): Partial<Record<Sym, AssetRisk>> {
  const crisis = loadStore().crisis ?? {};
  const out: Partial<Record<Sym, AssetRisk>> = {};
  for (const s of SYMBOLS) {
    const r = regimeFor(s, nowMs);
    const mode = assetModeNow(s, nowMs);
    out[s] = {
      ...assetRisk(s, logFor(s), crisis[s], nowMs),
      regime: r.regime,
      regimeReason: r.reason,
      feedAgeSecs: r.feedAgeSecs,
      // Phoenix's mark stuck (./stuck): the regime above is CRISIS and says why. Null while the mark is trusted.
      markStuck: r.markStuck ?? null,
      // While σ is still being measured (a restart): when it should be. The page says "measuring volatility".
      measuringUntil: r.measuringUntil ?? null,
      // How many minutes back the 60-minute move rule sees: under 60 after a restart whose candle backfill failed.
      move60SeenMins: move60SeenMins(logFor(s), nowMs),
      busy: { long: busyFor(s, "long", nowMs), short: busyFor(s, "short", nowMs) },
      // LP lever 1 (LEAD_FLOOR, off): each side's post-move surcharge on the model floor. Absent with the lever off.
      ...(LP_LEVERS.LEAD_FLOOR.ENABLED ? { leadFloor: sideSurcharges(movePoints(s), nowMs) } : {}),
      // RISK_MODES_V2 (PAUSE_REDUCTION_SPEC §4): the asset's mode, trigger and calmAt. Absent with the flag off.
      ...(mode ? { mode } : {}),
    };
  }
  return out;
}

/**
 * What recycleSeed still has to claim on a resolved pool. After a pull the keeper has no LP shares
 * left (the withdraw also claimed their residuals), so the only thing left is winning tokens the
 * keeper still holds (the unpaired side of the withdraw). None left means the recycle is done, not
 * an error to retry. Throws when the balance cannot be read, so the caller tries again later.
 */
export async function recycleSteps(m: StoredMarket): Promise<("claimLpResiduals" | "claimWinnings")[]> {
  if (!m.pull || (m.pull.state !== "landed" && m.pull.state !== "none")) return ["claimLpResiduals", "claimWinnings"];
  const signer = keeperPubkey();
  if (!m.resolved || !signer) return [];
  const pda = new PublicKey(m.pda);
  const held = await withRpc(({ client, connection }) =>
    rawBalance(connection, ata(m.resolved!.side === "yes" ? client.yesMint(pda) : client.noMint(pda), signer)),
  );
  return held > 0n ? ["claimWinnings"] : [];
}

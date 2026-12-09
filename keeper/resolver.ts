/**
 * Resolver: the automated oracle adapter pm-AMM itself does not have.
 *
 *  - On first touch, publish the proof receipt on-chain as a memo transaction
 *    (signed by the keeper, linked to the market account). Nothing is resolved
 *    yet: the program only allows resolution after endTs.
 *  - After endTs, call resolveMarket("yes" | "no") as the market authority.
 *    Idempotent: an already-resolved market is recorded, not re-sent.
 *    YES needs a touch inside [createdAt, endTs); NO needs complete evidence
 *    that there was none, or the pool is held and an alert logged (see resolveIfDue).
 *  - Then recycle the keeper's own seed liquidity (LP residuals + winnings).
 */
import { PublicKey } from "@solana/web3.js";
import { mapAnchorError } from "@pm-amm/sdk";
import { decodeTouchMemo, encodeTouchMemo, MEMO_TAG } from "../src/lib/engine/proof";
import type { TouchProof } from "../src/lib/types";
import { chain, cuIx, keeperPubkey, memoIx, referenceIx, withRpc } from "./chain";
import { judgeWindow, windowMinutes, type CoverageProof } from "./coverage";
import { keeperEnv } from "./env";
import { resolveFromLogs, resolveSigDue } from "./resolve-log";
import { refuseForeign } from "./scope";
import { flushStore, markDirty, type StoredMarket } from "./store";
import { frozenMarkRun, stuckSpellsOverlapping } from "./stuck";
import { applyCandles, fetchCandles, type Candle } from "./watcher";
import { weighHlWindow } from "./hl-watch";
import { JUP_WATCH } from "./jup-watch";

/**
 * Seconds past endTs before a pool with no touch on record is judged: the minute containing endTs has to
 * be over and its candle final before its range can clear a NO (REAL_MONEY_TEST_PLAN.md §1.3, fix 3).
 */
export const RESOLVE_GRACE_SECS = 120;
/**
 * A pool with a stored keeper touch receipt is YES whatever the last candle says, so it resolves as soon
 * as the program allows (2 s of margin against the chain clock). This keeps the judge path fast:
 * buy → simulated wick → YES at expiry.
 */
export const TOUCH_RESOLVE_GRACE_SECS = 2;
/** After a check that could not decide (Phoenix down, a missing minute, an edge minute), read again this much later. */
export const RESOLVE_RECHECK_SECS = 60;

const MEMO_RETRY_MS = 20_000;
const MEMO_MAX_ATTEMPTS = 8;
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

/** Publish the receipt. Best-effort: the touch is already persisted locally. */
export async function publishTouchProof(m: StoredMarket, proof: TouchProof): Promise<string | null> {
  const signer = keeperPubkey();
  if (!signer) return null;
  if (refuseForeign(m, "touch receipt")) return null;
  const { client } = chain();
  m.memoAttempts = (m.memoAttempts ?? 0) + 1;
  m.lastMemoAttemptMs = Date.now();
  markDirty();
  try {
    // The memo carries the receipt; the reference instruction ties the
    // transaction to the market account so anyone can find it from the
    // market's own history. (The memo program itself only accepts signers.)
    const sig = await client.sendIxs([
      cuIx(150_000),
      memoIx(encodeTouchMemo(m, proof), signer),
      referenceIx(signer, new PublicKey(m.pda)),
    ]);
    proof.memoSig = sig;
    markDirty();
    return sig;
  } catch (e) {
    console.error(`[keeper] touch memo failed for ${m.name}: ${errText(e)}`);
    return null;
  }
}

/**
 * A touch whose receipt never landed (RPC hiccup, restart mid-send) gets it
 * published on a later tick. The chain is checked first so a send that landed
 * but was never confirmed to us is adopted rather than duplicated.
 */
export async function ensureTouchProof(m: StoredMarket): Promise<string | null> {
  const proof = m.touch;
  if (!proof || proof.memoSig) return proof?.memoSig ?? null;
  if ((m.memoAttempts ?? 0) >= MEMO_MAX_ATTEMPTS) return null;
  if (Date.now() - (m.lastMemoAttemptMs ?? 0) < MEMO_RETRY_MS) return null;
  const onChain = await recoverTouchFromChain(m);
  if (onChain?.memoSig) {
    proof.memoSig = onChain.memoSig;
    markDirty();
    return onChain.memoSig;
  }
  return publishTouchProof(m, proof);
}

/**
 * Rebuild a touch from chain when local state was lost: look for a keeper-signed
 * ABG-TOUCH memo in the market's transaction history.
 */
export async function recoverTouchFromChain(m: StoredMarket): Promise<TouchProof | null> {
  try {
    return await findTouchMemo(m);
  } catch (e) {
    console.error(`[keeper] touch recovery failed for ${m.name}: ${errText(e)}`);
    return null;
  }
}

/**
 * The keeper-signed receipt in the market's history, or null when there is none. Throws when the history
 * cannot be read (./adopt needs to tell "no receipt" from "not read"; `recoverTouchFromChain` cannot).
 */
export async function findTouchMemo(m: StoredMarket): Promise<TouchProof | null> {
  const signer = keeperPubkey();
  if (!signer) return null;
  const sigs = await withRpc(({ connection }) =>
    connection.getSignaturesForAddress(new PublicKey(m.pda), { limit: 200 }),
  );
  for (const s of sigs) {
    if (s.err || !s.memo || !s.memo.includes(MEMO_TAG)) continue;
    const decoded = decodeTouchMemo(s.memo);
    if (!decoded || decoded.name !== m.name) continue;
    // A memo is only a receipt if the keeper signed the transaction.
    const tx = await withRpc(({ connection }) =>
      connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 }),
    );
    const signedByKeeper = tx?.transaction.message.accountKeys.some(
      (k) => k.signer && k.pubkey.equals(signer),
    );
    if (!signedByKeeper) continue;
    return { ...decoded.proof, memoSig: s.signature };
  }
  return null;
}

export type ResolveOutcome = "resolved" | "already" | "not-yet" | "retry";

type Evidence =
  | { side: "yes"; proof: TouchProof; via: string; candles?: Candle[] }
  | { side: "no"; coverage: CoverageProof; candles: Candle[]; via?: string }
  | { side: null; reason: string };

const minuteIso = (s: number) => new Date(s * 1000).toISOString().slice(11, 16);

/**
 * Everything that can settle a pool with no touch on record, cheapest first:
 *   1. a keeper-signed touch memo in the market's history (another keeper process, or a lost store);
 *   2. Phoenix 1-minute mark candles for the pool's own window, [createdAt − 60, endTs + 60].
 * YES only from a price inside [createdAt, endTs). NO only when the history was read, every minute that
 * overlaps the window has a final candle, none reaches K, and the mark was not stuck in the window
 * (`stuckHold`). Anything less is `side: null`.
 *
 * The keeper's sampled path counts through its receipt: `m.touch` is the live touch rule's verdict on those
 * samples. The raw running min/max is NOT read as a verdict of its own. It folds in the lowest (highest) of
 * every feed, so once the live rule refuses a lone oracle or Pyth print (§1.5), a min/max through K with no
 * receipt is exactly that refused print, and the mark candles decide.
 */
async function weighEvidence(m: StoredMarket, nowSecs: number): Promise<Evidence> {
  let memo: TouchProof | null;
  try {
    memo = await findTouchMemo(m);
  } catch (e) {
    return { side: null, reason: `the market's history could not be read (${errText(e)})` };
  }
  if (memo) return { side: "yes", proof: memo, via: "the touch memo on chain" };

  // A Hyperliquid pool settles on the keeper's samples of Hyperliquid's mark, never on Phoenix candles (./hl-watch).
  if (m.venue === "hyperliquid") {
    const hl = await weighHlWindow(m, nowSecs);
    return hl.side === "no" ? { ...hl, candles: [] } : hl;
  }
  // A Jupiter pool settles on the keeper's samples of Jupiter's oracle; a stretch without one is judged from Pyth's
  // candles, or held for review when they cannot be read (./jup-watch).
  if (m.venue === "jupiter") {
    const jp = await weighHlWindow(m, nowSecs, JUP_WATCH.read, JUP_WATCH);
    return jp.side === "no" ? { ...jp, candles: [] } : jp;
  }

  let candles: Candle[];
  try {
    candles = await fetchCandles(m.symbol, m.createdAt - 60, m.endTs + 60);
  } catch (e) {
    return { side: null, reason: `Phoenix candles unavailable (${errText(e)})` };
  }
  const v = judgeWindow(m, candles, nowSecs);
  if (v.kind === "touch") return { side: "yes", proof: v.proof, via: `the ${minuteIso(v.minute)} UTC mark candle`, candles };
  if (v.kind === "clear") {
    // A frozen mark proves nothing about where the price went: no NO over a stuck spell (./stuck), whether the
    // keeper saw it live or the candles show it.
    const held = stuckHold(m, candles, nowSecs);
    if (held) return { side: null, reason: held };
    return { side: "no", coverage: v.coverage, candles };
  }
  if (v.kind === "incomplete") {
    const of = windowMinutes(m.createdAt, m.endTs).length;
    return { side: null, reason: `${v.missing.length} of ${of} minutes missing from Phoenix (first ${minuteIso(v.missing[0])} UTC)` };
  }
  const where = v.edge === "first" ? "before the pool opened" : "after expiry";
  return { side: null, reason: `the ${v.edge} minute (${minuteIso(v.minute)} UTC) reaches K, possibly ${where}; needs review` };
}

/**
 * Why a pool with clean candles still may not resolve NO, or null: its window [createdAt, endTs) overlaps a
 * stuck-mark spell the keeper recorded, or its candles show the mark frozen for CANDLE_FREEZE_MINS or more.
 */
export function stuckHold(m: Pick<StoredMarket, "symbol" | "createdAt" | "endTs">, candles: Candle[], nowSecs: number): string | null {
  const spell = stuckSpellsOverlapping(m.symbol, m.createdAt, m.endTs, nowSecs)[0];
  if (spell) {
    const to = spell.endedAt != null ? `${minuteIso(spell.endedAt)} UTC` : "still on";
    return `Phoenix's ${m.symbol} mark was stuck from ${minuteIso(spell.since)} UTC to ${to}, inside the window (${spell.rule === "flat" ? "unchanged while the other prices moved" : `up to ${spell.maxGapPct}% from them`}); a NO needs review`;
  }
  const run = frozenMarkRun(candles, m.createdAt, m.endTs);
  if (run) return `Phoenix's ${m.symbol} mark did not move for ${run.minutes} minutes from ${minuteIso(run.start)} UTC, inside the window; a NO needs review`;
  return null;
}

/** Record a resolution another sender made. The chain is final; a NO there against our receipt is an alert (I3). */
function adoptChainSide(m: StoredMarket, side: "yes" | "no", nowSecs: number): void {
  if (side === "no" && m.touch) {
    console.error(`[keeper] ALERT ${m.name} is resolved NO on chain, but this keeper holds a touch receipt (${m.touch.source} @ ${m.touch.price}, ts ${m.touch.ts})`);
  }
  m.resolved = { side, sig: null, ts: nowSecs };
  delete m.resolveHold;
  markDirty();
}

/** Hold the pool unresolved and say so where an operator (or a log alert) will see it. */
function holdResolution(m: StoredMarket, reason: string, nowSecs: number): void {
  m.resolveHold = { reason, since: m.resolveHold?.since ?? nowSecs, lastCheck: nowSecs };
  markDirty();
  const late = Math.max(0, Math.round((nowSecs - m.endTs) / 60));
  console.error(`[keeper] ALERT resolve held for ${m.name}, ${late} min past expiry: ${reason}. It will not resolve NO without full candle coverage.`);
}

/**
 * Resolve a pool once it is due, from evidence about its own window only (REAL_MONEY_TEST_PLAN.md §1.3):
 *   - a stored touch receipt: YES from endTs + TOUCH_RESOLVE_GRACE_SECS;
 *   - otherwise not before endTs + RESOLVE_GRACE_SECS, then weighEvidence; when that cannot decide, the
 *     pool is held ("retry", an ALERT log line, `resolveHold` in the store) and checked again every
 *     RESOLVE_RECHECK_SECS. There is no path that resolves NO after a failed read.
 */
export async function resolveIfDue(m: StoredMarket, nowSecs: number): Promise<ResolveOutcome> {
  if (m.resolved) return "already";
  if (refuseForeign(m, "resolution")) return "not-yet";
  if (nowSecs < m.endTs + TOUCH_RESOLVE_GRACE_SECS) return "not-yet";
  if (!m.touch && nowSecs < m.endTs + RESOLVE_GRACE_SECS) return "not-yet";
  if (!m.touch && m.resolveHold && nowSecs - m.resolveHold.lastCheck < RESOLVE_RECHECK_SECS) return "retry";
  const { client } = chain();
  const pda = new PublicKey(m.pda);

  // Someone (a previous run) may already have resolved it.
  const onChain = await withRpc(({ client: c }) => c.fetchMarket(pda));
  if (!onChain) return "retry";
  if (onChain.resolved) {
    adoptChainSide(m, onChain.winningSide === 1 ? "yes" : "no", nowSecs);
    return "already";
  }

  let via = "the keeper's touch receipt";
  if (!m.touch) {
    const ev = await weighEvidence(m, nowSecs);
    if (ev.side === null) {
      holdResolution(m, ev.reason, nowSecs);
      return "retry";
    }
    if (ev.side === "yes") {
      m.touch = ev.proof;
      via = ev.via;
    } else {
      m.coverage = ev.coverage;
      via = ev.via ?? `${ev.coverage.minutes} of ${ev.coverage.minutes} minutes of mark candles, none through K`;
    }
    // Fold the whole in-window minutes into the min/max path the policy page shows.
    if (ev.candles) applyCandles(m, ev.candles, nowSecs);
    markDirty();
  }
  // The evidence goes to disk BEFORE the resolve goes out (I9). A keeper that dies after the program takes
  // the resolve adopts the chain's side on restart; it keeps a NO's coverage, and a candle-found touch that
  // the next tick publishes as a memo, only if they were written first.
  flushStore();

  const side = m.touch ? "yes" : "no";
  m.resolveAttempts = (m.resolveAttempts ?? 0) + 1;
  try {
    const sig = await client.send.resolveMarket(pda, side);
    m.resolved = { side, sig, ts: Math.floor(Date.now() / 1000) };
    delete m.resolveHold;
    markDirty();
    console.log(`[keeper] resolved ${m.name} → ${side.toUpperCase()} from ${via} (${sig})`);
    return "resolved";
  } catch (e) {
    const mapped = mapAnchorError(e);
    if (mapped?.name === "MarketAlreadyResolved") {
      const again = await withRpc(({ client: c }) => c.fetchMarket(pda)).catch(() => null);
      adoptChainSide(m, again ? (again.winningSide === 1 ? "yes" : "no") : side, nowSecs);
      return "already";
    }
    console.error(
      `[keeper] resolve ${m.name} failed (attempt ${m.resolveAttempts}):`,
      mapped?.name ?? (e as Error).message,
    );
    return "retry";
  }
}

/** Parsed transactions read per attempt: the resolve is among the newest few on the market account. */
const RESOLVE_SIG_SCAN = 8;

/**
 * Find the transaction that resolved this pool in the market account's own
 * history: a successful, keeper-signed pm-AMM `ResolveMarket` at or after endTs.
 */
export async function recoverResolveSig(m: StoredMarket): Promise<{ sig: string; side: "yes" | "no"; ts: number | null } | null> {
  const signer = keeperPubkey();
  if (!signer) return null;
  const programId = keeperEnv().programId;
  const sigs = await withRpc(({ connection }) => connection.getSignaturesForAddress(new PublicKey(m.pda), { limit: 40 }));
  let scanned = 0;
  for (const s of sigs) {
    if (s.err) continue;
    // The program refuses to resolve before endTs, so anything older cannot be it.
    if (s.blockTime != null && s.blockTime < m.endTs) break;
    if (scanned++ >= RESOLVE_SIG_SCAN) break;
    const tx = await withRpc(({ connection }) => connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 }));
    if (!tx || tx.meta?.err) continue;
    const side = resolveFromLogs(tx.meta?.logMessages, programId);
    if (!side) continue;
    const signedByKeeper = tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.equals(signer));
    if (!signedByKeeper) continue;
    return { sig: s.signature, side, ts: s.blockTime ?? tx.blockTime ?? null };
  }
  return null;
}

/**
 * A pool recorded as resolved without a signature (the send landed but its
 * confirmation was lost, or another keeper process with the same key got there
 * first) gets its signature filled in from chain on a later tick, so the policy
 * page can always link the resolution. Bounded: a few attempts per pool.
 */
export async function ensureResolveSig(m: StoredMarket): Promise<string | null> {
  if (!m.resolved) return null;
  if (m.resolved.sig) return m.resolved.sig;
  if (!resolveSigDue(m, Date.now())) return null;
  m.resolveSigAttempts = (m.resolveSigAttempts ?? 0) + 1;
  m.lastResolveSigAttemptMs = Date.now();
  markDirty();
  try {
    const found = await recoverResolveSig(m);
    if (!found) return null;
    // The chain is the record: its side and time replace what was inferred locally.
    m.resolved = { side: found.side, sig: found.sig, ts: found.ts ?? m.resolved.ts };
    markDirty();
    console.log(`[keeper] recovered resolution signature for ${m.name} (${found.sig})`);
    return found.sig;
  } catch (e) {
    console.error(`[keeper] resolve signature recovery failed for ${m.name}: ${errText(e)}`);
    return null;
  }
}

/**
 * After resolution, pull the keeper's own seed back out so it can fund the next pool. Done only when
 * the chain shows the keeper holds nothing left in the pool; see ./recycle.
 */
export { recycleSeed } from "./recycle";

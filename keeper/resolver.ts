/**
 * Resolver: the automated oracle adapter pm-AMM itself does not have.
 *
 *  - On first touch, publish the proof receipt on-chain as a memo transaction
 *    (signed by the keeper, linked to the market account). Nothing is resolved
 *    yet: the program only allows resolution after endTs.
 *  - After endTs, call resolveMarket("yes" | "no") as the market authority.
 *    Idempotent: an already-resolved market is recorded, not re-sent.
 *  - Then recycle the keeper's own seed liquidity (LP residuals + winnings).
 */
import { PublicKey } from "@solana/web3.js";
import { mapAnchorError } from "@pm-amm/sdk";
import { decodeTouchMemo, encodeTouchMemo, MEMO_TAG } from "../src/lib/engine/proof";
import type { TouchProof } from "../src/lib/types";
import { chain, cuIx, keeperPubkey, memoIx, referenceIx, sleep, withRpc } from "./chain";
import { keeperEnv } from "./env";
import { resolveFromLogs, resolveSigDue } from "./resolve-log";
import { markDirty, type StoredMarket } from "./store";
import { applyCandles, fetchCandles } from "./watcher";

const RESOLVE_GRACE_SECS = 2;

const MEMO_RETRY_MS = 20_000;
const MEMO_MAX_ATTEMPTS = 8;
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

/** Publish the receipt. Best-effort: the touch is already persisted locally. */
export async function publishTouchProof(m: StoredMarket, proof: TouchProof): Promise<string | null> {
  const signer = keeperPubkey();
  if (!signer) return null;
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
  const signer = keeperPubkey();
  if (!signer) return null;
  try {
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
  } catch (e) {
    console.error(`[keeper] touch recovery failed for ${m.name}: ${errText(e)}`);
  }
  return null;
}

export type ResolveOutcome = "resolved" | "already" | "not-yet" | "retry";

export async function resolveIfDue(m: StoredMarket, nowSecs: number): Promise<ResolveOutcome> {
  if (m.resolved) return "already";
  if (nowSecs < m.endTs + RESOLVE_GRACE_SECS) return "not-yet";
  const { client } = chain();
  const pda = new PublicKey(m.pda);

  // Someone (a previous run) may already have resolved it.
  const onChain = await withRpc(({ client: c }) => c.fetchMarket(pda));
  if (!onChain) return "retry";
  if (onChain.resolved) {
    m.resolved = { side: onChain.winningSide === 1 ? "yes" : "no", sig: null, ts: nowSecs };
    markDirty();
    return "already";
  }

  // Never resolve NO on incomplete evidence: recover a published receipt, then
  // re-read the whole window from Phoenix mark candles.
  if (!m.touch) {
    const recovered = await recoverTouchFromChain(m);
    if (recovered) {
      m.touch = recovered;
      markDirty();
    }
  }
  if (!m.touch) {
    try {
      const minutes = Math.ceil((m.endTs - m.createdAt) / 60) + 3;
      applyCandles(m, await fetchCandles(m.symbol, minutes), nowSecs);
    } catch (e) {
      // Without candles we still have the live path the watcher recorded.
      console.error(`[keeper] candle check failed for ${m.name}:`, (e as Error).message);
    }
  }

  const side = m.touch ? "yes" : "no";
  m.resolveAttempts = (m.resolveAttempts ?? 0) + 1;
  try {
    const sig = await client.send.resolveMarket(pda, side);
    m.resolved = { side, sig, ts: Math.floor(Date.now() / 1000) };
    markDirty();
    console.log(`[keeper] resolved ${m.name} → ${side.toUpperCase()} (${sig})`);
    return "resolved";
  } catch (e) {
    const mapped = mapAnchorError(e);
    if (mapped?.name === "MarketAlreadyResolved") {
      const again = await withRpc(({ client: c }) => c.fetchMarket(pda)).catch(() => null);
      m.resolved = {
        side: again ? (again.winningSide === 1 ? "yes" : "no") : side,
        sig: null,
        ts: nowSecs,
      };
      markDirty();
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

/** After resolution, pull the keeper's own seed back out so it can fund the next pool. */
export async function recycleSeed(m: StoredMarket): Promise<void> {
  if (!m.resolved || m.residualsClaimed) return;
  const { client } = chain();
  const pda = new PublicKey(m.pda);
  let ok = true;
  for (const step of ["claimLpResiduals", "claimWinnings"] as const) {
    try {
      await client.send[step](pda);
      await sleep(250);
    } catch (e) {
      const name = mapAnchorError(e)?.name ?? (e as Error).message;
      // Nothing to claim is a normal outcome (e.g. the keeper holds no winning tokens).
      if (/rate|429|blockhash|timed out|fetch failed/i.test(String(name))) ok = false;
    }
  }
  if (ok) {
    m.residualsClaimed = true;
    markDirty();
  }
}

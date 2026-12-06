/**
 * Seed recycling: after a pool resolves, the keeper takes its own liquidity back out so it can fund
 * the next pool (REAL_MONEY_TEST_PLAN.md §1.9, invariant I10).
 *
 * A pool is recorded `residualsClaimed` only when the chain shows the keeper has nothing left in it:
 * no LP value (no shares, or nothing they can still release) and no YES or NO tokens. A claim that
 * fails for any reason other than "nothing to claim" (6011 NoResidualsToClaim) is retried later with
 * a growing pause, never recorded as done; AccountNotInitialized cannot recur because every claim
 * creates the keeper's token accounts idempotently first (./recycle-chain).
 *
 *   1. LP: the pool still holds reserves → withdraw every keeper share (releases the reserves and the
 *      pending residuals). Otherwise claim the pending residuals. Each is simulated first, so "nothing
 *      to claim" costs no fee.
 *   2. Tokens: any YES or NO the keeper holds → claimWinnings (burns both, pays the winning side).
 *      Never ahead of a buyer (./claim-guard): first the keeper burns its winning tokens that the vault
 *      cannot back once every other holder is paid. If the vault or the supply cannot be read, nothing
 *      is claimed this time.
 *   3. Verify on chain, then record.
 *
 * A pool whose keeper liquidity was already pulled (pull-on-touch, halt zone, kill switch) has no
 * shares left: step 1 is skipped and the pool is done once its leftover tokens are claimed.
 *
 * The daily sweeper: resolved pools older than 24 h whose vault still holds USDC are looked at again,
 * once a day each, one per tick, and anything the keeper still holds there is recycled.
 */
import { unbackedWinnings } from "./claim-guard";
import { flushStore, markDirty, type StoredMarket } from "./store";
import { liveRecycleChain, type ClaimResult, type RecycleChain } from "./recycle-chain";
import { refuseForeign } from "./scope";

export interface RecycleBook {
  attempts: number;
  lastAttemptMs: number;
  lastError?: string;
  /** When the daily sweeper last looked at this pool (ms). */
  sweptMs?: number;
}

export type RecycleOutcome = "done" | "retry" | "skip";

/** 6011 NoResidualsToClaim. */
export const NO_RESIDUALS = 6011;

/** Only "nothing to claim" counts as done; every other failure is retried. */
export function nothingToClaim(r: ClaimResult): boolean {
  if (r.ok) return false;
  return r.code === NO_RESIDUALS || /NoResidualsToClaim|nothing to claim|no residuals to claim/i.test(r.message);
}

const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;
export const DAY_MS = 86_400_000;
/** The sweeper looks at one old pool at most this often. */
export const SWEEP_EVERY_MS = 10_000;

/** Pause before the next attempt after `attempts` failures: 1, 2, 4 … minutes, at most 30. */
export const retryPauseMs = (attempts: number): number =>
  attempts <= 0 ? 0 : Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(20, attempts - 1));

/**
 * The next pool to recycle: resolved in the last 24 h, not recycled, and not waiting out a pause. Pools
 * not tried yet come before retries (oldest attempt first), and of those the latest to resolve comes
 * first: the pool that just resolved is recycled on the next tick, and a backlog (after an outage, or
 * resolutions adopted from chain, one per tick) is worked through behind it instead of ahead of it.
 */
export function pickRecycle(markets: readonly StoredMarket[], nowMs: number): StoredMarket | null {
  const nowSecs = Math.floor(nowMs / 1000);
  const due = markets.filter((m) => {
    if (!m.resolved || m.residualsClaimed || nowSecs - m.endTs >= 86_400) return false;
    const r = m.recycle;
    return !r || nowMs - r.lastAttemptMs >= retryPauseMs(r.attempts);
  });
  due.sort((a, b) => (a.recycle?.lastAttemptMs ?? 0) - (b.recycle?.lastAttemptMs ?? 0) || b.endTs - a.endTs);
  return due[0] ?? null;
}

/** The next pool for the daily sweeper: resolved more than 24 h ago and not looked at in the last 24 h. */
export function pickSweep(markets: readonly StoredMarket[], nowMs: number): StoredMarket | null {
  const nowSecs = Math.floor(nowMs / 1000);
  const due = markets.filter((m) => m.resolved && nowSecs - m.endTs >= 86_400 && nowMs - (m.recycle?.sweptMs ?? 0) >= DAY_MS);
  due.sort((a, b) => (a.recycle?.sweptMs ?? 0) - (b.recycle?.sweptMs ?? 0) || a.endTs - b.endTs);
  return due[0] ?? null;
}

const book = (m: StoredMarket): RecycleBook => (m.recycle ??= { attempts: 0, lastAttemptMs: 0 });

function failed(m: StoredMarket, why: string): RecycleOutcome {
  const b = book(m);
  b.lastError = why.slice(0, 200);
  markDirty();
  console.error(`[keeper] recycle ${m.name}: ${b.lastError} (attempt ${b.attempts}; will retry)`);
  return "retry";
}

/** Simulate, then send. True when done or there was nothing to do; a string says why not. */
async function claimStep(sim: () => Promise<ClaimResult>, send: () => Promise<ClaimResult>): Promise<true | string> {
  const s = await sim();
  if (!s.ok) return nothingToClaim(s) ? true : s.message || `error ${s.code}`;
  const r = await send();
  if (r.ok || nothingToClaim(r)) return true;
  return r.message || `error ${r.code}`;
}

/** True when the chain shows the keeper holds nothing in the pool any more (I10). */
async function keeperIsOut(pda: string, io: RecycleChain): Promise<true | string> {
  const t = await io.tokens(pda);
  if (t.yes > 0n || t.no > 0n) return "keeper still holds pool tokens";
  const lp = await io.lp(pda);
  if (!lp || (lp.shares === 0n && lp.excessYes === 0n && lp.excessNo === 0n)) return true;
  const pool = await io.pool(pda);
  if (lp.shares > 0n && pool && (pool.reserveYes > 0n || pool.reserveNo > 0n)) return "keeper shares still have reserves to release";
  const pending = await io.claimResiduals(pda, true);
  return nothingToClaim(pending) ? true : pending.ok ? "keeper still has residuals to claim" : pending.message;
}

/**
 * Recycle one resolved pool. "done" only when the chain shows the keeper holds nothing in it; "retry"
 * after any failure (the pool keeps its place and is tried again after a pause); "skip" when there is
 * nothing to do (not resolved, or already recycled).
 */
export async function recycleSeed(
  m: StoredMarket,
  io: RecycleChain = liveRecycleChain(),
  opts: { nowMs?: number } = {},
): Promise<RecycleOutcome> {
  if (!m.resolved || m.residualsClaimed) return "skip";
  if (refuseForeign(m, "seed recycle")) return "skip";
  const b = book(m);
  b.attempts += 1;
  b.lastAttemptMs = opts.nowMs ?? Date.now();
  markDirty();
  try {
    // 1. the keeper's liquidity
    const lp = await io.lp(m.pda);
    if (lp && lp.shares > 0n) {
      const pool = await io.pool(m.pda);
      if (!pool) return failed(m, "pool account unreadable");
      if (pool.reserveYes > 0n || pool.reserveNo > 0n) {
        const w = await claimStep(() => io.withdrawAll(m.pda, lp, true), () => io.withdrawAll(m.pda, lp, false));
        if (w !== true) {
          // A program that refuses a withdraw here still pays the residuals out.
          const r = await claimStep(() => io.claimResiduals(m.pda, true), () => io.claimResiduals(m.pda, false));
          if (r !== true) return failed(m, `withdraw: ${w}; residuals: ${r}`);
        }
      } else {
        const r = await claimStep(() => io.claimResiduals(m.pda, true), () => io.claimResiduals(m.pda, false));
        if (r !== true) return failed(m, `residuals: ${r}`);
      }
    } else if (lp && (lp.excessYes > 0n || lp.excessNo > 0n)) {
      const r = await claimStep(() => io.claimResiduals(m.pda, true), () => io.claimResiduals(m.pda, false));
      if (r !== true) return failed(m, `residuals: ${r}`);
    }

    // 2. the keeper's tokens (from the LP step, or left over after a pull)
    const t = await io.tokens(m.pda);
    if (t.yes > 0n || t.no > 0n) {
      // Never ahead of a buyer (./claim-guard): burn what the vault cannot back once every other holder
      // of the winning side is paid, then claim. A burn that landed is not repeated: the supply drops.
      const side = m.resolved.side;
      const held = side === "yes" ? t.yes : t.no;
      if (held > 0n) {
        let excess: bigint;
        try {
          excess = unbackedWinnings({ vaultRaw: await io.vault(m.pda), supplyRaw: await io.winningSupply(m.pda, side), keeperRaw: held });
        } catch (e) {
          return failed(m, `winnings not claimed, the vault could not be checked: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (excess > 0n) {
          const burnt = await io.burn(m.pda, side, excess);
          if (!burnt.ok) return failed(m, `burn of ${excess} unbacked ${side.toUpperCase()}: ${burnt.message}`);
          console.log(`[keeper] ${m.name}: burned ${excess} raw unbacked ${side.toUpperCase()} before claiming (${burnt.sig ?? "no signature"})`);
        }
      }
      const c = await claimStep(() => io.claimWinnings(m.pda, true), () => io.claimWinnings(m.pda, false));
      if (c !== true) return failed(m, `winnings: ${c}`);
    }

    // 3. verify (I10) before recording anything
    const out = await keeperIsOut(m.pda, io);
    if (out !== true) return failed(m, out);
  } catch (e) {
    return failed(m, `unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }
  m.residualsClaimed = true;
  b.lastError = undefined;
  markDirty();
  flushStore(true);
  return "done";
}

/**
 * The daily sweeper, for one pool. A vault at zero means nobody (the keeper included) can be owed
 * anything there. Otherwise a pool recorded as recycled is checked against the chain (an older keeper
 * recorded pools as recycled after failed claims, §1.9): if the keeper still holds something there the
 * record is corrected and the pool recycled; a pool not recycled yet is recycled. Looked at again in
 * 24 h, or in about an hour after an unavailable read or a failed claim.
 */
export async function sweepOne(m: StoredMarket, io: RecycleChain = liveRecycleChain(), nowMs = Date.now()): Promise<RecycleOutcome> {
  if (refuseForeign(m, "sweep")) return "skip";
  const b = book(m);
  let outcome: RecycleOutcome;
  try {
    const vault = await io.vault(m.pda);
    if (vault === 0n) {
      if (!m.residualsClaimed) m.residualsClaimed = true;
      outcome = "done";
    } else if (m.residualsClaimed) {
      const out = await keeperIsOut(m.pda, io);
      if (out === true) {
        outcome = "done";
      } else {
        console.error(`[keeper] sweep: ${m.name} was recorded as recycled but ${out}; recycling it`);
        m.residualsClaimed = false;
        outcome = await recycleSeed(m, io, { nowMs });
      }
    } else {
      outcome = await recycleSeed(m, io, { nowMs });
    }
  } catch (e) {
    outcome = failed(m, `sweep unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }
  b.sweptMs = outcome === "retry" ? nowMs - DAY_MS + 60 * 60_000 : nowMs;
  markDirty();
  return outcome;
}

let lastSweepMs = 0;

/**
 * One keeper-tick step: recycle the next due pool, and (at most every SWEEP_EVERY_MS) sweep one old
 * pool. Errors never leave this function; they are recorded on the pool.
 */
export async function recycleTick(markets: readonly StoredMarket[], nowMs = Date.now(), io: RecycleChain = liveRecycleChain()): Promise<void> {
  const next = pickRecycle(markets, nowMs);
  if (next) await recycleSeed(next, io, { nowMs });
  if (nowMs - lastSweepMs < SWEEP_EVERY_MS) return;
  const old = pickSweep(markets, nowMs);
  if (!old) return;
  lastSweepMs = nowMs;
  await sweepOne(old, io, nowMs);
}

/** Tests: forget the sweeper's pacing. */
export function resetSweepPacing(): void {
  lastSweepMs = 0;
}

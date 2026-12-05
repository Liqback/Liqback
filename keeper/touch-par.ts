/**
 * Pull-to-par executor (F2 Cash-Out Now, part c). Reads a touched pool from chain, asks the pure
 * planner (src/lib/engine/touch-par.ts) what to do, and sends at most one YES buy per pool.
 *
 * Idempotency: the decision to trade is recorded on the market (`par`, keyed `marketPda:endTs`) and
 * flushed to disk BEFORE the swap is sent, so a restart mid-send can never send a second one. A swap
 * the program rejected (it never landed) may be retried up to TOUCH_PAR_MAX_ATTEMPTS in total; a
 * lost confirmation is never retried, because the swap may have landed (see ./touch-par-state).
 *
 * Status: NOT in the keeper loop. Probe V7 decides that (CASHOUT.TOUCH_PAR_ENABLED), and run 1
 * failed: under the spec caps a holder's sale after the par buy took 65% of the payout, not 90%.
 * The probe (scripts/probe-v7.ts) still calls this directly, on its own pool, with a throwaway
 * store and `enabled: true`, so the experiment can be repeated if the caps change.
 */
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { mapAnchorError } from "@pm-amm/sdk";
import { landingNow } from "../src/lib/engine/quote";
import { parKey, planTouchPar, type ParPlan, type ParSkipReason } from "../src/lib/engine/touch-par";
import { chain, keeperBalances, keeperPubkey, withRpc } from "./chain";
import { keeperEnv } from "./env";
import { flushStore, markDirty, type StoredMarket } from "./store";
import { parDoneKeys, parPrecheck, type ParMarket, type ParOptions, type ParRecord } from "./touch-par-state";

export interface PoolReads {
  outsideYesRaw: number;
  vaultRaw: number;
  keeperUsdcRaw: number;
  otherLpShares: number;
}

/** The chain facts the planner needs, read in one go. */
export async function readPool(pda: PublicKey, yesMint: PublicKey, vault: PublicKey, totalLpShares: { toString(): string }): Promise<PoolReads> {
  const keeper = keeperPubkey();
  if (!keeper) throw new Error("keeper wallet is not configured");
  return withRpc(async ({ connection, client }) => {
    const keeperYesAta = getAssociatedTokenAddressSync(yesMint, keeper);
    const [supply, keeperYes, vaultBal, lp, balances] = await Promise.all([
      connection.getTokenSupply(yesMint),
      connection
        .getTokenAccountBalance(keeperYesAta)
        .then((b) => Number(b.value.amount))
        .catch(() => 0),
      connection.getTokenAccountBalance(vault),
      client.fetchLpPosition(pda, keeper),
      keeperBalances(),
    ]);
    const keeperShares = BigInt(lp?.shares?.toString() ?? "0");
    const other = BigInt(totalLpShares.toString()) - keeperShares;
    return {
      outsideYesRaw: Math.max(0, Number(supply.value.amount) - keeperYes),
      vaultRaw: Number(vaultBal.value.amount),
      keeperUsdcRaw: Math.floor(balances.usdc * 1_000_000),
      otherLpShares: other > BigInt(0) ? Number(other) : 0,
    };
  });
}

export type ParOutcome =
  | { kind: "skip"; reason: ParSkipReason; plan?: ParPlan }
  | { kind: "sent"; record: ParRecord; plan: Extract<ParPlan, { kind: "trade" }> }
  | { kind: "failed"; record: ParRecord; plan: Extract<ParPlan, { kind: "trade" }> };

/** One pull-to-par step for one touched pool. Never throws for a skip; returns what it did. */
export async function pullToPar(m: StoredMarket, opts: ParOptions = {}): Promise<ParOutcome> {
  const pre = parPrecheck(m, opts);
  if (pre) return { kind: "skip", reason: pre };
  const pm = m as ParMarket;
  const key = parKey(m.pda, m.endTs);

  const { client } = chain();
  const pda = new PublicKey(m.pda);
  const account = await withRpc(({ client: c }) => c.fetchMarket(pda));
  if (!account) return { kind: "skip", reason: "resolved" };
  const reads = await readPool(pda, account.yesMint, account.vault, account.totalLpShares);
  const plan = planTouchPar({
    market: account,
    pda: m.pda,
    endTs: m.endTs,
    demo: m.demo,
    touch: m.touch,
    now: landingNow(),
    ...reads,
    keeperFloorRaw: Math.floor(keeperEnv().seedUsdc * 1_000_000),
    doneKeys: parDoneKeys(),
    acceptSimulatedTouch: opts.acceptSimulatedTouch,
    enabled: true, // parPrecheck already applied the switch
  });
  if (plan.kind === "skip") {
    pm.parCheck = { key, reason: plan.reason, atMs: Date.now() };
    markDirty();
    return { kind: "skip", reason: plan.reason, plan };
  }

  // Record the decision before sending: a crash mid-send must not lead to a second swap.
  const record: ParRecord = {
    key,
    state: "sent",
    attempts: (pm.par?.key === key ? pm.par.attempts : 0) + 1,
    ts: Math.floor(Date.now() / 1000),
    usdcInRaw: plan.usdcInRaw,
    minOutRaw: plan.minOutRaw,
    priceBefore: plan.priceBefore,
    priceAfter: plan.priceAfter,
    capBinding: plan.capBinding,
  };
  pm.par = record;
  delete pm.parCheck;
  markDirty();
  flushStore(true);
  try {
    record.sig = await client.send.swap(pda, "usdcToYes", plan.usdcInRaw, plan.minOutRaw);
    markDirty();
    flushStore(true);
    console.log(`[keeper] pull-to-par ${m.name}: ${(plan.usdcInRaw / 1e6).toFixed(2)} mUSDC, price ${(plan.priceBefore * 100).toFixed(1)}% → ~${(plan.priceAfter * 100).toFixed(1)}% (${record.sig})`);
    return { kind: "sent", record, plan };
  } catch (e) {
    const mapped = mapAnchorError(e);
    // A program error means the transaction was simulated and refused: it did not land.
    if (mapped) record.state = "failed";
    record.error = mapped?.name ?? (e instanceof Error ? e.message : String(e)).slice(0, 160);
    markDirty();
    flushStore(true);
    console.error(`[keeper] pull-to-par ${m.name} did not confirm: ${record.error}`);
    return { kind: "failed", record, plan };
  }
}

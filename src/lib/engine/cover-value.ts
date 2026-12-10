/**
 * F2 Cash-Out Now, parts (a) and (b): what the pool would pay for a policy's YES right now, and
 * whether the sell-back button is open. Pure (no RPC, no React); src/components/CashOutPanel.tsx
 * renders it from the pool account it already reads.
 */
import type { MarketAccount } from "@pm-amm/sdk";
import { CASHOUT, CASHOUT_COPY } from "@/config/cashout";
import { LP_LEVERS } from "@/config/lp-levers";
import { holdLine } from "./exit-fee";
import { marketState, minOutput, quoteSwap } from "@/lib/pmamm-kit/pm-amm-helpers";
import type { PolicyStatus } from "@/lib/types";

/** Sell-back closes this many seconds before endTs (same cut-off as the policy page's early exit). */
export const SELL_MIN_SECS_LEFT = 20;

export interface CoverValue {
  /** quoteSwap(yesToUsdc).out: USDC (raw) the pool would pay for the YES right now, 2% fee already off. */
  valueRaw: number;
  /** The 2% fee inside that quote (raw). */
  feeRaw: number;
  /** The floor the sell-back sends (quote less CASHOUT.SELL_SLIPPAGE_BPS), the same as the exit path. */
  minOutRaw: number;
  /** The pool's price for YES: the market-implied chance of a touch before expiry (0..1). */
  touchChance: number;
}

/**
 * The meter's number. Null when there is nothing honest to show: no pool read, no YES, or a pool
 * that has expired or resolved (then the claim, not the pool, is what pays).
 */
export function coverValue(m: MarketAccount | null | undefined, yesRaw: number, now: number): CoverValue | null {
  if (!m || m.resolved || !(yesRaw > 0)) return null;
  if (now >= m.endTs.toNumber()) return null;
  const q = quoteSwap(m, "yesToUsdc", yesRaw, now);
  const touchChance = marketState(m, now).price;
  if (!Number.isFinite(q.out) || !Number.isFinite(touchChance) || q.out < 0) return null;
  return { valueRaw: q.out, feeRaw: q.fee, minOutRaw: minOutput(q, CASHOUT.SELL_SLIPPAGE_BPS), touchChance };
}

export type Regime = "NORMAL" | "ELEVATED" | "CRISIS";

/** Risk signals as the keeper publishes them. Absent or malformed reads as "nothing to say". */
export interface RiskSignals {
  regime: Regime | null;
  salesHalted: boolean;
  haltReason: string | null;
}

const REGIMES: readonly Regime[] = ["NORMAL", "ELEVATED", "CRISIS"];

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

/**
 * Reads the keeper state's risk signals. pull-halt (keeper/halt.ts) publishes a crisis pause per asset
 * (`risk[symbol].crisis`, with the 5-minute move that set it off): pass the asset to read it. A
 * keeper-wide `regime` / `haltReason` / `salesHalted` (P0-3) are read too when present. Absent or
 * malformed fields return the safe default: no regime, not halted.
 */
export function readRiskSignals(x: unknown, symbol?: string): RiskSignals {
  const o = record(x) ?? {};
  const regime = REGIMES.includes(o.regime as Regime) ? (o.regime as Regime) : null;
  let haltReason = typeof o.haltReason === "string" && o.haltReason.trim() ? o.haltReason.trim() : null;
  const crisis = symbol ? record(record(record(o.risk)?.[symbol])?.crisis) : null;
  if (!haltReason && crisis) {
    const move = crisis.movePct;
    const mins = typeof crisis.windowMins === "number" && Number.isFinite(crisis.windowMins) ? crisis.windowMins : 5;
    haltReason = typeof move === "number" && Number.isFinite(move) ? `${symbol} moved ${move.toFixed(1)}% within ${mins} minutes` : `${symbol} is in a crisis pause`;
  }
  return { regime, salesHalted: o.salesHalted === true || haltReason !== null, haltReason };
}

/** Why this pool will not buy cover back right now (it has stopped trading). */
export type PoolClosed = "touched" | "pulled" | "halted";

export interface PoolTrading {
  closed: PoolClosed | null;
}

/**
 * Per-pool trading state, read off the keeper's market. pull-halt (REAL_MONEY_TEST_PLAN §1.1-1.2,
 * keeper/pull.ts) withdraws all the keeper's liquidity from a pool on a touch, in the halt zone near
 * the strike, in a crisis or on the kill switch, and marks the market with `pull`. After that a sale
 * to the pool fails with InsufficientLiquidity (6004), so sell-back is not offered. While the pull
 * after a touch is still landing `/state` withholds the touch and shows a pending pull, which reads
 * as paused until the touch is published.
 */
export function readPoolTrading(m: unknown): PoolTrading {
  const o = record(m) ?? {};
  if (o.touch != null) return { closed: "touched" };
  const pull = record(o.pull);
  if (pull) return { closed: pull.reason === "halt-zone" ? "halted" : "pulled" };
  return { closed: null };
}

export type SellGate = { ok: true } | { ok: false; code: "window" | "wallet" | "late" | "hold" | PoolClosed; reason: string };

/**
 * Whether the policy's holder may sell its cover back now: an armed (ACTIVE) policy on a pool that is
 * still trading. A touched, pulled or halted pool does not buy cover back: it pays at expiry instead.
 * The keeper-wide signals (`risk`: a sales halt for new cover, any regime, CRISIS included) do not
 * close it on their own: selling back only shrinks what the pool owes. They are accepted and ignored.
 */
export function sellBackGate(p: {
  status: PolicyStatus;
  ownsWallet: boolean;
  secondsLeft: number;
  risk?: RiskSignals | null;
  pool?: PoolTrading | null;
  /** Seconds since the cover was bought: LP lever 4's minimum hold reads it, only while the lever is on. */
  heldSecs?: number | null;
}): SellGate {
  if (p.status === "triggered") return { ok: false, code: "touched", reason: CASHOUT_COPY.claimLine };
  if (p.status !== "active") return { ok: false, code: "window", reason: "The cover window has closed." };
  const closed = p.pool?.closed ?? null;
  if (closed === "touched") return { ok: false, code: "touched", reason: CASHOUT_COPY.claimLine };
  if (closed) return { ok: false, code: closed, reason: CASHOUT_COPY.pausedLine };
  if (!p.ownsWallet) return { ok: false, code: "wallet", reason: "Only the wallet that bought this cover can sell it back." };
  if (p.secondsLeft <= SELL_MIN_SECS_LEFT) return { ok: false, code: "late", reason: "Too close to expiry to sell back." };
  // LP lever 4 (EXIT_FEE, off): no sale back in the first MIN_HOLD_SECS after the purchase.
  if (LP_LEVERS.EXIT_FEE.ENABLED && p.heldSecs != null && Number.isFinite(p.heldSecs) && p.heldSecs < LP_LEVERS.EXIT_FEE.MIN_HOLD_SECS) {
    return { ok: false, code: "hold", reason: holdLine(LP_LEVERS.EXIT_FEE.MIN_HOLD_SECS - p.heldSecs) };
  }
  return { ok: true };
}

/**
 * The words for a sell-back the program refused. InsufficientLiquidity (6004) on a sale means the pool
 * was pulled between the quote and the send: say so plainly. Anything else keeps the app's usual copy.
 */
export function sellBackErrorCopy(anchorErrorName: string | null | undefined): string | null {
  return anchorErrorName && /^insufficientliquidity$/i.test(anchorErrorName) ? CASHOUT_COPY.pulledError : null;
}

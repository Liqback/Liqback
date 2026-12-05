/**
 * Pull-to-par planner (F2 Cash-Out Now, part c). Pure: no chain, no clock of its own.
 *
 * After a real first touch the pool resolves YES at expiry, so a YES token is worth $1. The pool's
 * own price only moves when someone trades, so a touched pool can still quote YES at, say, 30%: a
 * holder selling back gets 30 cents, and anyone could buy a sure dollar for 30 cents. The keeper
 * fixes both with one buy of YES that lifts the pool price to TOUCH_PAR_BPS. Holders can then sell
 * back near par within seconds instead of waiting for expiry (a 2% fee and some slippage apply).
 *
 * Bounds on that buy, all enforced here:
 *  - never on a ":D" demo pool, never on a simulated touch (unless a probe says so explicitly),
 *  - once per pool, keyed `marketPda:endTs`,
 *  - spend ≤ TOUCH_PAR_BUDGET_FRAC × the YES held outside the pool (the pool's own obligation),
 *  - spend ≤ the pool's vault headroom (vault − outside YES: what its underwriters still have in it),
 *  - the keeper keeps at least `keeperFloorRaw` mUSDC afterwards, else no trade,
 *  - no trade when other underwriters share the pool (the buy would move their value to the keeper).
 *
 * The price after a buy is the program's own curve (the same math as `quoteSwap`), found with the
 * same 15-step bisection the premium solver uses.
 */
import type { MarketAccount } from "@pm-amm/sdk";
import { capitalPhi, phi } from "@pm-amm/sdk/math";
import { CASHOUT } from "../../config/cashout";
import { marketState, minOutput, quoteSwap } from "../pmamm-kit/pm-amm-helpers";
import { SEARCH_STEPS } from "./quote";

/** Swap fee on the USDC leg, the program's SWAP_FEE_BPS. */
const FEE_BPS = 200;

const base = (u: number) => u * capitalPhi(u) + phi(u);

/** Solve base(u) = t by bisection (base is increasing), as the kit's curve does. */
function solveBase(t: number): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (base(mid) < t) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Pool YES price right after `client.send.swap(market, "usdcToYes", amountInRaw, …)` lands at `now`.
 * The buy mints `dIn` YES+NO pairs (after the 2% fee); the NO joins the pool, so y' = y + dIn and the
 * new price is Φ(u') with base(u') = y' / L.
 */
export function priceAfterYesBuy(m: MarketAccount, amountInRaw: number, now: number): number {
  const s = marketState(m, now);
  if (s.resolved || s.expired || !(s.lEff > 0)) return s.price;
  const feeIn = Math.floor((amountInRaw * FEE_BPS) / 10_000);
  const dIn = Math.max(0, amountInRaw - feeIn);
  if (dIn === 0) return s.price;
  return capitalPhi(solveBase((s.y + dIn) / s.lEff));
}

export type ParSkipReason =
  | "disabled"
  | "demo-pool"
  | "not-touched"
  | "simulated-touch"
  | "resolved"
  | "too-late"
  | "already-done"
  | "no-holders"
  | "shared-pool"
  | "no-headroom"
  | "near-par"
  | "keeper-floor";

export interface ParPlanInput {
  market: MarketAccount;
  pda: string;
  endTs: number;
  demo: boolean;
  touch: { simulated: boolean } | null;
  /** Time the swap is expected to land (unix s). */
  now: number;
  /** YES minted and held outside the pool, excluding the keeper's own (raw 6dp). */
  outsideYesRaw: number;
  /** USDC in the pool's vault (raw 6dp). */
  vaultRaw: number;
  /** Keeper's free mUSDC (raw 6dp). */
  keeperUsdcRaw: number;
  /** mUSDC the keeper must keep after the trade (raw 6dp). */
  keeperFloorRaw: number;
  /** LP shares in the pool that are not the keeper's (raw Q64.64 bits are fine: only > 0 matters). */
  otherLpShares: number;
  /** `marketPda:endTs` keys already traded (or attempted) on. */
  doneKeys: ReadonlySet<string>;
  /** Probe V7 only: accept a forced (simulated) touch. Never set by the keeper loop. */
  acceptSimulatedTouch?: boolean;
  /** Feature switch (CASHOUT.TOUCH_PAR_ENABLED unless a test overrides it). */
  enabled?: boolean;
}

export type ParPlan =
  | { kind: "skip"; key: string; reason: ParSkipReason; priceBefore?: number }
  | {
      kind: "trade";
      key: string;
      /** mUSDC the keeper sends (raw 6dp). */
      usdcInRaw: number;
      /** YES the quote says it receives, and the 1% slippage floor passed to the swap. */
      expectedOutRaw: number;
      minOutRaw: number;
      priceBefore: number;
      priceAfter: number;
      /** The largest spend the bounds allow (raw 6dp), and whether it stopped short of the target. */
      capRaw: number;
      capBinding: boolean;
      targetPrice: number;
    };

export const parKey = (pda: string, endTs: number): string => `${pda}:${endTs}`;

/** What the keeper should do about a touched pool right now. */
export function planTouchPar(input: ParPlanInput): ParPlan {
  const key = parKey(input.pda, input.endTs);
  const skip = (reason: ParSkipReason, priceBefore?: number): ParPlan => ({ kind: "skip", key, reason, priceBefore });
  if (!(input.enabled ?? CASHOUT.TOUCH_PAR_ENABLED)) return skip("disabled");
  if (input.demo) return skip("demo-pool");
  if (!input.touch) return skip("not-touched");
  if (input.touch.simulated && !input.acceptSimulatedTouch) return skip("simulated-touch");
  if (input.doneKeys.has(key)) return skip("already-done");

  const s = marketState(input.market, input.now);
  if (s.resolved || s.winner) return skip("resolved");
  if (s.secondsLeft < CASHOUT.TOUCH_PAR_MIN_SECS_LEFT) return skip("too-late");
  if (!(input.outsideYesRaw > 0)) return skip("no-holders", s.price);
  if (input.otherLpShares > 0) return skip("shared-pool", s.price);

  const target = CASHOUT.TOUCH_PAR_BPS / 10_000;
  if (s.price >= target - CASHOUT.TOUCH_PAR_MIN_MOVE_BPS / 10_000) return skip("near-par", s.price);

  const budgetRaw = Math.floor(CASHOUT.TOUCH_PAR_BUDGET_FRAC * input.outsideYesRaw);
  const headroomRaw = Math.max(0, Math.floor(input.vaultRaw - input.outsideYesRaw));
  const capRaw = Math.min(budgetRaw, headroomRaw);
  if (capRaw < 1_000_000) return skip("no-headroom", s.price);

  // Smallest spend that reaches the target, within the cap: a doubling scan, then SEARCH_STEPS bisections.
  const reaches = (usdcIn: number) => priceAfterYesBuy(input.market, usdcIn, input.now) >= target;
  let usdcIn = capRaw;
  const capBinding = !reaches(capRaw);
  if (!capBinding) {
    let lo = 0;
    let hi = Math.max(1, Math.ceil(capRaw / 256));
    while (hi < capRaw && !reaches(hi)) {
      lo = hi;
      hi = Math.min(capRaw, hi * 2);
    }
    for (let i = 0; i < SEARCH_STEPS; i++) {
      const mid = Math.floor((lo + hi) / 2);
      if (mid <= lo) break;
      if (reaches(mid)) hi = mid;
      else lo = mid;
    }
    usdcIn = hi;
  }
  if (input.keeperUsdcRaw - usdcIn < input.keeperFloorRaw) return skip("keeper-floor", s.price);

  const priceAfter = priceAfterYesBuy(input.market, usdcIn, input.now);
  // A cap so tight that the trade would barely move the price is not worth a transaction.
  if (priceAfter - s.price < CASHOUT.TOUCH_PAR_MIN_MOVE_BPS / 10_000) return skip("no-headroom", s.price);
  const q = quoteSwap(input.market, "usdcToYes", usdcIn, input.now);
  return {
    kind: "trade",
    key,
    usdcInRaw: usdcIn,
    expectedOutRaw: q.out,
    minOutRaw: minOutput(q, CASHOUT.SELL_SLIPPAGE_BPS),
    priceBefore: s.price,
    priceAfter,
    capRaw,
    capBinding,
    targetPrice: target,
  };
}

/**
 * R-GUARD-2 (pull keeper liquidity on halt/touch) must never fire on a touched pool that still has
 * holders: pulling it would remove their exit. Any liquidity pull goes through this check.
 */
export function liquidityPullAllowed(p: { touched: boolean; outsideYesRaw: number }): boolean {
  return !(p.touched && p.outsideYesRaw > 0);
}

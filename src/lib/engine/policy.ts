/**
 * Policy lifecycle. A policy is the wallet's YES balance in an ABG: market;
 * status is derived from keeper state (touch / resolution) plus local receipts.
 *
 *   ACTIVE → TRIGGERED (touched, payout locked) → SETTLING (waiting for endTs)
 *          → CLAIMABLE (resolved YES) → CLAIMED
 *   ACTIVE → EXPIRED (resolved NO)
 *   any pre-expiry state → EXITED (sold YES back to the pool)
 */
import type { KeeperMarket, PolicyReceipt, PolicyStatus } from "../types";

export function policyStatus(
  receipt: Pick<PolicyReceipt, "claimSig" | "exitSig" | "endTs">,
  market: Pick<KeeperMarket, "touch" | "resolved" | "endTs"> | null | undefined,
  now: number,
): PolicyStatus {
  if (receipt.claimSig) return "claimed";
  if (receipt.exitSig) return "exited";
  const endTs = market?.endTs ?? receipt.endTs;
  if (market?.resolved) return market.resolved.side === "yes" ? "claimable" : "expired";
  if (market?.touch) return now >= endTs ? "settling" : "triggered";
  return now >= endTs ? "settling" : "active";
}

/** The words a phone keeps of the triggered status (finding 20). */
export const PAYOUT_LOCKED = "PAYOUT LOCKED";

export const STATUS_LABEL: Record<PolicyStatus, string> = {
  active: "LIQBACK ARMED",
  triggered: "LIQBACK TRIGGERED — PAYOUT LOCKED",
  settling: "SETTLING",
  claimable: "CLAIMABLE",
  claimed: "CLAIMED",
  expired: "EXPIRED — NOT TOUCHED",
  exited: "EXITED EARLY",
};

export interface PolicyBar {
  headline: string;
  sub: string;
  /** "claim" puts the claim itself in the bar; "view" takes the reader to the policy. */
  action: "claim" | "view";
}

/**
 * What the phone's fixed bar says about a policy that is still in play, or null
 * when there is nothing left to wait for or to press (claimed, expired, exited).
 * Amounts, prices and the countdown arrive already formatted.
 */
export function policyBar(
  status: PolicyStatus,
  p: {
    payout: string;
    symbol: string;
    strike: string;
    countdown: string;
    touched: boolean;
    ownsWallet: boolean;
    /** The claim was just made from the bar itself: say that it landed before stepping aside. */
    justClaimed?: boolean;
  },
): PolicyBar | null {
  switch (status) {
    case "claimed":
      return p.justClaimed ? { headline: `+${p.payout} claimed`, sub: "paid to your wallet", action: "view" } : null;
    case "active":
      return { headline: `Armed · pays ${p.payout}`, sub: `if ${p.symbol} touches ${p.strike} · ${p.countdown} left`, action: "view" };
    case "triggered":
      return { headline: `Payout locked · +${p.payout}`, sub: `claim opens in ${p.countdown}`, action: "view" };
    case "settling":
      return p.touched
        ? { headline: `Payout locked · +${p.payout}`, sub: "keeper is resolving on-chain…", action: "view" }
        : { headline: "Window closed", sub: "keeper is resolving on-chain…", action: "view" };
    case "claimable":
      return p.ownsWallet
        ? { headline: `+${p.payout} ready`, sub: "resolved YES on-chain", action: "claim" }
        : { headline: `+${p.payout} ready`, sub: "another wallet holds this cover", action: "view" };
    default:
      return null;
  }
}

/** Seconds until the keeper can resolve (endTs + 2s grace), never negative. */
export const secondsToSettlement = (endTs: number, now: number): number =>
  Math.max(0, endTs + 2 - now);

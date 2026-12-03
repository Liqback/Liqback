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

export const STATUS_LABEL: Record<PolicyStatus, string> = {
  active: "AIRBAG ARMED",
  triggered: "AIRBAG DEPLOYED — PAYOUT LOCKED",
  settling: "SETTLING",
  claimable: "CLAIMABLE",
  claimed: "CLAIMED",
  expired: "EXPIRED — NOT TOUCHED",
  exited: "EXITED EARLY",
};

/** Seconds until the keeper can resolve (endTs + 2s grace), never negative. */
export const secondsToSettlement = (endTs: number, now: number): number =>
  Math.max(0, endTs + 2 - now);

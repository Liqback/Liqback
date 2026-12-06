/**
 * Sandbox pool reuse, the keeper's half (MASTER_DEV_HANDOFF §2 B2). src/lib/engine/strikes.ts
 * `sandboxReusable` says which open sandbox pools a demo request may join by asset, side, window, time
 * left and strike. This file adds the one thing only the keeper knows: whether someone already holds
 * cover in the pool.
 *
 * The simulated wick pays every YES holder of a sandbox pool, so it only fires on a pool where nobody but
 * the requester holds YES (./wick-guard). A visitor sent into a pool another visitor has bought into
 * could buy, but not run the wick: the demo would end at "Someone else also holds cover in this demo
 * pool". So reuse only takes a pool nobody has bought into: no buy indexed from chain that a sell has not
 * undone, and no sale the keeper has admitted for it since this process started (the buy can land a few
 * seconds after the admission, before the indexer sees it). The keeper's own trades never count.
 *
 * The lookup that quotes a pool names no buyer, so the rule cannot depend on who asks: a lookup and the
 * sale that follows it must pick the same pool (./quote-check `quoteFitsPool`).
 */
import type { PolicyEvent } from "../src/lib/types";

/** Below this net YES (human units) a wallet holds nothing: rounding left by a buy and its sell. */
const DUST_YES = 1e-6;

const g = globalThis as unknown as { __airbagSandboxSales?: Set<string> };
const admitted = (g.__airbagSandboxSales ??= new Set<string>());

/** A sandbox sale was admitted on `pda` (POST /market, right before the buyer's swap). */
export function noteSandboxSale(pda: string): void {
  admitted.add(pda);
}

/** Tests only: a fresh process. */
export function forgetSandboxSales(): void {
  admitted.clear();
}

/** Net YES each wallet holds in `pda` from the indexed buys and sells (claims come after resolution). */
export function netYesByWallet(events: readonly Pick<PolicyEvent, "market" | "wallet" | "kind" | "yes">[], pda: string): Map<string, number> {
  const net = new Map<string, number>();
  for (const e of events) {
    if (e.market !== pda) continue;
    if (e.kind === "buy") net.set(e.wallet, (net.get(e.wallet) ?? 0) + e.yes);
    else if (e.kind === "sell") net.set(e.wallet, (net.get(e.wallet) ?? 0) - e.yes);
  }
  return net;
}

/** Does anyone but the keeper hold, or is about to hold, cover in sandbox pool `pda`? */
export function sandboxPoolTaken(events: readonly Pick<PolicyEvent, "market" | "wallet" | "kind" | "yes">[], pda: string, keeper: string | null): boolean {
  if (admitted.has(pda)) return true;
  for (const [wallet, yes] of netYesByWallet(events, pda)) {
    if (wallet !== keeper && yes > DUST_YES) return true;
  }
  return false;
}

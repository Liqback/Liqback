/**
 * One cover pool by address, for pools that are no longer in the keeper's live
 * list (`/state` carries the newest pools only). Used by the pool route and by
 * the payout picture, so an old policy page and an old shared link keep their
 * touch proof and resolution.
 */
import { getMarket } from "@keeper/core";
import { asPoolLookup } from "@/lib/engine/guards";
import type { KeeperMarket } from "@/lib/types";
import { forward, hasWorker } from "./keeper-proxy";

export type PoolLookup =
  | { status: "found"; market: KeeperMarket; maxPayoutUsdc: number | null }
  /** The keeper answered and does not know this pool. */
  | { status: "unknown" }
  /** The keeper did not answer properly: say nothing about the pool either way. */
  | { status: "unavailable"; error: string };

export async function lookupPool(pda: string): Promise<PoolLookup> {
  try {
    if (!hasWorker()) {
      const found = getMarket(pda);
      return found ? { status: "found", market: found.market, maxPayoutUsdc: found.maxPayoutUsdc } : { status: "unknown" };
    }
    const r = await forward(`/market?pda=${encodeURIComponent(pda)}`);
    if (r.status === 404) return { status: "unknown" };
    const reply = r.status === 200 ? asPoolLookup<KeeperMarket>(r.json) : null;
    if (!reply) {
      const why = (r.json as { error?: unknown } | null)?.error;
      return { status: "unavailable", error: typeof why === "string" ? why : `keeper worker ${r.status}` };
    }
    if (!reply.market || reply.market.pda !== pda) return { status: "unknown" };
    return { status: "found", market: reply.market, maxPayoutUsdc: reply.maxPayoutUsdc };
  } catch (e) {
    return { status: "unavailable", error: (e as Error).message };
  }
}

"use client";

import useSWR from "swr";
import { useApp } from "./app-context";
import { asPoolLookup } from "./engine/guards";
import type { KeeperMarket } from "./types";

/**
 * Where a pool's facts came from:
 *   listed       in the keeper's live list (the newest pools, refreshed every 3 seconds)
 *   found        too old for that list; the keeper was asked for it by address
 *   looking      being asked for now
 *   unknown      the keeper answered: it has no such pool
 *   unavailable  the keeper is not answering; nothing is claimed either way
 *   loading      the live list has not arrived yet
 */
export type MarketSource = "listed" | "found" | "looking" | "unknown" | "unavailable" | "loading";

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * A pool that has not resolved is read again every 15 seconds; a resolved one never changes.
 * Declared here, once: SWR restarts its timer whenever the function it is given changes identity,
 * and a function written inline is a new one on every render, so its interval was never reached.
 */
const refreshWhileOpen = (latest: KeeperMarket | null | undefined): number =>
  // Not answered yet counts as open: SWR asks for the interval before the first answer is in, and a
  // zero then would mean no timer at all. A pool the keeper does not know (null) is not asked for again.
  latest === undefined || (latest != null && !latest.resolved) ? 15_000 : 0;

export async function fetchPool(pda: string): Promise<KeeperMarket | null> {
  const res = await fetch(`/api/keeper/market?pda=${pda}`, { cache: "no-store" });
  const reply = asPoolLookup<KeeperMarket>(await res.json().catch(() => null));
  if (!res.ok || !reply) throw new Error(`pool lookup ${res.status}`);
  // Never accept a different pool than the one asked for.
  return reply.market && reply.market.pda === pda ? reply.market : null;
}

/**
 * One cover pool by address. The keeper's live list only carries the newest
 * pools, so a policy bought a while ago, or opened from a shared link, would
 * otherwise read "Unknown pool" and lose its touch proof. Pools missing from
 * the list are asked for one by one; a resolved pool never changes, so it is
 * asked for once.
 */
export function useMarket(pda: string | null | undefined): { market: KeeperMarket | null; source: MarketSource } {
  const { keeper } = useApp();
  const listed = pda ? (keeper?.markets.find((m) => m.pda === pda) ?? null) : null;
  const ask = Boolean(keeper && pda && !listed && ADDRESS.test(pda));
  const { data, error } = useSWR<KeeperMarket | null>(ask ? ["keeper-market", pda] : null, () => fetchPool(pda as string), {
    revalidateOnFocus: false,
    dedupingInterval: 10_000,
    refreshInterval: refreshWhileOpen,
  });

  if (listed) return { market: listed, source: "listed" };
  if (!keeper) return { market: null, source: "loading" };
  if (!ask) return { market: null, source: "unknown" };
  if (data) return { market: data, source: "found" };
  if (data === null) return { market: null, source: "unknown" };
  return { market: null, source: error ? "unavailable" : "looking" };
}

"use client";

import useSWR from "swr";
import type { PublicStats } from "@keeper/stats";

/** A non-2xx or malformed answer throws, so SWR keeps the last good numbers and `error` says they are not current. */
const statsFetcher = async (url: string): Promise<PublicStats> => {
  const res = await fetch(url, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as Partial<PublicStats> | null;
  if (!res.ok || !body || body.ok !== true || typeof body.pools !== "object" || body.pools === null) {
    throw new Error(`stats ${res.status}`);
  }
  return body as PublicStats;
};

/**
 * The keeper's public numbers (/api/stats), shared by the proof strip and /stats.
 * `unavailable` is true only when there is nothing to show and the read failed.
 */
export function useStats() {
  const { data, error, isLoading } = useSWR<PublicStats>("/api/stats", statsFetcher, {
    refreshInterval: 30_000,
    dedupingInterval: 10_000,
    revalidateOnFocus: false,
  });
  return { stats: data ?? null, loading: !data && (isLoading || !error), unavailable: !data && Boolean(error) };
}

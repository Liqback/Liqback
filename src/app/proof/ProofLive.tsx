"use client";

import useSWR from "swr";
import { SAFETY_CACHE_SECS } from "@/config/safety";
import { useApp } from "@/lib/app-context";
import { config } from "@/lib/config";
import type { SafetyReport } from "@/lib/safety/report";
import { useStats } from "@/lib/use-stats";
import { ProofView } from "./ProofView";

/** The same read as /safety (same key, so one request serves both): a non-2xx or malformed answer throws. */
const safetyFetcher = async (url: string): Promise<SafetyReport> => {
  const r = await fetch(url, { cache: "no-store" });
  const body = (await r.json()) as SafetyReport | { ok: false };
  if (!r.ok || !body || body.ok !== true) throw new Error(`safety ${r.status}`);
  return body;
};

/**
 * `/proof`, live: the three answers the site already reads (/api/stats every 30 s, /api/safety every
 * 15 s, and the keeper state every page polls), handed to the view. Read-only: nothing here starts a
 * keeper pass, asks for funds or sends a transaction.
 */
export function ProofLive() {
  const { keeper, keeperUnreachable, now } = useApp();
  const { stats, unavailable } = useStats();
  const { data: report, error } = useSWR<SafetyReport>("/api/safety", safetyFetcher, {
    refreshInterval: SAFETY_CACHE_SECS * 1000,
    revalidateOnFocus: false,
  });
  return (
    <ProofView
      stats={stats}
      statsFailed={unavailable}
      report={report ?? null}
      reportFailed={Boolean(error) && !report}
      state={keeper ?? null}
      stateFailed={keeperUnreachable && !keeper}
      now={now}
      sourceUrl={config.sourceUrl}
    />
  );
}

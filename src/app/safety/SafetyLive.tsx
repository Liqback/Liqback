"use client";

import { useState } from "react";
import useSWR from "swr";
import { SAFETY_CACHE_SECS, type Shock } from "@/config/safety";
import type { SafetyReport } from "@/lib/safety/report";
import { SafetyView } from "./SafetyView";

const fetcher = async (url: string): Promise<SafetyReport> => {
  const r = await fetch(url, { cache: "no-store" });
  const body = (await r.json()) as SafetyReport | { ok: false };
  if (!r.ok || !body || body.ok !== true) throw new Error(`safety ${r.status}`);
  return body;
};

/** `/safety`, live: the report every 15 s, the crash test on the latest one. */
export function SafetyLive() {
  const { data, error, isLoading } = useSWR<SafetyReport>("/api/safety", fetcher, {
    refreshInterval: SAFETY_CACHE_SECS * 1000,
    revalidateOnFocus: false,
  });
  const [shock, setShock] = useState<Shock | null>(null);
  // The report's own clock, so the countdowns and the crash test agree with the numbers they use.
  const now = data?.asOf ?? Math.floor(Date.now() / 1000);
  return <SafetyView report={data ?? null} loading={isLoading} failed={Boolean(error) && !data} shock={shock} onShock={setShock} now={now} />;
}

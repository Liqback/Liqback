import { NextResponse } from "next/server";
import { getStats } from "@keeper/core";
import { isPublicStats, statsFromState } from "@keeper/stats";
import { asKeeperState } from "@/lib/engine/guards";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import type { KeeperState } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shared caches only (`s-maxage`): the Vercel CDN answers repeats for 10 s, never a visitor's browser. */
const STATS_CACHE = "public, s-maxage=10, stale-while-revalidate=20";
const NO_STORE = { "cache-control": "no-store" };

/**
 * GET the public all-time numbers (keeper/stats.ts): the proof strip, the traction bar's page and
 * /stats. Read-only: it never starts a keeper pass. A keeper worker from before GET /stats answers
 * 404; its /state window is used instead and the answer says so (`scope: "recent"`).
 */
export async function GET() {
  if (hasWorker()) {
    const r = await forward("/stats");
    if (r.status === 200 && isPublicStats(r.json)) {
      return NextResponse.json(r.json, { headers: { "cache-control": STATS_CACHE } });
    }
    if (r.status === 404) {
      const s = await forward("/state");
      const state = s.status === 200 ? asKeeperState<KeeperState>(s.json) : null;
      if (state) return NextResponse.json(statsFromState(state), { headers: { "cache-control": STATS_CACHE } });
    }
    return NextResponse.json({ ok: false, error: "The keeper's numbers are unavailable right now." }, { status: 502, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await getStats(), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ ok: false, error: "The keeper's numbers are unavailable right now." }, { status: 502, headers: NO_STORE });
  }
}

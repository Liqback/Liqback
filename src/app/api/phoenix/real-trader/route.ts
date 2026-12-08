import { NextResponse } from "next/server";
import { REAL_TRADERS } from "@/config/real-traders";
import { readTraderPositions } from "@/lib/server/phoenix-positions";
import { cachedAnswer, findRealTrader } from "@/lib/server/real-trader-answer";
import { findRecentTrader, RECENT_FALLBACK_ON } from "@/lib/server/recent-traders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * The list's walk answers within 20 s at worst (src/lib/server/real-trader-walk.ts) and the fallback
 * within 9 s more (src/lib/server/recent-traders.ts); this leaves room.
 */
export const maxDuration = 45;

const read = async (authority: string) => {
  const r = await readTraderPositions(authority);
  return r.ok ? r.positions : null;
};

const get = cachedAnswer(() =>
  findRealTrader({
    list: REAL_TRADERS,
    read,
    fallbackOn: RECENT_FALLBACK_ON,
    recent: async (skip) => (await findRecentTrader({ read, skip })).pick,
  }),
);

/**
 * GET /api/phoenix/real-trader — public, read-only. A public Phoenix mainnet account that holds an
 * open SOL, BTC or ETH perp with a real liquidation price right now, and which of its positions to
 * open: from a short list (src/config/real-traders.ts, `source: "list"`), or, when no account on the
 * list holds one, from among the most recent traders on Phoenix (`source: "recent"`). The page then
 * reads that account through /api/phoenix/position like any pasted wallet. No account is ever made up.
 */
export async function GET() {
  const a = await get();
  return NextResponse.json(a, { status: a.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}

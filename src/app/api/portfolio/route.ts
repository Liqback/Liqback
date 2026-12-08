import { NextResponse } from "next/server";
import { getState } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { readTraderPositions } from "@/lib/server/phoenix-positions";
import { takeEmbedSlot } from "@/lib/server/embed-limit";
import { callerFromRequest } from "@/lib/server/request";
import { walletFromQuery } from "@/lib/server/schemas";
import { PORTFOLIO_FOOT, buildPortfolio } from "@/lib/portfolio";
import type { KeeperMarket } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The keeper's pool list, or null when it cannot be read (the rows then say "Cover status unknown"). */
async function readMarkets(): Promise<KeeperMarket[] | null> {
  try {
    if (hasWorker()) {
      const r = await forward("/state");
      const markets = (r.json as { markets?: unknown } | null)?.markets;
      return r.status === 200 && Array.isArray(markets) ? (markets as KeeperMarket[]) : null;
    }
    const s = await getState();
    return Array.isArray(s.markets) ? s.markets : null;
  } catch {
    return null;
  }
}

/**
 * GET /api/portfolio?wallet=<Phoenix wallet>: public, read-only. The wallet's open Phoenix positions
 * (mainnet), each with its cover state by the pool rule (no receipts off-site), liquidation price and
 * distance, and the /embed card's premium estimate (src/lib/portfolio.ts). Read by the Liqback for
 * Phoenix extension. Counted with the /embed card's limit (30 uncached a minute per visitor); the CDN
 * keeps an answer 5 s, the same as the Phoenix read under it.
 */
export async function GET(req: Request) {
  const wallet = walletFromQuery(new URL(req.url).searchParams);
  if (!wallet) return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address." }, { status: 400 });
  const slot = takeEmbedSlot(callerFromRequest(req));
  if (!slot.ok) {
    return NextResponse.json(
      { ok: false, authority: wallet, error: "Too many reads. Try again shortly.", retrying: true, retryInSecs: slot.retryAfter },
      { status: 429, headers: { "retry-after": String(slot.retryAfter), "cache-control": "no-store" } },
    );
  }
  const [read, markets] = await Promise.all([readTraderPositions(wallet), readMarkets()]);
  if (!read.ok) {
    return NextResponse.json(
      { ok: false, authority: wallet, error: "Could not read Phoenix right now. Trying again in a few seconds.", retrying: true },
      { status: read.busy ? 429 : 502, headers: { "cache-control": "no-store" } },
    );
  }
  const portfolio = buildPortfolio({ authority: wallet, positions: read.positions, markets, now: Math.floor(Date.now() / 1000) });
  return NextResponse.json(
    { ok: true, ...portfolio, poolsRead: markets !== null, ...(read.stale ? { stale: true } : {}), foot: PORTFOLIO_FOOT },
    { headers: { "cache-control": "public, max-age=0, s-maxage=5" } },
  );
}

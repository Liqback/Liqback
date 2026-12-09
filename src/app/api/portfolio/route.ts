import { NextResponse } from "next/server";
import { getState } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { hasFreshRead, readTraderPositions } from "@/lib/server/phoenix-positions";
import { takeEmbedSlot } from "@/lib/server/embed-limit";
import { callerFromRequest } from "@/lib/server/request";
import { walletFromQuery } from "@/lib/server/schemas";
import { PORTFOLIO_FOOT, buildPortfolio } from "@/lib/portfolio";
import { sigmaOf } from "@/lib/embed/card";
import type { AssetRisk, KeeperMarket, Sym } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type KeeperRead = { markets: KeeperMarket[] | null; risk: Partial<Record<Sym, AssetRisk>> | null };

/**
 * The keeper's pool list (null when it cannot be read: the rows then say "Cover status unknown"), and its
 * published risk, whose volatility the estimate is priced at.
 */
async function readKeeper(): Promise<KeeperRead> {
  try {
    if (hasWorker()) {
      const r = await forward("/state");
      const body = r.json as { markets?: unknown; risk?: unknown } | null;
      const ok = r.status === 200 && Array.isArray(body?.markets);
      return { markets: ok ? (body!.markets as KeeperMarket[]) : null, risk: ok && body?.risk && typeof body.risk === "object" ? (body.risk as KeeperRead["risk"]) : null };
    }
    const s = await getState();
    return { markets: Array.isArray(s.markets) ? s.markets : null, risk: s.risk ?? null };
  } catch {
    return { markets: null, risk: null };
  }
}

/**
 * GET /api/portfolio?wallet=<Phoenix wallet>: public, read-only. The wallet's open Phoenix positions
 * (mainnet), each with its cover state by the pool rule (no receipts off-site), liquidation price and
 * distance, and the /embed card's premium estimate (src/lib/portfolio.ts). Read by the Liqback for
 * Phoenix extension. Counted with the /embed card's limit (30 uncached a minute per visitor, and
 * EMBED.allPerMinute reads that reach Phoenix for every visitor together); the CDN
 * keeps an answer 5 s, the same as the Phoenix read under it.
 */
export async function GET(req: Request) {
  const wallet = walletFromQuery(new URL(req.url).searchParams);
  if (!wallet) return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address." }, { status: 400 });
  const slot = takeEmbedSlot(callerFromRequest(req), undefined, { upstream: !hasFreshRead(wallet) });
  if (!slot.ok) {
    return NextResponse.json(
      { ok: false, authority: wallet, error: "Too many reads. Try again shortly.", retrying: true, retryInSecs: slot.retryAfter },
      { status: 429, headers: { "retry-after": String(slot.retryAfter), "cache-control": "no-store" } },
    );
  }
  const [read, keeper] = await Promise.all([readTraderPositions(wallet), readKeeper()]);
  const markets = keeper.markets;
  if (!read.ok) {
    return NextResponse.json(
      { ok: false, authority: wallet, error: "Could not read Phoenix right now. Trying again in a few seconds.", retrying: true },
      { status: read.busy ? 429 : 502, headers: { "cache-control": "no-store" } },
    );
  }
  const portfolio = buildPortfolio({ authority: wallet, positions: read.positions, markets, now: Math.floor(Date.now() / 1000), sigma: sigmaOf(keeper.risk) });
  return NextResponse.json(
    { ok: true, ...portfolio, poolsRead: markets !== null, ...(read.stale ? { stale: true } : {}), foot: PORTFOLIO_FOOT },
    { headers: { "cache-control": "public, max-age=0, s-maxage=5" } },
  );
}

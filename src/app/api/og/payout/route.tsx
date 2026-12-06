import { ImageResponse } from "next/og";
import { getState } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { lookupPool } from "@/lib/server/pool-lookup";
import { OG_SIZE, ogFonts, payoutCard, siteCard } from "@/lib/server/og";
import type { KeeperState } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function keeperState(): Promise<KeeperState | null> {
  try {
    if (hasWorker()) {
      const r = await forward("/state");
      return r.status === 200 ? (r.json as KeeperState) : null;
    }
    return await getState();
  } catch {
    return null;
  }
}

/**
 * GET /api/og/payout?market={pda}
 *
 * Link preview for a policy page: the pool's facts as the keeper recorded them (asset, side, strike,
 * touched or not, demo or real). It draws no amount. A link names a pool, not a wallet or a fill, so
 * the server holds no record of what the sharer paid or would be paid, and a number in the link is
 * only the sharer's word: `payout`, `cost` and `lev` on links shared before Dec 6 are accepted and
 * never read (SHARE_CARD_SPEC §4.4). An unknown pool gets the plain site card, so a made-up link
 * cannot mint a policy picture.
 */
export async function GET(req: Request) {
  const pda = new URL(req.url).searchParams.get("market") ?? "";
  const state = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pda) ? await keeperState() : null;
  let market = state?.markets.find((m) => m.pda === pda) ?? null;
  if (state && !market) {
    // A link shared a while ago: the pool has aged out of the live list, but the keeper still knows it.
    const old = await lookupPool(pda);
    if (old.status === "found") market = old.market;
  }

  const fonts = await ogFonts();
  if (!market) {
    return new ImageResponse(siteCard(), {
      ...OG_SIZE,
      fonts,
      headers: { "cache-control": "public, max-age=60, s-maxage=60" },
    });
  }

  return new ImageResponse(payoutCard(market), {
    ...OG_SIZE,
    fonts,
    // The picture changes as the pool is touched and resolved.
    headers: { "cache-control": "public, max-age=30, s-maxage=30" },
  });
}

import { ImageResponse } from "next/og";
import { getState } from "@keeper/core";
import { shareAmountCeiling } from "@/lib/engine/guards";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { lookupPool } from "@/lib/server/pool-lookup";
import { OG_SIZE, ogFonts, payoutCard, siteCard } from "@/lib/server/og";
import type { KeeperState } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const num = (v: string | null, min: number, max: number): number | null => {
  if (!v || !/^\d{1,7}(\.\d{1,6})?$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : null;
};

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
 * GET /api/og/payout?market={pda}&payout=&cost=&lev=
 *
 * Link preview for a policy. The pool facts (asset, strike, touched or not,
 * demo or real) are the keeper's; only the amounts are the sharer's, and they
 * are clamped to the keeper's per-policy cap (plus the hair a real fill lands
 * over it, see `shareAmountCeiling`). An unknown pool gets the plain
 * site card, so a made-up link cannot mint a payout picture.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const pda = q.get("market") ?? "";
  const state = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pda) ? await keeperState() : null;
  let market = state?.markets.find((m) => m.pda === pda) ?? null;
  if (state && !market) {
    // A link shared a while ago: the pool has aged out of the live list, but the keeper still knows it.
    const old = await lookupPool(pda);
    if (old.status === "found") market = old.market;
  }

  const fonts = await ogFonts();
  if (!market || !state) {
    return new ImageResponse(siteCard(), {
      ...OG_SIZE,
      fonts,
      headers: { "cache-control": "public, max-age=60, s-maxage=60" },
    });
  }

  const ceiling = shareAmountCeiling(state.maxPayoutUsdc);
  const payoutUsdc = num(q.get("payout"), 0.01, ceiling);
  const cost = num(q.get("cost"), 0.01, ceiling);
  return new ImageResponse(
    payoutCard({
      market,
      payoutUsdc,
      // A premium is always below the payout it buys.
      costUsdc: payoutUsdc != null && cost != null && cost < payoutUsdc ? cost : null,
      leverage: num(q.get("lev"), 1, 200),
    }),
    {
      ...OG_SIZE,
      fonts,
      // The picture changes as the pool is touched and resolved.
      headers: { "cache-control": "public, max-age=30, s-maxage=30" },
    },
  );
}

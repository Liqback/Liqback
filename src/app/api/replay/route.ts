import { NextResponse } from "next/server";
import { waitWords } from "@keeper/limits";
import { getReplay } from "@/lib/replay/service";
import { takeReplaySlot } from "@/lib/server/replay-limit";
import { callerFromRequest, jsonAnswer } from "@/lib/server/request";
import { walletFromQuery } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/replay?wallet=<Phoenix mainnet wallet>: that wallet's recent Phoenix liquidations next to
 * what a Liqback cover would have paid and its modelled cost. Public, read-only, 10 lookups a minute
 * per visitor, each wallet's answer kept 60 s. Only `wallet` is read from the query: prices, sizes
 * and PnL all come from Phoenix.
 */
export async function GET(req: Request) {
  const wallet = walletFromQuery(new URL(req.url).searchParams);
  if (!wallet) {
    return jsonAnswer({ ok: false, code: "invalid", error: "Enter a valid Solana wallet address." }, 400);
  }

  const slot = takeReplaySlot(callerFromRequest(req));
  if (!slot.ok) {
    return jsonAnswer(
      { ok: false, code: "rate-limited", error: `Too many lookups. Try again in ${waitWords(slot.retryAfter)}.`, retryAfter: slot.retryAfter },
      429,
    );
  }

  const r = await getReplay(wallet);
  if (r.ok) {
    return NextResponse.json(r, { headers: { "cache-control": "public, max-age=0, s-maxage=60" } });
  }
  if (r.busy) {
    const retryAfter = Math.max(1, Math.min(120, r.retryAfterSecs ?? 5));
    return jsonAnswer({ ok: false, code: "phoenix-busy", error: "Phoenix is busy right now.", retryAfter }, 429);
  }
  return jsonAnswer({ ok: false, code: "unavailable", error: "Phoenix history is unavailable right now." }, 502);
}

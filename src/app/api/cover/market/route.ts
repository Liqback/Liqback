import { NextResponse } from "next/server";
import { findOrCreateMarket } from "@keeper/core";
import { coverMarketStatus, isCoverMarketAnswer } from "@keeper/public";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { coverMarketSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST find-or-create a shared cover pool. The keeper wallet signs (it is the market authority).
 * A refusal that answers the question ("no pool yet", "cannot be covered with that trigger") is a
 * 200 with `ok: false`; see COVER_MARKET_STATUS in keeper/public.ts.
 */
export async function POST(req: Request) {
  const parsed = coverMarketSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "error", error: "Invalid request." }, { status: 400 });
  }
  if (hasWorker()) {
    const r = await forward("/market", { method: "POST", body: parsed.data });
    return NextResponse.json(r.json, { status: isCoverMarketAnswer(r.json) ? 200 : r.status });
  }
  try {
    const res = await findOrCreateMarket(parsed.data);
    return NextResponse.json(res, { status: coverMarketStatus(res) });
  } catch (e) {
    return NextResponse.json({ ok: false, code: "error", error: (e as Error).message }, { status: 500 });
  }
}

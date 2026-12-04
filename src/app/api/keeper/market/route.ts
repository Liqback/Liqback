import { NextResponse } from "next/server";
import { isAddress } from "@keeper/public";
import { lookupPool } from "@/lib/server/pool-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "cache-control": "no-store" };

/**
 * GET /api/keeper/market?pda={pool address}
 *
 * One cover pool, including pools too old for the live list in
 * /api/keeper/state. A pool the keeper does not know is a normal answer
 * (`market: null`, 200), not an error: a made-up link should read "Unknown
 * pool", not fill the console with a failed request.
 */
export async function GET(req: Request) {
  const pda = new URL(req.url).searchParams.get("pda");
  if (!isAddress(pda)) return NextResponse.json({ ok: false, error: "Invalid pool address." }, { status: 400, headers });
  const r = await lookupPool(pda);
  if (r.status === "unavailable") return NextResponse.json({ ok: false, error: r.error }, { status: 502, headers });
  return NextResponse.json(
    r.status === "found" ? { ok: true, market: r.market, maxPayoutUsdc: r.maxPayoutUsdc } : { ok: true, market: null },
    { headers },
  );
}

import { NextResponse } from "next/server";
import { isSolanaAddress } from "@/lib/engine/guards";
import { phoenixVenue } from "@/lib/venues/phoenix";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/phoenix/position?authority=<mainnet pubkey> — public, read-only. */
export async function GET(req: Request) {
  const authority = new URL(req.url).searchParams.get("authority")?.trim() ?? "";
  if (!isSolanaAddress(authority)) {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address." }, { status: 400 });
  }

  // Phoenix through the venue layer: the same cached read (readTraderPositions) as before.
  const r = await phoenixVenue.positions(authority);
  if (r.ok) {
    if (r.noAccount) {
      return NextResponse.json({ ok: true, authority, positions: [], note: "No Phoenix trader account for this wallet." });
    }
    return NextResponse.json({
      ok: true,
      authority,
      positions: r.positions,
      ...(r.cached ? { cached: true } : {}),
      ...(r.stale ? { stale: true } : {}),
    });
  }
  if (r.busy) {
    // `retrying`: the page asks again by itself; this is a wait, not a failure to act on.
    return NextResponse.json(
      {
        ok: false,
        authority,
        error: "Phoenix is busy. Reading again in a few seconds.",
        retrying: true,
        ...(r.retryAfterSecs ? { retryInSecs: r.retryAfterSecs } : {}),
      },
      { status: 429, headers: r.retryAfterSecs ? { "retry-after": String(r.retryAfterSecs) } : {} },
    );
  }
  return NextResponse.json(
    { ok: false, authority, error: "Could not read Phoenix right now. Trying again in a few seconds.", retrying: true },
    { status: 502 },
  );
}

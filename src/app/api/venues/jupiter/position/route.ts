import { NextResponse } from "next/server";
import { VENUES } from "@/config/venues";
import { callerFromRequest } from "@/lib/server/request";
import { takeVenueReadSlot, venueReadRefusal } from "@/lib/server/venue-limit";
import { isSolanaAddress } from "@/lib/engine/guards";
import { readJupiterPositions } from "@/lib/venues/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/venues/jupiter/position?wallet=<Solana wallet> — public, read-only, Jupiter Perps (JLP pool) on Solana mainnet.
 * Answers like /api/phoenix/position (`authority` is the wallet read), so the page reads every venue the same way.
 * 404 while VENUES.JUPITER_ENABLED is off.
 */
export async function GET(req: Request) {
  if (!VENUES.JUPITER_ENABLED) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  // 30 reads a minute per network, every venue together (src/lib/server/venue-limit.ts).
  const slot = takeVenueReadSlot(callerFromRequest(req));
  if (!slot.ok) return venueReadRefusal(slot.retryAfter);
  const wallet = new URL(req.url).searchParams.get("wallet")?.trim() ?? "";
  if (!isSolanaAddress(wallet)) {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address (the wallet that holds the Jupiter perp)." }, { status: 400 });
  }
  const r = await readJupiterPositions(wallet);
  if (r.ok) {
    return NextResponse.json({
      ok: true,
      authority: wallet,
      venue: "jupiter",
      positions: r.positions,
      ...(r.noAccount ? { note: "No Jupiter Perps position was ever opened from this wallet." } : {}),
      ...(r.cached ? { cached: true } : {}),
      ...(r.stale ? { stale: true } : {}),
    });
  }
  if (r.busy) {
    return NextResponse.json(
      {
        ok: false,
        authority: wallet,
        error: "Solana RPC is busy. Reading again in a few seconds.",
        retrying: true,
        ...(r.retryAfterSecs ? { retryInSecs: r.retryAfterSecs } : {}),
      },
      { status: 429, headers: r.retryAfterSecs ? { "retry-after": String(r.retryAfterSecs) } : {} },
    );
  }
  return NextResponse.json(
    { ok: false, authority: wallet, error: "Could not read Jupiter right now. Trying again in a few seconds.", retrying: true },
    { status: 502 },
  );
}

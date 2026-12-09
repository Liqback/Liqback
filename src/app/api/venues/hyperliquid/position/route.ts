import { NextResponse } from "next/server";
import { VENUES } from "@/config/venues";
import { callerFromRequest } from "@/lib/server/request";
import { takeVenueReadSlot, venueReadRefusal } from "@/lib/server/venue-limit";
import { readHyperliquidPositions } from "@/lib/venues/hyperliquid";
import { isEvmAddress } from "@/lib/venues/meta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/venues/hyperliquid/position?user=<0x address> — public, read-only, Hyperliquid mainnet.
 * Answers like /api/phoenix/position (`authority` is the address read), so the page reads both the same way.
 * 404 while VENUES.HYPERLIQUID_ENABLED is off.
 */
export async function GET(req: Request) {
  if (!VENUES.HYPERLIQUID_ENABLED) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  // 30 reads a minute per network, every venue together (src/lib/server/venue-limit.ts).
  const slot = takeVenueReadSlot(callerFromRequest(req));
  if (!slot.ok) return venueReadRefusal(slot.retryAfter);
  const raw = new URL(req.url).searchParams.get("user")?.trim() ?? "";
  if (!isEvmAddress(raw)) {
    return NextResponse.json({ ok: false, error: "Enter a valid Hyperliquid address (0x and 40 hex characters)." }, { status: 400 });
  }
  const user = raw.toLowerCase();
  const r = await readHyperliquidPositions(user);
  if (r.ok) {
    return NextResponse.json({
      ok: true,
      authority: user,
      venue: "hyperliquid",
      positions: r.positions,
      ...(r.noAccount ? { note: "No Hyperliquid perps for this address." } : {}),
      ...(r.cached ? { cached: true } : {}),
      ...(r.stale ? { stale: true } : {}),
    });
  }
  if (r.busy) {
    return NextResponse.json(
      {
        ok: false,
        authority: user,
        error: "Hyperliquid is busy. Reading again in a few seconds.",
        retrying: true,
        ...(r.retryAfterSecs ? { retryInSecs: r.retryAfterSecs } : {}),
      },
      { status: 429, headers: r.retryAfterSecs ? { "retry-after": String(r.retryAfterSecs) } : {} },
    );
  }
  return NextResponse.json(
    { ok: false, authority: user, error: "Could not read Hyperliquid right now. Trying again in a few seconds.", retrying: true },
    { status: 502 },
  );
}

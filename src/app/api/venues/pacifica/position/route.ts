import { NextResponse } from "next/server";
import { VENUES } from "@/config/venues";
import { callerFromRequest } from "@/lib/server/request";
import { takeVenueReadSlot, venueReadRefusal } from "@/lib/server/venue-limit";
import { isSolanaAddress } from "@/lib/engine/guards";
import { readPacificaPositions } from "@/lib/venues/pacifica";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/venues/pacifica/position?account=<Solana wallet> — public, read-only, Pacifica mainnet.
 * Answers like /api/phoenix/position (`authority` is the account read), so the page reads every venue the same way.
 * 404 while VENUES.PACIFICA_ENABLED is off.
 */
export async function GET(req: Request) {
  if (!VENUES.PACIFICA_ENABLED) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  // 30 reads a minute per network, every venue together (src/lib/server/venue-limit.ts).
  const slot = takeVenueReadSlot(callerFromRequest(req));
  if (!slot.ok) return venueReadRefusal(slot.retryAfter);
  const account = new URL(req.url).searchParams.get("account")?.trim() ?? "";
  if (!isSolanaAddress(account)) {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address (the Pacifica account's public key)." }, { status: 400 });
  }
  const r = await readPacificaPositions(account);
  if (r.ok) {
    return NextResponse.json({
      ok: true,
      authority: account,
      venue: "pacifica",
      positions: r.positions,
      ...(r.noAccount ? { note: "No Pacifica account for this wallet." } : {}),
      ...(r.cached ? { cached: true } : {}),
      ...(r.stale ? { stale: true } : {}),
    });
  }
  if (r.busy) {
    return NextResponse.json(
      {
        ok: false,
        authority: account,
        error: "Pacifica is busy. Reading again in a few seconds.",
        retrying: true,
        ...(r.retryAfterSecs ? { retryInSecs: r.retryAfterSecs } : {}),
      },
      { status: 429, headers: r.retryAfterSecs ? { "retry-after": String(r.retryAfterSecs) } : {} },
    );
  }
  return NextResponse.json(
    { ok: false, authority: account, error: "Could not read Pacifica right now. Trying again in a few seconds.", retrying: true },
    { status: 502 },
  );
}

import { NextResponse } from "next/server";
import { readYieldStateFromDisk } from "@keeper/yield/read";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Shared caches only (`s-maxage`), like /api/keeper/state: the Vercel CDN answers repeats, never a
 * visitor's browser. The book moves once a keeper pass at most and closes once a day, so 15 s.
 */
const YIELD_CACHE = "public, s-maxage=15, stale-while-revalidate=15";
const NO_STORE = { "cache-control": "no-store" };

/**
 * GET the devnet house book (YIELD_SPEC §2.6, `YieldState` in src/lib/yield/state-types.ts).
 *
 * Read-only: no auth, no writes, never starts a keeper pass. With a keeper worker it forwards to the
 * worker's GET /yield/state; without one it reads the ledger file the in-process keeper writes. When
 * the ledger can't be read the answer is 503 with the reason, never a book of zeros.
 */
export async function GET() {
  if (hasWorker()) {
    const r = await forward("/yield/state");
    if (r.status === 200) return NextResponse.json(r.json, { headers: { "cache-control": YIELD_CACHE } });
    const error = (r.json as { error?: unknown } | null)?.error;
    return NextResponse.json(
      { ok: false, error: typeof error === "string" ? error : "The house book is unavailable right now." },
      { status: 503, headers: NO_STORE },
    );
  }
  try {
    const y = readYieldStateFromDisk();
    return y.ok
      ? NextResponse.json(y.state, { headers: { "cache-control": YIELD_CACHE } })
      : NextResponse.json({ ok: false, error: y.error }, { status: y.status, headers: NO_STORE });
  } catch {
    return NextResponse.json({ ok: false, error: "The house book is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}

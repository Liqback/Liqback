import { NextResponse } from "next/server";
import { REAL_TRADERS } from "@/config/real-traders";
import { noPickReason, pickRealTrader, type RealTraderPick, type TraderRead } from "@/lib/engine/real-trader";
import { readTraderPositions } from "@/lib/server/phoenix-positions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One answer is shared by every visitor for this long: Phoenix allows only a few reads a second. */
const CACHE_MS = 30_000;
/** A gap between two accounts' reads, so a walk down the list stays inside Phoenix's rate. */
const GAP_MS = 300;

export type RealTraderAnswer =
  | ({ ok: true } & RealTraderPick)
  | { ok: true; authority: null; reason: "none-open" }
  | { ok: false; reason: "phoenix-down"; error: string };

let cache: { at: number; answer: RealTraderAnswer } | null = null;
let running: Promise<RealTraderAnswer> | null = null;

async function walk(): Promise<RealTraderAnswer> {
  const reads: TraderRead[] = [];
  for (const [i, authority] of REAL_TRADERS.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, GAP_MS));
    const r = await readTraderPositions(authority);
    reads.push({ authority, positions: r.ok ? r.positions : null });
    const pick = pickRealTrader(reads);
    // The first account with a position insurable at its liquidation line ends the walk.
    if (pick?.tier === 1) return { ok: true, ...pick };
  }
  const pick = pickRealTrader(reads);
  if (pick) return { ok: true, ...pick };
  return noPickReason(reads) === "none-open"
    ? { ok: true, authority: null, reason: "none-open" }
    : { ok: false, reason: "phoenix-down", error: "Phoenix is not answering right now." };
}

/**
 * GET /api/phoenix/real-trader — public, read-only. A public Phoenix mainnet account from a short
 * list (src/config/real-traders.ts) that holds an open SOL, BTC or ETH perp with a real liquidation
 * price right now, and which of its positions to open. The page then reads that account through
 * /api/phoenix/position like any pasted wallet. No account is ever made up.
 */
export async function GET() {
  if (cache && Date.now() - cache.at < CACHE_MS) return answer(cache.answer);
  running ??= walk().finally(() => {
    running = null;
  });
  const a = await running;
  // A failed walk is not kept: the next visitor asks Phoenix again.
  if (a.ok) cache = { at: Date.now(), answer: a };
  return answer(a);
}

function answer(a: RealTraderAnswer) {
  return NextResponse.json(a, { status: a.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}

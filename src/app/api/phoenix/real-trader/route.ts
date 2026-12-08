import { NextResponse } from "next/server";
import { REAL_TRADERS } from "@/config/real-traders";
import { noPickReason, type RealTraderPick } from "@/lib/engine/real-trader";
import { readTraderPositions } from "@/lib/server/phoenix-positions";
import { walkList } from "@/lib/server/real-trader-walk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The walk answers within 20 s at worst (src/lib/server/real-trader-walk.ts); this leaves room. */
export const maxDuration = 30;

/** One answer is shared by every visitor for this long: Phoenix allows only a few reads a second. */
const CACHE_MS = 30_000;

export type RealTraderAnswer =
  | ({ ok: true } & RealTraderPick)
  | { ok: true; authority: null; reason: "none-open" }
  | { ok: false; reason: "phoenix-down"; error: string };

let cache: { at: number; answer: RealTraderAnswer } | null = null;
let running: Promise<RealTraderAnswer> | null = null;

async function walk(): Promise<RealTraderAnswer> {
  const { reads, pick } = await walkList(REAL_TRADERS, {
    read: async (authority) => {
      const r = await readTraderPositions(authority);
      return r.ok ? r.positions : null;
    },
  });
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
  // A pick and "none open" are both kept; a failed walk is not: the next visitor asks Phoenix again.
  if (a.ok) cache = { at: Date.now(), answer: a };
  return answer(a);
}

function answer(a: RealTraderAnswer) {
  return NextResponse.json(a, { status: a.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}

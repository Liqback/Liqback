import { NextResponse } from "next/server";
import { getTicks } from "@/lib/adapters/price";
import {
  fetchMarketsMeta,
  fetchTraderState,
  parseTraderState,
  PhoenixHttpError,
  type PhoenixMarketMeta,
} from "@/lib/adapters/phoenix";
import { isSolanaAddress } from "@/lib/engine/guards";
import { SYMBOLS, type PerpPosition } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";

let metaCache: { at: number; data: PhoenixMarketMeta[] } | null = null;
const stateCache = new Map<string, { at: number; positions: PerpPosition[] }>();
const STALE_OK_MS = 120_000;

async function marketsMeta(): Promise<PhoenixMarketMeta[]> {
  if (metaCache && Date.now() - metaCache.at < 10 * 60_000) return metaCache.data;
  const all = await fetchMarketsMeta(PHOENIX_URL);
  const data = all
    .filter((m) => (SYMBOLS as string[]).includes(m.symbol))
    .map((m) => ({ symbol: m.symbol, baseLotsDecimals: m.baseLotsDecimals, tickSize: m.tickSize }));
  metaCache = { at: Date.now(), data };
  return data;
}

/** GET /api/phoenix/position?authority=<mainnet pubkey> — public, read-only. */
export async function GET(req: Request) {
  const authority = new URL(req.url).searchParams.get("authority")?.trim() ?? "";
  if (!isSolanaAddress(authority)) {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address." }, { status: 400 });
  }

  const hit = stateCache.get(authority);
  if (hit && Date.now() - hit.at < 5000) {
    return NextResponse.json({ ok: true, authority, positions: hit.positions, cached: true });
  }

  try {
    const [state, meta, ticks] = await Promise.all([
      fetchTraderState(PHOENIX_URL, authority),
      marketsMeta(),
      getTicks(SYMBOLS),
    ]);
    const positions = parseTraderState(authority, state, meta, ticks);
    stateCache.set(authority, { at: Date.now(), positions });
    if (stateCache.size > 200) stateCache.delete(stateCache.keys().next().value as string);
    return NextResponse.json({ ok: true, authority, positions });
  } catch (e) {
    // A transient upstream failure must not blank a list the trader is looking at:
    // serve the last good read (at most two minutes old), marked stale.
    if (hit && Date.now() - hit.at < STALE_OK_MS && !(e instanceof PhoenixHttpError && e.status === 404)) {
      return NextResponse.json({ ok: true, authority, positions: hit.positions, cached: true, stale: true });
    }
    if (e instanceof PhoenixHttpError) {
      if (e.status === 404) {
        return NextResponse.json({ ok: true, authority, positions: [], note: "No Phoenix trader account for this wallet." });
      }
      if (e.status === 429) {
        return NextResponse.json(
          { ok: false, error: "Phoenix is rate-limiting reads. Try again shortly." },
          { status: 429, headers: e.retryAfterSecs ? { "retry-after": String(e.retryAfterSecs) } : {} },
        );
      }
    }
    return NextResponse.json({ ok: false, error: "Could not read Phoenix right now." }, { status: 502 });
  }
}

import { after, NextResponse } from "next/server";
import { getHistory, getTicksTogether, PRICE_WAIT_MS, priceReadsInFlight, pythEnabled } from "@/lib/adapters/price";
import { fetchCandles } from "@/lib/adapters/phoenix";
import { SYMBOLS, type Sym } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";

interface HistoryPoint {
  t: number;
  mark: number;
  oracle: number | null;
}

const candleCache = new Map<Sym, { at: number; points: HistoryPoint[] }>();

async function candleHistory(symbol: Sym): Promise<HistoryPoint[]> {
  const hit = candleCache.get(symbol);
  if (hit && Date.now() - hit.at < 30_000) return hit.points;
  try {
    const candles = await fetchCandles(PHOENIX_URL, symbol, 45);
    const points = candles
      .filter((c) => Number(c.markClose) > 0)
      .map((c) => ({ t: c.time + 60_000, mark: Number(c.markClose), oracle: null }));
    candleCache.set(symbol, { at: Date.now(), points });
    return points;
  } catch {
    return hit?.points ?? [];
  }
}

/** GET /api/price?symbols=SOL,BTC,ETH[&history=SOL] — Phoenix primary, Pyth if keyed. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const asked = (url.searchParams.get("symbols") ?? "SOL")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is Sym => (SYMBOLS as string[]).includes(s));
  const symbols = asked.length > 0 ? [...new Set(asked)] : (["SOL"] as Sym[]);

  // At most PRICE_WAIT_MS: a slow Phoenix gets the last prices held, with the time each was read, and the page
  // ages them itself. A read still running finishes after the answer and fills the cache for the next ask.
  const ticks = await getTicksTogether(symbols, { waitMs: PRICE_WAIT_MS });
  const pending = priceReadsInFlight();
  if (pending) after(pending);
  const body: Record<string, unknown> = {
    ok: Object.keys(ticks).length > 0,
    ticks,
    pyth: pythEnabled(),
    source: "phoenix",
    now: Date.now(),
  };

  const histSym = url.searchParams.get("history")?.toUpperCase();
  if (histSym && (SYMBOLS as string[]).includes(histSym)) {
    const sym = histSym as Sym;
    const live: HistoryPoint[] = getHistory(sym).map((t) => ({ t: t.ts, mark: t.mark, oracle: t.oracle }));
    const candles = await candleHistory(sym);
    const firstLive = live[0]?.t ?? Infinity;
    body.history = [...candles.filter((c) => c.t < firstLive), ...live];
  }

  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}

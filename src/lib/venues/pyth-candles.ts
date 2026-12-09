/**
 * Pyth's 1-minute price candles, read to judge a gap in the keeper's Jupiter oracle samples and to cross-check a
 * resolved Jupiter pool (keeper/jup-watch.ts). Server-side only.
 *
 * Pyth is one of the feeds Jupiter's dovesAg oracle is built from, so its candles stand in for the oracle history
 * Jupiter does not publish, within the same band Hyperliquid's trade candles get (src/lib/venues/hyperliquid-check.ts).
 *
 * Pyth's history needs a key: its OHLC route (TradingView format) answers 401 without one, as Hermes now does. The
 * keeper uses the Pyth key it already reads (PYTH_HERMES_API_KEY), sent as a Bearer token, at PYTH_HISTORY_URL. With no
 * key it reads nothing: a gap then stays open (the pool is held for review, never resolved NO) and the cross-check says
 * Pyth could not be read.
 */
import type { Sym } from "../types";
import type { VenueCandle } from "./types";

/** Pyth's history route (TradingView UDF format); `{channel}` is real_time. */
export const PYTH_HISTORY_URL = "https://pyth.dourolabs.app/v1/real_time/history";
/** The receipt's `ep` for a touch found in a Pyth candle. */
export const PYTH_CANDLE_ENDPOINT = "pyth/v1/real_time/history";

export const PYTH_SYMBOL: Record<Sym, string> = { SOL: "Crypto.SOL/USD", BTC: "Crypto.BTC/USD", ETH: "Crypto.ETH/USD" };

/** No key on this keeper: Pyth's history cannot be read. */
export class PythHistoryUnavailable extends Error {
  constructor() {
    super("this keeper has no Pyth key, so Pyth's history cannot be read");
  }
}

interface UdfHistory {
  s?: string;
  t?: unknown[];
  o?: unknown[];
  h?: unknown[];
  l?: unknown[];
  c?: unknown[];
  errmsg?: string;
}

/**
 * Candles from a TradingView-format answer (`{s, t[], o[], h[], l[], c[]}`, times in seconds), the minutes that
 * overlap [startSec, endSec] only. "no_data" is an empty list; anything else that is not "ok" throws.
 */
export function parsePythHistory(body: unknown, startSec: number, endSec: number): VenueCandle[] {
  const b = (body ?? {}) as UdfHistory;
  if (b.s === "no_data") return [];
  if (b.s !== "ok" || !Array.isArray(b.t)) throw new Error(`Pyth history: ${b.errmsg ?? b.s ?? "no answer"}`);
  const n = (a: unknown[] | undefined, i: number) => Number(a?.[i]);
  const byMinute = new Map<number, VenueCandle>();
  b.t.forEach((raw, i) => {
    const start = Number(raw);
    if (!Number.isFinite(start) || start % 60 !== 0) return;
    if (start + 60 <= startSec || start > endSec) return;
    const [open, high, low, close] = [n(b.o, i), n(b.h, i), n(b.l, i), n(b.c, i)];
    if (![open, high, low, close].every((x) => Number.isFinite(x) && x > 0) || low > high) return;
    byMinute.set(start, { time: start * 1000, open, high, low, close, basis: "pyth" });
  });
  return [...byMinute.keys()].sort((a, b) => a - b).map((k) => byMinute.get(k)!);
}

/** Pyth's 1-minute candles for one asset over [startSec, endSec]. Throws PythHistoryUnavailable without a key. */
export async function fetchPythCandles(
  symbol: Sym,
  startSec: number,
  endSec: number,
  opts: { key?: string; url?: string; timeoutMs?: number } = {},
): Promise<VenueCandle[]> {
  const key = opts.key ?? process.env.PYTH_HERMES_API_KEY;
  if (!key) throw new PythHistoryUnavailable();
  const url = opts.url ?? process.env.PYTH_HISTORY_URL ?? PYTH_HISTORY_URL;
  const from = Math.floor(startSec / 60) * 60;
  const qs = new URLSearchParams({ symbol: PYTH_SYMBOL[symbol], resolution: "1", from: String(from), to: String(Math.ceil(endSec)) });
  const res = await fetch(`${url}?${qs}`, {
    headers: { Authorization: `Bearer ${key}`, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 6000),
  });
  if (!res.ok) throw new Error(`Pyth history ${res.status}`);
  return parsePythHistory(await res.json(), startSec, endSec);
}

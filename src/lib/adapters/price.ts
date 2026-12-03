/**
 * Server-side price feed. Works with ZERO API keys:
 *   primary  — Phoenix public REST `stats/latest` → mark_price + oracle_price
 *   optional — Pyth Hermes, only when PYTH_HERMES_API_KEY is set (server-only)
 *
 * A short in-process cache keeps us polite to Phoenix when many browsers and
 * the keeper ask at once, and a ring buffer backs the chart's first paint.
 */
import type { PriceTick, Sym } from "../types";
import { SYMBOLS } from "../types";
import { fetchStats, PhoenixHttpError } from "./phoenix";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";
const CACHE_MS = 1000;
const HISTORY_MAX = 400;

export const PYTH_FEED_IDS: Record<Sym, string> = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
};

export interface ServerTick extends PriceTick {
  pythConf?: number;
}

interface FeedState {
  last: Partial<Record<Sym, ServerTick>>;
  fetchedAt: Partial<Record<Sym, number>>;
  inflight: Partial<Record<Sym, Promise<ServerTick | null>>>;
  history: Record<Sym, ServerTick[]>;
  backoffUntil: number;
  pyth: { at: number; data: Partial<Record<Sym, { price: number; conf: number }>> };
}

// Survive Next dev hot-reloads.
const g = globalThis as unknown as { __airbagFeed?: FeedState };
const feed: FeedState = (g.__airbagFeed ??= {
  last: {},
  fetchedAt: {},
  inflight: {},
  history: { SOL: [], BTC: [], ETH: [] },
  backoffUntil: 0,
  pyth: { at: 0, data: {} },
});

export const pythEnabled = (): boolean => Boolean(process.env.PYTH_HERMES_API_KEY);

async function refreshPyth(): Promise<void> {
  const key = process.env.PYTH_HERMES_API_KEY;
  if (!key) return;
  if (Date.now() - feed.pyth.at < CACHE_MS) return;
  feed.pyth.at = Date.now();
  try {
    const base = process.env.PYTH_HERMES_URL || "https://hermes.pyth.network";
    const qs = SYMBOLS.map((s) => `ids[]=${PYTH_FEED_IDS[s]}`).join("&");
    const res = await fetch(`${base}/v2/updates/price/latest?${qs}&parsed=true`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return;
    const body = (await res.json()) as {
      parsed?: { id: string; price: { price: string; conf: string; expo: number } }[];
    };
    for (const p of body.parsed ?? []) {
      const sym = SYMBOLS.find((s) => PYTH_FEED_IDS[s] === p.id.replace(/^0x/, ""));
      if (!sym) continue;
      const scale = 10 ** p.price.expo;
      feed.pyth.data[sym] = { price: Number(p.price.price) * scale, conf: Number(p.price.conf) * scale };
    }
  } catch {
    // Pyth is an enhancement; Phoenix alone is the intended default.
  }
}

async function loadTick(symbol: Sym): Promise<ServerTick | null> {
  if (Date.now() < feed.backoffUntil) return feed.last[symbol] ?? null;
  try {
    const [s] = await Promise.all([fetchStats(PHOENIX_URL, symbol), refreshPyth()]);
    const mark = Number(s.mark_price);
    const oracle = Number(s.oracle_price);
    if (!(mark > 0) || !(oracle > 0)) return feed.last[symbol] ?? null;
    const tick: ServerTick = { symbol, mark, oracle, ts: Date.now() };
    const py = feed.pyth.data[symbol];
    if (pythEnabled() && py && Date.now() - feed.pyth.at < 10_000) {
      tick.pyth = py.price;
      tick.pythConf = py.conf;
    }
    feed.last[symbol] = tick;
    feed.fetchedAt[symbol] = Date.now();
    const h = feed.history[symbol];
    h.push(tick);
    if (h.length > HISTORY_MAX) h.splice(0, h.length - HISTORY_MAX);
    return tick;
  } catch (e) {
    if (e instanceof PhoenixHttpError && e.status === 429) {
      feed.backoffUntil = Date.now() + (e.retryAfterSecs ?? 5) * 1000;
    }
    return feed.last[symbol] ?? null;
  }
}

export async function getTick(symbol: Sym): Promise<ServerTick | null> {
  const at = feed.fetchedAt[symbol] ?? 0;
  if (Date.now() - at < CACHE_MS && feed.last[symbol]) return feed.last[symbol]!;
  const running = feed.inflight[symbol];
  if (running) return running;
  const p = loadTick(symbol).finally(() => {
    delete feed.inflight[symbol];
  });
  feed.inflight[symbol] = p;
  return p;
}

export async function getTicks(symbols: Sym[]): Promise<Partial<Record<Sym, ServerTick>>> {
  const ticks = await Promise.all(symbols.map((s) => getTick(s)));
  const out: Partial<Record<Sym, ServerTick>> = {};
  symbols.forEach((s, i) => {
    const t = ticks[i];
    if (t) out[s] = t;
  });
  return out;
}

export const getHistory = (symbol: Sym, limit = 240): ServerTick[] =>
  feed.history[symbol].slice(-limit);

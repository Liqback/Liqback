/**
 * Server-side price feed. Works with ZERO API keys:
 *   primary  — Phoenix public REST `stats/latest` → mark_price + oracle_price
 *   optional — Pyth Hermes, only when PYTH_HERMES_API_KEY is set (server-only)
 *
 * A short in-process cache keeps us polite to Phoenix when many browsers and
 * the keeper ask at once, and a ring buffer backs the chart's first paint.
 */
import { PYTH_MAX_AGE_MS } from "../engine/barrier";
import type { PriceTick, Sym } from "../types";
import { SYMBOLS } from "../types";
import { fetchAllStats, fetchStats, PhoenixHttpError, type PhoenixStats } from "./phoenix";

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
  /** Pyth's publish_time for `pyth`, unix ms. */
  pythMs?: number;
  /** Phoenix's own time for this mark and oracle (`timestamp_ms`, unix ms), when it gave a sane one. */
  sourceMs?: number;
}

interface FeedState {
  last: Partial<Record<Sym, ServerTick>>;
  fetchedAt: Partial<Record<Sym, number>>;
  inflight: Partial<Record<Sym, Promise<ServerTick | null>>>;
  history: Record<Sym, ServerTick[]>;
  backoffUntil: number;
  pyth: { at: number; data: Partial<Record<Sym, { price: number; conf: number; publishMs?: number }>> };
  /** The one-call read of every symbol, while it is in flight. */
  inflightAll?: Promise<boolean>;
  /** Set when that call failed for a reason other than a rate limit: not tried again before this. */
  allDownUntil?: number;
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
      parsed?: { id: string; price: { price: string; conf: string; expo: number; publish_time?: number } }[];
    };
    for (const p of body.parsed ?? []) {
      const sym = SYMBOLS.find((s) => PYTH_FEED_IDS[s] === p.id.replace(/^0x/, ""));
      if (!sym) continue;
      const scale = 10 ** p.price.expo;
      const published = Number(p.price.publish_time);
      feed.pyth.data[sym] = {
        price: Number(p.price.price) * scale,
        conf: Number(p.price.conf) * scale,
        publishMs: Number.isFinite(published) && published > 0 ? published * 1000 : undefined,
      };
    }
  } catch {
    // Pyth is an enhancement; Phoenix alone is the intended default.
  }
}

/** Phoenix's snapshot time is used only when it is within this of our clock (a unit or clock mistake is ignored). */
const SOURCE_TS_SANE_MS = 10 * 60_000;

/** A tick from one market's stats, or null when Phoenix gave no usable mark and oracle. */
function makeTick(symbol: Sym, s: PhoenixStats): ServerTick | null {
  const mark = Number(s.mark_price);
  const oracle = Number(s.oracle_price);
  if (!(mark > 0) || !(oracle > 0)) return null;
  const now = Date.now();
  const tick: ServerTick = { symbol, mark, oracle, ts: now };
  const src = Number(s.timestamp_ms);
  if (Number.isFinite(src) && src > 0 && Math.abs(now - src) < SOURCE_TS_SANE_MS) tick.sourceMs = src;
  // Pyth is attached only with a publish time inside PYTH_MAX_AGE_MS. (It used to be attached whenever a
  // refresh had been tried in the last 10 s, so a Hermes that kept failing left an old price attached.)
  const py = feed.pyth.data[symbol];
  if (pythEnabled() && py && py.publishMs != null && Math.abs(now - py.publishMs) <= PYTH_MAX_AGE_MS) {
    tick.pyth = py.price;
    tick.pythConf = py.conf;
    tick.pythMs = py.publishMs;
  }
  return tick;
}

function record(tick: ServerTick): void {
  feed.last[tick.symbol] = tick;
  feed.fetchedAt[tick.symbol] = Date.now();
  const h = feed.history[tick.symbol];
  h.push(tick);
  if (h.length > HISTORY_MAX) h.splice(0, h.length - HISTORY_MAX);
}

async function loadTick(symbol: Sym): Promise<ServerTick | null> {
  if (Date.now() < feed.backoffUntil) return feed.last[symbol] ?? null;
  try {
    const [s] = await Promise.all([fetchStats(PHOENIX_URL, symbol), refreshPyth()]);
    const tick = makeTick(symbol, s);
    if (!tick) return feed.last[symbol] ?? null;
    record(tick);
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

/** After the one-call read fails for a reason other than a rate limit, it is left alone this long. */
const ALL_STATS_RETRY_MS = 60_000;

const isFresh = (s: Sym): boolean => Boolean(feed.last[s]) && Date.now() - (feed.fetchedAt[s] ?? 0) < CACHE_MS;

/** One upstream request for every symbol. True when Phoenix answered or said "slow down"; false when the call itself is not usable. */
async function loadAll(): Promise<boolean> {
  try {
    const [all] = await Promise.all([fetchAllStats(PHOENIX_URL), refreshPyth()]);
    let got = 0;
    for (const s of all.markets ?? []) {
      const symbol = SYMBOLS.find((x) => x === s.symbol);
      if (!symbol) continue;
      const tick = makeTick(symbol, s);
      if (!tick) continue;
      record(tick);
      got++;
    }
    return got > 0;
  } catch (e) {
    if (e instanceof PhoenixHttpError && e.status === 429) {
      feed.backoffUntil = Date.now() + (e.retryAfterSecs ?? 5) * 1000;
      return true;
    }
    return false;
  }
}

/**
 * The longest the price route waits on Phoenix before it answers with the last prices it has.
 * Phoenix answers in well under a second when it is well (0.3 to 1.0 s measured from the live site);
 * a read that hangs runs into its own 8-second timeout, and the fallback after it into another 8.
 */
export const PRICE_WAIT_MS = 3000;

/** `p`, or undefined once `ms` have passed; `p` runs on either way. No `ms`: wait for `p`. */
function within<T>(p: Promise<T>, ms: number | undefined): Promise<T | undefined> {
  if (ms === undefined) return p;
  if (ms <= 0) return Promise.resolve(undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

const lastOf = (symbols: Sym[]): Partial<Record<Sym, ServerTick>> => {
  const out: Partial<Record<Sym, ServerTick>> = {};
  for (const s of symbols) {
    const t = feed.last[s];
    if (t) out[s] = t;
  }
  return out;
};

/** The reads of Phoenix still running, if any: what a route hands to `after()` once it has answered. */
export function priceReadsInFlight(): Promise<unknown> | null {
  const running: Promise<unknown>[] = [];
  for (const p of [feed.inflightAll, ...Object.values(feed.inflight)]) if (p) running.push(p);
  return running.length > 0 ? Promise.allSettled(running) : null;
}

/**
 * Several symbols for the price of one upstream request, for the web routes.
 *
 * Phoenix allows roughly two to three requests a second per address (measured 2026-12-04: at 3 a
 * second it refused within three seconds, with Retry-After 1 to 2). Asked one symbol at a time, an
 * open page spent 1.5 of those every second on prices alone, and a wallet read on top was refused
 * often enough to be the first thing a visitor saw. One request now carries all three.
 *
 * If that request cannot be used (not a rate limit: a rate limit means wait), each symbol still
 * missing is asked for on its own, as before, and the one-call read is left alone for a minute.
 *
 * With `waitMs`, the answer comes within that long: when Phoenix is slower, it is the last prices
 * held, each with the time it was read, and the read carries on and fills the cache for the next
 * ask. Before this a hung Phoenix held the price route for 16 seconds and more, and the page heard
 * nothing at all in that time. Without `waitMs` it waits, as before.
 * The keeper keeps using `getTick` / `getTicks`: nothing here changes what it reads.
 */
export async function getTicksTogether(symbols: Sym[], opts: { waitMs?: number } = {}): Promise<Partial<Record<Sym, ServerTick>>> {
  // performance.now, not Date.now: the deadline is about elapsed time only.
  const until = opts.waitMs === undefined ? undefined : performance.now() + opts.waitMs;
  const left = () => (until === undefined ? undefined : until - performance.now());
  if (symbols.length < 2) {
    await within(getTicks(symbols), left());
    return lastOf(symbols);
  }
  if (!symbols.every(isFresh) && Date.now() >= feed.backoffUntil && Date.now() >= (feed.allDownUntil ?? 0)) {
    const running = (feed.inflightAll ??= loadAll()
      .then((ok) => {
        if (!ok) feed.allDownUntil = Date.now() + ALL_STATS_RETRY_MS;
        return ok;
      })
      .finally(() => {
        delete feed.inflightAll;
      }));
    // Still waiting on Phoenix at the deadline: answer now. Asking each symbol on its own as well
    // would only add three more reads to one that is already hanging.
    if ((await within(running, left())) === undefined) return lastOf(symbols);
  }
  const missing = symbols.filter((s) => !isFresh(s));
  if (missing.length > 0 && Date.now() >= feed.backoffUntil) await within(Promise.all(missing.map((s) => getTick(s))), left());
  return lastOf(symbols);
}

export const getHistory = (symbol: Sym, limit = 240): ServerTick[] =>
  feed.history[symbol].slice(-limit);

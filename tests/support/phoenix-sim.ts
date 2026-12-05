/**
 * A stand-in for Phoenix's 1-minute candle endpoint, built from a 1-second mark path, for the resolver
 * tests. It answers both query shapes the keeper has used:
 *
 *   /v1/candles/{SYM}?timeframe=1m&limit=N                       the newest N candles (the old resolver)
 *   /v1/candles/{SYM}?timeframe=1m&startTime=&endTime=&limit=N   every candle overlapping [startTime, endTime] (ms)
 *
 * The second shape behaves the way the recorded probe shows (tests/fixtures/phoenix-candles-window.json):
 * times are milliseconds, the candle containing startTime and the one containing endTime are included,
 * oldest first. The minute in progress is served as it stands ("now" is the test's clock), like the real API.
 */
export interface PricePath {
  /** Unix second of px[0]. */
  t0: number;
  /** Mark price during [t0 + i, t0 + i + 1). */
  px: Float64Array;
}

export interface SimCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen: number;
  markHigh: number;
  markLow: number;
  markClose: number;
}

export const priceAt = (p: PricePath, t: number): number => p.px[Math.min(p.px.length - 1, Math.max(0, t - p.t0))];

/** The candle for the minute starting at `start`, from the seconds before `now`; null when there are none. */
export function candleAt(p: PricePath, start: number, now: number): SimCandle | null {
  const from = Math.max(start, p.t0);
  const to = Math.min(start + 60, now, p.t0 + p.px.length);
  if (to <= from) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = from; t < to; t++) {
    const v = p.px[t - p.t0];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const open = p.px[from - p.t0];
  const close = p.px[to - 1 - p.t0];
  return { time: start * 1000, open, high: hi, low: lo, close, markOpen: open, markHigh: hi, markLow: lo, markClose: close };
}

export interface PhoenixSim {
  path: PricePath;
  /** The test's clock, unix seconds. */
  now: number;
  /** Minute starts the API never returns. */
  missing: Set<number>;
  /** When true every candle request answers 500. */
  down: boolean;
  /** Rows the API returns at most per request. */
  cap: number;
  /** Requests seen (path + query). */
  calls: string[];
}

export function phoenixSim(path: PricePath, now: number): PhoenixSim {
  return { path, now, missing: new Set(), down: false, cap: 1500, calls: [] };
}

/** A `fetch` that answers candle requests from `sim`; anything else is refused. */
export function simFetch(get: () => PhoenixSim): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const sim = get();
    sim.calls.push(`${url.pathname}${url.search}`);
    if (!/^\/v1\/candles\/[A-Z]+$/.test(url.pathname)) return new Response("not found", { status: 404 });
    if (sim.down) return new Response(JSON.stringify({ error: "upstream" }), { status: 500 });
    const q = url.searchParams;
    const limit = Math.min(sim.cap, Number(q.get("limit") ?? 100));
    const nowMinute = Math.floor(sim.now / 60) * 60;
    let starts: number[] = [];
    if (q.has("startTime") || q.has("endTime")) {
      const from = Math.floor(Number(q.get("startTime")) / 60_000) * 60;
      const to = Math.min(nowMinute, Math.floor(Number(q.get("endTime")) / 60_000) * 60);
      for (let s = from; s <= to; s += 60) starts.push(s);
      starts = starts.slice(0, limit);
    } else {
      for (let s = nowMinute; starts.length < limit; s -= 60) starts.unshift(s);
    }
    const rows = starts
      .filter((s) => !sim.missing.has(s))
      .map((s) => candleAt(sim.path, s, sim.now))
      .filter((c): c is SimCandle => c !== null);
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

/** Small seeded PRNG (mulberry32) so a failing trial can be replayed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** A flat path at `base` from t0 for `secs` seconds; edit `px` to draw a wick. */
export function flatPath(t0: number, secs: number, base = 100): PricePath {
  return { t0, px: new Float64Array(secs).fill(base) };
}

/** Set the price to `price` for seconds [from, to). */
export function wick(p: PricePath, from: number, to: number, price: number): void {
  for (let t = from; t < to; t++) p.px[t - p.t0] = price;
}

/**
 * One Phoenix trader's open positions, read on the server. Shared by the public
 * `/api/phoenix/position` route and the keeper, which reads the position itself
 * before it spends anything on a pool (it never takes the browser's word for a
 * liquidation price).
 *
 * Phoenix allows only a few requests a second, so reads are cached: a fresh
 * answer for 5 seconds, a last good one for 2 minutes when an upstream read
 * fails. Past 2 minutes a read is dropped from memory, whether or not that
 * address is asked for again (the extension's privacy policy says so:
 * src/lib/extension-privacy.ts).
 */
import { getTicksTogether } from "../adapters/price";
import {
  fetchMarketsMeta,
  fetchTraderState,
  parseTraderState,
  PhoenixHttpError,
  type PhoenixMarketMeta,
} from "../adapters/phoenix";
import { SYMBOLS, type PerpPosition } from "../types";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";

const FRESH_MS = 5000;
const STALE_OK_MS = 120_000;
/** A first read that Phoenix asks to wait this long or less for is waited for, once, before answering. */
const RETRY_WAIT_MAX_SECS = 2;

let metaCache: { at: number; data: PhoenixMarketMeta[] } | null = null;

type CachedRead = { at: number; positions: PerpPosition[] };
/** In the order written (a write deletes first), so the oldest read is always at the front. At most 200. */
const stateCache = new Map<string, CachedRead>();

/** Drop every read older than STALE_OK_MS. */
function sweepStateCache(now: number): void {
  for (const [authority, entry] of stateCache) {
    if (now - entry.at < STALE_OK_MS) break;
    stateCache.delete(authority);
  }
}

function keepRead(authority: string, positions: PerpPosition[]): void {
  const entry: CachedRead = { at: Date.now(), positions };
  stateCache.delete(authority);
  stateCache.set(authority, entry);
  if (stateCache.size > 200) stateCache.delete(stateCache.keys().next().value as string);
  // The read goes when its two minutes are up even if no one reads again (the sweep only runs on a read).
  const timer = setTimeout(() => {
    if (stateCache.get(authority) === entry) stateCache.delete(authority);
  }, STALE_OK_MS);
  (timer as { unref?: () => void }).unref?.();
}

/** How many addresses have a read in memory. For tests. */
export function cachedReadCount(): number {
  return stateCache.size;
}

async function marketsMeta(): Promise<PhoenixMarketMeta[]> {
  const hit = metaCache;
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
  try {
    const all = await fetchMarketsMeta(PHOENIX_URL);
    const data = all
      .filter((m) => (SYMBOLS as string[]).includes(m.symbol))
      .map((m) => ({ symbol: m.symbol, baseLotsDecimals: m.baseLotsDecimals, tickSize: m.tickSize }));
    metaCache = { at: Date.now(), data };
    return data;
  } catch (e) {
    // Lot sizes do not change from one ten minutes to the next: a failed refresh must not fail the
    // read while the last answer is in hand.
    if (hit) return hit.data;
    throw e;
  }
}

/**
 * The trader's state. When there is nothing older to show and Phoenix says "slow down, a second or
 * two", wait that long and ask once more: the visitor waits a moment longer for their positions,
 * where they used to get a refusal to read.
 */
async function traderState(authority: string, haveOlder: boolean) {
  try {
    return await fetchTraderState(PHOENIX_URL, authority);
  } catch (e) {
    if (haveOlder || !(e instanceof PhoenixHttpError) || e.status !== 429) throw e;
    const wait = e.retryAfterSecs ?? 1;
    if (wait > RETRY_WAIT_MAX_SECS) throw e;
    await new Promise((r) => setTimeout(r, wait * 1000));
    return fetchTraderState(PHOENIX_URL, authority);
  }
}

export type PositionsRead =
  | { ok: true; positions: PerpPosition[]; cached?: true; stale?: true; noAccount?: true }
  | { ok: false; busy: true; retryAfterSecs?: number }
  | { ok: false; busy: false };

/** Whether a read of `authority` now would be answered from the 5 s cache, without asking Phoenix. */
export function hasFreshRead(authority: string): boolean {
  const hit = stateCache.get(authority);
  return Boolean(hit && Date.now() - hit.at < FRESH_MS);
}

/** Read `authority`'s positions (an already-validated address). Never throws. */
export async function readTraderPositions(authority: string): Promise<PositionsRead> {
  sweepStateCache(Date.now());
  const hit = stateCache.get(authority);
  if (hit && Date.now() - hit.at < FRESH_MS) return { ok: true, positions: hit.positions, cached: true };
  const usable = hit ?? null;

  try {
    const [state, meta, ticks] = await Promise.all([
      traderState(authority, Boolean(usable)),
      marketsMeta(),
      // All three prices in one upstream request: Phoenix allows two to three a second in all.
      getTicksTogether(SYMBOLS),
    ]);
    const positions = parseTraderState(authority, state, meta, ticks);
    keepRead(authority, positions);
    return { ok: true, positions };
  } catch (e) {
    // A transient upstream failure must not blank a list the trader is looking at:
    // serve the last good read (at most two minutes old), marked stale.
    if (usable && !(e instanceof PhoenixHttpError && e.status === 404)) {
      return { ok: true, positions: usable.positions, cached: true, stale: true };
    }
    if (e instanceof PhoenixHttpError) {
      if (e.status === 404) return { ok: true, positions: [], noAccount: true };
      if (e.status === 429) return { ok: false, busy: true, ...(e.retryAfterSecs ? { retryAfterSecs: e.retryAfterSecs } : {}) };
    }
    return { ok: false, busy: false };
  }
}

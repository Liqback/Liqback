/**
 * The keeper's Jupiter side (docs/MULTI_VENUE.md §9b), VENUES.JUPITER_ENABLED only: sampling Jupiter's dovesAg oracle
 * for `ABG-JP:` pools, with the same touch rule, gaps, pulls and window weighing as Hyperliquid (./hl-watch with
 * `JUP_WATCH`), Jupiter's own risk state (./hl-risk `venueRiskState("jupiter")`), and the cross-check.
 *
 * Settlement (default, owner can change): a Jupiter pool resolves on Jupiter's ORACLE price, the price Jupiter
 * liquidates on, as the keeper reads it from the oracle account over Solana RPC about every 2 seconds. A touch is the
 * oracle at or through K in two reads at least 2 s apart on the keeper's clock, with two different on-chain publish
 * times. The receipt names both reads: price, publish time, the oracle account (`ep=solana:<account>`) and the slot
 * each was answered at.
 *
 * Gaps: Jupiter publishes no oracle history, so a stretch of more than 10 s without a read (HL_GAP_SECS, the window's
 * start and end included) is judged from Pyth's 1-minute candles within the 0.5% band (src/lib/venues/pyth-candles.ts),
 * which needs the keeper's Pyth key. A touch there needs two minutes through K, or one and the keeper's next read.
 * Without a key, a gap stays open and the pool is held for review at expiry. And, as for Hyperliquid, no pool resolves
 * NO unless Pyth's candles over the whole window stayed more than the band from K: without a Pyth key EVERY untouched
 * Jupiter pool is held for review. The key is a precondition for switching Jupiter on (docs/MULTI_VENUE.md §9b).
 */
import type { CrossCheck, Sym } from "../src/lib/types";
import { SYMBOLS } from "../src/lib/types";
import { JUP_PYTH } from "../src/lib/venues/hyperliquid-check";
import type { HlMarkTick } from "../src/lib/venues/hyperliquid";
import { decodeJupCustody, decodeJupOracle, getAccounts, JUP_CUSTODIES, type JupCustody } from "../src/lib/venues/jupiter";
import { jupCrossCheck } from "../src/lib/venues/jupiter-check";
import { fetchPythCandles, PYTH_CANDLE_ENDPOINT } from "../src/lib/venues/pyth-candles";
import type { VenueCandle } from "../src/lib/venues/types";
import { HL_CHECK_LOOKBACK_SECS, type HlCandleRead, type HlCheckRun, type VenueWatch } from "./hl-watch";
import { venueRiskState } from "./hl-risk";
import { markDirty, type StoredMarket } from "./store";

/** Jupiter's risk state: its own log, crisis and volatility marks (`venueRisk.jupiter` on disk). */
export const JUP_RISK = venueRiskState("jupiter", "Jupiter");

// Every field is Jupiter's own: nothing is read from ./hl-watch while this module loads. The two import each other
// (./hl-watch -> ./adopt -> ./resolver -> here), so a value taken from it here could still be uninitialised.
export const JUP_WATCH: VenueWatch = {
  venue: "jupiter",
  name: "Jupiter",
  price: "oracle",
  source: "jupiter-oracle",
  check: JUP_PYTH,
  candleName: "Pyth candle",
  settles: "Pyth candles",
  candleEndpoint: PYTH_CANDLE_ENDPOINT,
  read: (s, a, b) => fetchPythCandles(s, a, b),
  crisisNow: (s, n) => JUP_RISK.crisisNow(s, n),
  volCrisis: (s) => JUP_RISK.volCrisis(s),
};

export const isJupPool = (m: Pick<StoredMarket, "venue">): boolean => m.venue === "jupiter";

/** A read whose oracle was written more than this before it arrived is not taken as a sample of "now". */
export const JUP_ORACLE_MAX_AGE_MS = 30_000;
/** Nor one written more than this after it (our clock, not Solana's, is wrong then). */
const JUP_CLOCK_SKEW_MS = 5_000;

/** One read of Jupiter's oracle, in the shape the shared touch rule reads: `hlTs` holds the on-chain publish time. */
export type JupTick = HlMarkTick & { slot: number; account: string };

export const jupOracleUsable = (t: HlMarkTick | null | undefined): t is HlMarkTick & { hlTs: number } =>
  t != null && t.mark > 0 && t.hlTs != null && t.readMs - t.hlTs * 1000 <= JUP_ORACLE_MAX_AGE_MS && t.hlTs * 1000 - t.readMs <= JUP_CLOCK_SKEW_MS;

const MARKETS: Sym[] = SYMBOLS.filter((s): s is Sym & keyof typeof JUP_CUSTODIES => s in JUP_CUSTODIES);
const CUSTODIES_MS = 60_000;

const g = globalThis as unknown as {
  __liqbackJupOracle?: {
    custodies: { at: number; data: Partial<Record<Sym, JupCustody>> } | null;
    at: number;
    data: Partial<Record<Sym, JupTick>> | null;
    inflight: Promise<Partial<Record<Sym, JupTick>>> | null;
  };
};
const cache = (g.__liqbackJupOracle ??= { custodies: null, at: 0, data: null, inflight: null });

/** The last read in hand, without reading again (for /state: a page load never calls Solana mainnet). */
export const jupTicksCached = (): Partial<Record<Sym, JupTick>> => cache.data ?? {};

/**
 * Jupiter's oracle for SOL, ETH and BTC: one getMultipleAccounts on the three oracle accounts (the custodies that name
 * them are read once a minute). Each tick checks that the oracle is the market's own (its mint is the custody's).
 */
export async function readJupTicks(get: typeof getAccounts = getAccounts, nowMs: () => number = Date.now): Promise<Partial<Record<Sym, JupTick>>> {
  let custodies = cache.custodies && nowMs() - cache.custodies.at < CUSTODIES_MS ? cache.custodies.data : null;
  if (!custodies) {
    const c = await get(MARKETS.map((s) => JUP_CUSTODIES[s as keyof typeof JUP_CUSTODIES]));
    const read: Partial<Record<Sym, JupCustody>> = {};
    MARKETS.forEach((s, i) => {
      const d = c.data[i] ? decodeJupCustody(c.data[i]!) : null;
      if (d) read[s] = d;
    });
    custodies = read;
    cache.custodies = { at: nowMs(), data: read };
  }
  const syms = MARKETS.filter((s) => custodies![s]);
  const o = await get(syms.map((s) => custodies![s]!.dovesAgOracle));
  const readMs = nowMs();
  const out: Partial<Record<Sym, JupTick>> = {};
  syms.forEach((s, i) => {
    const d = o.data[i] ? decodeJupOracle(o.data[i]!) : null;
    const account = custodies![s]!.dovesAgOracle;
    if (d && d.mint === custodies![s]!.mint && d.price > 0) {
      out[s] = { symbol: s, mark: d.price, oracle: d.price, hlTs: d.publishTs, readMs, endpoint: `solana:${account}`, slot: o.slot, account };
    }
  });
  return out;
}

/** The oracle read shared by every caller within `maxAgeMs` (the keeper's pass reads it every pass; the open path reuses it). */
export async function jupTicksNow(maxAgeMs = 2000, read: () => Promise<Partial<Record<Sym, JupTick>>> = () => readJupTicks()): Promise<Partial<Record<Sym, JupTick>>> {
  if (cache.data && Date.now() - cache.at <= maxAgeMs) return cache.data;
  if (cache.inflight) return cache.inflight;
  cache.inflight = read()
    .then((data) => {
      cache.data = data;
      cache.at = Date.now();
      return data;
    })
    .finally(() => {
      cache.inflight = null;
    });
  return cache.inflight;
}

const finalOnly = (rows: VenueCandle[], nowSecs: number): VenueCandle[] => rows.filter((c) => Math.floor(c.time / 1000) + 60 <= nowSecs);

/**
 * The cross-check of each Jupiter pool resolved in the last hour (src/lib/venues/jupiter-check.ts): the keeper's own
 * record against its rule, then Pyth's candles. Kept with the pool (`crossCheck`) for /proof; never changes a side.
 * "agrees" and "disagrees" are final; "unknown" is read again until the lookback ends.
 */
export async function crossCheckJupPools(markets: StoredMarket[], now: number, read: HlCandleRead = JUP_WATCH.read): Promise<HlCheckRun> {
  const run: HlCheckRun = { checked: 0, disagreements: 0, unknown: 0, details: [] };
  for (const m of markets) {
    if (!isJupPool(m) || !m.resolved) continue;
    if (m.crossCheck && m.crossCheck.verdict !== "unknown") continue;
    if (now - Math.max(m.endTs, m.resolved.ts) > HL_CHECK_LOOKBACK_SECS) continue;
    let rows: VenueCandle[] | null = null;
    let err: string | null = null;
    try {
      rows = finalOnly(await read(m.symbol, m.createdAt - 60, m.endTs + 60), now);
    } catch (e) {
      err = (e as Error).message ?? String(e);
    }
    const check: CrossCheck = jupCrossCheck(
      { dir: m.dir, strike: m.strike, createdAt: m.createdAt, endTs: m.endTs, side: m.resolved.side, touch: m.touch ?? null, minPx: m.minPx, maxPx: m.maxPx },
      rows,
      err,
      now,
    );
    m.crossCheck = check;
    markDirty();
    run.checked += 1;
    if (check.verdict === "unknown") run.unknown += 1;
    if (check.verdict === "disagrees") {
      run.disagreements += 1;
      run.details.push({ pda: m.pda, name: m.name, resolved: m.resolved.side, reason: check.reason });
    }
  }
  return run;
}

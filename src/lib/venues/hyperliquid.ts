/**
 * Hyperliquid, read-only, from its public info API (`POST https://api.hyperliquid.xyz/info`, JSON, no key).
 * Behind VENUES.HYPERLIQUID_ENABLED. Shapes are pinned by recorded answers in tests/fixtures/hyperliquid.
 *
 *   positions   {"type":"clearinghouseState","user":"0x…"}: per position `szi` (signed size), `entryPx`,
 *               `positionValue`, `unrealizedPnl`, `marginUsed`, `leverage {type: cross|isolated, value, rawUsd?}`,
 *               `maxLeverage` and `liquidationPx` (null when the account cannot be liquidated at any positive price);
 *               per account `crossMarginSummary.accountValue`, `crossMaintenanceMarginUsed`.
 *   prices      {"type":"metaAndAssetCtxs"}: `markPx` (what Hyperliquid liquidates on) and `oraclePx` per asset,
 *               index-aligned with `universe`, plus each asset's margin table.
 *   candles     {"type":"candleSnapshot","req":{coin,interval:"1m",startTime,endTime}} (ms): TRADE-price candles
 *               (t, T, o, h, l, c, v, n). Hyperliquid publishes no mark-price history, so a touch checked on these is
 *               checked on trades, not on the mark: see ./hyperliquid-check.
 *
 * Liquidation price, worked out from the same read and compared with Hyperliquid's own (both are kept, see LiqRead):
 *
 *   liq = P − side · margin_available / |szi| / (1 − l · side)       side = +1 long, −1 short
 *   l   = 1 / (2 · max leverage of the asset's margin tier)          maintenance = half the initial margin at max leverage
 *   cross:    margin_available = accountValue − crossMaintenanceMarginUsed,  P = positionValue / |szi| (the mark read)
 *   isolated: margin = rawUsd + szi · P, which reduces to  liq = −rawUsd / (szi − |szi| · l)
 *
 * Checked against every SOL, BTC and ETH position in the 20 accounts read on 2026-12-08 (isolated and cross): agreement
 * within 0.01%. Positions past their margin table's first tier use a maintenance deduction this does not model, so
 * for them ours is not worked out.
 */
import { VENUES } from "../../config/venues";
import { distanceToLiqPct } from "../engine/liq";
import type { PerpPosition, Side, Sym } from "../types";
import { SYMBOLS } from "../types";
import { isEvmAddress } from "./meta";
import { liqRead, type LiqRead, type PositionsRead, type Venue, type VenueCandle, type VenueTick } from "./types";

// ---- response shapes ------------------------------------------------------------------------------------------

export interface HlLeverage {
  type: "cross" | "isolated";
  value: number;
  /** Isolated only: the position's USD balance before its value (deposit minus entry notional for a long). */
  rawUsd?: string;
}

export interface HlPosition {
  coin: string;
  szi: string;
  leverage: HlLeverage;
  entryPx: string | null;
  positionValue: string;
  unrealizedPnl: string;
  liquidationPx: string | null;
  marginUsed: string;
  maxLeverage: number;
  [k: string]: unknown;
}

export interface HlMarginSummary {
  accountValue: string;
  totalNtlPos: string;
  totalRawUsd: string;
  totalMarginUsed: string;
}

export interface HlClearinghouseState {
  marginSummary: HlMarginSummary;
  crossMarginSummary: HlMarginSummary;
  crossMaintenanceMarginUsed: string;
  withdrawable?: string;
  assetPositions: { type: string; position: HlPosition }[];
  time?: number;
}

export interface HlAsset {
  name: string;
  szDecimals: number;
  maxLeverage: number;
  marginTableId?: number;
  isDelisted?: boolean;
  [k: string]: unknown;
}

export interface HlAssetCtx {
  markPx: string;
  oraclePx: string;
  midPx?: string | null;
  [k: string]: unknown;
}

export interface HlMarginTable {
  description?: string;
  marginTiers: { lowerBound: string; maxLeverage: number }[];
}

export type HlMetaAndAssetCtxs = [
  { universe: HlAsset[]; marginTables?: [number, HlMarginTable][]; [k: string]: unknown },
  HlAssetCtx[],
];

export interface HlCandle {
  /** Open time, ms. */
  t: number;
  /** Close time, ms. */
  T: number;
  s: string;
  i: string;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string;
  n: number;
}

/** Everything a position read needs from `metaAndAssetCtxs`, per symbol. */
export interface HlMarket {
  mark: number;
  oracle: number;
  maxLeverage: number;
  tiers: { lowerBound: number; maxLeverage: number }[];
}

// ---- pure parsing ---------------------------------------------------------------------------------------------

const num = (x: unknown): number => (x == null || x === "" ? NaN : Number(x));
const isSym = (s: string): s is Sym => (SYMBOLS as string[]).includes(s);

/** SOL, BTC and ETH from `metaAndAssetCtxs`: mark, oracle and margin tiers. A symbol with no usable mark is left out. */
export function parseMarkets(resp: HlMetaAndAssetCtxs): Partial<Record<Sym, HlMarket>> {
  const [meta, ctxs] = resp;
  const tables = new Map((meta.marginTables ?? []).map(([id, t]) => [id, t]));
  const out: Partial<Record<Sym, HlMarket>> = {};
  meta.universe.forEach((a, i) => {
    if (!isSym(a.name) || a.isDelisted) return;
    const ctx = ctxs[i];
    const mark = num(ctx?.markPx);
    const oracle = num(ctx?.oraclePx);
    if (!(mark > 0) || !(oracle > 0)) return;
    const table = a.marginTableId != null ? tables.get(a.marginTableId) : undefined;
    const tiers = (table?.marginTiers ?? [{ lowerBound: "0", maxLeverage: a.maxLeverage }])
      .map((t) => ({ lowerBound: num(t.lowerBound), maxLeverage: Number(t.maxLeverage) }))
      .filter((t) => Number.isFinite(t.lowerBound) && t.maxLeverage > 0)
      .sort((x, y) => x.lowerBound - y.lowerBound);
    out[a.name] = { mark, oracle, maxLeverage: a.maxLeverage, tiers };
  });
  return out;
}

/** Ticks from `metaAndAssetCtxs`. Hyperliquid's answer carries no time of its own: `ts` is our clock. */
export function parseTicks(resp: HlMetaAndAssetCtxs, nowMs: number): Partial<Record<Sym, VenueTick>> {
  const out: Partial<Record<Sym, VenueTick>> = {};
  for (const [s, m] of Object.entries(parseMarkets(resp)) as [Sym, HlMarket][]) out[s] = { symbol: s, mark: m.mark, oracle: m.oracle, ts: nowMs };
  return out;
}

/** What `liqPrice` reads: one position and the account around it. */
export interface HlRawPosition {
  position: HlPosition;
  account: Pick<HlClearinghouseState, "crossMarginSummary" | "crossMaintenanceMarginUsed">;
  /** The asset's margin tiers; without them the asset's own max leverage is taken as a single tier. */
  tiers?: HlMarket["tiers"];
}

/**
 * Our liquidation price for one position (see the header), or undefined when it cannot be worked out here: an
 * unreadable field, or a position past its first margin tier. null: no positive price liquidates it.
 */
export function computeHlLiq(raw: HlRawPosition): number | null | undefined {
  const p = raw.position;
  const szi = num(p.szi);
  const value = num(p.positionValue);
  if (!Number.isFinite(szi) || szi === 0 || !(value > 0)) return undefined;
  const size = Math.abs(szi);
  const tiers = raw.tiers?.length ? raw.tiers : [{ lowerBound: 0, maxLeverage: p.maxLeverage }];
  // Past the first tier Hyperliquid subtracts a maintenance deduction we do not model: not worked out.
  if (tiers.length > 1 && value >= tiers[1].lowerBound) return undefined;
  const maxLev = tiers[0].maxLeverage;
  if (!(maxLev > 0)) return undefined;
  const l = 1 / (2 * maxLev);
  const side = szi > 0 ? 1 : -1;
  let liq: number;
  if (p.leverage?.type === "isolated") {
    const rawUsd = num(p.leverage.rawUsd);
    if (!Number.isFinite(rawUsd)) return undefined;
    liq = -rawUsd / (szi - size * l);
  } else {
    const accountValue = num(raw.account.crossMarginSummary?.accountValue);
    const maintenance = num(raw.account.crossMaintenanceMarginUsed);
    if (!Number.isFinite(accountValue) || !Number.isFinite(maintenance)) return undefined;
    const px = value / size;
    liq = px - (side * (accountValue - maintenance)) / size / (1 - l * side);
  }
  return Number.isFinite(liq) && liq > 0 ? liq : null;
}

export function hlLiqRead(raw: HlRawPosition): LiqRead {
  const reported = num(raw.position.liquidationPx);
  return liqRead(Number.isFinite(reported) ? reported : null, computeHlLiq(raw));
}

/**
 * A `clearinghouseState` answer as Liqback positions (SOL, BTC and ETH perps only), priced at `markets`' marks.
 *
 * Margin, as on Phoenix: an isolated position's margin is its own (`marginUsed`, which includes its unrealised PnL);
 * cross positions share the account's value, so each says how many share it (`marginShared`) and, when more than
 * one does, the account's leverage (`totalNtlPos / accountValue`). Leverage is worked out, not Hyperliquid's
 * `leverage.value`, which is the leverage the trader set and not where the position stands.
 */
export function parseClearinghouse(user: string, state: HlClearinghouseState, markets: Partial<Record<Sym, HlMarket>>): PerpPosition[] {
  const all = (state.assetPositions ?? []).map((a) => a.position).filter((p) => p && num(p.szi) !== 0 && Number.isFinite(num(p.szi)));
  const cross = all.filter((p) => p.leverage?.type !== "isolated");
  const crossValue = num(state.crossMarginSummary?.accountValue);
  const crossNotional = num(state.crossMarginSummary?.totalNtlPos);
  const accountLeverage = cross.length > 1 && crossValue > 0 && crossNotional >= 0 ? crossNotional / crossValue : null;
  const out: PerpPosition[] = [];
  for (const p of all) {
    if (!isSym(p.coin)) continue;
    const m = markets[p.coin];
    if (!m) continue;
    const szi = num(p.szi);
    const side: Side = szi > 0 ? "long" : "short";
    const sizeBase = Math.abs(szi);
    const notionalUsd = sizeBase * m.mark;
    const isolated = p.leverage?.type === "isolated";
    const collateral = isolated ? num(p.marginUsed) : crossValue;
    const collateralUsd = Number.isFinite(collateral) && collateral > 0 ? collateral : 0;
    const shared = isolated ? 1 : cross.length;
    const liq = hlLiqRead({ position: p, account: state, tiers: m.tiers }).price;
    const pnl = num(p.unrealizedPnl);
    const entry = num(p.entryPx);
    out.push({
      id: `${user}:hl:${p.coin}`,
      source: "hyperliquid-live",
      venue: "hyperliquid",
      authority: user,
      symbol: p.coin,
      side,
      sizeBase,
      notionalUsd,
      entryPrice: entry,
      markPrice: m.mark,
      oraclePrice: m.oracle,
      leverage: collateralUsd > 0 ? (shared > 1 && accountLeverage != null ? accountLeverage : notionalUsd / collateralUsd) : 0,
      collateralUsd,
      liqPrice: liq,
      distanceToLiqPct: distanceToLiqPct(side, m.mark, liq),
      unrealizedPnlUsd: Number.isFinite(pnl) ? pnl : Number.isFinite(entry) ? sizeBase * (m.mark - entry) * (side === "long" ? 1 : -1) : 0,
      ...(shared > 1 ? { marginShared: shared } : {}),
      ...(shared > 1 && accountLeverage != null ? { accountLeverage } : {}),
    });
  }
  return out;
}

/** 1-minute trade candles overlapping [startSec, endSec], oldest first, one per minute. */
export function parseCandles(rows: unknown, startSec: number, endSec: number): VenueCandle[] {
  if (!Array.isArray(rows)) throw new Error("Hyperliquid candles: the answer is not a list");
  const byMinute = new Map<number, VenueCandle>();
  for (const c of rows as HlCandle[]) {
    const start = Math.floor(Number(c?.t) / 1000);
    if (!Number.isFinite(start) || start % 60 !== 0) continue;
    if (start + 60 <= startSec || start > endSec) continue;
    const [open, high, low, close] = [c.o, c.h, c.l, c.c].map(num);
    if (![open, high, low, close].every((x) => x > 0)) continue;
    byMinute.set(start, { time: start * 1000, open, high, low, close, basis: "trade" });
  }
  return [...byMinute.keys()].sort((a, b) => a - b).map((k) => byMinute.get(k)!);
}

// ---- HTTP (server-side) ---------------------------------------------------------------------------------------

export class HyperliquidHttpError extends Error {
  constructor(
    public status: number,
    public retryAfterSecs?: number,
  ) {
    super(`Hyperliquid API ${status}`);
  }
}

/**
 * Hyperliquid's 429 says how long to wait (`retry-after`, in seconds); until then nothing in this process asks it again
 * (security review L2). A 429 without the header waits HL_BACKOFF_DEFAULT_SECS; no wait is longer than
 * HL_BACKOFF_MAX_SECS. A refused read is a missed sample to the keeper: the gap it leaves is judged from candles.
 */
export const HL_BACKOFF_DEFAULT_SECS = 5;
export const HL_BACKOFF_MAX_SECS = 60;
const backoff = { until: 0 };

/** Seconds left before Hyperliquid may be asked again (0: now). */
export const hlBackoffSecs = (now: number = Date.now()): number => Math.max(0, Math.ceil((backoff.until - now) / 1000));

/** Tests only: forget a 429's wait. */
export function resetHlBackoff(): void {
  backoff.until = 0;
}

async function hlPost(body: Record<string, unknown>, baseUrl: string, timeoutMs: number): Promise<Response> {
  const wait = hlBackoffSecs();
  if (wait > 0) throw new HyperliquidHttpError(429, wait);
  const res = await fetch(`${baseUrl}/info`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const after = Number(res.headers.get("retry-after")) || undefined;
    if (res.status === 429) backoff.until = Date.now() + Math.min(after ?? HL_BACKOFF_DEFAULT_SECS, HL_BACKOFF_MAX_SECS) * 1000;
    throw new HyperliquidHttpError(res.status, after);
  }
  return res;
}

export async function hlInfo<T>(body: Record<string, unknown>, baseUrl: string = VENUES.HYPERLIQUID_API_URL, timeoutMs = 8000): Promise<T> {
  const res = await hlPost(body, baseUrl, timeoutMs);
  return (await res.json()) as T;
}

/** The endpoint a keeper mark sample is read from, as the touch receipt names it (`ep=` in the memo). */
export const HL_MARK_ENDPOINT = "hl/info:metaAndAssetCtxs";
/** The endpoint a gap in the keeper's samples is judged from (`ep=` on a receipt found in trade candles). */
export const HL_CANDLE_ENDPOINT = "hl/info:candleSnapshot";
/** An answer whose server time is further than this from our clock is not a fresh answer (a cache, a clock fault). */
export const HL_SERVER_SKEW_MS = 15_000;

/**
 * One keeper sample of Hyperliquid's mark. Hyperliquid's info API stamps no time on the mark, so `hlTs` is the time its
 * server sent the answer the mark came in: the HTTP Date header, whole seconds. That is a RESPONSE time. It shows the
 * answer is fresh (within HL_SERVER_SKEW_MS of our clock), not when Hyperliquid computed the mark, and nobody else can
 * read it back later. Null when the answer had none.
 */
export interface HlMarkTick {
  symbol: Sym;
  mark: number;
  oracle: number;
  /** When Hyperliquid's server sent the answer (its Date header), unix seconds, or null. */
  hlTs: number | null;
  /** Our clock when the answer arrived, unix ms. */
  readMs: number;
  endpoint: string;
}

/** Ticks from one `metaAndAssetCtxs` answer and its Date header. */
export function parseHlMarks(resp: HlMetaAndAssetCtxs, dateHeader: string | null | undefined, readMs: number): Partial<Record<Sym, HlMarkTick>> {
  const parsed = dateHeader ? Date.parse(dateHeader) : NaN;
  const hlTs = Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
  const out: Partial<Record<Sym, HlMarkTick>> = {};
  for (const [s, m] of Object.entries(parseMarkets(resp)) as [Sym, HlMarket][]) {
    out[s] = { symbol: s, mark: m.mark, oracle: m.oracle, hlTs, readMs, endpoint: HL_MARK_ENDPOINT };
  }
  return out;
}

/**
 * A sample the touch rule may count: it has Hyperliquid's own time, and that time is within HL_SERVER_SKEW_MS of when
 * we read it. A sample without its venue time cannot go into a receipt that names it.
 */
export const hlMarkUsable = (t: HlMarkTick | null | undefined): t is HlMarkTick & { hlTs: number } =>
  t != null && t.mark > 0 && t.hlTs != null && Math.abs(t.readMs - t.hlTs * 1000) <= HL_SERVER_SKEW_MS;

/** The keeper's mark read: SOL, BTC and ETH in one request (weight 20 of Hyperliquid's 1,200 a minute per IP). */
export async function readHlMarks(baseUrl: string = VENUES.HYPERLIQUID_API_URL, timeoutMs = 4000): Promise<Partial<Record<Sym, HlMarkTick>>> {
  const res = await hlPost({ type: "metaAndAssetCtxs" }, baseUrl, timeoutMs);
  const body = (await res.json()) as HlMetaAndAssetCtxs;
  return parseHlMarks(body, res.headers.get("date"), Date.now());
}

/** The longest window one candle request asks for: 1,000 minutes, well under the 5,000 candles an answer holds. */
const CANDLE_PAGE_MINUTES = 1000;

export async function fetchHlCandles(symbol: Sym, startSec: number, endSec: number, baseUrl?: string): Promise<VenueCandle[]> {
  const out: VenueCandle[] = [];
  for (let from = Math.floor(startSec / 60) * 60; from <= endSec; from += CANDLE_PAGE_MINUTES * 60) {
    const to = Math.min(endSec, from + CANDLE_PAGE_MINUTES * 60 - 1);
    const rows = await hlInfo<unknown>({ type: "candleSnapshot", req: { coin: symbol, interval: "1m", startTime: from * 1000, endTime: to * 1000 } }, baseUrl);
    out.push(...parseCandles(rows, Math.max(startSec, from), to));
  }
  const byMinute = new Map(out.map((c) => [c.time, c]));
  return [...byMinute.keys()].sort((a, b) => a - b).map((k) => byMinute.get(k)!);
}

// ---- cached reads (the route) ---------------------------------------------------------------------------------

const FRESH_MS = 5000;
const STALE_OK_MS = 120_000;
const MARKETS_MS = 2000;

const g = globalThis as unknown as {
  __liqbackHl?: { markets: { at: number; data: Partial<Record<Sym, HlMarket>> } | null; state: Map<string, { at: number; positions: PerpPosition[] }> };
};
const cache = (g.__liqbackHl ??= { markets: null, state: new Map() });

async function markets(): Promise<Partial<Record<Sym, HlMarket>>> {
  const hit = cache.markets;
  if (hit && Date.now() - hit.at < MARKETS_MS) return hit.data;
  const data = parseMarkets(await hlInfo<HlMetaAndAssetCtxs>({ type: "metaAndAssetCtxs" }));
  cache.markets = { at: Date.now(), data };
  return data;
}

/** One Hyperliquid account's SOL/BTC/ETH perps (`user`: a validated 0x address, lower case). Never throws. */
export async function readHyperliquidPositions(user: string): Promise<PositionsRead> {
  const hit = cache.state.get(user);
  if (hit && Date.now() - hit.at < FRESH_MS) return { ok: true, positions: hit.positions, cached: true };
  const usable = hit && Date.now() - hit.at < STALE_OK_MS ? hit : null;
  try {
    const [state, mk] = await Promise.all([hlInfo<HlClearinghouseState>({ type: "clearinghouseState", user }), markets()]);
    const positions = parseClearinghouse(user, state, mk);
    cache.state.set(user, { at: Date.now(), positions });
    if (cache.state.size > 200) cache.state.delete(cache.state.keys().next().value as string);
    // Hyperliquid answers an address it has never seen with an empty account, not a 404.
    const none = (state.assetPositions ?? []).length === 0 && num(state.marginSummary?.accountValue) === 0;
    return { ok: true, positions, ...(none ? { noAccount: true as const } : {}) };
  } catch (e) {
    if (usable) return { ok: true, positions: usable.positions, cached: true, stale: true };
    if (e instanceof HyperliquidHttpError && e.status === 429) return { ok: false, busy: true, ...(e.retryAfterSecs ? { retryAfterSecs: e.retryAfterSecs } : {}) };
    return { ok: false, busy: false };
  }
}

export const hyperliquidVenue: Venue<HlRawPosition> = {
  id: "hyperliquid",
  name: "Hyperliquid",
  chain: "Hyperliquid mainnet",
  isAccount: isEvmAddress,
  positions: (account) => readHyperliquidPositions(account.trim().toLowerCase()),
  async markPrice(symbol) {
    const m = (await markets())[symbol];
    return m ? { symbol, mark: m.mark, oracle: m.oracle, ts: Date.now() } : null;
  },
  candleBasis: "trade",
  candles: (symbol, startSec, endSec) => fetchHlCandles(symbol, startSec, endSec),
  // The info API has no market-wide liquidation list: `userFills` marks a fill `liquidation` only for the account
  // asked about. A tape would need the websocket trade feed and each liquidated account's fills (docs/MULTI_VENUE.md).
  liquidationFills: async () => null,
  liqPrice: hlLiqRead,
};

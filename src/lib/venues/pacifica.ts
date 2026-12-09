/**
 * Pacifica, read-only, from its public REST API (`GET https://api.pacifica.fi/api/v1/…`, JSON, no key). Behind
 * VENUES.PACIFICA_ENABLED. Shapes are pinned by recorded answers in tests/fixtures/pacifica.
 *
 *   positions   /positions?account=<wallet>: per position `symbol`, `side` (bid = long, ask = short), `amount`,
 *               `entry_price`, `margin` (isolated only; "0" on cross), `isolated`, `liquidation_price`.
 *   account     /account?account=<wallet>: `cross_account_equity` (the margin cross positions share), `cross_mmr`.
 *               404 for an account Pacifica has never seen (its positions answer is then an empty list).
 *   prices      /info/prices: per symbol `mark` (what Pacifica liquidates on), `oracle`, and `timestamp` (Pacifica's
 *               own time, ms).
 *   info        /info: per symbol `max_leverage`.
 *   candles     /kline/mark?symbol&interval=1m&start_time&end_time (ms): MARK-price candles, so a touch is checked
 *               on the price Pacifica liquidates on, as on Phoenix. Their `v` and `n` are trade fields: ignored.
 *
 * Liquidation price: Pacifica's own (`liquidation_price`). A negative one means no positive price liquidates the
 * position; it is shown as none. Ours is not worked out: Pacifica's published formula
 *   liq = [P − side · margin / size] / (1 − side / max_leverage / 2)
 * with margin = cross equity less the other positions' maintenance came out 1–48% from Pacifica's figure on every
 * cross position read on 2026-12-09 (docs/MULTI_VENUE.md §8), so Pacifica's figure is used as given.
 *
 * Rate limit: 1,000 credits a minute per IP (the `ratelimit-policy` header; the docs say 100). A position read is two
 * requests (positions and account) plus the shared prices read.
 */
import { VENUES } from "../../config/venues";
import { isSolanaAddress } from "../engine/guards";
import { distanceToLiqPct } from "../engine/liq";
import type { PerpPosition, Side, Sym } from "../types";
import { SYMBOLS } from "../types";
import { liqRead, type LiqRead, type PositionsRead, type Venue, type VenueCandle, type VenueTick } from "./types";

// ---- response shapes ------------------------------------------------------------------------------------------

/** Every Pacifica answer: `{success, data, error, code}`. */
export interface PacEnvelope<T> {
  success: boolean;
  data: T | null;
  error?: string | null;
  code?: number | null;
}

export interface PacMarketInfo {
  symbol: string;
  max_leverage: number;
  isolated_only?: boolean;
  [k: string]: unknown;
}

export interface PacPrice {
  symbol: string;
  mark: string;
  oracle: string;
  mid?: string;
  /** Pacifica's time for the price, unix ms. */
  timestamp: number;
  [k: string]: unknown;
}

export interface PacPosition {
  symbol: string;
  side: "bid" | "ask";
  amount: string;
  entry_price: string;
  /** Isolated positions only; "0" on cross. */
  margin: string;
  isolated: boolean;
  /** Pacifica's estimate; negative when no positive price liquidates the position; null when not applicable. */
  liquidation_price: string | null;
  funding?: string;
  [k: string]: unknown;
}

export interface PacAccount {
  balance: string;
  account_equity: string;
  cross_account_equity: string;
  total_margin_used: string;
  cross_mmr: string;
  positions_count: number;
  [k: string]: unknown;
}

export interface PacCandle {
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
  [k: string]: unknown;
}

/** Everything a position read needs per symbol. */
export interface PacMarket {
  mark: number;
  oracle: number;
  /** Pacifica's time for the price, unix ms. */
  ts: number;
  maxLeverage: number;
}

// ---- pure parsing ---------------------------------------------------------------------------------------------

const num = (x: unknown): number => (x == null || x === "" ? NaN : Number(x));
const isSym = (s: string): s is Sym => (SYMBOLS as string[]).includes(s);

/**
 * Every symbol's mark, oracle, time and max leverage, from `/info/prices` and `/info`. Every symbol, not only SOL,
 * BTC and ETH: a cross account's leverage counts all its positions. A symbol with no usable mark is left out.
 */
export function parsePacMarkets(prices: PacPrice[], info: PacMarketInfo[]): Record<string, PacMarket> {
  const lev = new Map(info.map((i) => [i.symbol, Number(i.max_leverage)]));
  const out: Record<string, PacMarket> = {};
  for (const p of prices) {
    const mark = num(p.mark);
    const oracle = num(p.oracle);
    if (!(mark > 0) || !(oracle > 0)) continue;
    out[p.symbol] = { mark, oracle, ts: Number(p.timestamp), maxLeverage: lev.get(p.symbol) ?? NaN };
  }
  return out;
}

/** SOL, BTC and ETH ticks, stamped with Pacifica's own time (`sourceMs`). */
export function parsePacTicks(markets: Record<string, PacMarket>, nowMs: number): Partial<Record<Sym, VenueTick>> {
  const out: Partial<Record<Sym, VenueTick>> = {};
  for (const s of SYMBOLS) {
    const m = markets[s];
    if (m) out[s] = { symbol: s, mark: m.mark, oracle: m.oracle, ts: nowMs, ...(Number.isFinite(m.ts) ? { sourceMs: m.ts } : {}) };
  }
  return out;
}

/** What `liqPrice` reads: one position. */
export interface PacRawPosition {
  position: PacPosition;
}

/** Pacifica's liquidation price as Liqback reads it: a negative or missing one is none. Ours is not worked out. */
export function pacLiqRead(raw: PacRawPosition): LiqRead {
  const reported = num(raw.position.liquidation_price);
  return liqRead(Number.isFinite(reported) && reported > 0 ? reported : null);
}

const sideOf = (p: PacPosition): Side => (p.side === "bid" ? "long" : "short");

/**
 * A Pacifica account as Liqback positions (SOL, BTC and ETH perps only), priced at `markets`' marks.
 *
 * Margin, as on Phoenix and Hyperliquid: an isolated position's margin is its own (`margin`); cross positions share
 * the account's cross equity, so each says how many share it (`marginShared`) and, when more than one does, the
 * account's leverage (every cross position's notional at the mark, over the cross equity). Pacifica reports no
 * unrealised PnL per position: it is worked out from the entry and the mark.
 */
export function parsePacPositions(
  account: string,
  positions: PacPosition[],
  info: Pick<PacAccount, "cross_account_equity"> | null,
  markets: Record<string, PacMarket>,
): PerpPosition[] {
  const all = positions.filter((p) => p && num(p.amount) > 0);
  const cross = all.filter((p) => !p.isolated);
  const crossEquity = num(info?.cross_account_equity);
  const crossNotional = cross.reduce((sum, p) => sum + num(p.amount) * (markets[p.symbol]?.mark ?? NaN), 0);
  const accountLeverage = cross.length > 1 && crossEquity > 0 && Number.isFinite(crossNotional) ? crossNotional / crossEquity : null;
  const out: PerpPosition[] = [];
  for (const p of all) {
    if (!isSym(p.symbol)) continue;
    const m = markets[p.symbol];
    if (!m) continue;
    const side = sideOf(p);
    const sizeBase = num(p.amount);
    const notionalUsd = sizeBase * m.mark;
    const collateral = p.isolated ? num(p.margin) : crossEquity;
    const collateralUsd = Number.isFinite(collateral) && collateral > 0 ? collateral : 0;
    const shared = p.isolated ? 1 : cross.length;
    const liq = pacLiqRead({ position: p }).price;
    const entry = num(p.entry_price);
    out.push({
      id: `${account}:pc:${p.symbol}${p.isolated ? ":iso" : ""}`,
      source: "pacifica-live",
      venue: "pacifica",
      authority: account,
      symbol: p.symbol,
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
      unrealizedPnlUsd: Number.isFinite(entry) ? sizeBase * (m.mark - entry) * (side === "long" ? 1 : -1) : 0,
      ...(shared > 1 ? { marginShared: shared } : {}),
      ...(shared > 1 && accountLeverage != null ? { accountLeverage } : {}),
    });
  }
  return out;
}

/** 1-minute mark candles overlapping [startSec, endSec], oldest first, one per minute. */
export function parsePacCandles(rows: unknown, startSec: number, endSec: number): VenueCandle[] {
  if (!Array.isArray(rows)) throw new Error("Pacifica candles: the answer is not a list");
  const byMinute = new Map<number, VenueCandle>();
  for (const c of rows as PacCandle[]) {
    const start = Math.floor(Number(c?.t) / 1000);
    if (!Number.isFinite(start) || start % 60 !== 0) continue;
    if (start + 60 <= startSec || start > endSec) continue;
    const [open, high, low, close] = [c.o, c.h, c.l, c.c].map(num);
    if (![open, high, low, close].every((x) => x > 0)) continue;
    byMinute.set(start, { time: start * 1000, open, high, low, close, basis: "mark" });
  }
  return [...byMinute.keys()].sort((a, b) => a - b).map((k) => byMinute.get(k)!);
}

/**
 * Mark candles in the shape the Phoenix checker reads (keeper/verifier.ts `expectedOutcome`: time, markLow,
 * markHigh). Pacifica's candles follow its mark, the price it liquidates on, so the same rule applies unchanged:
 * no band, unlike Hyperliquid's trade candles.
 */
export function asCheckerCandles(candles: VenueCandle[]): { time: number; markLow: number; markHigh: number }[] {
  return candles.filter((c) => c.basis === "mark").map((c) => ({ time: c.time, markLow: c.low, markHigh: c.high }));
}

// ---- HTTP (server-side) ---------------------------------------------------------------------------------------

export class PacificaHttpError extends Error {
  constructor(
    public status: number,
    public retryAfterSecs?: number,
  ) {
    super(`Pacifica API ${status}`);
  }
}

/** One GET; the envelope's `data`. A 404 answers null (an account Pacifica has never seen). */
export async function pacGet<T>(path: string, baseUrl: string = VENUES.PACIFICA_API_URL, timeoutMs = 8000): Promise<T | null> {
  const res = await fetch(`${baseUrl}/api/v1/${path}`, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new PacificaHttpError(res.status, Number(res.headers.get("retry-after")) || undefined);
  const body = (await res.json()) as PacEnvelope<T>;
  if (!body.success) {
    if (body.code === 404) return null;
    throw new PacificaHttpError(body.code ?? 502);
  }
  return body.data;
}

/** The longest window one candle request asks for (1,000 minutes). */
const CANDLE_PAGE_MINUTES = 1000;

export async function fetchPacCandles(symbol: Sym, startSec: number, endSec: number, baseUrl?: string): Promise<VenueCandle[]> {
  const out: VenueCandle[] = [];
  for (let from = Math.floor(startSec / 60) * 60; from <= endSec; from += CANDLE_PAGE_MINUTES * 60) {
    const to = Math.min(endSec, from + CANDLE_PAGE_MINUTES * 60 - 1);
    const rows = await pacGet<unknown>(`kline/mark?symbol=${symbol}&interval=1m&start_time=${from * 1000}&end_time=${to * 1000}`, baseUrl);
    out.push(...parsePacCandles(rows ?? [], Math.max(startSec, from), to));
  }
  const byMinute = new Map(out.map((c) => [c.time, c]));
  return [...byMinute.keys()].sort((a, b) => a - b).map((k) => byMinute.get(k)!);
}

// ---- cached reads (the route) ---------------------------------------------------------------------------------

const FRESH_MS = 5000;
const STALE_OK_MS = 120_000;
const MARKETS_MS = 2000;
/** Max leverage changes rarely: read `/info` once a minute. */
const INFO_MS = 60_000;

const g = globalThis as unknown as {
  __liqbackPac?: {
    info: { at: number; data: PacMarketInfo[] } | null;
    markets: { at: number; data: Record<string, PacMarket> } | null;
    state: Map<string, { at: number; positions: PerpPosition[] }>;
  };
};
const cache = (g.__liqbackPac ??= { info: null, markets: null, state: new Map() });

async function markets(): Promise<Record<string, PacMarket>> {
  const hit = cache.markets;
  if (hit && Date.now() - hit.at < MARKETS_MS) return hit.data;
  if (!cache.info || Date.now() - cache.info.at >= INFO_MS) cache.info = { at: Date.now(), data: (await pacGet<PacMarketInfo[]>("info")) ?? [] };
  const data = parsePacMarkets((await pacGet<PacPrice[]>("info/prices")) ?? [], cache.info.data);
  cache.markets = { at: Date.now(), data };
  return data;
}

/** One Pacifica account's SOL/BTC/ETH perps (`account`: a validated Solana address). Never throws. */
export async function readPacificaPositions(account: string): Promise<PositionsRead> {
  const hit = cache.state.get(account);
  if (hit && Date.now() - hit.at < FRESH_MS) return { ok: true, positions: hit.positions, cached: true };
  const usable = hit && Date.now() - hit.at < STALE_OK_MS ? hit : null;
  try {
    const [positions, info, mk] = await Promise.all([
      pacGet<PacPosition[]>(`positions?account=${encodeURIComponent(account)}`),
      pacGet<PacAccount>(`account?account=${encodeURIComponent(account)}`),
      markets(),
    ]);
    const parsed = parsePacPositions(account, positions ?? [], info, mk);
    cache.state.set(account, { at: Date.now(), positions: parsed });
    if (cache.state.size > 200) cache.state.delete(cache.state.keys().next().value as string);
    // Pacifica answers an account it has never seen with an empty position list and a 404 for the account.
    return { ok: true, positions: parsed, ...(info == null ? { noAccount: true as const } : {}) };
  } catch (e) {
    if (usable) return { ok: true, positions: usable.positions, cached: true, stale: true };
    if (e instanceof PacificaHttpError && e.status === 429) return { ok: false, busy: true, ...(e.retryAfterSecs ? { retryAfterSecs: e.retryAfterSecs } : {}) };
    return { ok: false, busy: false };
  }
}

export const pacificaVenue: Venue<PacRawPosition> = {
  id: "pacifica",
  name: "Pacifica",
  chain: "Pacifica mainnet",
  isAccount: isSolanaAddress,
  positions: (account) => readPacificaPositions(account.trim()),
  async markPrice(symbol) {
    return parsePacTicks(await markets(), Date.now())[symbol] ?? null;
  },
  candleBasis: "mark",
  candles: (symbol, startSec, endSec) => fetchPacCandles(symbol, startSec, endSec),
  // No market-wide liquidation feed: liquidations stream per account on the websocket only, and the public trades
  // list (`/trades`, the last 40) marks a liquidation's `cause` with no account or transaction (docs/MULTI_VENUE.md).
  liquidationFills: async () => null,
  liqPrice: pacLiqRead,
};

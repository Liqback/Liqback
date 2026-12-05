/**
 * A Phoenix wallet's recent past, read on the server: its liquidated
 * positions and the liquidation fills that closed them (mainnet, read-only,
 * public API, no key).
 *
 *   GET /v1/users/{wallet}/positions?traderPdaIndex=0&status=closed&limit=50   (traderPdaIndex is required)
 *   GET /v1/users/{wallet}/liquidation-history?limit=50
 *
 * Two things the live API taught us (probed 2026-12-05):
 *   - In liquidation-history, `side` is the liquidation order's side, not the position's: a liquidated
 *     short and a liquidated long both read "LONG". The position's side comes from `positions[].side`.
 *   - An address Phoenix has never seen answers 404 {"error":"User not found"} (or "Trader not found").
 *     That is "no Phoenix account", not a failure.
 *
 * Nothing here caches: callers do (the replay service keeps a wallet's read for 60 s).
 */
import { REPLAY_FETCH } from "../../config/replay";
import { PhoenixHttpError } from "../adapters/phoenix";
import { SYMBOLS, type Side, type Sym } from "../types";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";
/** A first 429 whose Retry-After is this short or shorter is waited out once. */
const RETRY_WAIT_MAX_SECS = 2;

/** One row of GET /positions. Numbers arrive as strings. */
export interface PhoenixClosedPositionRaw {
  positionId?: string;
  marketSymbol?: string;
  side?: string;
  subaccountIndex?: number;
  status?: string;
  openedAt?: string;
  closedAt?: string | null;
  closeKey?: { slot?: number; slotIndex?: number; eventIndex?: number } | null;
  closeReason?: string | null;
  entrySize?: string;
  avgEntryPrice?: string;
  avgExitPrice?: string | null;
  netPnl?: string;
  [k: string]: unknown;
}

export interface PhoenixPositionsPage {
  data?: PhoenixClosedPositionRaw[];
  nextCursor?: string | null;
  hasMore?: boolean;
}

/** One row of GET /liquidation-history. */
export interface PhoenixLiquidationEventRaw {
  symbol?: string;
  timestamp?: number;
  signature?: string;
  slot?: number;
  subaccountIndex?: number;
  /** The liquidation ORDER's side. Never use it as the position's side. */
  side?: string;
  size?: string;
  price?: string;
  [k: string]: unknown;
}

export interface PhoenixLiquidationPage {
  data?: PhoenixLiquidationEventRaw[];
  nextCursor?: string | null;
  hasMore?: boolean;
}

/** A liquidated SOL/BTC/ETH position. `side` is the position's own. */
export interface LiquidatedPosition {
  positionId: string;
  symbol: Sym;
  side: Side;
  subaccountIndex: number | null;
  openedAtMs: number;
  closedAtMs: number;
  /** Slot of the closing event, when Phoenix gives it. */
  closeSlot: number | null;
  /** Base units at entry. */
  size: number;
  entryPrice: number;
  /** Average exit fill: the price the liquidation actually closed at. */
  exitPrice: number;
  /** Realised PnL after fees and funding, USD. */
  netPnl: number;
}

export interface LiquidationEvent {
  symbol: string;
  timestampMs: number;
  signature: string;
  slot: number | null;
  subaccountIndex: number | null;
  price: number;
  size: number;
}

/** How a read went wrong: Phoenix asked us to slow down, or it failed. */
export type HistoryFailure = { ok: false; busy: true; retryAfterSecs?: number } | { ok: false; busy: false };

export type LiquidatedPositionsRead =
  | {
      ok: true;
      /** The address has no Phoenix trader account. */
      noAccount: boolean;
      positions: LiquidatedPosition[];
      /** Closed positions looked at, liquidated or not ("checked your last N closed positions"). */
      scannedPositions: number;
      pagesRead: number;
      /** Phoenix has older closed positions than the pages read. */
      moreHistory: boolean;
      /** A later page failed: the scan stopped early, with what was read so far. */
      partial: boolean;
    }
  | HistoryFailure;

export type LiquidationEventsRead = { ok: true; noAccount: boolean; events: LiquidationEvent[] } | HistoryFailure;

/** Reads a path of the Phoenix API and returns its JSON, or throws PhoenixHttpError. */
export type PhoenixGetter = (path: string) => Promise<unknown>;

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const isSym = (s: unknown): s is Sym => typeof s === "string" && (SYMBOLS as string[]).includes(s);
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const intOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/** "User not found" / "Trader not found": the address has never traded on Phoenix. */
export function isNoAccountError(e: unknown): boolean {
  return e instanceof PhoenixHttpError && e.status === 404 && /\b(trader|user) not found\b/i.test(e.message);
}

function failureOf(e: unknown): HistoryFailure {
  if (e instanceof PhoenixHttpError && e.status === 429) {
    return { ok: false, busy: true, ...(e.retryAfterSecs ? { retryAfterSecs: e.retryAfterSecs } : {}) };
  }
  return { ok: false, busy: false };
}

async function getOnce(path: string, timeoutMs: number): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${PHOENIX_URL}${path}`, { headers: { accept: "application/json" }, signal: ctl.signal, cache: "no-store" });
    if (!res.ok) {
      const retry = Number(res.headers.get("retry-after")) || undefined;
      // The body says whether a 404 is "no such user" or something else.
      let message: string | undefined;
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body?.error === "string") message = body.error.slice(0, 120);
      } catch {
        // not JSON
      }
      throw new PhoenixHttpError(res.status, retry, message);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** The live Phoenix API. A 429 that asks for two seconds or less is waited out once. */
export const phoenixGetJson: PhoenixGetter = async (path) => {
  try {
    return await getOnce(path, 8000);
  } catch (e) {
    if (!(e instanceof PhoenixHttpError) || e.status !== 429) throw e;
    const wait = e.retryAfterSecs ?? 1;
    if (wait > RETRY_WAIT_MAX_SECS) throw e;
    await new Promise((r) => setTimeout(r, wait * 1000));
    return getOnce(path, 8000);
  }
};

/** Liquidated SOL/BTC/ETH rows of one positions page; anything malformed is dropped. */
export function parseLiquidatedPositions(rows: readonly PhoenixClosedPositionRaw[]): LiquidatedPosition[] {
  const out: LiquidatedPosition[] = [];
  for (const r of rows) {
    if (!r || r.closeReason !== "liquidated" || !isSym(r.marketSymbol)) continue;
    const side = typeof r.side === "string" ? r.side.toLowerCase() : "";
    if (side !== "long" && side !== "short") continue;
    const openedAtMs = Date.parse(r.openedAt ?? "");
    const closedAtMs = Date.parse(r.closedAt ?? "");
    const entryPrice = num(r.avgEntryPrice);
    const exitPrice = num(r.avgExitPrice);
    const size = num(r.entrySize);
    const netPnl = num(r.netPnl);
    if (![openedAtMs, closedAtMs, entryPrice, exitPrice, size, netPnl].every(Number.isFinite)) continue;
    if (entryPrice <= 0 || exitPrice <= 0 || size <= 0 || closedAtMs < openedAtMs) continue;
    out.push({
      positionId: typeof r.positionId === "string" && r.positionId ? r.positionId : `${r.marketSymbol}-${closedAtMs}`,
      symbol: r.marketSymbol,
      side,
      subaccountIndex: intOrNull(r.subaccountIndex),
      openedAtMs,
      closedAtMs,
      closeSlot: intOrNull(r.closeKey?.slot),
      size,
      entryPrice,
      exitPrice,
      netPnl,
    });
  }
  return out;
}

export function parseLiquidationEvents(rows: readonly PhoenixLiquidationEventRaw[]): LiquidationEvent[] {
  const out: LiquidationEvent[] = [];
  for (const r of rows) {
    if (!r || typeof r.symbol !== "string" || typeof r.signature !== "string" || !SIGNATURE.test(r.signature)) continue;
    const ts = num(r.timestamp);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    out.push({
      symbol: r.symbol,
      // Seconds on the wire; tolerate milliseconds should that ever change.
      timestampMs: ts > 1e12 ? ts : ts * 1000,
      signature: r.signature,
      slot: intOrNull(r.slot),
      subaccountIndex: intOrNull(r.subaccountIndex),
      price: num(r.price),
      size: num(r.size),
    });
  }
  return out;
}

/**
 * The wallet's liquidated SOL/BTC/ETH positions among its most recent closed ones: follows
 * `nextCursor` for at most `maxPages` pages (8 by default) and stops early. A failure on the first
 * page fails the read; a failure on a later page keeps what was read and says so (`partial`).
 */
export async function fetchLiquidatedPositions(
  wallet: string,
  opts: { get?: PhoenixGetter; maxPages?: number; pageLimit?: number; pauseMs?: number } = {},
): Promise<LiquidatedPositionsRead> {
  const get = opts.get ?? phoenixGetJson;
  const maxPages = Math.max(1, Math.min(REPLAY_FETCH.maxPages, opts.maxPages ?? REPLAY_FETCH.maxPages));
  const limit = Math.max(1, Math.min(50, opts.pageLimit ?? REPLAY_FETCH.pageLimit));
  const pauseMs = opts.pauseMs ?? 150;

  const positions: LiquidatedPosition[] = [];
  let scanned = 0;
  let pagesRead = 0;
  let cursor: string | null = null;
  let partial = false;

  while (pagesRead < maxPages) {
    const q = new URLSearchParams({ traderPdaIndex: "0", status: "closed", limit: String(limit) });
    if (cursor) q.set("cursor", cursor);
    let page: PhoenixPositionsPage;
    try {
      page = ((await get(`/v1/users/${encodeURIComponent(wallet)}/positions?${q.toString()}`)) ?? {}) as PhoenixPositionsPage;
    } catch (e) {
      if (pagesRead === 0) {
        if (isNoAccountError(e)) {
          return { ok: true, noAccount: true, positions: [], scannedPositions: 0, pagesRead: 0, moreHistory: false, partial: false };
        }
        return failureOf(e);
      }
      partial = true;
      break;
    }
    pagesRead++;
    const rows = Array.isArray(page.data) ? page.data : [];
    scanned += rows.length;
    positions.push(...parseLiquidatedPositions(rows));
    const next = page.hasMore && typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : null;
    // A cursor that does not move would loop: stop.
    cursor = next && next !== cursor ? next : null;
    if (!cursor) break;
    if (pagesRead < maxPages && pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
  }

  return { ok: true, noAccount: false, positions, scannedPositions: scanned, pagesRead, moreHistory: cursor != null, partial };
}

/** The wallet's most recent liquidation fills (one page of 50). */
export async function fetchLiquidationEvents(wallet: string, opts: { get?: PhoenixGetter } = {}): Promise<LiquidationEventsRead> {
  const get = opts.get ?? phoenixGetJson;
  try {
    const page = ((await get(`/v1/users/${encodeURIComponent(wallet)}/liquidation-history?limit=50`)) ?? {}) as PhoenixLiquidationPage;
    return { ok: true, noAccount: false, events: parseLiquidationEvents(Array.isArray(page.data) ? page.data : []) };
  } catch (e) {
    if (isNoAccountError(e)) return { ok: true, noAccount: true, events: [] };
    return failureOf(e);
  }
}

/**
 * Pairs each liquidated position with the fill that closed it: same market (and subaccount when both
 * say), then the same slot, else the nearest timestamp within `toleranceSecs` of `closedAt`. Each fill
 * is used once. A position with no match maps to null ("liquidation tx unavailable").
 */
export function matchLiquidationEvents(
  positions: readonly LiquidatedPosition[],
  events: readonly LiquidationEvent[],
  toleranceSecs: number = REPLAY_FETCH.matchToleranceSecs,
): Map<string, LiquidationEvent | null> {
  const used = new Set<number>();
  const out = new Map<string, LiquidationEvent | null>();
  for (const p of positions) {
    let best = -1;
    let bestScore = Infinity;
    events.forEach((e, i) => {
      if (used.has(i) || e.symbol !== p.symbol) return;
      if (p.subaccountIndex != null && e.subaccountIndex != null && p.subaccountIndex !== e.subaccountIndex) return;
      const dt = Math.abs(e.timestampMs - p.closedAtMs) / 1000;
      const sameSlot = p.closeSlot != null && e.slot != null && p.closeSlot === e.slot;
      if (!sameSlot && dt > toleranceSecs) return;
      // Same slot always wins; then the closest in time.
      const score = (sameSlot ? 0 : 1e9) + dt;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best >= 0) used.add(best);
    out.set(p.positionId, best >= 0 ? events[best] : null);
  }
  return out;
}

/**
 * Wick Tape (F3), the pure part: Phoenix fill rows → a 24-hour liquidation
 * count by asset, plus the latest liquidations. No I/O here; the paging loop
 * is ./collect.ts and the keeper job is keeper/tape.ts.
 *
 * Sign rule (verified against `positions[].side`, see scripts/verify-tape-sign.ts):
 * a fill row is from the liquidated account's side of the trade, so
 * `baseQty > 0` means the liquidation bought back a SHORT, and `baseQty < 0`
 * means it sold a LONG.
 *
 * A liquidation can fill against several makers, so one liquidation
 * transaction can be several fill rows. The headline counts fill rows (labelled
 * "liquidation fills"); `txs` counts distinct liquidation transactions, and the
 * latest list shows one row per transaction.
 */
import {
  LIQUIDATION_INSTRUCTION,
  TAPE_LATEST_ROWS,
  TAPE_STALE_SECS,
  TAPE_WINDOW_SECS,
} from "../../config/tape";
import { SYMBOLS, type Sym } from "../types";

/** One row of `GET /v1/trades/{SYM}/fills` (Phoenix OpenAPI `FillRecord`). Quantities are decimal strings. */
export interface PhoenixFill {
  marketSymbol: string;
  baseQty: string;
  quoteQty: string;
  price: string;
  /** ISO 8601. */
  timestamp: string;
  transactionSignature: string;
  instructionType: string;
}

/** Phoenix OpenAPI `FillsResponse`: newest first. */
export interface FillsPage {
  data: PhoenixFill[];
  hasMore: boolean;
  nextCursor?: string | null;
  prevCursor?: string | null;
}

export type LiquidatedSide = "long" | "short";

/** A liquidation fill, parsed. */
export interface LiquidationFill {
  asset: Sym;
  /** Unix seconds. */
  ts: number;
  liquidated: LiquidatedSide;
  /** Absolute base quantity. */
  baseQty: number;
  /** Absolute quote quantity (USD). */
  notionalUsd: number;
  sig: string;
}

/** One liquidation transaction in the latest list (its fills added up). */
export interface TapeRow {
  /** Unix seconds of its newest fill. */
  ts: number;
  asset: Sym;
  liquidated: LiquidatedSide;
  baseQty: number;
  notionalUsd: number;
  /** Average fill price: notional / base quantity. */
  price: number;
  fills: number;
  sig: string;
}

export interface TapeAssetStat {
  /** Liquidation fill rows in the window. */
  fills: number;
  /** Distinct liquidation transactions in the window. */
  txs: number;
  notionalUsd: number;
  /** Paging reached the start of the window. When false the counts are a lower bound. */
  complete: boolean;
  /** Pages read for this asset. */
  pages: number;
}

export interface TapeSnapshot {
  /** Unix seconds: when the pass finished reading. */
  asOf: number;
  /** Unix seconds: the window is [windowStart, windowEnd). */
  windowStart: number;
  windowEnd: number;
  byAsset: Record<Sym, TapeAssetStat>;
  total: { fills: number; txs: number; notionalUsd: number; complete: boolean };
  /** Newest first, one row per liquidation transaction. */
  latest: TapeRow[];
  /** Phoenix requests the pass made (retries included). */
  requests: number;
  source: "phoenix-mainnet";
}

export type TapeStatus = "fresh" | "stale" | "unavailable";

const num = (s: unknown): number => (typeof s === "string" || typeof s === "number" ? Number(s) : NaN);

/** The liquidated position's side from a liquidation fill's `baseQty`, or null for a zero/unreadable quantity. */
export function liquidatedSide(baseQty: number): LiquidatedSide | null {
  if (!Number.isFinite(baseQty) || baseQty === 0) return null;
  return baseQty > 0 ? "short" : "long";
}

/** "SOL", "SOL-PERP" → "SOL"; anything else → null. */
export function fillAsset(marketSymbol: unknown): Sym | null {
  if (typeof marketSymbol !== "string") return null;
  const base = marketSymbol.toUpperCase().replace(/-PERP$/, "");
  return (SYMBOLS as string[]).includes(base) ? (base as Sym) : null;
}

/** Unix seconds of a fill, or NaN. */
export const fillTs = (f: Pick<PhoenixFill, "timestamp">): number => Date.parse(f.timestamp) / 1000;

/**
 * A fill row as a liquidation, or null when it is not a liquidation of `asset`
 * or cannot be read. The page's own asset wins: a row for another market is dropped.
 */
export function parseLiquidation(f: PhoenixFill, asset: Sym): LiquidationFill | null {
  if (!f || f.instructionType !== LIQUIDATION_INSTRUCTION) return null;
  if (fillAsset(f.marketSymbol) !== asset) return null;
  const base = num(f.baseQty);
  const quote = num(f.quoteQty);
  const side = liquidatedSide(base);
  const ts = fillTs(f);
  if (!side || !Number.isFinite(quote) || !Number.isFinite(ts) || typeof f.transactionSignature !== "string") return null;
  return { asset, ts, liquidated: side, baseQty: Math.abs(base), notionalUsd: Math.abs(quote), sig: f.transactionSignature };
}

/**
 * What one page adds for `asset`: its liquidations inside [startSecs, endSecs),
 * and whether paging is finished for this asset (no more pages, or the page
 * already reaches back past the start of the window).
 */
export function readPage(
  page: FillsPage,
  asset: Sym,
  startSecs: number,
  endSecs: number,
): { liquidations: LiquidationFill[]; done: boolean; nextCursor: string | null } {
  const rows = Array.isArray(page?.data) ? page.data : [];
  const liquidations: LiquidationFill[] = [];
  let oldest = Infinity;
  for (const f of rows) {
    const ts = fillTs(f);
    if (Number.isFinite(ts)) oldest = Math.min(oldest, ts);
    const l = parseLiquidation(f, asset);
    if (l && l.ts >= startSecs && l.ts < endSecs) liquidations.push(l);
  }
  const nextCursor = typeof page?.nextCursor === "string" && page.nextCursor ? page.nextCursor : null;
  const done = rows.length === 0 || !page.hasMore || nextCursor === null || oldest < startSecs;
  return { liquidations, done, nextCursor };
}

/** Fills of one liquidation transaction become one row. A transaction with fills of both signs gives one row per side. */
export function groupLatest(fills: LiquidationFill[], n = TAPE_LATEST_ROWS): TapeRow[] {
  const byKey = new Map<string, TapeRow>();
  for (const f of fills) {
    const key = `${f.sig}:${f.asset}:${f.liquidated}`;
    const row = byKey.get(key);
    if (row) {
      row.ts = Math.max(row.ts, f.ts);
      row.baseQty += f.baseQty;
      row.notionalUsd += f.notionalUsd;
      row.fills += 1;
    } else {
      byKey.set(key, { ts: f.ts, asset: f.asset, liquidated: f.liquidated, baseQty: f.baseQty, notionalUsd: f.notionalUsd, price: 0, fills: 1, sig: f.sig });
    }
  }
  return [...byKey.values()]
    .map((r) => ({ ...r, price: r.baseQty > 0 ? r.notionalUsd / r.baseQty : 0 }))
    .sort((a, b) => b.ts - a.ts || a.sig.localeCompare(b.sig))
    .slice(0, Math.max(0, n));
}

export interface AssetRead {
  liquidations: LiquidationFill[];
  complete: boolean;
  pages: number;
}

/** The snapshot the keeper stores, from what a pass read for each asset. */
export function summarizeTape(args: {
  reads: Record<Sym, AssetRead>;
  asOf: number;
  windowStart: number;
  windowEnd: number;
  requests: number;
}): TapeSnapshot {
  const byAsset = {} as Record<Sym, TapeAssetStat>;
  const all: LiquidationFill[] = [];
  for (const s of SYMBOLS) {
    const r = args.reads[s] ?? { liquidations: [], complete: false, pages: 0 };
    // No de-duplication: two fills of one liquidation can be identical (same maker size, same
    // price, same transaction). Phoenix pages by cursor, so pages do not overlap.
    const fills = r.liquidations;
    all.push(...fills);
    byAsset[s] = {
      fills: fills.length,
      txs: new Set(fills.map((l) => l.sig)).size,
      notionalUsd: round2(fills.reduce((t, l) => t + l.notionalUsd, 0)),
      complete: r.complete,
      pages: r.pages,
    };
  }
  const stats = SYMBOLS.map((s) => byAsset[s]);
  return {
    asOf: args.asOf,
    windowStart: args.windowStart,
    windowEnd: args.windowEnd,
    byAsset,
    total: {
      fills: stats.reduce((t, a) => t + a.fills, 0),
      txs: stats.reduce((t, a) => t + a.txs, 0),
      notionalUsd: round2(stats.reduce((t, a) => t + a.notionalUsd, 0)),
      complete: stats.every((a) => a.complete),
    },
    latest: groupLatest(all).map((r) => ({ ...r, baseQty: round6(r.baseQty), notionalUsd: round2(r.notionalUsd), price: round6(r.price) })),
    requests: args.requests,
    source: "phoenix-mainnet",
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** "fresh" while the snapshot is under TAPE_STALE_SECS old; "stale" after; "unavailable" when there is none. */
export function tapeStatus(tape: TapeSnapshot | null | undefined, nowSecs: number): TapeStatus {
  if (!isTapeSnapshot(tape)) return "unavailable";
  return nowSecs - tape.asOf > TAPE_STALE_SECS ? "stale" : "fresh";
}

/** A structural check of what came over the wire (an old keeper has no `tape`). */
export function isTapeSnapshot(t: unknown): t is TapeSnapshot {
  const x = t as TapeSnapshot | null | undefined;
  return Boolean(
    x &&
      typeof x === "object" &&
      Number.isFinite(x.asOf) &&
      x.byAsset &&
      SYMBOLS.every((s) => x.byAsset[s] && Number.isFinite(x.byAsset[s].fills)) &&
      x.total &&
      Number.isFinite(x.total.fills) &&
      Array.isArray(x.latest),
  );
}

/**
 * The tape in `/api/health` (P0-2): status, age and the headline. A stale or
 * missing tape carries no numbers, so nothing downstream can show an old count as current.
 */
/** The Wick Tape line of `/api/health`: its state and age, with numbers only while fresh. */
export interface TapeHealth {
  status: TapeStatus;
  asOf: number | null;
  ageSecs: number | null;
  fills?: number;
  notionalUsd?: number;
  complete?: boolean;
}

export function tapeHealth(tape: TapeSnapshot | null | undefined, nowSecs: number): TapeHealth {
  const status = tapeStatus(tape, nowSecs);
  if (!isTapeSnapshot(tape)) return { status, asOf: null, ageSecs: null };
  const base = { status, asOf: tape.asOf, ageSecs: Math.max(0, Math.floor(nowSecs - tape.asOf)) };
  return status === "fresh" ? { ...base, fills: tape.total.fills, notionalUsd: tape.total.notionalUsd, complete: tape.total.complete } : base;
}

/** The look-back window for a pass that starts at `nowMs`. */
export function tapeWindow(nowMs: number): { startMs: number; endMs: number } {
  return { startMs: nowMs - TAPE_WINDOW_SECS * 1000, endMs: nowMs };
}

/** A Solana MAINNET transaction on Solscan (the tape is Phoenix mainnet data; cover pools use the devnet link in lib/config). */
export const solscanMainnetTx = (sig: string): string => `https://solscan.io/tx/${encodeURIComponent(sig)}`;

/** $1.32M, $97.4K, $812. */
export function fmtCompactUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${Math.round(a)}`;
}

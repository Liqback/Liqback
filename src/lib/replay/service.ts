/**
 * The server side of Liqback Replay: read a wallet's liquidations from Phoenix,
 * pair them with their fills, and run the model. A wallet's answer is kept for
 * 60 s, and concurrent requests for the same wallet share one read, so the
 * example chips cost Phoenix almost nothing. Prices come only from Phoenix,
 * never from the caller.
 */
import { REPLAY, REPLAY_FETCH, type ReplayConfig } from "../../config/replay";
import {
  fetchLiquidatedPositions,
  fetchLiquidationEvents,
  matchLiquidationEvents,
  type LiquidatedPositionsRead,
  type LiquidationEventsRead,
  type PhoenixGetter,
} from "../phoenix/history";
import { replayRow, replayTotals, type ReplayRow, type ReplayTotals } from "./model";

export interface ReplayResult {
  ok: true;
  wallet: string;
  /** When Phoenix was read, ms. */
  asOf: number;
  /** The address has no Phoenix trader account. */
  noAccount: boolean;
  scannedPositions: number;
  pagesRead: number;
  /** Phoenix has older closed positions than were checked. */
  moreHistory: boolean;
  /** A later page failed, so fewer positions were checked than usual. */
  partial: boolean;
  /** The liquidation fills could not be read: rows show "liquidation tx unavailable". */
  eventsUnavailable: boolean;
  rows: ReplayRow[];
  totals: ReplayTotals;
  model: Pick<ReplayConfig, "strikeBuffer" | "priceMult" | "priceFloor" | "priceCap" | "maxPayoutUsdc" | "sigma">;
  /** Served from the last good read because Phoenix is busy right now. */
  stale?: true;
}

export type ReplayAnswer = ReplayResult | { ok: false; busy: true; retryAfterSecs?: number } | { ok: false; busy: false };

/** Pure: the replay for a wallet from what Phoenix returned. */
export function buildReplay(
  wallet: string,
  positionsRead: Extract<LiquidatedPositionsRead, { ok: true }>,
  eventsRead: LiquidationEventsRead | null,
  asOf: number,
  cfg: ReplayConfig = REPLAY,
): ReplayResult {
  const events = eventsRead?.ok ? eventsRead.events : [];
  const matched = matchLiquidationEvents(positionsRead.positions, events);
  const rows = positionsRead.positions
    .map((p) =>
      replayRow(
        {
          positionId: p.positionId,
          symbol: p.symbol,
          side: p.side,
          openedAtMs: p.openedAtMs,
          closedAtMs: p.closedAtMs,
          size: p.size,
          entryPrice: p.entryPrice,
          exitPrice: p.exitPrice,
          netPnl: p.netPnl,
          txSignature: matched.get(p.positionId)?.signature ?? null,
        },
        cfg,
      ),
    )
    .sort((a, b) => b.closedAtMs - a.closedAtMs);
  return {
    ok: true,
    wallet,
    asOf,
    noAccount: positionsRead.noAccount,
    scannedPositions: positionsRead.scannedPositions,
    pagesRead: positionsRead.pagesRead,
    moreHistory: positionsRead.moreHistory,
    partial: positionsRead.partial,
    eventsUnavailable: rows.length > 0 && !(eventsRead?.ok ?? false),
    rows,
    totals: replayTotals(rows),
    model: {
      strikeBuffer: cfg.strikeBuffer,
      priceMult: cfg.priceMult,
      priceFloor: cfg.priceFloor,
      priceCap: cfg.priceCap,
      maxPayoutUsdc: cfg.maxPayoutUsdc,
      sigma: cfg.sigma,
    },
  };
}

/** Reads Phoenix for `wallet` (an already-validated address) and builds the replay. Never throws. */
export async function readReplay(wallet: string, opts: { get?: PhoenixGetter; now?: () => number } = {}): Promise<ReplayAnswer> {
  const now = opts.now ?? Date.now;
  try {
    const positions = await fetchLiquidatedPositions(wallet, { get: opts.get });
    if (!positions.ok) return positions;
    // The fills are only needed for the Solscan links, and only when there is something to link.
    const events = positions.positions.length > 0 ? await fetchLiquidationEvents(wallet, { get: opts.get }) : null;
    return buildReplay(wallet, positions, events, now());
  } catch {
    return { ok: false, busy: false };
  }
}

const cache = new Map<string, { at: number; result: ReplayResult }>();
const inFlight = new Map<string, Promise<ReplayAnswer>>();
/** A busy Phoenix may be answered with a read this old, marked stale. */
const STALE_OK_MS = 10 * 60_000;
const CACHE_MAX = 300;

/** `readReplay` with the 60 s cache, shared in-flight reads, and a stale answer while Phoenix is busy. */
export async function getReplay(wallet: string): Promise<ReplayAnswer> {
  const hit = cache.get(wallet);
  if (hit && Date.now() - hit.at < REPLAY_FETCH.cacheSecs * 1000) return hit.result;
  const pending = inFlight.get(wallet);
  if (pending) return pending;

  const read = readReplay(wallet).then((answer) => {
    if (answer.ok) {
      cache.delete(wallet);
      cache.set(wallet, { at: Date.now(), result: answer });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
      return answer;
    }
    if (answer.busy && hit && Date.now() - hit.at < STALE_OK_MS) return { ...hit.result, stale: true as const };
    return answer;
  });
  inFlight.set(wallet, read);
  try {
    return await read;
  } finally {
    inFlight.delete(wallet);
  }
}

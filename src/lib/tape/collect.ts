/**
 * Wick Tape (F3), the paging loop: read Phoenix's fills feed for SOL, BTC and
 * ETH back to the start of the 24-hour window, inside a hard request budget.
 *
 * - Assets are read round-robin, one page each per round, so a busy market
 *   cannot use up the budget before a quiet one is read at all.
 * - A 429 is waited out (its Retry-After, capped) a few times per pass; a longer
 *   wait, or any other failure, ends the pass with no snapshot, and the keeper
 *   keeps showing its last good one (marked stale once it is 30 minutes old).
 * - Running out of budget is not a failure: the snapshot is published with
 *   `complete: false` for the assets it did not finish, and the page shows
 *   their counts as lower bounds.
 */
import {
  TAPE_DEFAULT_RETRY_SECS,
  TAPE_MAX_REQUESTS,
  TAPE_MAX_RETRIES,
  TAPE_MAX_RETRY_AFTER_SECS,
  TAPE_PAGE_LIMIT,
  TAPE_SPACING_MS,
} from "../../config/tape";
import { phoenixGet, PhoenixHttpError } from "../adapters/phoenix";
import { SYMBOLS, type Sym } from "../types";
import { readPage, summarizeTape, tapeWindow, type AssetRead, type FillsPage, type TapeSnapshot } from "./tape";

export interface CollectOptions {
  baseUrl: string;
  nowMs: number;
  /** Max requests in this pass, retries included. */
  budget?: number;
  pageLimit?: number;
  spacingMs?: number;
  maxRetries?: number;
  maxRetryAfterSecs?: number;
  /** GET a path on the Phoenix API. Defaults to the server adapter (honours 429 + Retry-After as a PhoenixHttpError). */
  fetchPage?: (path: string) => Promise<FillsPage>;
  sleep?: (ms: number) => Promise<void>;
  /** Every page as it arrives (the smoke run recounts them on its own). */
  onPage?: (asset: Sym, page: FillsPage) => void;
  /** Clock for `asOf` (unix ms). Defaults to Date.now. */
  clock?: () => number;
}

export type CollectResult =
  | { ok: true; tape: TapeSnapshot }
  | { ok: false; error: string; requests: number; retryAfterSecs?: number };

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The fills path for one page. */
export function fillsPath(asset: Sym, opts: { limit: number; startMs: number; endMs: number; cursor: string | null }): string {
  const q = new URLSearchParams({ limit: String(opts.limit), startTime: String(opts.startMs), endTime: String(opts.endMs) });
  if (opts.cursor) q.set("cursor", opts.cursor);
  return `/v1/trades/${asset}/fills?${q.toString()}`;
}

export async function collectTape(o: CollectOptions): Promise<CollectResult> {
  const budget = Math.max(0, Math.floor(o.budget ?? TAPE_MAX_REQUESTS));
  const limit = o.pageLimit ?? TAPE_PAGE_LIMIT;
  const spacing = o.spacingMs ?? TAPE_SPACING_MS;
  const maxRetries = o.maxRetries ?? TAPE_MAX_RETRIES;
  const maxWait = o.maxRetryAfterSecs ?? TAPE_MAX_RETRY_AFTER_SECS;
  const sleep = o.sleep ?? defaultSleep;
  const clock = o.clock ?? Date.now;
  const get = o.fetchPage ?? ((path: string) => phoenixGet<FillsPage>(o.baseUrl, path, 15_000));

  const { startMs, endMs } = tapeWindow(o.nowMs);
  const startSecs = startMs / 1000;
  const endSecs = endMs / 1000;
  const reads = Object.fromEntries(
    SYMBOLS.map((s): [Sym, AssetRead] => [s, { liquidations: [], complete: false, pages: 0 }]),
  ) as Record<Sym, AssetRead>;
  const cursors = Object.fromEntries(SYMBOLS.map((s) => [s, null])) as Record<Sym, string | null>;
  const seenCursors = Object.fromEntries(SYMBOLS.map((s) => [s, new Set<string>()])) as Record<Sym, Set<string>>;

  let requests = 0;
  let retries = 0;
  let first = true;

  const pending = () => SYMBOLS.filter((s) => !reads[s].complete);

  while (pending().length > 0 && requests < budget) {
    for (const asset of pending()) {
      if (requests >= budget) break;
      const path = fillsPath(asset, { limit, startMs, endMs, cursor: cursors[asset] });
      let page: FillsPage | null = null;
      while (page === null) {
        if (requests >= budget) break;
        if (!first) await sleep(spacing);
        first = false;
        requests += 1;
        try {
          page = await get(path);
        } catch (e) {
          if (e instanceof PhoenixHttpError && e.status === 429) {
            const wait = e.retryAfterSecs && e.retryAfterSecs > 0 ? e.retryAfterSecs : TAPE_DEFAULT_RETRY_SECS;
            if (wait > maxWait || retries >= maxRetries) {
              return { ok: false, error: `Phoenix rate limit (429), retry after ${wait}s`, requests, retryAfterSecs: wait };
            }
            retries += 1;
            await sleep(wait * 1000);
            continue;
          }
          const status = e instanceof PhoenixHttpError ? `HTTP ${e.status}` : (e as Error)?.name === "AbortError" ? "timeout" : "network error";
          return { ok: false, error: `Phoenix fills ${asset}: ${status}`, requests };
        }
      }
      if (page === null) break; // out of budget mid-retry

      o.onPage?.(asset, page);
      const r = readPage(page, asset, startSecs, endSecs);
      const read = reads[asset];
      read.pages += 1;
      read.liquidations.push(...r.liquidations);
      if (r.done) {
        read.complete = true;
      } else if (seenCursors[asset].has(r.nextCursor!)) {
        // The feed handed back a cursor it gave before: stop rather than loop, and say the count is partial.
        return { ok: false, error: `Phoenix fills ${asset}: repeated cursor`, requests };
      } else {
        seenCursors[asset].add(r.nextCursor!);
        cursors[asset] = r.nextCursor;
      }
    }
  }

  return {
    ok: true,
    tape: summarizeTape({
      reads,
      asOf: Math.floor(clock() / 1000),
      windowStart: Math.floor(startSecs),
      windowEnd: Math.floor(endSecs),
      requests,
    }),
  };
}

/**
 * Wick Tape (F3) keeper job: every 10 minutes, count Phoenix's liquidation
 * fills for SOL, BTC and ETH over the last 24 hours (src/lib/tape) and keep
 * the snapshot in the keeper store, where `/state` serves it as `tape`.
 *
 * It runs on the worker's own timer, never on a page load or a tick, and only
 * in the keeper that holds the tick lease (./lease). A failed
 * pass keeps the last good snapshot (the page marks it stale after 30 minutes)
 * and is retried at the next slot, or later when Phoenix asked to wait longer.
 */
import { TAPE_EVERY_MS } from "../src/config/tape";
import { collectTape, type CollectOptions, type CollectResult } from "../src/lib/tape/collect";
import { keeperEnv } from "./env";
import { leaseSelf, readLease, type LeaseHolder, type LeaseRecord } from "./lease";
import { flushStore, loadStore, markDirty, type StoreData } from "./store";

/** How often a keeper without the tick lease looks again before running a timer job. */
export const LEASE_RECHECK_MS = 60_000;

/**
 * The timer jobs (this one and ./sol-log) write the whole store file, so they run only in the keeper that
 * holds the tick lease (./lease): a second process on the same volume would otherwise write its stale copy
 * of the store over the holder's. They never take the lease themselves; the tick loop does.
 */
export function leaseHeldByMe(nowMs: number = Date.now(), rec: LeaseRecord | null = readLease(), me: LeaseHolder = leaseSelf()): boolean {
  return Boolean(rec && rec.holder === me.id && rec.expiresMs > nowMs);
}

/** Bookkeeping for the job, kept in the store so a restart does not re-read the feed early. */
export interface TapeJobState {
  lastAttemptMs: number;
  /** Not before this (unix ms): set when Phoenix asked to wait longer than the normal interval. */
  retryAtMs?: number;
  lastError?: string;
}

/** Milliseconds until the next pass is due (0 = now). Pure. */
export function tapeDueInMs(job: TapeJobState | undefined, nowMs: number, everyMs = TAPE_EVERY_MS): number {
  if (!job || !Number.isFinite(job.lastAttemptMs)) return 0;
  const next = Math.max(job.lastAttemptMs + everyMs, job.retryAtMs ?? 0);
  return Math.max(0, next - nowMs);
}

/** Store a pass's outcome. A failure never clears the last good snapshot. Pure apart from mutating `d`. */
export function applyTapeResult(d: StoreData, r: CollectResult, startedMs: number): void {
  if (r.ok) {
    d.tape = r.tape;
    d.tapeJob = { lastAttemptMs: startedMs };
  } else {
    d.tapeJob = {
      lastAttemptMs: startedMs,
      ...(r.retryAfterSecs ? { retryAtMs: startedMs + r.retryAfterSecs * 1000 } : {}),
      lastError: r.error,
    };
  }
}

let running: Promise<CollectResult> | null = null;

/** One pass now (shared with a pass already running). */
export function runTapeJob(opts: Pick<CollectOptions, "onPage"> = {}): Promise<CollectResult> {
  if (running) return running;
  const startedMs = Date.now();
  const d = loadStore();
  d.tapeJob = { ...d.tapeJob, lastAttemptMs: startedMs };
  markDirty();
  running = collectTape({ baseUrl: keeperEnv().phoenixUrl, nowMs: startedMs, onPage: opts.onPage })
    .catch((e): CollectResult => ({ ok: false, error: `tape: ${(e as Error).message}`, requests: 0 }))
    .then((r) => {
      applyTapeResult(loadStore(), r, startedMs);
      markDirty();
      flushStore();
      if (r.ok) {
        const t = r.tape;
        console.log(
          `[keeper] tape ${t.total.fills} liquidation fills · $${Math.round(t.total.notionalUsd)} · ${t.requests} requests${t.total.complete ? "" : " · partial"}`,
        );
      } else {
        console.error(`[keeper] tape failed: ${r.error}`);
      }
      return r;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** Start the job on the worker's own timer. Returns a stop function. */
export function startTapeLoop(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const schedule = (delayMs?: number) => {
    if (stopped) return;
    // At least a few seconds after start-up, so the first pass does not race the keeper's first tick.
    const wait = delayMs ?? Math.max(5_000, tapeDueInMs(loadStore().tapeJob, Date.now()));
    timer = setTimeout(() => {
      if (!leaseHeldByMe()) return schedule(LEASE_RECHECK_MS);
      void runTapeJob().finally(() => schedule());
    }, wait);
  };
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

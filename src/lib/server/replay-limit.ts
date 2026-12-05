/**
 * Rate limit for GET /api/replay: 10 lookups a minute per visitor, on the
 * P0-1 limiter (keeper/limits.ts). Replay is read-only and spends nothing, so
 * its log lives in this server's memory rather than in the keeper's store; each
 * uncached lookup costs Phoenix up to nine requests, which is what this guards.
 * As in P0-1, the operator's own local server (the browser test suite) is not
 * held to the per-visitor cap.
 */
import { REPLAY_FETCH } from "../../config/replay";
import { firstBreach, MINUTE, pruneRateLog, recordEvent, type Caller, type Limit, type RateLog } from "@keeper/limits";

let log: RateLog = {};

export function replayLimits(caller: Caller, perMinute: number = REPLAY_FETCH.perIpPerMinute): Limit[] {
  return caller.operator ? [] : [{ key: `replay:ip:${caller.ipKey}`, max: perMinute, windowSecs: MINUTE }];
}

/** Counts one lookup, or says how many seconds to wait when the caller is over the limit. */
export function takeReplaySlot(caller: Caller, now = Math.floor(Date.now() / 1000)): { ok: true } | { ok: false; retryAfter: number } {
  log = pruneRateLog(log, now, MINUTE);
  const limits = replayLimits(caller);
  const breach = firstBreach(log, limits, now);
  if (breach) return { ok: false, retryAfter: breach.retryAfter };
  recordEvent(log, limits, now);
  return { ok: true };
}

/** Tests only: forget every counted lookup. */
export function resetReplayLimits(): void {
  log = {};
}

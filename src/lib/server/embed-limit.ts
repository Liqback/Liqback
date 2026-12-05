/**
 * Rate limit for GET /embed: 30 card loads a minute per visitor that reach this server (the CDN
 * answers repeat loads of the same card for 30 s without counting them). On the P0-1 limiter
 * (keeper/limits.ts), with the log in this server's memory: the card is read-only and spends nothing.
 * As in P0-1, the operator's own local server (the browser test suite) is not held to the cap.
 */
import { EMBED } from "../../config/embed";
import { firstBreach, MINUTE, pruneRateLog, recordEvent, type Caller, type Limit, type RateLog } from "@keeper/limits";

let log: RateLog = {};

export function embedLimits(caller: Caller, perMinute: number = EMBED.perIpPerMinute): Limit[] {
  return caller.operator ? [] : [{ key: `embed:ip:${caller.ipKey}`, max: perMinute, windowSecs: MINUTE }];
}

/** Counts one card load, or says how many seconds to wait when the caller is over the limit. */
export function takeEmbedSlot(caller: Caller, now = Math.floor(Date.now() / 1000)): { ok: true } | { ok: false; retryAfter: number } {
  log = pruneRateLog(log, now, MINUTE);
  const limits = embedLimits(caller);
  const breach = firstBreach(log, limits, now);
  if (breach) return { ok: false, retryAfter: breach.retryAfter };
  recordEvent(log, limits, now);
  return { ok: true };
}

/** Tests only: forget every counted load. */
export function resetEmbedLimits(): void {
  log = {};
}

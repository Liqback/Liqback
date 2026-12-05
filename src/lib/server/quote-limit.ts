/**
 * Rate limit for POST /api/cover/quote: 20 quotes a minute per visitor, on the P0-1 limiter
 * (keeper/limits.ts). A quote spends nothing, but each one reads the trader's Phoenix position on
 * the server, so a loop of them would use up the Phoenix budget every visitor shares. A real buyer
 * asks for one quote per Activate (Guardian for at most a few an hour), so 20 a minute is far above
 * any honest use. As in P0-1, the operator's own local server (the browser test suite) is not held
 * to the per-visitor cap.
 */
import { firstBreach, MINUTE, pruneRateLog, recordEvent, type Caller, type Limit, type RateLog } from "@keeper/limits";

/** Quotes one visitor may ask for in a minute. */
export const QUOTES_PER_MINUTE = 20;

let log: RateLog = {};

export function quoteLimits(caller: Caller, perMinute: number = QUOTES_PER_MINUTE): Limit[] {
  return caller.operator ? [] : [{ key: `quote:ip:${caller.ipKey}`, max: perMinute, windowSecs: MINUTE }];
}

/** Counts one quote, or says how many seconds to wait when the caller is over the limit. */
export function takeQuoteSlot(caller: Caller, now = Math.floor(Date.now() / 1000)): { ok: true } | { ok: false; retryAfter: number } {
  log = pruneRateLog(log, now, MINUTE);
  const limits = quoteLimits(caller);
  const breach = firstBreach(log, limits, now);
  if (breach) return { ok: false, retryAfter: breach.retryAfter };
  recordEvent(log, limits, now);
  return { ok: true };
}

/** Tests only: forget every counted quote. */
export function resetQuoteLimits(): void {
  log = {};
}

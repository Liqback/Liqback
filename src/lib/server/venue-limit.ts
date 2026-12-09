/**
 * Rate limit for the venue position reads, GET /api/venues/{hyperliquid,jupiter,pacifica}/position (security review
 * L4): 30 reads a minute per network (`Caller.netKey`: one IPv4 address, or one IPv6 /64, so rotating addresses inside
 * one network does not get round it), on the P0-1 limiter (keeper/limits.ts). Each read spends the venue's API budget
 * (Hyperliquid's per-IP weight, Solana RPC credits for Jupiter) that every visitor and the keeper's open path share. The
 * page reads a position every 10 seconds, so an honest visitor with a few tabs open stays far below it. As in P0-1,
 * the operator's own local server (the test suite) is not held to it.
 */
import { firstBreach, MINUTE, pruneRateLog, recordEvent, type Caller, type Limit, type RateLog } from "@keeper/limits";

/** Venue position reads one network may make in a minute, every venue together. */
export const VENUE_READS_PER_MINUTE = 30;

let log: RateLog = {};

export function venueReadLimits(caller: Caller, perMinute: number = VENUE_READS_PER_MINUTE): Limit[] {
  return caller.operator ? [] : [{ key: `venue-read:net:${caller.netKey ?? caller.ipKey}`, max: perMinute, windowSecs: MINUTE }];
}

/** Counts one read, or says how many seconds to wait when the caller's network is over the limit. */
export function takeVenueReadSlot(caller: Caller, now = Math.floor(Date.now() / 1000)): { ok: true } | { ok: false; retryAfter: number } {
  log = pruneRateLog(log, now, MINUTE);
  const limits = venueReadLimits(caller);
  const breach = firstBreach(log, limits, now);
  if (breach) return { ok: false, retryAfter: breach.retryAfter };
  recordEvent(log, limits, now);
  return { ok: true };
}

/** The 429 a route answers when the caller is over the limit. */
export function venueReadRefusal(retryAfter: number): Response {
  return Response.json(
    { ok: false, error: "Too many position reads from this network. Reading again shortly.", retrying: true, retryInSecs: retryAfter },
    { status: 429, headers: { "retry-after": String(retryAfter) } },
  );
}

/** Tests only: forget every counted read. */
export function resetVenueReadLimits(): void {
  log = {};
}

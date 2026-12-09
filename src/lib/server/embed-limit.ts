/**
 * Rate limit for GET /embed: 30 card loads a minute per visitor that reach this server (the CDN
 * answers repeat loads of the same card for 30 s without counting them). On the P0-1 limiter
 * (keeper/limits.ts), with the log in this server's memory: the card is read-only and spends nothing.
 * As in P0-1, the operator's own local server (the browser test suite) is not held to the cap.
 *
 * A second bucket, every visitor together (EMBED.allPerMinute), counts the loads that will reach Phoenix, so
 * many addresses cannot add up to more than the site's shared Phoenix quota (L7). It is per server instance:
 * the site has no shared store (hosting stays free), and an instance serves many requests in turn.
 */
import { EMBED } from "../../config/embed";
import { firstBreach, MINUTE, pruneRateLog, recordEvent, type Caller, type Limit, type RateLog } from "@keeper/limits";

let log: RateLog = {};

/** The key of the all-visitors bucket. */
export const EMBED_ALL_KEY = "embed:all";

export function embedLimits(caller: Caller, perMinute: number = EMBED.perIpPerMinute, upstream = false): Limit[] {
  if (caller.operator) return [];
  const own: Limit = { key: `embed:ip:${caller.ipKey}`, max: perMinute, windowSecs: MINUTE };
  return upstream ? [own, { key: EMBED_ALL_KEY, max: EMBED.allPerMinute, windowSecs: MINUTE }] : [own];
}

/**
 * Counts one load, or says how many seconds to wait when the caller, or every visitor together, is over the
 * limit. `upstream`: the load will read Phoenix (no fresh cached answer for the wallet); only those count
 * in the all-visitors bucket. Unknown: count it.
 */
export function takeEmbedSlot(
  caller: Caller,
  now = Math.floor(Date.now() / 1000),
  opts: { upstream?: boolean } = {},
): { ok: true } | { ok: false; retryAfter: number } {
  log = pruneRateLog(log, now, MINUTE);
  const limits = embedLimits(caller, EMBED.perIpPerMinute, opts.upstream ?? true);
  const breach = firstBreach(log, limits, now);
  if (breach) return { ok: false, retryAfter: breach.retryAfter };
  recordEvent(log, limits, now);
  return { ok: true };
}

/** Tests only: forget every counted load. */
export function resetEmbedLimits(): void {
  log = {};
}

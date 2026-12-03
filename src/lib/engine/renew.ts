/**
 * Auto-renew: what to do while waiting to rebuy cover after a window closed
 * untouched (pure).
 *
 * A blocker at that moment is usually temporary: Phoenix was slow for a few
 * seconds, the keeper was mid-restart, the RPC rate-limited one read. Stopping
 * on the first one silently left a trader uncovered for the rest of the
 * session, so a blocker gets a grace period before auto-renew gives up, and
 * the whole wait is bounded so it can never hang without saying why.
 */
export const RENEW_BLOCKER_GRACE_SECS = 90;
export const RENEW_MAX_WAIT_SECS = 10 * 60;

export type RenewDecision = { action: "wait" } | { action: "buy" } | { action: "stop"; note: string };

export function renewDecision(i: {
  /** Why cover cannot be quoted right now, if anything. */
  blocker: string | null;
  /** Seconds since the previous window closed and the renewal started waiting. */
  waitedSecs: number;
  /** Premium of the fresh quote, or null while there is none yet. */
  premiumUsdc: number | null;
  /** Wallet funded and no other transaction in flight. */
  ready: boolean;
  /** The trader's ceiling for a renewal premium (1.5x the first premium), if set. */
  maxPremiumUsdc: number | null;
}): RenewDecision {
  if (i.blocker) {
    if (i.waitedSecs < RENEW_BLOCKER_GRACE_SECS) return { action: "wait" };
    return { action: "stop", note: `Auto-renew stopped: ${i.blocker}` };
  }
  if (i.premiumUsdc == null || !i.ready) {
    if (i.waitedSecs < RENEW_MAX_WAIT_SECS) return { action: "wait" };
    return { action: "stop", note: "Auto-renew stopped: no fresh quote arrived for 10 minutes. You are not covered; arm again when the quote is back." };
  }
  if (i.maxPremiumUsdc != null && i.premiumUsdc > i.maxPremiumUsdc) {
    return {
      action: "stop",
      note: `Auto-renew paused: this cover now costs $${i.premiumUsdc.toFixed(2)}, above your $${i.maxPremiumUsdc.toFixed(2)} limit (1.5x the first premium).`,
    };
  }
  return { action: "buy" };
}

/**
 * Keeper SOL runway (F4): the keeper samples its SOL balance on a timer
 * (keeper/sol-log.ts); the burn is the sum of the drops between samples over
 * the last 7 days. Rises (a refill, the faucet) are not burn and are skipped.
 * Pure functions: no I/O.
 */

export interface SolSample {
  /** Unix seconds. */
  ts: number;
  sol: number;
}

export const SOL_LOG_KEEP_SECS = 7 * 86_400;
/** The keeper samples its SOL this often (keeper/sol-log.ts). */
export const SOL_LOG_EVERY_MS = 20 * 60_000;
/** Under this much history the burn rate is not shown (too noisy to call a daily rate). */
export const SOL_BURN_MIN_SECS = 6 * 3600;

/** Add a sample and drop the ones older than the window. */
export function addSolSample(log: SolSample[] | undefined, s: SolSample, keepSecs = SOL_LOG_KEEP_SECS): SolSample[] {
  if (!Number.isFinite(s.sol) || s.sol < 0 || !Number.isFinite(s.ts)) return log ?? [];
  const kept = (log ?? []).filter((x) => x.ts > s.ts - keepSecs && x.ts < s.ts);
  return [...kept, { ts: s.ts, sol: Math.round(s.sol * 1e6) / 1e6 }];
}

export interface SolBurn {
  /** SOL spent per day over the window, null with less than SOL_BURN_MIN_SECS of history. */
  perDay: number | null;
  /** Hours of history the rate is measured over. */
  hours: number;
  samples: number;
}

export function solBurn(log: SolSample[] | undefined, now: number, keepSecs = SOL_LOG_KEEP_SECS): SolBurn {
  const s = (log ?? []).filter((x) => x.ts > now - keepSecs && x.ts <= now).sort((a, b) => a.ts - b.ts);
  if (s.length < 2) return { perDay: null, hours: 0, samples: s.length };
  let spent = 0;
  for (let i = 1; i < s.length; i++) spent += Math.max(0, s[i - 1].sol - s[i].sol);
  const secs = s[s.length - 1].ts - s[0].ts;
  const hours = Math.round((secs / 3600) * 10) / 10;
  if (secs < SOL_BURN_MIN_SECS) return { perDay: null, hours, samples: s.length };
  return { perDay: Math.round((spent / (secs / 86_400)) * 1e6) / 1e6, hours, samples: s.length };
}

/** Days the keeper's SOL lasts at the measured burn (null when unknown; Infinity when nothing was spent). */
export function runwayDays(sol: number | null | undefined, burn: Pick<SolBurn, "perDay"> | null | undefined): number | null {
  if (sol == null || !Number.isFinite(sol) || burn?.perDay == null) return null;
  if (burn.perDay <= 0) return Number.POSITIVE_INFINITY;
  return sol / burn.perDay;
}

/** Milliseconds until the keeper's next SOL sample is due (0 = now). */
export function solSampleDueInMs(lastTs: number | undefined, nowMs: number, everyMs = SOL_LOG_EVERY_MS): number {
  if (lastTs == null || !Number.isFinite(lastTs)) return 0;
  return Math.max(0, lastTs * 1000 + everyMs - nowMs);
}

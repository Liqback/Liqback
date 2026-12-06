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
/**
 * From this much history up to SOL_BURN_MIN_SECS, the same rate is shown as an early estimate, always
 * with the hours it is measured over: a keeper that has just started its log (a first deploy, a new
 * volume) still says roughly where it is heading instead of nothing for six hours.
 */
export const SOL_BURN_EARLY_SECS = 3600;
/** An early estimate needs at least this many samples (two give one drop, which is not a rate). */
export const SOL_BURN_EARLY_SAMPLES = 3;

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
  /**
   * While `perDay` is still null: the same rate over the shorter history, once there are at least
   * SOL_BURN_EARLY_SECS and SOL_BURN_EARLY_SAMPLES of it, to be shown as an early estimate with
   * `hours`. Null otherwise (and once `perDay` is known). Absent from a keeper older than this field.
   */
  earlyPerDay?: number | null;
}

export function solBurn(log: SolSample[] | undefined, now: number, keepSecs = SOL_LOG_KEEP_SECS): SolBurn {
  const s = (log ?? []).filter((x) => x.ts > now - keepSecs && x.ts <= now).sort((a, b) => a.ts - b.ts);
  if (s.length < 2) return { perDay: null, hours: 0, samples: s.length, earlyPerDay: null };
  let spent = 0;
  for (let i = 1; i < s.length; i++) spent += Math.max(0, s[i - 1].sol - s[i].sol);
  const secs = s[s.length - 1].ts - s[0].ts;
  const hours = Math.round((secs / 3600) * 10) / 10;
  const rate = secs > 0 ? Math.round((spent / (secs / 86_400)) * 1e6) / 1e6 : null;
  if (secs < SOL_BURN_MIN_SECS) {
    const early = secs >= SOL_BURN_EARLY_SECS && s.length >= SOL_BURN_EARLY_SAMPLES ? rate : null;
    return { perDay: null, hours, samples: s.length, earlyPerDay: early };
  }
  return { perDay: rate, hours, samples: s.length, earlyPerDay: null };
}

/**
 * Days the keeper's SOL lasts at the measured burn, counted down to `floorSol`: the reserve under which
 * the keeper opens no pool and sends no fee grant (keeper/limits.ts KEEPER_MIN_SOL, copied for the site
 * as src/lib/engine/keeper-status.ts KEEPER_FLOOR_SOL). SOL under the floor cannot be spent on new
 * pools, so it is not runway (FINAL_SWEEP_e2ac717 B2). Null when unknown; Infinity when nothing was
 * spent; 0 at or under the floor.
 */
export function runwayDays(sol: number | null | undefined, burn: Pick<SolBurn, "perDay"> | null | undefined, floorSol: number): number | null {
  if (sol == null || !Number.isFinite(sol) || burn?.perDay == null || !Number.isFinite(floorSol)) return null;
  if (burn.perDay <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, sol - floorSol) / burn.perDay;
}

/** Milliseconds until the keeper's next SOL sample is due (0 = now). */
export function solSampleDueInMs(lastTs: number | undefined, nowMs: number, everyMs = SOL_LOG_EVERY_MS): number {
  if (lastTs == null || !Number.isFinite(lastTs)) return 0;
  return Math.max(0, lastTs * 1000 + everyMs - nowMs);
}

/**
 * The keeper's SOL runway (MASTER_DEV_HANDOFF §2 B3, FINAL_SWEEP_e2ac717 B2): how many days its SOL
 * lasts at the burn it has measured (./sol-log, src/lib/safety/runway.ts solBurn), counted down to
 * KEEPER_MIN_SOL, not to zero. Under that reserve the keeper opens no pool and sends no fee grant, so
 * the SOL below it is not runway.
 *
 *   runway days = (keeper SOL − KEEPER_MIN_SOL) / SOL burned per day
 *
 * Health warns under RUNWAY_WARN_DAYS and pages under RUNWAY_PAGE_DAYS. Only the firm rate (6 h of
 * samples or more) pages: an early estimate (from 1 h) warns at most, and says it is one. A burn the
 * keeper has not measured is no figure at all, never a reassuring one. Pure: no I/O.
 */
import { runwayDays, type SolBurn } from "../src/lib/safety/runway";
import { KEEPER_MIN_SOL } from "./limits";

/** Health warns when the keeper's SOL lasts fewer days than this. */
export const RUNWAY_WARN_DAYS = 5;
/** Health pages when it lasts fewer days than this (firm rate only). */
export const RUNWAY_PAGE_DAYS = 2;

export interface KeeperRunway {
  /** Days to the reserve at `perDay`, to one decimal. Null when the burn is not measured or no SOL was spent. */
  days: number | null;
  /** SOL a day the days are measured at: the firm rate, else the early estimate. Null when neither exists yet. */
  perDay: number | null;
  /** Hours of samples behind `perDay`. */
  hours: number;
  /** `perDay` is the early estimate (under 6 h of samples), not the firm rate. */
  early: boolean;
  /** The reserve the days count down to (KEEPER_MIN_SOL). */
  floorSol: number;
}

/** The runway from the keeper's balance and its SOL log; null when either is missing. */
export function keeperRunway(sol: number | null | undefined, burn: SolBurn | null | undefined): KeeperRunway | null {
  if (!burn || sol == null || !Number.isFinite(sol)) return null;
  const early = burn.perDay == null && burn.earlyPerDay != null;
  const perDay = burn.perDay ?? burn.earlyPerDay ?? null;
  const d = perDay == null ? null : runwayDays(sol, { perDay }, KEEPER_MIN_SOL);
  return {
    // Infinity (nothing spent) is no count of days: JSON would turn it into null anyway.
    days: d != null && Number.isFinite(d) ? Math.round(d * 10) / 10 : null,
    perDay,
    hours: burn.hours,
    early,
    floorSol: KEEPER_MIN_SOL,
  };
}

const daysWords = (d: number) => `${d.toLocaleString("en-US", { maximumFractionDigits: 1 })} day${d === 1 ? "" : "s"}`;

/**
 * The health alert for a short runway, or null. A keeper already under its reserve is left to the
 * keeper-sol page (./health), so one fault does not page twice.
 */
export function runwayAlert(sol: number | null | undefined, r: KeeperRunway | null): { level: "warn" | "page"; detail: string } | null {
  if (!r || r.days == null || r.perDay == null || sol == null || sol < r.floorSol) return null;
  if (r.days >= RUNWAY_WARN_DAYS) return null;
  const rate = r.early
    ? `an early estimate of ${r.perDay.toFixed(3)} SOL/day over ${r.hours} h`
    : `${r.perDay.toFixed(3)} SOL/day over ${r.hours} h`;
  const detail = `Keeper SOL lasts ${daysWords(r.days)} to its ${r.floorSol} SOL reserve at ${rate}. Top it up with devnet SOL.`;
  return { level: !r.early && r.days < RUNWAY_PAGE_DAYS ? "page" : "warn", detail };
}

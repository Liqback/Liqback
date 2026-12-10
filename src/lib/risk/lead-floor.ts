/**
 * LP lever 1 (src/config/lp-levers.ts LEAD_FLOOR, off): a higher minimum price near the trigger. Pure.
 *
 * A buyer who sees the price a minute before the pool's oracle does (a fast bot) gains about what that minute is
 * worth to the contract: its sensitivity to spot times a one-minute move,
 *
 *     head start = |Δ| × S × σ × √lead,    Δ = ∂P/∂S of the one-touch probability P = 2Φ(−d), d = |ln(S/K)| / (σ√T)
 *                = 2φ(d) × √(lead / T)
 *
 * It is largest near the trigger (d small) and late in the window (T small), and next to nothing far away:
 * a 1-hour pool 3% from SOL's trigger adds under a tenth of a cent per $1 of payout. The floor the buy page and
 * the keeper hold a live pool to becomes
 *
 *     floor = p_model × mult × surcharge + min(MAX_ADD, K × head start)
 *
 * `mult` is today's floor multiplier (0.85 × PRICE_MULT × busy × the mode's premium, src/lib/risk/pricing.ts),
 * so with the lever off nothing changes. `surcharge` is the post-move surcharge: after a one-minute move of at
 * least FAST_MOVE_PCT toward a side's trigger, that side's floor carries 1 + SURCHARGE, fading to 1 over
 * SURCHARGE_SECS. The other side is untouched.
 *
 * A pm-AMM pool's price only moves on trades, so the floor cannot be charged on top of it: the page refuses a
 * pool under it, and the keeper pulls its liquidity from one (keeper/pull.ts), as it does in the halt zone.
 */
import { phi } from "@pm-amm/sdk/math";
import { LP_LEVERS } from "../../config/lp-levers";
import { SECONDS_PER_YEAR, touchProbability } from "../engine/barrier";
import type { Side } from "../types";

export type LeadFloorParams = { readonly [k in "LEAD_SECS" | "K" | "MAX_ADD" | "FAST_MOVE_PCT" | "SURCHARGE" | "SURCHARGE_SECS"]: number };

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** 2φ(d)·√(lead/T): what a `leadSecs` head start is worth on a one-touch contract, per $1 of payout. 0 without inputs. */
export function headStartValue(a: { spot: number; strike: number; sigma: number; secsLeft: number; leadSecs: number }): number {
  if (!(a.spot > 0) || !(a.strike > 0) || !(a.sigma > 0) || !(a.secsLeft > 0) || !(a.leadSecs > 0)) return 0;
  const d = Math.abs(Math.log(a.spot / a.strike)) / (a.sigma * Math.sqrt(a.secsLeft / SECONDS_PER_YEAR));
  const v = 2 * phi(d) * Math.sqrt(a.leadSecs / a.secsLeft);
  return finite(v) ? Math.max(0, v) : 0;
}

/** The head-start term the floor adds: min(MAX_ADD, K × head start). */
export function leadFloorAdd(a: { spot: number; strike: number; sigma: number; secsLeft: number }, p: LeadFloorParams = LP_LEVERS.LEAD_FLOOR): number {
  const v = p.K * headStartValue({ ...a, leadSecs: p.LEAD_SECS });
  return Math.min(p.MAX_ADD, Math.max(0, v));
}

/** One price reading for the fast-move rule: unix ms and a price. */
export interface MovePoint {
  t: number;
  px: number;
}

/** When each side last had a fast move toward its trigger (unix ms), null when not within the surcharge window. */
export interface FastMoves {
  long: number | null;
  short: number | null;
}

/**
 * The newest fast move toward each side's trigger within the last SURCHARGE_SECS: a reading at least
 * FAST_MOVE_PCT under the highest of the 60 s before it is a fast move down (long cover's side), at least that
 * much over the lowest a fast move up (short cover's side). `log` is in time order.
 */
export function fastMoves(log: readonly MovePoint[], nowMs: number, p: LeadFloorParams = LP_LEVERS.LEAD_FLOOR): FastMoves {
  const out: FastMoves = { long: null, short: null };
  const from = nowMs - p.SURCHARGE_SECS * 1000;
  const pts = log.filter((x) => finite(x.t) && finite(x.px) && x.px > 0 && x.t <= nowMs && x.t >= from - 60_000);
  for (let j = 0; j < pts.length; j++) {
    const at = pts[j];
    if (at.t < from) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = j - 1; i >= 0 && at.t - pts[i].t <= 60_000; i--) {
      hi = Math.max(hi, pts[i].px);
      lo = Math.min(lo, pts[i].px);
    }
    if (hi > 0 && ((hi - at.px) / hi) * 100 >= p.FAST_MOVE_PCT - 1e-12) out.long = at.t;
    if (lo < Infinity && ((at.px - lo) / lo) * 100 >= p.FAST_MOVE_PCT - 1e-12) out.short = at.t;
  }
  return out;
}

/** A side's surcharge multiplier now: 1 + SURCHARGE right after its fast move, fading to 1 over SURCHARGE_SECS. */
export function surchargeMult(lastFastMs: number | null | undefined, nowMs: number, p: LeadFloorParams = LP_LEVERS.LEAD_FLOOR): number {
  if (!finite(lastFastMs) || !(p.SURCHARGE > 0) || !(p.SURCHARGE_SECS > 0)) return 1;
  const age = Math.max(0, (nowMs - lastFastMs) / 1000);
  if (age >= p.SURCHARGE_SECS) return 1;
  return 1 + p.SURCHARGE * (1 - age / p.SURCHARGE_SECS);
}

/** Both sides' surcharge multipliers from a price log, rounded to 1e-4 (what `/state` publishes). */
export function sideSurcharges(log: readonly MovePoint[], nowMs: number, p: LeadFloorParams = LP_LEVERS.LEAD_FLOOR): Record<Side, number> {
  const f = fastMoves(log, nowMs, p);
  const r = (x: number) => Math.round(x * 10_000) / 10_000;
  return { long: r(surchargeMult(f.long, nowMs, p)), short: r(surchargeMult(f.short, nowMs, p)) };
}

/**
 * The lever's floor: touch probability × mult × surcharge + the head-start term. `mult` and `surcharge` are
 * never under 1, as the model floor's own multiplier is not.
 */
export function leadFloor(
  a: { spot: number; strike: number; sigma: number; secsLeft: number; mult?: number; surcharge?: number },
  p: LeadFloorParams = LP_LEVERS.LEAD_FLOOR,
): number {
  const mult = finite(a.mult) ? Math.max(1, a.mult) : 1;
  const sur = finite(a.surcharge) ? Math.max(1, a.surcharge) : 1;
  return touchProbability(a.spot, a.strike, a.sigma, a.secsLeft) * mult * sur + leadFloorAdd(a, p);
}

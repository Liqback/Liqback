/**
 * The buy page's last checks before it sells cover from a live pool (REAL_MONEY_TEST_PLAN §1.2,
 * SOLVENCY_ANTIGAMING_SPEC R-PRICE-1 and R-HALT). Pure.
 *
 * Model floor: a pm-AMM pool's price only moves when someone trades, so as spot drifts toward the
 * trigger the pool keeps selling at yesterday's odds. The page refuses a buy when the pool's price
 * is under the touch probability at the live price,
 *
 *     touchProbability(spot, strike, σ_eff, seconds left),  σ_eff = max(base σ, 1.25 × 15-min realized σ)
 *
 * with σ_eff from the keeper's `/state` (base σ when the keeper does not report one). Spot is the
 * feed nearest the trigger, as in the touch rule. This guards the page only: a direct on-chain
 * buyer is stopped by the keeper pulling its liquidity (keeper/pull.ts).
 *
 * A live pool's floor is that touch probability times `floorMult` (REGIME_BACKTEST §5 items 1 and 5,
 * src/lib/risk/pricing.ts): 0.85 × PRICE_MULT × the busy-side multiplier the keeper reports for the
 * pool's side, never under 1. A demo pool keeps the plain floor.
 *
 * Closed pools: a pool the keeper has pulled its liquidity from (touched, halt zone, crisis, or a
 * sandbox pool that went unsold) is never quoted again; these are the words the page shows for it.
 */
import { LP_LEVERS } from "../../config/lp-levers";
import { fmtPct, fmtPrice } from "../format";
import { leadFloor } from "../risk/lead-floor";
import { modePriceMult } from "../risk/modes";
import { floorMult } from "../risk/pricing";
import { seedPriceBpsWith, type SeedFloorRule } from "../risk/seed-floor";
import type { Dir, KeeperMarket, KeeperState, RiskMode, Sym } from "../types";
import { DEFAULT_VOL, touchProbability } from "./barrier";
import { UNSOLD_SANDBOX_PULL_SECS } from "./strikes";

/** σ_eff for an asset: what the keeper reports, never under the base σ. */
export function sigmaEffFrom(keeper: Pick<KeeperState, "risk"> | null | undefined, symbol: Sym): number {
  const reported = keeper?.risk?.[symbol]?.sigmaEff;
  const base = DEFAULT_VOL[symbol];
  return typeof reported === "number" && Number.isFinite(reported) ? Math.max(base, reported) : base;
}

/** The busy-side multiplier the keeper reports for one side of an asset; 1 when it reports none. */
export function busyMultFrom(keeper: Pick<KeeperState, "risk"> | null | undefined, symbol: Sym, dir: Dir): number {
  const m = keeper?.risk?.[symbol]?.busy?.[dir === "DN" ? "long" : "short"]?.mult;
  return typeof m === "number" && Number.isFinite(m) && m >= 1 ? m : 1;
}

/**
 * The risk mode the keeper reports for an asset (PAUSE_REDUCTION_SPEC §4.2; only with RISK_MODES_V2 on),
 * or null: absent with the flag off and on older keepers.
 */
export function modeFrom(keeper: Pick<KeeperState, "risk"> | null | undefined, symbol: Sym): RiskMode | null {
  const m = keeper?.risk?.[symbol]?.mode?.mode;
  return m === "NORMAL" || m === "ELEVATED" || m === "SURGE" || m === "HARD" ? m : null;
}

/**
 * The model floor's multiplier on p_model for a pool: 1 for demo, else 0.85 × PRICE_MULT × busy × the
 * mode's fast-market premium (1.15 in SURGE, src/lib/risk/modes.ts), never under 1.
 */
export function floorMultFrom(keeper: Pick<KeeperState, "risk"> | null | undefined, pool: Pick<KeeperMarket, "symbol" | "dir" | "demo">): number {
  return floorMult(pool.demo, busyMultFrom(keeper, pool.symbol, pool.dir), modePriceMult(modeFrom(keeper, pool.symbol), pool.demo));
}

/**
 * LP lever 1 (src/config/lp-levers.ts LEAD_FLOOR): the post-move surcharge the keeper reports for the pool's side,
 * or null while the lever is off and for a demo pool (exempt, as from every §5 rule). Null leaves the floor as it was.
 */
export function leadFrom(keeper: Pick<KeeperState, "risk"> | null | undefined, pool: Pick<KeeperMarket, "symbol" | "dir" | "demo">): { surcharge: number } | null {
  if (!LP_LEVERS.LEAD_FLOOR.ENABLED || pool.demo) return null;
  const s = keeper?.risk?.[pool.symbol]?.leadFloor?.[pool.dir === "DN" ? "long" : "short"];
  return { surcharge: typeof s === "number" && Number.isFinite(s) && s >= 1 ? s : 1 };
}

/** The feed nearest the trigger: the lower of mark and oracle for a DN barrier, the higher for UP. */
export function spotTowardStrike(dir: Dir, tick: { mark: number; oracle: number } | null | undefined): number | null {
  if (!tick) return null;
  const feeds = [tick.mark, tick.oracle].filter((x) => Number.isFinite(x) && x > 0);
  if (feeds.length === 0) return null;
  return dir === "DN" ? Math.min(...feeds) : Math.max(...feeds);
}

/**
 * A new pool's opening price in basis points, at the spot the floor below reads: the feed nearest the
 * trigger (`spotTowardStrike`), not the mark alone. The keeper prices every new pool with this
 * (keeper/core.ts), so a pool does not open under the floor its first buyer is held to. Dec 7, 2026: a
 * 1-hour sandbox pool was seeded at 1023 bps from the mark (61.10) while the oracle sat a cent nearer
 * the trigger (61.09), where the floor is 1041.9 bps; with no margin between a sandbox pool's seed and
 * its floor, the buyer's page refused the pool it had just asked for. (A sandbox pool has since opened
 * 5% over its floor as well: `mult` is src/lib/risk/pricing.ts `seedMult`, 1.05 for a sandbox pool.)
 *
 * Never under the price at the mark: the feed nearest the trigger gives the same odds or higher, and a
 * feed already past the trigger (which would read as farther from it) cannot lower the price.
 * `mult` and the clamp are `seedPriceBps`'s own. `floor` is the seed floor (src/lib/risk/seed-floor.ts):
 * "fixed", today's 3%, unless the keeper runs with MODEL_SEED_FLOOR on.
 */
export function openingPriceBps(a: { dir: Dir; tick: { mark: number; oracle: number }; strike: number; sigma: number; secs: number; mult?: number; floor?: SeedFloorRule }): number {
  const atMark = seedPriceBpsWith(a.floor, a.tick.mark, a.strike, a.sigma, a.secs, a.mult);
  const toward = spotTowardStrike(a.dir, a.tick);
  return toward == null ? atMark : Math.max(atMark, seedPriceBpsWith(a.floor, toward, a.strike, a.sigma, a.secs, a.mult));
}

export const MODEL_FLOOR_TEXT =
  "This pool is priced below the current odds of a touch, so it is not selling cover right now. It sells again once the price moves away from the trigger; another window or trigger may have a pool.";

/**
 * The price the pool must be at or above: the touch probability times `mult` (1 when not given). With `lead` (LP
 * lever 1, only while it is on) the floor is src/lib/risk/lead-floor.ts `leadFloor`: that, times the side's
 * post-move surcharge, plus what a one-minute head start is worth.
 */
export function modelFloor(a: { spot: number; strike: number; sigma: number; secsLeft: number; mult?: number; lead?: { surcharge?: number } | null }): number {
  if (a.lead) return leadFloor({ spot: a.spot, strike: a.strike, sigma: a.sigma, secsLeft: a.secsLeft, mult: a.mult, surcharge: a.lead.surcharge });
  const mult = a.mult != null && Number.isFinite(a.mult) ? Math.max(1, a.mult) : 1;
  return touchProbability(a.spot, a.strike, a.sigma, a.secsLeft) * mult;
}

/** Pools are seeded in whole basis points, so a fresh pool may sit up to half of one under the exact model. */
export const MODEL_FLOOR_TOLERANCE = 0.0001;

/** The refusal for a pool priced under the model (by more than the tolerance), or null when it may sell. */
export function modelFloorRefusal(a: {
  poolPrice: number;
  spot: number | null;
  strike: number;
  sigma: number;
  secsLeft: number;
  mult?: number;
  lead?: { surcharge?: number } | null;
}): string | null {
  if (a.spot == null || !(a.secsLeft > 0)) return null;
  const floor = modelFloor({ spot: a.spot, strike: a.strike, sigma: a.sigma, secsLeft: a.secsLeft, mult: a.mult, lead: a.lead });
  return a.poolPrice >= floor - MODEL_FLOOR_TOLERANCE ? null : MODEL_FLOOR_TEXT;
}

export const TOUCHED_CLOSED_TEXT = "Pool closed: touched, pays out at expiry.";

/**
 * Why a pool no longer sells cover, or null while it does. Touched: the fixed line. Halted or in a
 * crisis pause: one plain line on why. A pull still landing: that the pool is closing.
 */
export function poolClosedText(m: Pick<KeeperMarket, "symbol" | "strike" | "touch" | "pull">): string | null {
  if (m.touch) return TOUCHED_CLOSED_TEXT;
  const p = m.pull;
  if (!p) return null;
  const trigger = fmtPrice(m.symbol, m.strike);
  if (p.reason === "halt-zone") {
    const zone = p.haltPct != null ? `within ${fmtPct(p.haltPct, 2)}` : "too close";
    return `Pool closed to new cover: ${m.symbol} came ${zone} of the ${trigger} trigger, so the keeper withdrew its liquidity. Cover already bought still pays if it is touched.`;
  }
  if (p.reason === "crisis") {
    // A volatility CRISIS pull carries no move (and its σ ratio only when the keeper had measured one).
    if (p.movePct == null) {
      const level = p.sigmaRatio != null ? `reached ${p.sigmaRatio.toFixed(1)}x its usual level` : "rose far over its usual level";
      return `Pool closed to new cover: ${m.symbol} volatility ${level}, so the keeper withdrew its liquidity. Cover already bought still pays if ${trigger} is touched.`;
    }
    const move = p.movePct != null ? ` ${fmtPct(p.movePct, 1)}` : "";
    return `Pool closed to new cover: ${m.symbol} moved${move} within ${p.windowMins ?? 5} minutes, so the keeper withdrew its liquidity. Cover already bought still pays if ${trigger} is touched.`;
  }
  if (p.reason === "unsold") {
    // A sandbox pool nobody bought into (keeper/unsold.ts): no price or risk rule closed it.
    const mins = Math.round(UNSOLD_SANDBOX_PULL_SECS / 60);
    return `Sandbox pool closed: nobody bought cover here in its first ${mins} minutes, so the keeper took its seed back. Ask for cover again and a fresh pool opens.`;
  }
  if (p.state === "pending") return "Pool closing: the keeper is withdrawing its liquidity. Cover already bought still pays if it is touched.";
  return `Pool closed to new cover: the keeper withdrew its liquidity. Cover already bought still pays if ${trigger} is touched.`;
}

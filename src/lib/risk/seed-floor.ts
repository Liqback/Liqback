/**
 * The seed floor of a new pool's opening price (FLOOR_FIX, Dec 8 2026), behind the keeper flag
 * MODEL_SEED_FLOOR, off by default. Pure: the keeper prices new pools with it (keeper/core.ts through
 * src/lib/engine/model-floor.ts `openingPriceBps`), and the replays price through the same function. The
 * page's quote for a pool not yet open is the price the keeper names for it, so it follows the rule too.
 *
 * Today ("fixed"): clamp(mult × p_model, 3%..95%). Every live 5-minute and 15-minute cover opens at the
 * 3% floor, while the keeper's own model puts its touch odds at well under 0.1%.
 *
 * "tail" (flag on): on 5-minute and 15-minute pools only, the 3% floor is replaced by a tail floor read
 * off real history, by how far the trigger sits in σ_eff units,
 *
 *     d = |ln(spot / strike)| / (σ_eff √T)            (the model's own distance; p_model = 2·Φ(−d))
 *     price = clamp(max(mult × p_model, tailFloor(window, d)), TAIL_FLOOR_MIN_BPS..SEED_BPS_MAX)
 *
 * tailFloor is TAIL_FLOOR_MARGIN (2×) the highest real touch rate seen at that distance, over SOL, BTC and
 * ETH, in the FTX month (Nov 2022), the Aug 2024 crash and the twelve months to Nov 30 2026: Binance spot
 * 1-minute bars run through the keeper's own σ_eff and crisis rules (scripts/short-window-calibration.ts).
 * Between the measured distances it is interpolated on a log scale; it never rises with d.
 *
 * Only while the asset's volatility regime is NORMAL (`seedFloorNow`): ELEVATED, CRISIS and an unmeasured
 * regime keep the 3% floor, so a fast market prices as it does today.
 *
 * What the rule keeps:
 *   - never above today's price: the tail floor is at most SEED_BPS_MIN (3%), and the model part is today's;
 *   - never under the model: mult × p_model (1.3 × p_model live) still wins wherever it is higher;
 *   - 1-hour and 24-hour pools keep the 3% floor. In the crash months their real touch rates at the
 *     distances the floor binds reach 1–3% (1h) and 2–7% (24h), so the 3% floor is not an overcharge there.
 *   - the buy page's model floor (0.85 × 1.3 × p_model) is untouched, and the tail floor sits far above it.
 */
import { SEED_BPS_MAX, SEED_BPS_MIN, SECONDS_PER_YEAR, seedPriceBps, touchProbability } from "../engine/barrier";
import { DURATION_SECS } from "../engine/strikes";
import type { DurationPreset, Regime } from "../types";

/** "fixed": today's 3% floor. "tail": the history-read floor on 5m and 15m pools (MODEL_SEED_FLOOR on). */
export type SeedFloorRule = "fixed" | "tail";

/** MODEL_SEED_FLOOR: "tail" for "true" or "1", "fixed" otherwise (the default). Off, every price is exactly today's. */
export function seedFloorRuleFrom(raw: string | undefined | null): SeedFloorRule {
  const v = raw?.trim().toLowerCase();
  return v === "true" || v === "1" ? "tail" : "fixed";
}

/**
 * The rule a new pool opens with now: "tail" only while the flag is on and the asset's regime is NORMAL.
 * ELEVATED (realized σ over 1.5× base) and CRISIS keep today's 3% floor, as does an unmeasured regime.
 */
export function seedFloorNow(rule: SeedFloorRule | undefined, regime: Regime | null | undefined): SeedFloorRule {
  return rule === "tail" && regime === "NORMAL" ? "tail" : "fixed";
}

/** The tail floor charges this multiple of the highest real touch rate seen at the same distance. */
export const TAIL_FLOOR_MARGIN = 2;
/** The least a tail-floored pool opens at, basis points (0.10%): a trigger no history has seen touched still costs something. */
export const TAIL_FLOOR_MIN_BPS = 10;

/**
 * The highest real touch rate per distance bucket (centre of the bucket in σ_eff units → rate as a share of
 * $1), before the margin. From scripts/short-window-calibration.ts over nine runs (SOL, BTC and ETH, each
 * in Nov 2022, Aug 2024 and Dec 1 2025 to Nov 30 2026): per bucket the highest rate any run saw with at
 * least 3 touched samples, then raised where needed so it never rises with distance. Buckets are 1σ wide
 * to d = 6, then 6–8, 8–10, 10–14 and 14–20, each at its centre. Every row but the 15m tail comes from a
 * crash month; the run behind each is named. The calibration is on Binance spot; the keeper's touch rule
 * reads Phoenix's mark, which the 2× margin is also there for.
 */
export const TAIL_TOUCH_RATES: Partial<Record<DurationPreset, readonly (readonly [number, number])[]>> = {
  "5m": [
    [2.5, 0.010885], // SOL Nov 2022
    [3.5, 0.005837], // SOL Nov 2022
    [4.5, 0.004778], // BTC Nov 2022
    [5.5, 0.001165], // SOL Nov 2022
    [7, 0.000646], // raised to the 8–10 bucket's
    [9, 0.000646], // SOL Nov 2022
    [12, 0.000072], // BTC Nov 2022
    [17, 0.000017], // ETH, the year to Nov 2026
  ],
  "15m": [
    [1.5, 0.044336], // SOL Nov 2022
    [2.5, 0.022022], // ETH Nov 2022
    [3.5, 0.009311], // SOL Nov 2022
    [4.5, 0.004246], // SOL Nov 2022
    [5.5, 0.003112], // BTC Nov 2022
    [7, 0.001082], // raised to the 8–10 bucket's
    [9, 0.001082], // SOL Nov 2022
    [12, 0.000579], // raised to the 14–20 bucket's
    [17, 0.000579], // SOL Nov 2022
  ],
};

/** Windows the tail floor applies to: the ones with a measured table. */
export const TAIL_FLOOR_WINDOWS = Object.keys(TAIL_TOUCH_RATES) as DurationPreset[];

/** The model's distance to the trigger in σ_eff units over `secs`; Infinity when it cannot be measured. */
export function sigmaDistance(spot: number, strike: number, sigma: number, secs: number): number {
  if (!(spot > 0) || !(strike > 0) || !(sigma > 0) || !(secs > 0)) return Infinity;
  return Math.abs(Math.log(spot / strike)) / (sigma * Math.sqrt(secs / SECONDS_PER_YEAR));
}

/**
 * The window a pool's life (its window plus the create pad) belongs to: the longest preset not over it.
 * keeper/core.ts prices a new pool over DURATION_SECS + CREATE_PAD_SECS.
 */
export function windowOfLife(secs: number): DurationPreset | null {
  let best: DurationPreset | null = null;
  for (const [w, s] of Object.entries(DURATION_SECS) as [DurationPreset, number][]) {
    if (s <= secs + 1e-9 && (best == null || s > DURATION_SECS[best])) best = w;
  }
  return best;
}

/**
 * The tail floor in basis points for a window at distance d: TAIL_FLOOR_MARGIN × the measured rate,
 * log-interpolated between buckets, flat past the ends, never under TAIL_FLOOR_MIN_BPS nor over
 * SEED_BPS_MIN. Null for a window without a table (it keeps the 3% floor).
 */
export function tailFloorBps(window: DurationPreset, d: number): number | null {
  const table = TAIL_TOUCH_RATES[window];
  if (!table || table.length === 0) return null;
  let rate: number;
  if (!(d > table[0][0])) rate = table[0][1];
  else if (d >= table[table.length - 1][0]) rate = table[table.length - 1][1];
  else {
    let k = 0;
    while (d >= table[k + 1][0]) k++;
    const [d0, r0] = table[k];
    const [d1, r1] = table[k + 1];
    const t = (d - d0) / (d1 - d0);
    rate = Math.exp(Math.log(r0) + t * (Math.log(r1) - Math.log(r0)));
  }
  const bps = Math.round(rate * TAIL_FLOOR_MARGIN * 10_000);
  return Math.max(TAIL_FLOOR_MIN_BPS, Math.min(SEED_BPS_MIN, bps));
}

/**
 * A new pool's opening price under `rule`, basis points. "fixed" is barrier.ts `seedPriceBps` exactly:
 * clamp(mult × p_model, SEED_BPS_MIN..SEED_BPS_MAX). "tail" swaps the 3% floor for `tailFloorBps` on the
 * windows that have one; every other window is priced as "fixed".
 */
export function seedPriceBpsWith(rule: SeedFloorRule | undefined, spot: number, strike: number, sigma: number, secs: number, mult = 1): number {
  const fixed = seedPriceBps(spot, strike, sigma, secs, mult);
  if (rule !== "tail") return fixed;
  const window = windowOfLife(secs);
  const tail = window ? tailFloorBps(window, sigmaDistance(spot, strike, sigma, secs)) : null;
  if (tail == null) return fixed;
  const m = Number.isFinite(mult) && mult > 0 ? mult : 1;
  const model = Math.round(touchProbability(spot, strike, sigma, secs) * m * 10_000);
  return Math.max(tail, Math.min(SEED_BPS_MAX, model));
}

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
 * ETH, in the FTX month (Nov 2022), the Aug 2024 crash and the twelve months to Nov 30 2026, run through
 * the keeper's own σ_eff and crisis rules (scripts/short-window-calibration.ts): Binance spot, widened by
 * the measured gap to Phoenix's mark, and Phoenix's mark itself (`TAIL_TOUCH_RATES`). Between the measured
 * distances it is interpolated on a log scale; it never rises with d.
 *
 * Only while the asset's volatility is measured, its price fresh and every regime reading the keeper has
 * says NORMAL (`seedFloorNow`): ELEVATED, CRISIS, a stale feed and an unmeasured σ (a keeper restart, where
 * RISK_MODES_V2's mode can read NORMAL before realized σ exists) keep the 3% floor.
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
import { RISK } from "./config";
import type { RegimeView } from "./regime";
import type { DurationPreset } from "../types";

/** "fixed": today's 3% floor. "tail": the history-read floor on 5m and 15m pools (MODEL_SEED_FLOOR on). */
export type SeedFloorRule = "fixed" | "tail";

/** MODEL_SEED_FLOOR: "tail" for "true" or "1", "fixed" otherwise (the default). Off, every price is exactly today's. */
export function seedFloorRuleFrom(raw: string | undefined | null): SeedFloorRule {
  const v = raw?.trim().toLowerCase();
  return v === "true" || v === "1" ? "tail" : "fixed";
}

/** What `seedFloorNow` reads of a regime view (src/lib/risk/regime.ts `RegimeView`). */
export type RegimeReading = Pick<RegimeView, "regime" | "sigmaRatio" | "feedAgeSecs">;

/**
 * The rule a new pool opens with now: "tail" only while the flag is on and every reading given says
 * NORMAL with realized σ measured (sigmaRatio not null) and a fresh price (feedAgeSecs known and at most
 * RISK.STALE_CRISIS_SECS). The keeper passes both its live view (with RISK_MODES_V2, the mode's) and the
 * measured one (`regimeOf`, whatever RISK_MODES_V2 says), so a restart that reads NORMAL before σ is
 * measured keeps today's 3% floor. ELEVATED, CRISIS, no reading at all: "fixed".
 */
export function seedFloorNow(rule: SeedFloorRule | undefined, ...readings: (RegimeReading | null | undefined)[]): SeedFloorRule {
  if (rule !== "tail" || readings.length === 0) return "fixed";
  const ok = (v: RegimeReading | null | undefined) =>
    v != null &&
    v.regime === "NORMAL" &&
    v.sigmaRatio != null &&
    Number.isFinite(v.sigmaRatio) &&
    v.feedAgeSecs != null &&
    v.feedAgeSecs <= RISK.STALE_CRISIS_SECS;
  return readings.every(ok) ? "tail" : "fixed";
}

/** The tail floor charges this multiple of the highest real touch rate seen at the same distance. */
export const TAIL_FLOOR_MARGIN = 2;
/** The least a tail-floored pool opens at, basis points (0.10%): a trigger no history has seen touched still costs something. */
export const TAIL_FLOOR_MIN_BPS = 10;

/**
 * The touch rate per distance bucket (centre of the bucket in σ_eff units → rate as a share of $1), before
 * the margin. Buckets are 1σ wide to d = 6, then 6–8, 8–10, 10–14 and 14–20, each at its centre.
 *
 * Read off scripts/short-window-calibration.ts over twelve runs: Binance spot (SOL, BTC and ETH, each in
 * Nov 2022, Aug 2024 and Dec 1 2025 to Nov 30 2026) and Phoenix's own mark candles, which are what the
 * keeper's touch rule reads (SOL, BTC and ETH, Dec 1 2025 to Nov 30 2026: Phoenix has no history before
 * Nov 18 2025, so no crash month). Per bucket, the highest rate any run saw with at least 3 touched
 * samples, the Binance runs widened by the measured gap between Phoenix's mark and Binance spot over the
 * year both have, whichever of two readings of it is wider:
 *   - the touch-rate ratio: Phoenix-mark rate over Binance rate per bucket (≥ 10 touched samples), at
 *     most 1.4× on 5m and 1.25× on 15m: Binance's rate × that ratio;
 *   - the wick overshoot: how much farther the mark reaches than spot over the window, in windows that
 *     moved 2σ or more, p99 over the three assets, 0.9σ on 5m and 1.0σ on 15m: Binance's rate read that
 *     much nearer the trigger.
 * Then raised where needed so it never rises with distance. Every row is set by a crash month (Nov 2022 or
 * Aug 2024) widened this way; Phoenix's own rates over its calm year sit under them in every bucket.
 */
export const TAIL_TOUCH_RATES: Partial<Record<DurationPreset, readonly (readonly [number, number])[]>> = {
  "5m": [
    [2.5, 0.015239], // touch-rate ratio
    [3.5, 0.010227], // wick overshoot
    [4.5, 0.006689], // touch-rate ratio
    [5.5, 0.004149], // wick overshoot
    [7, 0.00092], // wick overshoot
    [9, 0.000904], // touch-rate ratio
    [12, 0.000139], // wick overshoot
    [17, 0.000024], // touch-rate ratio (the 14–20 bucket's run: ETH, the year to Nov 2026)
  ],
  "15m": [
    [1.5, 0.05542], // touch-rate ratio
    [2.5, 0.044336], // wick overshoot
    [3.5, 0.022022], // wick overshoot
    [4.5, 0.009311], // wick overshoot
    [5.5, 0.004246], // wick overshoot
    [7, 0.002188], // wick overshoot
    [9, 0.001352], // touch-rate ratio
    [12, 0.000724], // touch-rate ratio
    [17, 0.000724], // touch-rate ratio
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

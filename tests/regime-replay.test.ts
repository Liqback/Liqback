/**
 * REGIME_BACKTEST §5 item 8(b) and 8(c): replay a price path through the gates, and assert
 *   (b) no sale happens while CRISIS is active, and no live pool sells within 1% of its strike;
 *   (c) soldPayout ≤ vaultBalance for every pool after every step.
 *
 * This test replays a SYNTHETIC, seeded nine-day SOL path shaped like the FTX week of Nov 6–14 2022
 * (a calm start, two crash legs, choppy high volatility, a pump, fast wicks and a slow slide) at
 * 15-second steps. It shows the gates hold on a path built to set every one of them off; it is no
 * evidence about the real week. The real weeks (Binance 1-minute files, not in the repo) run through
 * the same engine in scripts/regime-replay-real.ts.
 *
 * The engine (scripts/lib/regime-replay.ts) runs what the keeper and the buy page run, from the real
 * modules: the price log, the crisis marks and the volatility regime, the keeper's guard and its pulls,
 * new live pools under the strike, 24h and pricing rules, and buyers through every sale gate, with fills
 * on the pm-AMM kit's own curve.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_VOL } from "../src/lib/engine/barrier";
import { RISK } from "../src/lib/risk/config";
import { replayRegime, rng } from "../scripts/lib/regime-replay";

// ---- a seeded synthetic path ---------------------------------------------------------------------

const STEP_SECS = 15;
const T0 = 1_667_692_800; // Sun Nov 6 2022 00:00 UTC: the week the fixture covers (the prices here are synthetic)
const BASE = DEFAULT_VOL.SOL;
const H = 3600;

/** Segments: hours, σ as a multiple of base, and the total drift (log) over the segment. */
const SEGMENTS: { hours: number; sigmaX: number; drift: number }[] = [
  { hours: 30, sigmaX: 0.7, drift: 0 }, // calm
  { hours: 6, sigmaX: 3, drift: Math.log(0.82) }, // first crash leg
  { hours: 24, sigmaX: 2.2, drift: Math.log(0.9) }, // choppy
  { hours: 6, sigmaX: 3.5, drift: Math.log(0.8) }, // second leg
  { hours: 44, sigmaX: 1.6, drift: Math.log(1.05) }, // elevated
  { hours: 6, sigmaX: 2.5, drift: Math.log(1.15) }, // pump
  { hours: 100, sigmaX: 0.8, drift: 0 }, // calm tail, with the wicks and the slow slide below
];

/** Price shocks on top of the segments: a quick 1.8% wick down and back, and a slow 5% slide over 50 minutes. */
function shock(secs: number): number {
  const wick = (at: number) => {
    const d = secs - at;
    if (d < 0 || d > 180) return 0;
    return Math.log(1 - 0.018 * (d <= 90 ? d / 90 : (180 - d) / 90));
  };
  const slide = (at: number) => {
    const d = secs - at;
    if (d < 0) return 0;
    return Math.log(1 - 0.05 * Math.min(1, d / 3000));
  };
  return wick(12 * H) + wick(140 * H) + wick(170 * H) + slide(190 * H) + wick(205 * H);
}

function buildPath(seed: number): number[] {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const out: number[] = [];
  let logPx = Math.log(32);
  let secs = 0;
  for (const seg of SEGMENTS) {
    const steps = (seg.hours * H) / STEP_SECS;
    const sd = seg.sigmaX * BASE * Math.sqrt(STEP_SECS / (365 * 24 * H));
    for (let i = 0; i < steps; i++) {
      logPx += seg.drift / steps + sd * gauss();
      out.push(Math.exp(logPx + shock(secs)));
      secs += STEP_SECS;
    }
  }
  return out;
}

const replay = (seed: number) => replayRegime({ symbol: "SOL", prices: buildPath(seed), t0: T0, stepSecs: STEP_SECS, seed });

describe("REGIME_BACKTEST §5 item 8(b, c): replay through the gates (synthetic path; the Nov 6–14 2022 fixture is not here)", () => {
  for (const seed of [1, 2]) {
    it(`seed ${seed}: no sale in CRISIS, none within 1% of the strike, 24h within its limit, and every pool's payout backed after every step`, () => {
      const { sales, violations, stats } = replay(seed);

      // The path does what it was built to: it sets off every gate the assertions are about.
      expect(stats.crisisSteps).toBeGreaterThan(100);
      expect(stats.elevatedSteps).toBeGreaterThan(100);
      expect(stats.pulls.crisis).toBeGreaterThan(0);
      expect(stats.pulls["halt-zone"]).toBeGreaterThan(0);
      expect(stats.openRefused.crisis).toBeGreaterThan(0);
      expect(stats.buyRefused.crisis).toBeGreaterThan(0);
      expect(stats.openRefused.elevated24h + stats.buyRefused.elevated24h).toBeGreaterThan(0);
      expect(stats.touched).toBeGreaterThan(0);
      expect(sales.length).toBeGreaterThan(100);

      // (b) No sale while CRISIS is active, by any measure: the regime, Block C's mark, the volatility level.
      expect(sales.filter((s) => s.regime === "CRISIS" || s.crisisMark || s.volLevel === "CRISIS")).toEqual([]);
      // (b) No live pool sells within 1% of its strike.
      expect(sales.filter((s) => !(s.distPct > RISK.HALT_ZONE_PCT))).toEqual([]);
      // §5 item 4: no 24h sale in ELEVATED.
      expect(sales.filter((s) => s.duration === "24h" && s.regime === "ELEVATED")).toEqual([]);
      // (c) soldPayout ≤ vaultBalance for every pool after every step, and the 24h seed within 25% of capital.
      expect(violations).toEqual([]);
    }, 120_000);
  }
});

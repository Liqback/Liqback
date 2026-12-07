/**
 * Dec 7, 2026: a sandbox pool opens 5% over its own model floor (RISK.SANDBOX_SEED_MULT = 1.05).
 *
 * Until then a sandbox pool's seed and floor were the same number (both 1.0 × the touch probability), with
 * a 1 bp tolerance between them. With matching feeds, a 1-hour pool seeded at 1023 bps (SOL 61.10, trigger
 * 59.27, σ_eff 1.7361) was refused by its own buyer's page if the price moved 0.04 cents toward the trigger
 * between the seed and the buy: the pool's price stays put while the floor follows the price, at 18.6 bps
 * per cent. The fix that morning (tests/seed-floor.test.ts) closed the mark-and-oracle gap; this is the
 * margin itself.
 *
 * What must hold:
 * - a sandbox pool opens at 1.05 × the touch probability, within the same 300..9500 bps bounds;
 * - its floor is unchanged (1.0 ×), and so is the tolerance; live pools are untouched (1.3 ×, floor 1.105 ×);
 * - the move that refuses a fresh 1-hour pool is cents, not hundredths of one (the table below);
 * - at base volatility a pool on the 3% minimum stays on it: the price a calm-market buyer sees for
 *   5 minutes, 15 minutes and 1 hour does not move, and 24 hours costs 5% more.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_VOL, seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import { MODEL_FLOOR_TEXT, MODEL_FLOOR_TOLERANCE, modelFloorRefusal, openingPriceBps } from "../src/lib/engine/model-floor";
import { CREATE_PAD_SECS, DURATION_SECS } from "../src/lib/engine/strikes";
import { RISK } from "../src/lib/risk/config";
import { floorMult, seedMult } from "../src/lib/risk/pricing";

/** The morning's pool: SOL 61.10 on both feeds, a DN trigger at 59.27, 1 hour and the create pad, the keeper's σ_eff. */
const G = { spot: 61.1, strike: 59.27, sigma: 1.7361, secs: DURATION_SECS["1h"] + CREATE_PAD_SECS };

/**
 * How far (cents) the price has to move toward the trigger, `after` seconds after the seed, before the
 * page refuses a sandbox pool priced at `poolBps`: the page's own check, bisected to a thousandth of a cent.
 */
function moveThatRefuses(poolBps: number, after: number): number {
  const refused = (spot: number) =>
    modelFloorRefusal({ poolPrice: poolBps / 10_000, spot, strike: G.strike, sigma: G.sigma, secsLeft: G.secs - after, mult: floorMult(true) }) != null;
  if (refused(G.spot)) return 0;
  let lo = 0;
  let hi = G.spot - G.strike;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (refused(G.spot - mid)) hi = mid;
    else lo = mid;
  }
  return hi * 100;
}

describe("a sandbox pool opens 5% over its model floor", () => {
  it("the multiplier is 1.05 for a sandbox pool, whatever the busy side or the mode; its floor stays 1.0 ×, and the tolerance 1 bp", () => {
    expect(RISK.SANDBOX_SEED_MULT).toBe(1.05);
    expect(seedMult(true)).toBe(1.05);
    expect(seedMult(true, 3, 1.15)).toBe(1.05);
    expect(floorMult(true)).toBe(1);
    expect(floorMult(true, 3, 1.15)).toBe(1);
    expect(MODEL_FLOOR_TOLERANCE).toBe(0.0001);
  });

  it("live pools are untouched: 1.3 × the model at the seed, 0.85 × 1.3 at the floor", () => {
    expect(RISK.PRICE_MULT).toBe(1.3);
    expect(RISK.MODEL_FLOOR_FRAC).toBe(0.85);
    expect(seedMult(false)).toBe(1.3);
    expect(floorMult(false)).toBeCloseTo(1.105, 12);
    expect(seedMult(false, 2, 1.15)).toBeCloseTo(1.3 * 2 * 1.15, 12);
  });

  it("the morning's pool: 1074 bps where it was 1023, over a floor of 1023.2 bps", () => {
    const model = touchProbability(G.spot, G.strike, G.sigma, G.secs);
    expect(model * 10_000).toBeCloseTo(1023.23, 1);
    const tick = { mark: G.spot, oracle: G.spot };
    expect(openingPriceBps({ dir: "DN", tick, strike: G.strike, sigma: G.sigma, secs: G.secs, mult: 1 })).toBe(1023);
    const bps = openingPriceBps({ dir: "DN", tick, strike: G.strike, sigma: G.sigma, secs: G.secs, mult: seedMult(true) });
    expect(bps).toBe(1074);
    expect(bps).toBe(Math.round(model * 1.05 * 10_000));
    // With the oracle a cent nearer the trigger (the gate's read), 5% over the floor at that feed.
    expect(openingPriceBps({ dir: "DN", tick: { mark: 61.1, oracle: 61.09 }, strike: G.strike, sigma: G.sigma, secs: G.secs, mult: seedMult(true) })).toBe(
      Math.round(touchProbability(61.09, G.strike, G.sigma, G.secs) * 1.05 * 10_000),
    );
  });

  it("the move that refuses a fresh 1-hour sandbox pool, matching feeds: before (1023 bps) and after (1074 bps), in cents", () => {
    //            after the seed:   0 s   10 s   25 s   60 s   5 min  15 min  30 min
    const before = [0, 10, 25, 60, 300, 900, 1800].map((t) => Number(moveThatRefuses(1023, t).toFixed(2)));
    const after = [0, 10, 25, 60, 300, 900, 1800].map((t) => Number(moveThatRefuses(1074, t).toFixed(2)));
    expect(before).toEqual([0.04, 0.3, 0.68, 1.59, 7.89, 24.69, 53.76]);
    expect(after).toEqual([2.75, 3.0, 3.38, 4.27, 10.48, 27.03, 55.66]);
    // At the seed instant: a 2.7-cent move is sold through, a 2.8-cent one is refused (0.04 cents before).
    const at = (spot: number) => modelFloorRefusal({ poolPrice: 0.1074, spot, strike: G.strike, sigma: G.sigma, secsLeft: G.secs });
    expect(at(61.1 - 0.027)).toBeNull();
    expect(at(61.1 - 0.028)).toBe(MODEL_FLOOR_TEXT);
    expect(modelFloorRefusal({ poolPrice: 0.1023, spot: 61.1 - 0.001, strike: G.strike, sigma: G.sigma, secsLeft: G.secs })).toBe(MODEL_FLOOR_TEXT);
  });

  it("at base volatility the sandbox's own trigger (3% away) stays on the 3% minimum for 5 minutes, 15 minutes and 1 hour; 24 hours costs 5% more", () => {
    const price = (dir: "DN" | "UP", window: keyof typeof DURATION_SECS, mult: number) =>
      seedPriceBps(100, dir === "DN" ? 97 : 103, DEFAULT_VOL.SOL, DURATION_SECS[window] + CREATE_PAD_SECS, mult);
    for (const w of ["5m", "15m", "1h"] as const) {
      expect(price("DN", w, 1), `DN ${w} before`).toBe(300);
      expect(price("DN", w, seedMult(true)), `DN ${w} after`).toBe(300);
      expect(price("UP", w, seedMult(true)), `UP ${w} after`).toBe(300);
    }
    // The model itself is far under 3% there (1 hour: under a tenth of a percent), so 5% of it changes nothing.
    expect(touchProbability(100, 97, DEFAULT_VOL.SOL, 3625) * 1.05).toBeLessThan(0.001);
    expect(price("DN", "24h", 1)).toBe(4936);
    expect(price("DN", "24h", seedMult(true))).toBe(5183);
    expect(price("UP", "24h", 1)).toBe(5065);
    expect(price("UP", "24h", seedMult(true))).toBe(5318);
  });

  it("the 300..9500 bps bounds are the same: a near trigger over a day is still held at 95%", () => {
    expect(touchProbability(100, 99.9, DEFAULT_VOL.SOL, 86_425) * 1.05).toBeGreaterThan(0.95);
    expect(seedPriceBps(100, 99.9, DEFAULT_VOL.SOL, 86_425, seedMult(true))).toBe(9500);
    expect(seedPriceBps(100, 60, DEFAULT_VOL.SOL, 325, seedMult(true))).toBe(300);
  });

  it("a pool on the 3% minimum is far over its floor already: at base volatility the 1-hour pool takes a 64-cent move to refuse", () => {
    const refused = (spot: number) => modelFloorRefusal({ poolPrice: 0.03, spot, strike: G.strike, sigma: DEFAULT_VOL.SOL, secsLeft: G.secs }) != null;
    expect(refused(61.1 - 0.64)).toBe(false);
    expect(refused(61.1 - 0.65)).toBe(true);
  });
});

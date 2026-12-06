/**
 * FINAL_SWEEP §3 J4 (src/lib/engine/indicative.ts): while a live position's asset is paused, the card
 * shows the price a new live pool would open at once cover resumes, and never a number on a stale input.
 */
import { describe, expect, it } from "vitest";
import { seedPriceBps } from "../src/lib/engine/barrier";
import { INDICATIVE_NO_SIGMA, INDICATIVE_NO_SIZE, INDICATIVE_STALE, indicativeWhilePaused, type IndicativeInput } from "../src/lib/engine/indicative";
import { chooseStrike } from "../src/lib/engine/strikes";

const NOW = 1796560319;
const base: IndicativeInput = {
  symbol: "SOL",
  side: "long",
  duration: "1h",
  liqPrice: 95,
  movePct: null,
  spot: 100,
  spotAgeSecs: 2,
  sigmaEff: 1.1,
  sigmaAgeSecs: 3,
  payoutUsd: 150,
  now: NOW,
};

describe("indicative price while paused", () => {
  it("the keeper's opening price for the strike it would choose: 1.3 × the touch odds at σ_eff, for this payout", () => {
    const r = indicativeWhilePaused(base);
    const choice = chooseStrike({ symbol: "SOL", side: "long", liqPrice: 95, movePct: null, spot: 100, duration: "1h", demo: false, now: NOW, pools: [] });
    expect(choice.kind).toBe("custom");
    const strike = choice.kind === "uninsurable" ? NaN : choice.strike;
    const bps = seedPriceBps(100, strike, 1.1, 3600, 1.3);
    expect(r.strike).toBe(strike);
    expect(r.priceUsd).toBeCloseTo((150 * bps) / 10_000, 4);
    expect(r.text).toMatch(/^Indicative when cover resumes: ~\$\d+\.\d{2} for \$150\.00 of cover \(1h\) · model at today's volatility × 1\.3 · not for sale$/);
  });

  it("price-move cover and a large payout", () => {
    const r = indicativeWhilePaused({ ...base, movePct: 3, payoutUsd: 1500, duration: "24h" });
    expect(r.priceUsd).toBeGreaterThan(0);
    expect(r.text).toMatch(/for \$1,500 of cover \(24h\)/);
  });

  it("never a number on a stale price, a stale or missing σ_eff, or no size", () => {
    for (const over of [{ spotAgeSecs: 11 }, { spotAgeSecs: null }, { spot: null }, { spot: 0 }, { sigmaAgeSecs: 45 }, { sigmaAgeSecs: null }]) {
      expect(indicativeWhilePaused({ ...base, ...over })).toEqual({ text: INDICATIVE_STALE, priceUsd: null, strike: null });
    }
    expect(indicativeWhilePaused({ ...base, sigmaEff: null }).text).toBe(INDICATIVE_NO_SIGMA);
    expect(indicativeWhilePaused({ ...base, payoutUsd: 0 }).text).toBe(INDICATIVE_NO_SIZE);
    expect(INDICATIVE_STALE).toBe("Indicative price unavailable: the price feed is stale.");
  });

  it("a strike the keeper would refuse says why, with no number", () => {
    const r = indicativeWhilePaused({ ...base, movePct: 0.5, duration: "5m" });
    expect(r.priceUsd).toBeNull();
    expect(r.text).toMatch(/^Indicative price unavailable: .+\.$/);
  });
});

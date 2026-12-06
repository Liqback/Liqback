/**
 * REAL_MONEY_TEST_PLAN §1.2, the pure parts: the halt rule (U9), crisis and σ_eff, the buy page's
 * model floor (U10) and closed-pool words, what `/state` says about a pull, and the seed caps at
 * their boundaries to the micro-mUSDC (U13). The keeper acting on these is tests/pull-halt.test.ts.
 */
import { describe, expect, it } from "vitest";
import {
  CRISIS_CALM_SECS,
  crisisRefusal,
  distanceToStrikePct,
  haltCheck,
  haltDistancePct,
  inCrisis,
  largestMove,
  LOG_KEEP_SECS,
  openDistancePct,
  parseHaltPct,
  realizedSigma,
  recordSample,
  sigmaEffective,
  updateCrisis,
  type PriceSample,
} from "../keeper/halt";
import { GLOBAL_SEED_CAP_FRAC, PER_ASSET_SEED_CAP_FRAC, seedCapBreach } from "../keeper/limits";
import { toPublic } from "../keeper/public";
import { DEFAULT_VOL, SECONDS_PER_YEAR, seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import {
  MODEL_FLOOR_TEXT,
  MODEL_FLOOR_TOLERANCE,
  modelFloorRefusal,
  poolClosedText,
  sigmaEffFrom,
  spotTowardStrike,
  TOUCHED_CLOSED_TEXT,
} from "../src/lib/engine/model-floor";
import { quoteCover, syntheticMarket } from "../src/lib/engine/quote";
import { BUCKET_OFFSETS, CREATE_PAD_SECS, DURATION_SECS, DURATIONS, FAST_OFFSET, MOVE_OPTIONS, newStrikeDistanceOk } from "../src/lib/engine/strikes";
import type { KeeperMarket, PoolPull } from "../src/lib/types";

const T0 = 1_796_400_000;

describe("halt zone (U9)", () => {
  it("HALT_PCT comes from the environment: a percent up to 10 that can only widen the 1% zone (REGIME_BACKTEST §5 item 2), else 1%", () => {
    expect(parseHaltPct(undefined)).toBe(1);
    expect(parseHaltPct("")).toBe(1);
    // §5 item 2: the zone is never under 1.0% (was: "0.5" read as 0.5).
    expect(parseHaltPct("0.5")).toBe(1);
    expect(parseHaltPct("1.5")).toBe(1.5);
    expect(parseHaltPct("10")).toBe(10);
    expect(parseHaltPct("0")).toBe(1);
    expect(parseHaltPct("-1")).toBe(1);
    expect(parseHaltPct("11")).toBe(1);
    expect(parseHaltPct("abc")).toBe(1);
  });

  it("spot 0.9% from a DN strike halts the pool; 1.1% does not", () => {
    const pool = { dir: "DN" as const, strike: 100, openDistPct: 3, demo: false };
    expect(haltCheck(pool, { mark: 100.9, oracle: 100.9 }, 1)).toMatchObject({ halt: true, haltPct: 1 });
    expect(haltCheck(pool, { mark: 100.9, oracle: 100.9 }, 1)!.distPct).toBeCloseTo(0.9, 9);
    expect(haltCheck(pool, { mark: 101.1, oracle: 101.1 }, 1)!.halt).toBe(false);
    // Exactly at the line halts.
    expect(haltCheck(pool, { mark: 101, oracle: 101 }, 1)!.halt).toBe(true);
  });

  it("one feed alone cannot halt a pool: DN reads the higher feed, UP the lower", () => {
    expect(haltCheck({ dir: "DN", strike: 100, openDistPct: 3, demo: false }, { mark: 100.9, oracle: 101.5 }, 1)!.halt).toBe(false);
    expect(distanceToStrikePct("DN", 100, { mark: 100.9, oracle: 101.5 })).toBeCloseTo(1.5, 9);
    expect(haltCheck({ dir: "UP", strike: 100, openDistPct: 3, demo: false }, { mark: 99.1, oracle: 98 }, 1)!.halt).toBe(false);
    expect(haltCheck({ dir: "UP", strike: 100, openDistPct: 3, demo: false }, { mark: 99.1, oracle: 99.1 }, 1)!.halt).toBe(true);
    // Past the strike the distance is negative, and the pool is (of course) halted.
    expect(distanceToStrikePct("UP", 100, { mark: 100.5, oracle: 100.4 })).toBeCloseTo(-0.4, 9);
    // No usable feed: no answer.
    expect(haltCheck({ dir: "DN", strike: 100, demo: false }, { mark: 0, oracle: Number.NaN }, 1)).toBeNull();
  });

  it("no demo pool is born halted: every bucket, Fast and move trigger opens outside its halt zone", () => {
    const offsets = [FAST_OFFSET, ...BUCKET_OFFSETS, ...MOVE_OPTIONS.map((m) => m / 100), 0.002];
    for (const off of offsets) {
      for (const dir of ["DN", "UP"] as const) {
        const spot = 100;
        const strike = dir === "DN" ? spot * (1 - off) : spot * (1 + off);
        const open = openDistancePct(spot, strike)!;
        const h = haltCheck({ dir, strike, openDistPct: open, demo: true }, { mark: spot, oracle: spot }, 1)!;
        expect(h.halt, `${dir} ${off * 100}%`).toBe(false);
        expect(h.haltPct).toBeLessThanOrEqual(1);
      }
    }
  });

  it("no live pool is born halted: every strike a new live pool may open at sits outside the flat 1% zone (REGIME_BACKTEST §5 item 2)", () => {
    const offsets = [FAST_OFFSET, ...BUCKET_OFFSETS, ...MOVE_OPTIONS.map((m) => m / 100), 0.002, 0.01, 0.0101, 0.0102, 0.015];
    for (const duration of DURATIONS) {
      for (const off of offsets) {
        for (const dir of ["DN", "UP"] as const) {
          if (!newStrikeDistanceOk(duration, false, off)) continue;
          const spot = 100;
          const strike = dir === "DN" ? spot * (1 - off) : spot * (1 + off);
          const h = haltCheck({ dir, strike, openDistPct: openDistancePct(spot, strike), demo: false }, { mark: spot, oracle: spot }, 1)!;
          expect(h.halt, `${duration} ${dir} ${off * 100}%`).toBe(false);
          expect(h.haltPct).toBe(1);
        }
      }
    }
    // The ones a live pool may not open at: Fast 0.25%, the 1% move, and anything under 1.5% for 5m.
    for (const duration of DURATIONS) {
      expect(newStrikeDistanceOk(duration, false, FAST_OFFSET)).toBe(false);
      expect(newStrikeDistanceOk(duration, false, 0.01)).toBe(false);
      // Just over 1% from spot is still under 1% from a short-side strike: refused.
      expect(newStrikeDistanceOk(duration, false, 0.0101)).toBe(false);
    }
    expect(newStrikeDistanceOk("5m", false, 0.0149)).toBe(false);
    expect(newStrikeDistanceOk("5m", false, 0.015)).toBe(true);
    expect(newStrikeDistanceOk("15m", false, 0.0102)).toBe(true);
  });

  it("the halt distance is min(HALT_PCT, half the opening distance); unknown opening distance gets HALT_PCT", () => {
    expect(haltDistancePct(0.25, 1)).toBeCloseTo(0.125, 12); // 5m Fast
    expect(haltDistancePct(1, 1)).toBeCloseTo(0.5, 12); // 1% move trigger
    expect(haltDistancePct(2, 1)).toBe(1);
    expect(haltDistancePct(3, 1)).toBe(1);
    expect(haltDistancePct(12, 1)).toBe(1);
    expect(haltDistancePct(undefined, 1)).toBe(1);
    expect(haltDistancePct(null, 0.5)).toBe(0.5);
    expect(haltDistancePct(0, 1)).toBe(1);
  });

  it("a live pool's halt distance is a flat HALT_PCT, whatever its opening distance (REGIME_BACKTEST §5 item 2)", () => {
    expect(haltDistancePct(0.25, 1, true)).toBe(1);
    expect(haltDistancePct(1.5, 1, true)).toBe(1);
    expect(haltDistancePct(12, 1, true)).toBe(1);
    expect(haltDistancePct(null, 1.5, true)).toBe(1.5);
    // The same 1.5% pool: demo halts at 0.75%, live at 1%.
    const tick = { mark: 100.9, oracle: 100.9 };
    expect(haltCheck({ dir: "DN", strike: 100, openDistPct: 1.5, demo: true }, tick, 1)!.halt).toBe(false);
    expect(haltCheck({ dir: "DN", strike: 100, openDistPct: 1.5, demo: false }, tick, 1)!.halt).toBe(true);
  });
});

/** Samples every `stepSecs` with log returns alternating ±r. */
function series(n: number, stepSecs: number, r: number, start = 100): PriceSample[] {
  const log: PriceSample[] = [];
  let px = start;
  for (let i = 0; i < n; i++) {
    log.push({ t: (T0 + i * stepSecs) * 1000, mark: px, oracle: px });
    px *= Math.exp(i % 2 === 0 ? r : -r);
  }
  return log;
}

describe("σ_eff (R-VOL)", () => {
  it("realized σ annualises Σr²/Σdt over 1-minute returns (was 10-second steps), with the same start-up rule", () => {
    const sigma = 2.0;
    const r = sigma / Math.sqrt(SECONDS_PER_YEAR / 60);
    // A price every 10 s that moves ±r on each minute.
    const log: PriceSample[] = [];
    let px = 100;
    for (let s = 0; s <= 1800; s += 10) {
      if (s > 0 && s % 60 === 0) px *= Math.exp((s / 60) % 2 === 0 ? r : -r);
      log.push({ t: (T0 + s) * 1000, mark: px, oracle: px });
    }
    const upTo = (s: number) => realizedSigma(log.filter((x) => x.t <= (T0 + s) * 1000), (T0 + s) * 1000);
    expect(upTo(1800)).toBeCloseTo(sigma, 6);
    // No figure before 5 one-minute returns and 30 steps of at least 10 s (about 5 minutes, as before).
    expect(upTo(290)).toBeNull();
    expect(upTo(300)).toBeCloseTo(sigma, 6);
    // Samples closer than a minute are read as 1-minute closes, not counted as extra returns.
    const dense = series(451, 2, 0);
    expect(realizedSigma(dense, dense[dense.length - 1].t)).toBe(0);
    // 10-second steps of ±r cancel inside each minute: a 1-minute reading does not see them.
    const wiggle = series(181, 10, r);
    expect(realizedSigma(wiggle, wiggle[wiggle.length - 1].t)).toBe(0);
    // One price a minute is not enough, as before: 15 steps in the window, not 30.
    expect(realizedSigma(series(31, 60, r), (T0 + 30 * 60) * 1000)).toBeNull();
  });

  it("σ_eff = max(base σ, 1.25 × realized σ)", () => {
    expect(sigmaEffective("SOL", null)).toBe(DEFAULT_VOL.SOL);
    expect(sigmaEffective("SOL", 0.4)).toBe(DEFAULT_VOL.SOL);
    expect(sigmaEffective("SOL", 2)).toBeCloseTo(2.5, 12);
    expect(sigmaEffective("BTC", Number.NaN)).toBe(DEFAULT_VOL.BTC);
  });

  it("the price log keeps 65 minutes (the 60-minute CRISIS window, REGIME_BACKTEST §5 item 3; was 20) and ignores out-of-order samples", () => {
    expect(LOG_KEEP_SECS).toBe(3900);
    const log: PriceSample[] = [];
    recordSample(log, { t: T0 * 1000, mark: 100, oracle: 100 });
    recordSample(log, { t: T0 * 1000 - 1, mark: 99, oracle: 99 });
    expect(log).toHaveLength(1);
    recordSample(log, { t: (T0 + 3900) * 1000, mark: 100.5, oracle: 100.5 });
    expect(log.map((s) => s.mark)).toEqual([100, 100.5]);
    recordSample(log, { t: (T0 + 3901) * 1000, mark: 101, oracle: 101 });
    expect(log.map((s) => s.mark)).toEqual([100.5, 101]);
    recordSample(log, { t: (T0 + 3902) * 1000, mark: 0, oracle: Number.NaN });
    expect(log).toHaveLength(2);
  });
});

describe("crisis", () => {
  const at = (secs: number, mark: number, oracle = mark, pyth?: number): PriceSample => ({ t: (T0 + secs) * 1000, mark, oracle, ...(pyth != null ? { pyth } : {}) });

  it("the largest 5-minute range of any feed, mark, oracle or Pyth", () => {
    const log = [at(0, 90), at(100, 100), at(200, 100, 100, 100), at(290, 100, 102.6, 100.5), at(400, 100, 101)];
    const now = (T0 + 400) * 1000;
    // The 90 is older than 5 minutes; the oracle ranged 100 → 102.6.
    expect(largestMove(log, now)).toMatchObject({ feed: "oracle" });
    expect(largestMove(log, now)!.movePct).toBeCloseTo(2.6, 9);
    expect(largestMove([], now)).toBeNull();
  });

  it("a 1.5% move (REGIME_BACKTEST §5 item 3; was 2.5%) starts a crisis that lasts until 20 calm minutes have passed (was 15)", () => {
    expect(CRISIS_CALM_SECS).toBe(1200);
    expect(updateCrisis(null, { feed: "mark", movePct: 1.49 }, T0)).toBeNull();
    const c = updateCrisis(null, { feed: "pyth", movePct: 1.5 }, T0)!;
    expect(c).toEqual({ since: T0, lastBreach: T0, movePct: 1.5, feed: "pyth", windowMins: 5 });
    // A smaller move later keeps it; a new breach extends it and keeps the largest move.
    expect(updateCrisis(c, { feed: "mark", movePct: 1 }, T0 + 600)).toBe(c);
    const again = updateCrisis(c, { feed: "mark", movePct: 3.1 }, T0 + 600)!;
    expect(again).toEqual({ since: T0, lastBreach: T0 + 600, movePct: 3.1, feed: "mark", windowMins: 5 });
    expect(inCrisis(again, T0 + 600 + CRISIS_CALM_SECS - 1)).toBe(true);
    expect(inCrisis(again, T0 + 600 + CRISIS_CALM_SECS)).toBe(false);
    expect(updateCrisis(again, { feed: "mark", movePct: 0.3 }, T0 + 600 + CRISIS_CALM_SECS)).toBeNull();
  });

  it("the refusal says what happened and when pools open again", () => {
    const c = { since: T0, lastBreach: T0, movePct: 3.14, feed: "mark" };
    // §5 item 3: 20 calm minutes (the 5-minute hysteresis plus the 15-minute cooldown; was 15).
    expect(crisisRefusal("ETH", c, T0 + 60)).toBe(
      "Cover on ETH is paused: a price feed moved 3.1% within 5 minutes. New pools open after 20 calm minutes (about 19 min from now).",
    );
    expect(crisisRefusal("ETH", c, T0 + CRISIS_CALM_SECS - 5)).toContain("(about 1 min from now)");
  });
});

describe("model floor (U10)", () => {
  const a = { spot: 100.3, strike: 100, sigma: 0.85, secsLeft: 240 };
  const floor = touchProbability(a.spot, a.strike, a.sigma, a.secsLeft);

  it("refuses a pool priced under the touch probability at σ_eff, sells at or above it", () => {
    expect(floor).toBeGreaterThan(0.1);
    expect(modelFloorRefusal({ ...a, poolPrice: floor - MODEL_FLOOR_TOLERANCE - 1e-6 })).toBe(MODEL_FLOOR_TEXT);
    expect(modelFloorRefusal({ ...a, poolPrice: floor - MODEL_FLOOR_TOLERANCE })).toBeNull();
    expect(modelFloorRefusal({ ...a, poolPrice: floor })).toBeNull();
    expect(modelFloorRefusal({ ...a, poolPrice: 0.9 })).toBeNull();
    // A higher σ_eff raises the floor: the same price is refused.
    expect(modelFloorRefusal({ ...a, sigma: 2, poolPrice: floor })).toBe(MODEL_FLOOR_TEXT);
  });

  it("a pool the keeper just opened is never refused: it is seeded over its whole life, window and pad", () => {
    const life = DURATION_SECS["5m"] + CREATE_PAD_SECS;
    for (const off of [FAST_OFFSET, 0.005, 0.01, ...BUCKET_OFFSETS]) {
      for (const sigma of [0.55, 0.85, 1.6]) {
        const strike = 100 * (1 - off);
        const seeded = seedPriceBps(100, strike, sigma, life) / 10_000;
        expect(modelFloorRefusal({ poolPrice: seeded, spot: 100, strike, sigma, secsLeft: life }), `${off} ${sigma}`).toBeNull();
        // ...and less time left, at the same spot, only lowers the floor.
        expect(modelFloorRefusal({ poolPrice: seeded, spot: 100, strike, sigma, secsLeft: life - 120 })).toBeNull();
      }
    }
    // Seeded over the window alone, the 5m Fast pool would open under the floor.
    const fast = 100 * (1 - FAST_OFFSET);
    const short = seedPriceBps(100, fast, 0.85, DURATION_SECS["5m"]) / 10_000;
    expect(modelFloorRefusal({ poolPrice: short, spot: 100, strike: fast, sigma: 0.85, secsLeft: life })).toBe(MODEL_FLOOR_TEXT);
    // No live price or no time left: the page does not invent a floor.
    expect(modelFloorRefusal({ ...a, spot: null, poolPrice: 0 })).toBeNull();
    expect(modelFloorRefusal({ ...a, secsLeft: 0, poolPrice: 0 })).toBeNull();
  });

  it("σ_eff on the page is the keeper's figure, never under the base σ", () => {
    expect(sigmaEffFrom(null, "SOL")).toBe(DEFAULT_VOL.SOL);
    expect(sigmaEffFrom({ risk: { SOL: { sigmaEff: 1.4, realizedSigma: 1.12, crisis: null } } }, "SOL")).toBe(1.4);
    expect(sigmaEffFrom({ risk: { SOL: { sigmaEff: 0.5, realizedSigma: 0.4, crisis: null } } }, "SOL")).toBe(DEFAULT_VOL.SOL);
    expect(sigmaEffFrom({ risk: { SOL: { sigmaEff: Number.NaN, realizedSigma: null, crisis: null } } }, "SOL")).toBe(DEFAULT_VOL.SOL);
    expect(sigmaEffFrom({ risk: {} }, "ETH")).toBe(DEFAULT_VOL.ETH);
  });

  it("spot for the floor is the feed nearest the trigger", () => {
    expect(spotTowardStrike("DN", { mark: 100.3, oracle: 100.1 })).toBe(100.1);
    expect(spotTowardStrike("UP", { mark: 100.3, oracle: 100.1 })).toBe(100.3);
    expect(spotTowardStrike("DN", { mark: 0, oracle: 100.1 })).toBe(100.1);
    expect(spotTowardStrike("DN", null)).toBeNull();
    expect(spotTowardStrike("DN", { mark: 0, oracle: Number.NaN })).toBeNull();
  });
});

const market = (over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda: "Poo1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  marketId: 1,
  name: "ABG:SOL:DN:10000:5m:D",
  symbol: "SOL",
  dir: "DN",
  strike: 100,
  endTs: T0 + 300,
  demo: false,
  createdAt: T0,
  minPx: 100.5,
  maxPx: 103,
  samples: 10,
  touch: null,
  resolved: null,
  ...over,
});
const pull = (over: Partial<PoolPull> & Record<string, unknown> = {}): PoolPull =>
  ({ state: "landed", reason: "halt-zone", requestedAt: T0 + 60, landedAt: T0 + 61, withdrawSig: "w", redeemSig: "r", redeemedUsdc: 4000, ...over }) as PoolPull;
const touch = { price: 99.9, source: "phoenix-mark" as const, ts: T0 + 60, mark: 99.9, oracle: 100, min: 99.9, max: 103, simulated: false };

describe("closed pools: the page's words and what /state says", () => {
  it("one line per reason; no pull, no line", () => {
    expect(poolClosedText(market())).toBeNull();
    expect(poolClosedText(market({ touch }))).toBe(TOUCHED_CLOSED_TEXT);
    expect(TOUCHED_CLOSED_TEXT).toBe("Pool closed: touched, pays out at expiry.");
    expect(poolClosedText(market({ pull: pull({ haltPct: 1, distPct: 0.9 }) }))).toBe(
      "Pool closed to new cover: SOL came within 1.00% of the $100.00 trigger, so the keeper withdrew its liquidity. Cover already bought still pays if it is touched.",
    );
    expect(poolClosedText(market({ pull: pull({ reason: "crisis", movePct: 3.2 }) }))).toBe(
      "Pool closed to new cover: SOL moved 3.2% within 5 minutes, so the keeper withdrew its liquidity. Cover already bought still pays if $100.00 is touched.",
    );
    expect(poolClosedText(market({ pull: pull({ state: "pending", reason: null }) }))).toMatch(/^Pool closing: the keeper is withdrawing its liquidity\./);
    expect(poolClosedText(market({ pull: pull({ reason: "kill-switch" }) }))).toMatch(/^Pool closed to new cover: the keeper withdrew its liquidity\./);
  });

  it("while a touch pull is in flight /state shows the pool closing, not the touch or why", () => {
    const pending = toPublic(market({ touch, pull: pull({ state: "pending", reason: "touch", landedAt: null, withdrawSig: null, redeemSig: null, redeemedUsdc: null, attempts: 2, lastError: "x" }) }));
    expect(pending.touch).toBeNull();
    expect(pending.pull).toMatchObject({ state: "pending", reason: null, requestedAt: null });
    expect(pending.pull).not.toHaveProperty("attempts");
    expect(pending.pull).not.toHaveProperty("lastError");
    expect(pending.minPx).toBe(100.5); // the touch price is not leaked through the path either
    expect(poolClosedText(pending)).toMatch(/^Pool closing/);

    const landed = toPublic(market({ touch, pull: pull({ reason: "touch" }) }));
    expect(landed.touch).toEqual(touch);
    expect(landed.pull).toMatchObject({ state: "landed", reason: "touch", withdrawSig: "w" });
    expect(poolClosedText(landed)).toBe(TOUCHED_CLOSED_TEXT);

    // A halt pull in flight says why: it reveals nothing a sniper could use.
    const halting = toPublic(market({ pull: pull({ state: "pending", reason: "halt-zone", haltPct: 1 }) }));
    expect(halting.pull).toMatchObject({ state: "pending", reason: "halt-zone", haltPct: 1 });
  });
});

describe("seed caps at the boundary (U13)", () => {
  it("per asset: open seed on one asset may reach 40% of capital, one micro-mUSDC more is refused", () => {
    expect(PER_ASSET_SEED_CAP_FRAC).toBe(0.4);
    // capital 80,000: 52,000 free + 28,000 seeded. 40% = 32,000; SOL holds 10,000.
    const deployed = [
      { symbol: "SOL", seedUsdc: 10_000 },
      { symbol: "BTC", seedUsdc: 10_000 },
      { symbol: "ETH", seedUsdc: 8_000 },
    ];
    expect(seedCapBreach({ freeUsdc: 52_000, deployed, next: { symbol: "SOL", seedUsdc: 22_000 } })).toBeNull();
    expect(seedCapBreach({ freeUsdc: 52_000, deployed, next: { symbol: "SOL", seedUsdc: 22_000.000001 } })).toBe("asset");
    // Another asset is not held to SOL's total.
    expect(seedCapBreach({ freeUsdc: 52_000, deployed, next: { symbol: "ETH", seedUsdc: 24_000 } })).toBeNull();
    expect(seedCapBreach({ freeUsdc: 52_000, deployed, next: { symbol: "ETH", seedUsdc: 24_000.000001 } })).toBe("asset");
  });

  it("global: all open seed may reach 80% of capital, one micro-mUSDC more is refused", () => {
    expect(GLOBAL_SEED_CAP_FRAC).toBe(0.8);
    // capital 80,000: 20,000 free + 60,000 seeded. 80% = 64,000.
    const deployed = [
      { symbol: "SOL", seedUsdc: 30_000 },
      { symbol: "BTC", seedUsdc: 30_000 },
    ];
    expect(seedCapBreach({ freeUsdc: 20_000, deployed, next: { symbol: "ETH", seedUsdc: 4_000 } })).toBeNull();
    expect(seedCapBreach({ freeUsdc: 20_000, deployed, next: { symbol: "ETH", seedUsdc: 4_000.000001 } })).toBe("global");
  });

  it("a profile can pass its own fractions; an empty seed is refused", () => {
    const deployed = [{ symbol: "SOL", seedUsdc: 10_000 }];
    // capital 50,000; 25% per asset = 12,500.
    expect(seedCapBreach({ freeUsdc: 40_000, deployed, next: { symbol: "SOL", seedUsdc: 2_500 }, perAssetFrac: 0.25 })).toBeNull();
    expect(seedCapBreach({ freeUsdc: 40_000, deployed, next: { symbol: "SOL", seedUsdc: 2_500.000001 }, perAssetFrac: 0.25 })).toBe("asset");
    expect(seedCapBreach({ freeUsdc: 40_000, deployed: [], next: { symbol: "SOL", seedUsdc: 0 } })).toBe("empty");
    expect(seedCapBreach({ freeUsdc: 40_000, deployed: [], next: { symbol: "SOL", seedUsdc: -5 } })).toBe("empty");
    expect(seedCapBreach({ freeUsdc: 0, deployed: [], next: { symbol: "SOL", seedUsdc: 1 } })).toBe("global");
  });

  it("per policy: the payout may reach the keeper's cap; one micro-mUSDC more is clamped to it", () => {
    const pool = syntheticMarket({ seedUsdc: 5000, priceBps: 300, durationSecs: 300, now: T0 });
    const input = { market: pool, marginUsdc: 500, notionalUsd: 12_500, alpha: 1, maxPayoutUsdc: 250, now: T0 };
    const at = quoteCover({ ...input, coverBaseUsdc: 250 })!;
    expect(at.payoutUsdc).toBe(250);
    expect(at.clamped).toBe(false);
    const over = quoteCover({ ...input, coverBaseUsdc: 250.000001 })!;
    expect(over.payoutUsdc).toBe(250);
    expect(over.clamped).toBe(true);
  });
});

/**
 * REGIME_BACKTEST §5 item 8(a): each rule's gate has a unit test. Items 1 (quote multiplier and
 * floor), 3 (stricter CRISIS), 4 (24h limits), 5 (busy-side pricing) and 7 (numbers kept). Item 2's
 * halt zone and strike distances are in tests/halt-floor-cap.test.ts and tests/strikes.test.ts, the
 * keeper acting on items 2 and 3 in tests/pull-halt.test.ts, and the replay (8b, 8c) in
 * tests/regime-replay.test.ts.
 */
import { describe, expect, it } from "vitest";
import {
  CRISIS_CALM_SECS,
  CRISIS_LONG_WINDOW_SECS,
  crisisBreach,
  crisisRefusal,
  inCrisis,
  largestMove,
  LOG_KEEP_SECS,
  updateCrisis,
  type PriceSample,
} from "../keeper/halt";
import { capShrink, deployRefusal, GLOBAL_SEED_CAP_FRAC, liveSeedCaps, PER_ASSET_SEED_CAP_FRAC, seedCapBreach, seedCapFracs } from "../keeper/limits";
import { readProfile } from "../keeper/profile";
import { STANDING_SEED_USDC, STANDING_SLOTS } from "../keeper/standing";
import { DEFAULT_VOL, SEED_BPS_MAX, SEED_BPS_MIN, seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import { busyMultFrom, floorMultFrom, MODEL_FLOOR_TEXT, modelFloor, modelFloorRefusal } from "../src/lib/engine/model-floor";
import { BUCKET_OFFSETS, FAST_OFFSET, LIVE_5M_MIN_STRIKE, MOVE_OPTIONS, STRIKE_BAND_MIN } from "../src/lib/engine/strikes";
import { CRISIS_CLEAR_SECS, RISK } from "../src/lib/risk/config";
import { capitalUsdc, DAY_POOL_MIN_SECS, dayExposureAllows, dayExposureRefusal, daySeedOpen, isDayPool } from "../src/lib/risk/exposure";
import {
  BUSY_SURCHARGE_LABEL,
  busyMultiplier,
  busySide,
  busySurchargeText,
  floorMult,
  seedMult,
  sideImbalance,
  soldPayoutBySide,
  towardMovePct,
} from "../src/lib/risk/pricing";
import { dayCoverBlocker, nextVolMark, regimeOf, regimeRefusal, volLevel } from "../src/lib/risk/regime";
import type { KeeperState, PolicyEvent } from "../src/lib/types";

const T0 = 1_796_400_000;

describe("§5 item 1: quote multiplier 1.3, seed clamp 300..9500 bps, floor 0.85 × 1.3 × p_model", () => {
  it("has the numbers", () => {
    expect(RISK.PRICE_MULT).toBe(1.3);
    expect(SEED_BPS_MIN).toBe(300);
    expect(SEED_BPS_MAX).toBe(9500);
    expect(RISK.MODEL_FLOOR_FRAC).toBe(0.85);
    expect(RISK.SANDBOX_SEED_MULT).toBe(1.05);
  });

  it("a live pool opens at 1.3 × p_model; a demo pool at 1.05 × (1.0 × until Dec 7, 2026)", () => {
    const p = touchProbability(100, 95, DEFAULT_VOL.SOL, 86_400);
    expect(p).toBeGreaterThan(0.05);
    expect(seedPriceBps(100, 95, DEFAULT_VOL.SOL, 86_400, seedMult(false))).toBe(Math.round(p * 1.3 * 10_000));
    expect(seedPriceBps(100, 95, DEFAULT_VOL.SOL, 86_400, seedMult(true))).toBe(Math.round(p * 1.05 * 10_000));
    expect(seedPriceBps(100, 95, DEFAULT_VOL.SOL, 86_400)).toBe(Math.round(p * 10_000));
  });

  it("clamps the seed price to 300..9500 bps after the multiplier", () => {
    // A far strike: p_model × 1.3 is tiny, the seed is the 3% floor.
    expect(seedPriceBps(100, 60, DEFAULT_VOL.SOL, 300, seedMult(false))).toBe(300);
    // A near strike with the busy multiplier at its cap: over 95%, held at 95%.
    expect(touchProbability(100, 99.9, DEFAULT_VOL.SOL, 86_400) * seedMult(false, 3)).toBeGreaterThan(0.95);
    expect(seedPriceBps(100, 99.9, DEFAULT_VOL.SOL, 86_400, seedMult(false, 3))).toBe(9500);
  });

  it("the seed multiplier: PRICE_MULT × busy for live, 1.05 for demo whatever the busy side; a busy multiplier under 1 or not a number counts as 1", () => {
    expect(seedMult(false)).toBe(1.3);
    expect(seedMult(true)).toBe(1.05);
    expect(seedMult(true, 3)).toBe(1.05);
    expect(seedMult(false, 2)).toBeCloseTo(2.6, 12);
    expect(seedMult(false, 0.5)).toBe(1.3);
    expect(seedMult(false, Number.NaN)).toBe(1.3);
  });

  it("the floor multiplier: 0.85 × 1.3 = 1.105 for live (never under the 1.0 it replaces), 1 for demo", () => {
    expect(floorMult(false)).toBeCloseTo(1.105, 12);
    expect(floorMult(true)).toBe(1);
    expect(floorMult(true, 3)).toBe(1);
    expect(floorMult(false, 2)).toBeCloseTo(2.21, 12);
    expect(floorMult(false, 0.1)).toBeCloseTo(1.105, 12);
    expect(modelFloor({ spot: 100, strike: 95, sigma: 0.85, secsLeft: 86_400, mult: 0.5 })).toBeCloseTo(touchProbability(100, 95, 0.85, 86_400), 12);
  });

  it("R-PRICE-1: a live pool priced at 1.0 × p_model no longer sells; at the seed's 1.3 × it does; a demo pool at 1.0 × still does", () => {
    const a = { spot: 100, strike: 95, sigma: DEFAULT_VOL.SOL, secsLeft: 86_400 };
    const p = touchProbability(a.spot, a.strike, a.sigma, a.secsLeft);
    expect(modelFloorRefusal({ ...a, poolPrice: p, mult: floorMult(false) })).toBe(MODEL_FLOOR_TEXT);
    expect(modelFloorRefusal({ ...a, poolPrice: p * 1.3, mult: floorMult(false) })).toBeNull();
    expect(modelFloorRefusal({ ...a, poolPrice: p * 1.105, mult: floorMult(false) })).toBeNull();
    expect(modelFloorRefusal({ ...a, poolPrice: p * 1.1, mult: floorMult(false) })).toBe(MODEL_FLOOR_TEXT);
    expect(modelFloorRefusal({ ...a, poolPrice: p, mult: floorMult(true) })).toBeNull();
  });

  it("the buy page reads the floor multiplier off the keeper's busy-side numbers, per pool", () => {
    const keeper = {
      risk: {
        SOL: {
          sigmaEff: 0.85,
          realizedSigma: null,
          crisis: null,
          busy: { long: { mult: 1.5, imbalance: 0.5, towardMovePct: 0 }, short: { mult: 1, imbalance: 0, towardMovePct: 0 } },
        },
      },
    } as unknown as Pick<KeeperState, "risk">;
    expect(busyMultFrom(keeper, "SOL", "DN")).toBe(1.5);
    expect(busyMultFrom(keeper, "SOL", "UP")).toBe(1);
    expect(busyMultFrom(keeper, "BTC", "DN")).toBe(1);
    expect(busyMultFrom(null, "SOL", "DN")).toBe(1);
    expect(floorMultFrom(keeper, { symbol: "SOL", dir: "DN", demo: false })).toBeCloseTo(0.85 * 1.3 * 1.5, 12);
    expect(floorMultFrom(keeper, { symbol: "SOL", dir: "UP", demo: false })).toBeCloseTo(1.105, 12);
    expect(floorMultFrom(keeper, { symbol: "SOL", dir: "DN", demo: true })).toBe(1);
    expect(floorMultFrom(null, { symbol: "ETH", dir: "UP", demo: false })).toBeCloseTo(1.105, 12);
    // A reported multiplier under 1 is not believed.
    const odd = { risk: { SOL: { sigmaEff: 0.85, realizedSigma: null, crisis: null, busy: { long: { mult: 0.4, imbalance: 0, towardMovePct: 0 } } } } } as unknown as Pick<KeeperState, "risk">;
    expect(busyMultFrom(odd, "SOL", "DN")).toBe(1);
  });
});

/** Samples every `stepSecs` from `t0`, at the prices given (mark and oracle alike). */
const path = (t0: number, stepSecs: number, prices: number[]): PriceSample[] =>
  prices.map((px, i) => ({ t: (t0 + i * stepSecs) * 1000, mark: px, oracle: px }));

describe("§5 item 3: CRISIS at 2.0× σ, 1.5% in 5 minutes or 4% in 60 (high to low), 15-minute cooldown", () => {
  it("has the numbers", () => {
    expect(RISK.CRISIS_X).toBe(2.0);
    expect(RISK.CRISIS_MOVE_5M_PCT).toBe(1.5);
    expect(RISK.CRISIS_MOVE_60M_PCT).toBe(4.0);
    expect(RISK.CRISIS_COOLDOWN_MIN).toBe(15);
    expect(RISK.VOL_CALM_SECS).toBe(300);
    expect(CRISIS_CLEAR_SECS).toBe(1200);
    expect(CRISIS_CALM_SECS).toBe(1200);
    expect(CRISIS_LONG_WINDOW_SECS).toBe(3600);
    expect(LOG_KEEP_SECS).toBeGreaterThanOrEqual(3600);
  });

  it("realized σ over 2.0× base is CRISIS; at 2.0× it is ELEVATED", () => {
    const base = DEFAULT_VOL.SOL;
    expect(volLevel(base * 2.01, base)).toBe("CRISIS");
    expect(volLevel(base * 2.0, base)).toBe("ELEVATED");
    expect(volLevel(base * 1.51, base)).toBe("ELEVATED");
    expect(volLevel(base * 1.5, base)).toBe("NORMAL");
  });

  it("the 5-minute line is 1.5%, the 60-minute line 4.0%; the 5-minute move wins when both cross", () => {
    expect(crisisBreach({ feed: "mark", movePct: 1.49 })).toBeNull();
    expect(crisisBreach({ feed: "mark", movePct: 1.5 })).toEqual({ feed: "mark", movePct: 1.5, windowMins: 5 });
    expect(crisisBreach(null, { feed: "oracle", movePct: 3.99 })).toBeNull();
    expect(crisisBreach(null, { feed: "oracle", movePct: 4 })).toEqual({ feed: "oracle", movePct: 4, windowMins: 60 });
    expect(crisisBreach({ feed: "mark", movePct: 1.6 }, { feed: "mark", movePct: 4.5 })).toMatchObject({ windowMins: 5 });
    expect(crisisBreach({ feed: "mark", movePct: 1.2 }, { feed: "mark", movePct: 4.5 })).toMatchObject({ windowMins: 60, movePct: 4.5 });
  });

  it("moves are measured high to low inside the window, not close to close", () => {
    // Up 1.6% and back inside 5 minutes: the ends match, the range does not.
    const log = path(T0, 30, [100, 100.5, 101.6, 100.8, 100, 100, 100, 100, 100, 100]);
    const now = (T0 + 9 * 30) * 1000;
    expect(log[0].mark).toBe(log[log.length - 1].mark);
    expect(largestMove(log, now)!.movePct).toBeCloseTo(1.6, 9);
    expect(crisisBreach(largestMove(log, now))).toMatchObject({ windowMins: 5 });
  });

  it("a slow 4.3% slide over 50 minutes, under 1.5% in any 5, is a 60-minute CRISIS", () => {
    // 100 → 95.7 in 0.43% steps every 5 minutes.
    const prices = Array.from({ length: 11 }, (_, i) => 100 * (1 - 0.0043 * i));
    const log = path(T0, 300, prices);
    const nowMs = (T0 + 10 * 300) * 1000;
    const nowSecs = nowMs / 1000;
    const m5 = largestMove(log, nowMs);
    const m60 = largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS);
    expect(m5!.movePct).toBeLessThan(1.5);
    expect(m60!.movePct).toBeGreaterThan(4);
    const mark = updateCrisis(null, m5, nowSecs, m60);
    expect(mark).toMatchObject({ since: nowSecs, lastBreach: nowSecs, windowMins: 60 });
    expect(crisisRefusal("SOL", mark!, nowSecs)).toMatch(/moved 4\.\d% within 60 minutes\. New pools open after 20 calm minutes/);
    // Without the 60-minute move (the old rule) nothing happens.
    expect(updateCrisis(null, m5, nowSecs)).toBeNull();
    // The regime says so.
    const view = regimeOf({ symbol: "SOL", crisis: { movePct: mark!.movePct, feed: mark!.feed, windowMins: 60 }, vol: null, realized: null, base: 0.85, feedAgeSecs: 1 });
    expect(view.regime).toBe("CRISIS");
    expect(view.reason).toMatch(/within 60 minutes/);
    expect(regimeRefusal("SOL", view)).toMatch(/^New SOL cover is paused/);
  });

  it("a move crisis clears after 20 calm minutes (the 5-minute hysteresis plus the 15-minute cooldown)", () => {
    const mark = updateCrisis(null, { feed: "mark", movePct: 2 }, T0)!;
    expect(inCrisis(mark, T0 + 1199)).toBe(true);
    expect(inCrisis(mark, T0 + 1200)).toBe(false);
    // A new breach inside the pause restarts the clock.
    const again = updateCrisis(mark, { feed: "mark", movePct: 1.5 }, T0 + 600)!;
    expect(again).toMatchObject({ since: T0, lastBreach: T0 + 600, movePct: 2 });
    expect(inCrisis(again, T0 + 1799)).toBe(true);
  });

  it("a volatility CRISIS clears after 20 minutes in a row under the ELEVATED line; an ELEVATED tick restarts the count", () => {
    let mark = nextVolMark(null, "CRISIS", T0)!;
    mark = nextVolMark(mark, "NORMAL", T0 + 60)!;
    expect(mark).toMatchObject({ level: "CRISIS", calmSince: T0 + 60 });
    expect(nextVolMark(mark, "NORMAL", T0 + 60 + 1199)!.level).toBe("CRISIS");
    // The old 5-minute hysteresis alone no longer clears it.
    expect(nextVolMark(mark, "NORMAL", T0 + 60 + 300)!.level).toBe("CRISIS");
    expect(nextVolMark(mark, "NORMAL", T0 + 60 + 1200)!.level).toBe("NORMAL");
    const restarted = nextVolMark(nextVolMark(mark, "ELEVATED", T0 + 600), "NORMAL", T0 + 700)!;
    expect(restarted).toMatchObject({ level: "CRISIS", calmSince: T0 + 700 });
    expect(nextVolMark(restarted, "NORMAL", T0 + 1800)!.level).toBe("CRISIS");
    expect(nextVolMark(restarted, "NORMAL", T0 + 1900)!.level).toBe("NORMAL");
  });
});

const dayPool = (over: Partial<{ createdAt: number; endTs: number; demo: boolean; resolved: unknown; seedUsdc: number }> = {}) => ({
  createdAt: T0,
  endTs: T0 + 86_400 + 25,
  demo: false,
  resolved: null as unknown,
  seedUsdc: 1000,
  ...over,
});

describe("§5 item 4: live 24h seed ≤ 25% of capital, and no live 24h sales in ELEVATED", () => {
  it("has the number", () => {
    expect(RISK.MAX_24H_SEED_FRAC).toBe(0.25);
  });

  it("a 24h pool is one that lives longer than two hours; 5m, 15m and 1h pools are not", () => {
    expect(DAY_POOL_MIN_SECS).toBe(7200);
    expect(isDayPool(dayPool())).toBe(true);
    for (const secs of [300, 900, 3600]) expect(isDayPool(dayPool({ endTs: T0 + secs + 25 }))).toBe(false);
  });

  it("counts the seed of unresolved live 24h pools, pulled ones included; not demo, resolved or shorter pools", () => {
    const pools = [
      dayPool(),
      dayPool({ seedUsdc: 2000 }),
      dayPool({ demo: true }),
      dayPool({ resolved: { side: "no" } }),
      dayPool({ endTs: T0 + 3625 }),
      { ...dayPool(), seedUsdc: undefined },
    ];
    expect(daySeedOpen(pools, 500)).toBe(1000 + 2000 + 500);
  });

  it("allows a new 24h pool up to exactly 25% of capital, to the micro-mUSDC", () => {
    expect(dayExposureAllows({ daySeedOpenUsdc: 5000, nextSeedUsdc: 1000, capitalUsdc: 24_000 })).toBe(true);
    expect(dayExposureAllows({ daySeedOpenUsdc: 5000.000001, nextSeedUsdc: 1000, capitalUsdc: 24_000 })).toBe(false);
    expect(dayExposureAllows({ daySeedOpenUsdc: 0, nextSeedUsdc: 1000, capitalUsdc: 3999.99 })).toBe(false);
    expect(dayExposureAllows({ daySeedOpenUsdc: 0, nextSeedUsdc: 1000, capitalUsdc: 4000 })).toBe(true);
    expect(dayExposureRefusal()).toMatch(/at most 25% of the keeper's capital/);
  });

  it("the six standing 24h pools fit inside the limit on 24,000 mUSDC of capital or more", () => {
    const slots = STANDING_SLOTS.filter((s) => s.duration === "24h");
    expect(slots).toHaveLength(6);
    expect(STANDING_SEED_USDC).toBe(1000);
    const fits = (capital: number) => dayExposureAllows({ daySeedOpenUsdc: (slots.length - 1) * STANDING_SEED_USDC, nextSeedUsdc: STANDING_SEED_USDC, capitalUsdc: capital });
    expect(fits(24_000)).toBe(true);
    expect(fits(23_999.99)).toBe(false);
  });

  it("capital is the keeper's free plus seeded mUSDC, or the house book's capacity when lower", () => {
    expect(capitalUsdc({ freeUsdc: 50_000, seededOpenUsdc: 6_000 })).toBe(56_000);
    expect(capitalUsdc({ freeUsdc: 50_000, seededOpenUsdc: 6_000, capacityUsdc: 20_000 })).toBe(20_000);
    expect(capitalUsdc({ freeUsdc: 50_000, seededOpenUsdc: 6_000, capacityUsdc: null })).toBe(56_000);
    expect(capitalUsdc({ freeUsdc: Number.NaN, seededOpenUsdc: -5 })).toBe(0);
  });

  it("ELEVATED stops live 24h cover only; shorter windows, demo pools, NORMAL and CRISIS (its own refusal) pass this check", () => {
    expect(dayCoverBlocker("SOL", "24h", false, "ELEVATED")).toMatch(/^24-hour SOL cover is paused while SOL volatility is elevated/);
    expect(dayCoverBlocker("SOL", "1h", false, "ELEVATED")).toBeNull();
    expect(dayCoverBlocker("SOL", "24h", true, "ELEVATED")).toBeNull();
    expect(dayCoverBlocker("SOL", "24h", false, "NORMAL")).toBeNull();
    expect(dayCoverBlocker("SOL", "24h", false, "CRISIS")).toBeNull();
    expect(dayCoverBlocker("SOL", "24h", false, null)).toBeNull();
  });
});

describe("§5 item 5: busy = min(3, 1 + imbalance + 0.5 × towardMove60m%), the busy-side surcharge", () => {
  it("has the numbers and the words", () => {
    expect(RISK.BUSY_MAX_MULT).toBe(3);
    expect(RISK.BUSY_IMBALANCE_WEIGHT).toBe(1);
    expect(RISK.BUSY_MOVE_WEIGHT_PER_PCT).toBe(0.5);
    expect(RISK.BUSY_MOVE_WINDOW_SECS).toBe(3600);
    expect(BUSY_SURCHARGE_LABEL).toBe("busy-side surcharge");
  });

  it("imbalance = max(0, (side − other) / max(side + other, seed))", () => {
    expect(sideImbalance(3000, 1000, 1000)).toBeCloseTo(0.5, 12);
    expect(sideImbalance(1000, 3000, 1000)).toBe(0);
    // A thin book is measured against one pool's seed.
    expect(sideImbalance(100, 0, 1000)).toBeCloseTo(0.1, 12);
    expect(sideImbalance(0, 0, 1000)).toBe(0);
    expect(sideImbalance(0, 0, 0)).toBe(0);
    expect(sideImbalance(Number.NaN, 0, 1000)).toBe(0);
  });

  it("the move toward a side's trigger: a drop for long cover, a rise for short; 0 the other way", () => {
    expect(towardMovePct("long", 100, 97)).toBeCloseTo(3, 9);
    expect(towardMovePct("long", 100, 103)).toBe(0);
    expect(towardMovePct("short", 100, 103)).toBeCloseTo(3, 9);
    expect(towardMovePct("short", 100, 97)).toBe(0);
    expect(towardMovePct("long", null, 97)).toBeNull();
    expect(towardMovePct("long", 100, 0)).toBeNull();
  });

  it("the multiplier grows with both and stops at 3", () => {
    expect(busyMultiplier(0, 0)).toBe(1);
    expect(busyMultiplier(null, null)).toBe(1);
    expect(busyMultiplier(0.5, 1)).toBeCloseTo(2, 12);
    expect(busyMultiplier(0.2, 0)).toBeCloseTo(1.2, 12);
    expect(busyMultiplier(1, 10)).toBe(3);
    expect(busySide({ side: "long", sold: { long: 3000, short: 1000 }, seedUsdc: 1000, fromPx: 100, nowPx: 99 })).toEqual({ mult: 2, imbalance: 0.5, towardMovePct: 1 });
    expect(busySide({ side: "short", sold: { long: 3000, short: 1000 }, seedUsdc: 1000, fromPx: 100, nowPx: 99 })).toEqual({ mult: 1, imbalance: 0, towardMovePct: 0 });
    expect(busySide({ side: "short", sold: { long: 0, short: 0 }, seedUsdc: 1000, fromPx: null, nowPx: 99 })).toEqual({ mult: 1, imbalance: 0, towardMovePct: null });
  });

  it("cover owed per side: YES bought minus sold back in the asset's unresolved live pools (DN is long cover, UP short)", () => {
    const pools = [
      { pda: "dn", symbol: "SOL" as const, dir: "DN" as const, demo: false, resolved: null },
      { pda: "up", symbol: "SOL" as const, dir: "UP" as const, demo: false, resolved: null },
      { pda: "demo", symbol: "SOL" as const, dir: "DN" as const, demo: true, resolved: null },
      { pda: "done", symbol: "SOL" as const, dir: "DN" as const, demo: false, resolved: { side: "no" } },
      { pda: "btc", symbol: "BTC" as const, dir: "DN" as const, demo: false, resolved: null },
    ];
    const ev = (market: string, kind: PolicyEvent["kind"], yes: number) => ({ market, kind, yes });
    const events = [
      ev("dn", "buy", 300),
      ev("dn", "sell", 100),
      ev("dn", "claim", 50),
      ev("up", "buy", 40),
      ev("demo", "buy", 1000),
      ev("done", "buy", 1000),
      ev("btc", "buy", 1000),
      ev("nowhere", "buy", 1000),
    ];
    expect(soldPayoutBySide(pools, events, "SOL")).toEqual({ long: 200, short: 40 });
    expect(soldPayoutBySide(pools, events, "BTC")).toEqual({ long: 1000, short: 0 });
  });

  it("prices a new live pool and lifts the live floor by the multiplier; demo stays at its own 1.05, floor 1", () => {
    const p = touchProbability(100, 95, DEFAULT_VOL.SOL, 86_400);
    expect(seedPriceBps(100, 95, DEFAULT_VOL.SOL, 86_400, seedMult(false, 2))).toBe(Math.round(p * 2.6 * 10_000));
    expect(seedPriceBps(100, 95, DEFAULT_VOL.SOL, 86_400, seedMult(true, 2))).toBe(Math.round(p * 1.05 * 10_000));
    expect(floorMult(true, 2)).toBe(1);
    // The busy side stops selling from a pool priced at the plain 1.3 × until it is back over the lifted floor.
    const a = { spot: 100, strike: 95, sigma: DEFAULT_VOL.SOL, secsLeft: 86_400 };
    expect(modelFloorRefusal({ ...a, poolPrice: p * 1.3, mult: floorMult(false, 1.5) })).toBe(MODEL_FLOOR_TEXT);
    expect(modelFloorRefusal({ ...a, poolPrice: p * 1.3, mult: floorMult(false, 1) })).toBeNull();
  });

  it("the quote breakdown shows the surcharge only when there is one", () => {
    expect(busySurchargeText(1)).toBeNull();
    expect(busySurchargeText(1.0004)).toBeNull();
    expect(busySurchargeText(null)).toBeNull();
    expect(busySurchargeText(1.24)).toBe("busy-side surcharge ×1.24");
    expect(busySurchargeText(3)).toBe("busy-side surcharge ×3.00");
  });
});

describe("§5 item 6: 60% overall and 40% per side for live pools, seed and max payout shrunk past the side cap", () => {
  const devnet = readProfile({}).caps;

  it("has the numbers", () => {
    expect(RISK.GLOBAL_SEED_CAP_FRAC).toBe(0.6);
    expect(RISK.SIDE_SEED_CAP_FRAC).toBe(0.4);
    // Block C's fixed caps stay where they were; a live pool meets the tighter of both.
    expect(GLOBAL_SEED_CAP_FRAC).toBe(0.8);
    expect(PER_ASSET_SEED_CAP_FRAC).toBe(0.4);
  });

  it("a live pool meets 60% overall and 40% per side on the devnet profile; a demo pool keeps 80% and no side cap", () => {
    expect(devnet.globalDeployedFrac).toBe(0.8);
    expect(devnet.perSideFrac).toBe(1);
    expect(seedCapFracs(devnet, false)).toEqual({ globalFrac: 0.6, perAssetFrac: 0.4, perSideFrac: 0.4 });
    expect(seedCapFracs(devnet, true)).toEqual({ globalFrac: 0.8, perAssetFrac: 0.4, perSideFrac: 1 });
  });

  it("is never looser than a profile's own caps, and ignores a value that is not a number", () => {
    const tight = { globalDeployedFrac: 0.5, perAssetFrac: 0.3, perSideFrac: 0.25 };
    expect(seedCapFracs(tight, false)).toEqual({ globalFrac: 0.5, perAssetFrac: 0.3, perSideFrac: 0.25 });
    expect(seedCapFracs(tight, true)).toEqual({ globalFrac: 0.5, perAssetFrac: 0.3, perSideFrac: 0.25 });
    const loose = { globalDeployedFrac: 0.8, perAssetFrac: 0.4, perSideFrac: 0.5 };
    expect(seedCapFracs(loose, false)).toEqual({ globalFrac: 0.6, perAssetFrac: 0.4, perSideFrac: 0.4 });
    expect(seedCapFracs({ globalDeployedFrac: Number.NaN, perAssetFrac: Number.NaN, perSideFrac: Number.NaN }, false)).toEqual({ globalFrac: 0.6, perAssetFrac: 0.4, perSideFrac: 0.4 });
    const mainnet = readProfile({
      PROFILE: "mainnet-beta",
      SEED_PER_POOL_USDC: "100",
      MAX_PAYOUT_PER_POLICY: "10",
      MAX_OPEN_PAYOUT_PER_WALLET: "20",
      MAX_PAYOUT_PER_WALLET_24H: "40",
      GLOBAL_DEPLOYED_PCT: "80",
      PER_ASSET_PCT: "40",
      PER_SIDE_PCT: "50",
      MAX_OPEN_POOLS: "4",
      DAILY_LOSS_STOP_PCT: "10",
    }).caps;
    expect(seedCapFracs(mainnet, false)).toEqual({ globalFrac: 0.6, perAssetFrac: 0.4, perSideFrac: 0.4 });
  });

  it("/safety reports the live caps: 60% overall, 40% per asset, 40% per side", () => {
    expect(liveSeedCaps(devnet)).toEqual({ globalCapFrac: 0.6, assetCapFrac: 0.4, sideCapFrac: 0.4 });
  });

  it("the global cap at 60%: a live pool that brings the total to 60% goes in, one micro-mUSDC more is refused; demo still reaches 80%", () => {
    // Capital 10,000: 5,000 free + 5,000 seeded.
    const deployed = [{ symbol: "SOL", seedUsdc: 2000 }, { symbol: "BTC", seedUsdc: 3000 }];
    const live = seedCapFracs(devnet, false);
    const demo = seedCapFracs(devnet, true);
    const breach = (seedUsdc: number, f: typeof live) =>
      seedCapBreach({ freeUsdc: 5000, deployed, next: { symbol: "ETH", seedUsdc }, globalFrac: f.globalFrac, perAssetFrac: f.perAssetFrac });
    expect(breach(1000, live)).toBeNull();
    expect(breach(1000.000001, live)).toBe("global");
    expect(breach(3000, live)).toBe("global");
    expect(breach(3000, demo)).toBeNull();
  });

  it("the side cap at 40%: seed on one side (every DN pool, or every UP pool) plus the new pool's", () => {
    const caps = { ...devnet };
    const f = seedCapFracs(devnet, false);
    const liveCaps = { ...caps, globalDeployedFrac: f.globalFrac, perSideFrac: f.perSideFrac };
    // Capital 10,000: 7,000 free, 2,000 in SOL DN and 1,000 in ETH UP.
    const open = [
      { symbol: "SOL", dir: "DN" as const, seedUsdc: 2000 },
      { symbol: "ETH", dir: "UP" as const, seedUsdc: 1000 },
    ];
    const refuse = (dir: "UP" | "DN", seedUsdc: number, c = liveCaps, capacityUsdc?: number) =>
      deployRefusal({ freeUsdc: 7000, open, next: { symbol: "BTC", dir, seedUsdc }, caps: c, capacityUsdc });
    expect(refuse("DN", 2000)).toBeNull();
    expect(refuse("DN", 2000.000001)).toBe("keeper mUSDC is at its cap for DN pools");
    // Up to 3,000 more fits on the UP side (1,000 + 3,000 = 40%), where the 60% overall cap also ends.
    expect(refuse("UP", 3000)).toBeNull();
    expect(refuse("UP", 3000.000001)).toBe("keeper mUSDC is at its deployed cap");
    // The devnet profile alone sets no side cap: what a demo pool meets.
    expect(refuse("DN", 3000, caps)).toBeNull();
    // A house book smaller than the wallet is the capital (as in seedCapBreach): 40% of 6,000 is 2,400 per side.
    expect(refuse("DN", 400, liveCaps, 6000)).toBeNull();
    expect(refuse("DN", 400.000001, liveCaps, 6000)).toBe("keeper mUSDC is at its cap for DN pools");
  });

  it("past the side cap the seed and the max payout shrink in proportion: k = min(1, 0.40 × capital / seed)", () => {
    // The backtest's Tier A: $250 of capital and a $125 seed shrink to $100 and a $10 max cover to $8.
    const k = capShrink({ seedPerPoolUsdc: 125, capitalUsdc: 250, perSideFrac: RISK.SIDE_SEED_CAP_FRAC });
    expect(k).toBeCloseTo(0.8, 12);
    expect(125 * k).toBeCloseTo(100, 9);
    expect(10 * k).toBeCloseTo(8, 9);
    // The public beta: a $5,000 seed fits at 12,500 of capital or more.
    expect(capShrink({ seedPerPoolUsdc: 5000, capitalUsdc: 56_000, perSideFrac: 0.4 })).toBe(1);
    expect(capShrink({ seedPerPoolUsdc: 5000, capitalUsdc: 12_500, perSideFrac: 0.4 })).toBe(1);
    expect(capShrink({ seedPerPoolUsdc: 5000, capitalUsdc: 10_000, perSideFrac: 0.4 })).toBeCloseTo(0.8, 12);
    expect(capShrink({ seedPerPoolUsdc: 5000, capitalUsdc: 0, perSideFrac: 0.4 })).toBe(0);
    expect(capShrink({ seedPerPoolUsdc: 5000, capitalUsdc: Number.NaN, perSideFrac: 0.4 })).toBe(0);
    // No side cap (a demo pool): no shrink.
    expect(capShrink({ seedPerPoolUsdc: 5000, capitalUsdc: 1000, perSideFrac: 1 })).toBe(1);
  });
});

describe("§5 item 7: the numbers kept as they are", () => {
  it("the 0.85 model floor and the strike minimums", () => {
    expect(RISK.MODEL_FLOOR_FRAC).toBe(0.85);
    expect(STRIKE_BAND_MIN).toBe(0.002);
    expect(BUCKET_OFFSETS).toEqual([0.03, 0.05, 0.08, 0.12]);
    expect(MOVE_OPTIONS).toEqual([1, 2, 3, 5, 8]);
    expect(FAST_OFFSET).toBe(0.0025);
    expect(LIVE_5M_MIN_STRIKE).toBeCloseTo(0.015, 12);
    expect(RISK.ELEVATED_X).toBe(1.5);
    expect(RISK.LAST_SALE_SECS).toBe(60);
  });
});

/**
 * PAUSE_REDUCTION_SPEC §5 (design P3e, flag RISK_MODES_V2): the four risk modes per asset.
 *
 *   §5.1  mode transitions on synthetic paths, through the keeper's own functions (keeper/halt.ts), at a
 *         10-second tick: a 1.6% / 5-minute move is SURGE, not HARD; 2.6% is HARD; a 4.5% move that
 *         stops leaves SURGE within 10 minutes of ageing out of "fresh" (today's rule waits 60 + 20); an
 *         11% day brings back the strict triggers; a stale feed is HARD; the flag reads off by default.
 *   §5.2  replays of real Binance 1-minute bars (tests/fixtures/risk-modes/, written by
 *         scripts/make-mode-fixtures.ts): Dec 6 06:00–07:45 CST enters at least SURGE on BTC; in the FTX
 *         week and Aug 5 2024 SURGE or HARD covers ≥ 70% of the minutes in the top 1% of 60-minute moves.
 *   §5.4  SURGE pricing: the seed ≥ max(3% floor, 1.15 × 1.3 × p_model at σ_eff), the page's floor at
 *         0.85 × that; SURGE sells only 1-hour cover with strikes ≥ 4%, at one-third size, and widens the
 *         halt/pull zone (1.5% ELEVATED, 2.5% SURGE), never under 1%.
 *
 * The 12-month gate (§5.3) is scripts/pause-backtest.ts; it needs a year of data, which is not in the repo.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  crashGuardOn,
  DAY_MIN_COVERAGE,
  dayRange,
  GUARD_HARD_CLEAR_SECS,
  HARD_CLEAR_SECS,
  inCrisis,
  isFresh,
  largestMove,
  largestMoveAt,
  modeFor,
  modeHit,
  newDayRing,
  noteDayBar,
  riskModesOn,
  SURGE_CLEAR_SECS,
  SURGE_RULES,
  updateCrisis,
  type PriceSample,
} from "../keeper/halt";
import { modeSeries, ModeTracker, topMoveCoverage, type MinuteBar, type ModeStep } from "../scripts/lib/mode-replay";
import { DEFAULT_VOL, seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import { floorMultFrom, modeFrom } from "../src/lib/engine/model-floor";
import { CRISIS_CLEAR_SECS, RISK, RISK_MODES } from "../src/lib/risk/config";
import {
  modeDuration,
  modeHaltPct,
  modeLiqOk,
  modeMoveChoices,
  modePayoutCap,
  modePriceMult,
  modeSizeFrac,
  openAssetsLine,
  regimeOfMode,
  SURGE_MOVE_OPTIONS,
  surgeSaleBlocker,
} from "../src/lib/risk/modes";
import { floorMult, seedMult } from "../src/lib/risk/pricing";
import type { KeeperState, RiskMode, Sym } from "../src/lib/types";

const T0 = Date.UTC(2026, 0, 10, 0, 0, 0); // ms
const MIN = 60_000;
const TICK = 10_000;

/** A v2 tracker whose crash guard has 24 calm hours at `px` behind it (`dayLow`: one minute that day at this low). */
function tracker(symbol: Sym = "BTC", px = 100, dayLow?: number): ModeTracker {
  const tr = new ModeTracker(symbol, "v2");
  for (let m = 1; m <= 1440; m++) noteDayBar(tr.ring, T0 - m * MIN, px, m === 360 && dayLow != null ? dayLow : px);
  return tr;
}

/** Run a path (price at ms since T0) through a tracker, one tick every 10 s, from `fromMs` to `toMs` (ms since T0). */
function run(tr: ModeTracker, px: (t: number) => number, fromMs: number, toMs: number): { t: number; s: ModeStep }[] {
  const out: { t: number; s: ModeStep }[] = [];
  for (let t = fromMs; t <= toMs; t += TICK) out.push({ t, s: tr.step(T0 + t, px(t)) });
  return out;
}

/** Flat at 100 for two hours, then a linear move of `pct`% (negative: down) over `mins` minutes, then flat. */
const ramp = (pct: number, mins: number, at = 120 * MIN) => (t: number) => 100 * (1 + (pct / 100) * Math.min(1, Math.max(0, (t - at) / (mins * MIN))));

const modesOf = (steps: { s: ModeStep }[]) => new Set(steps.map((x) => x.s.mode));
const firstAt = (steps: { t: number; s: ModeStep }[], f: (s: ModeStep) => boolean) => steps.find((x) => f(x.s))?.t ?? null;
const lastAt = (steps: { t: number; s: ModeStep }[], f: (s: ModeStep) => boolean) => [...steps].reverse().find((x) => f(x.s))?.t ?? null;

describe("the numbers (spec §6 P2)", () => {
  it("has them", () => {
    expect(RISK_MODES).toMatchObject({
      SURGE_5M_PCT: 1.5,
      SURGE_60M_PCT: 4,
      SURGE_VOL_X: 2.0,
      HARD_5M_PCT: 2.5,
      HARD_60M_PCT: 7,
      HARD_VOL_X: 3.0,
      CRASH_GUARD_24H_PCT: 10,
      HARD_CLEAR_MIN: 15,
      SURGE_CLEAR_MIN: 10,
      ELEVATED_HALT_PCT: 1.5,
      SURGE_HALT_PCT: 2.5,
      SURGE_MIN_STRIKE_PCT: 4,
      SURGE_PRICE_MULT: 1.15,
      SURGE_SIZE_FRAC: 0.33,
      STANDING_HARD_HOLD_SECS: 2700,
      FRESH_60M_SECS: 300,
    });
    expect([...RISK_MODES.SURGE_PRODUCTS]).toEqual(["1h"]);
    expect(HARD_CLEAR_SECS).toBe(15 * 60);
    expect(SURGE_CLEAR_SECS).toBe(10 * 60);
    // Under the crash guard HARD clears as today's CRISIS does; today's lines are unchanged.
    expect(GUARD_HARD_CLEAR_SECS).toBe(CRISIS_CLEAR_SECS);
    expect(CRISIS_CLEAR_SECS).toBe(20 * 60);
    expect([RISK.CRISIS_MOVE_5M_PCT, RISK.CRISIS_MOVE_60M_PCT, RISK.CRISIS_X, RISK.ELEVATED_X, RISK.HALT_ZONE_PCT]).toEqual([1.5, 4, 2, 1.5, 1]);
  });

  it("RISK_MODES_V2 is off unless set to true or 1", () => {
    expect(riskModesOn(undefined)).toBe(false);
    expect(riskModesOn("")).toBe(false);
    expect(riskModesOn("false")).toBe(false);
    expect(riskModesOn("yes")).toBe(false);
    expect(riskModesOn("true")).toBe(true);
    expect(riskModesOn(" TRUE ")).toBe(true);
    expect(riskModesOn("1")).toBe(true);
  });
});

describe("§5.1 mode transitions (synthetic BTC paths, 10-second ticks)", () => {
  it("a 1.6% move in 5 minutes is SURGE, not HARD; today's rules pause it for 20 minutes", () => {
    const steps = run(tracker(), ramp(-1.6, 5), 0, 180 * MIN);
    expect(modesOf(steps)).not.toContain("HARD");
    const surge = steps.filter((x) => x.s.mode === "SURGE");
    expect(surge.length).toBeGreaterThan(0);
    expect(surge[0].s.view).toMatchObject({ trigger: "move5", windowMins: 5, crashGuard: false });
    expect(surge[0].s.regime.regime).toBe("ELEVATED"); // still selling, like ELEVATED
    // The 5-minute range falls under 1.5% about 5.3 minutes after the move began; SURGE ends 10 minutes later.
    const end = lastAt(steps, (s) => s.mode === "SURGE")!;
    expect(end).toBeGreaterThanOrEqual(120 * MIN + 15 * MIN);
    expect(end).toBeLessThanOrEqual(120 * MIN + 16 * MIN);
    expect(steps[steps.length - 1].s.mode).toBe("NORMAL");

    const today = run(new ModeTracker("BTC", "today"), ramp(-1.6, 5), 0, 180 * MIN);
    expect(modesOf(today)).toContain("HARD");
    expect(modesOf(today)).not.toContain("SURGE");
  });

  it("a 2.6% move in 5 minutes is HARD, clears to SURGE after 15 calm minutes, then to NORMAL", () => {
    const steps = run(tracker(), ramp(-2.6, 5), 0, 200 * MIN);
    const hard = steps.filter((x) => x.s.mode === "HARD");
    expect(hard.length).toBeGreaterThan(0);
    expect(hard[0].s.view).toMatchObject({ trigger: "move5", movePct: expect.any(Number), crashGuard: false });
    expect(hard[0].s.regime.regime).toBe("CRISIS");
    const lastHard = hard[hard.length - 1];
    // calmAt is the last HARD trigger plus 15 minutes; the step after it is SURGE, not NORMAL.
    expect(lastHard.s.view!.calmAt! - Math.floor((T0 + lastHard.t) / 1000)).toBeLessThanOrEqual(HARD_CLEAR_SECS);
    const after = steps[steps.indexOf(lastHard) + 1];
    expect(after.s.mode).toBe("SURGE");
    expect(steps[steps.length - 1].s.mode).toBe("NORMAL");
    expect(hard[0].s.view!.reason).toMatch(/^Cover on BTC is paused: a price feed moved 2\.\d% within 5 minutes\. New cover resumes after 15 calm minutes/);
  });

  it("a 4.5% move that stops: SURGE ends within 10 minutes of leaving 'fresh', where today's rule waits out the hour plus 20", () => {
    // 4.5% down over 40 minutes: 0.56% per 5 minutes and σ about 1.1× base, so only the 60-minute range trips.
    const stop = 120 * MIN + 40 * MIN;
    const steps = run(tracker(), ramp(-4.5, 40), 0, 260 * MIN);
    expect(modesOf(steps)).not.toContain("HARD");
    const s0 = firstAt(steps, (s) => s.mode === "SURGE")!;
    expect(steps.find((x) => x.t === s0)!.s.view).toMatchObject({ trigger: "move60", windowMins: 60 });
    // The low was set when the move stopped: fresh until +5 minutes, SURGE until +15.
    const end = lastAt(steps, (s) => s.mode === "SURGE")!;
    expect(end).toBeGreaterThanOrEqual(stop + 14 * MIN);
    expect(end).toBeLessThanOrEqual(stop + 15 * MIN + TICK);

    const today = run(new ModeTracker("BTC", "today"), ramp(-4.5, 40), 0, 260 * MIN);
    const todayEnd = lastAt(today, (s) => s.mode === "HARD")!;
    // Today: the 4% hour holds until the high leaves the 60-minute window (~66 min after the move began), then 20 calm minutes.
    expect(todayEnd).toBeGreaterThanOrEqual(120 * MIN + 80 * MIN);
    expect(todayEnd - end).toBeGreaterThanOrEqual(30 * MIN);
  });

  it("volatility: over 2.0× base is SURGE, over 3.0× is HARD", () => {
    // Alternating ±0.27% minutes: realized σ ≈ 0.27% × √525600 ≈ 1.96 on BTC's 0.75 base: 2.6×.
    const zig = (a: number) => (t: number) => (t < 120 * MIN ? 100 : 100 * (1 + (Math.floor(t / MIN) % 2 ? a : 0)));
    const surge = run(tracker(), zig(0.0027), 0, 150 * MIN);
    expect(modesOf(surge)).not.toContain("HARD");
    expect(surge.some((x) => x.s.mode === "SURGE" && x.s.view?.trigger === "vol")).toBe(true);
    const hard = run(tracker(), zig(0.0035), 0, 150 * MIN);
    expect(hard.some((x) => x.s.mode === "HARD" && x.s.view?.trigger === "vol")).toBe(true);
  });

  it("a 24-hour range of 11% brings back the strict triggers: 1.6% / 5 min is HARD again, with the 20-minute clear", () => {
    const tr = tracker("BTC", 100, 89); // one minute at 89 six hours ago: an 11% day
    const steps = run(tr, ramp(-1.6, 5), 0, 180 * MIN);
    const hard = steps.filter((x) => x.s.mode === "HARD");
    expect(hard.length).toBeGreaterThan(0);
    expect(hard[0].s.view).toMatchObject({ trigger: "move5", crashGuard: true });
    expect(hard[0].s.view!.dayRangePct).toBeCloseTo(12.36, 1);
    expect(hard[0].s.view!.reason).toContain("The crash guard is on");
    const last = hard[hard.length - 1];
    expect(last.s.view!.calmAt! - tr.mark!.hardAt!).toBe(GUARD_HARD_CLEAR_SECS);
    // And the stopped 4.5% hour is HARD as today, freshness or not.
    const slide = run(tracker("BTC", 100, 89), ramp(-4.5, 40), 0, 260 * MIN);
    expect(slide.some((x) => x.s.mode === "HARD" && x.s.view?.trigger === "move60")).toBe(true);
  });

  it("the crash guard stays on until the ring holds 23 hours (a restart before the candle backfill lands)", () => {
    const ring = newDayRing();
    for (let m = 0; m < 120; m++) noteDayBar(ring, T0 - m * MIN, 100, 100);
    expect(dayRange(ring, T0)).toEqual({ rangePct: 0, minutes: 120 });
    expect(crashGuardOn(dayRange(ring, T0))).toBe(true);
    for (let m = 120; m < DAY_MIN_COVERAGE; m++) noteDayBar(ring, T0 - m * MIN, 100, 99);
    expect(crashGuardOn(dayRange(ring, T0))).toBe(false);
    // A bar from more than 24 hours ago no longer counts.
    noteDayBar(ring, T0 - 2000 * MIN, 150, 50);
    expect(dayRange(ring, T0).rangePct).toBeCloseTo(1.0101, 3);
  });

  it("a stale feed is HARD until the price is fresh again, with no calm time", () => {
    const tr = tracker();
    run(tr, () => 100, 0, 130 * MIN);
    const now = Math.floor((T0 + 130 * MIN) / 1000);
    const stale = modeFor("BTC", { mark: tr.mark, nowSecs: now, feedAgeSecs: 45 })!;
    expect(stale).toMatchObject({ mode: "HARD", trigger: "stale", calmAt: null });
    expect(stale.reason).toContain("45 s old");
    expect(regimeOfMode(stale.mode)).toBe("CRISIS");
    expect(modeFor("BTC", { mark: tr.mark, nowSecs: now, feedAgeSecs: RISK.STALE_CRISIS_SECS })!.mode).toBe("NORMAL");
    // Never priced: no mode.
    expect(modeFor("BTC", { mark: null, nowSecs: now, feedAgeSecs: null })).toBeNull();
  });

  it("a HARD trigger is a SURGE trigger too, and a mark ages on its own without ticks", () => {
    const x = { move5: { feed: "mark", movePct: 3 }, move60: null, sigmaRatio: 1, day: { rangePct: 2, minutes: 1440 } };
    expect(modeHit(SURGE_RULES, x, T0)).toMatchObject({ trigger: "move5" });
    const tr = tracker();
    run(tr, ramp(-2.6, 5), 0, 126 * MIN);
    const at = tr.mark!.hardAt!;
    // The last SURGE trigger (the 5-minute range or σ, still over SURGE's lines) came within 5 minutes of the last HARD one.
    expect(tr.mark!.surgeAt! - at).toBeGreaterThanOrEqual(0);
    expect(tr.mark!.surgeAt! - at).toBeLessThan(HARD_CLEAR_SECS - SURGE_CLEAR_SECS);
    const view = (secs: number) => modeFor("BTC", { mark: tr.mark, nowSecs: at + secs, feedAgeSecs: 1 })!;
    expect(view(HARD_CLEAR_SECS - 1)).toMatchObject({ mode: "HARD", calmAt: at + HARD_CLEAR_SECS });
    // SURGE's 10 minutes ran out under HARD's 15: with no SURGE trigger after the last HARD one, HARD ends straight into ELEVATED/NORMAL.
    expect(["ELEVATED", "NORMAL"]).toContain(view(HARD_CLEAR_SECS).mode);
  });

  it("'fresh' reads the first time the winning feed set its high or low", () => {
    const log: PriceSample[] = [];
    const at = (m: number) => T0 + m * MIN;
    log.push({ t: at(0), mark: 100, oracle: 100 }, { t: at(30), mark: 95, oracle: 95 }, { t: at(40), mark: 95, oracle: 95 });
    const m = largestMoveAt(log, at(40), 3600)!;
    expect(m).toMatchObject({ feed: "mark", highAt: at(0), lowAt: at(30) });
    expect(m.movePct).toBeCloseTo((5 / 95) * 100, 9);
    expect(largestMove(log, at(40), 3600)!.movePct).toBeCloseTo(m.movePct, 12);
    expect(isFresh(m, at(34))).toBe(true);
    expect(isFresh(m, at(35))).toBe(true);
    expect(isFresh(m, at(35) + 1)).toBe(false);
  });

  it("with the flag off the keeper's crisis rule is exactly today's (Block C and the 20 calm minutes)", () => {
    // The 'today' tracker is keeper/pull.ts's sequence; spot-check it against updateCrisis directly.
    let c = updateCrisis(null, { feed: "mark", movePct: 1.6 }, 1000);
    expect(inCrisis(c, 1000 + CRISIS_CLEAR_SECS - 1)).toBe(true);
    expect(inCrisis(c, 1000 + CRISIS_CLEAR_SECS)).toBe(false);
    c = updateCrisis(null, null, 1000, { feed: "mark", movePct: 4 });
    expect(c).toMatchObject({ windowMins: 60 });
  });
});

describe("§5.4 what each mode does to a sale and a pool", () => {
  it("SURGE sells only 1-hour cover with strikes at least 4% away; demo and the other modes are not touched", () => {
    const base = { demo: false, spot: 100, strike: 95.9 };
    for (const d of ["5m", "15m", "24h"] as const) expect(surgeSaleBlocker("BTC", "SURGE", { ...base, duration: d })).toMatch(/only 1-hour cover/);
    expect(surgeSaleBlocker("BTC", "SURGE", { ...base, duration: "1h" })).toBeNull();
    expect(surgeSaleBlocker("BTC", "SURGE", { ...base, duration: "1h", strike: 97 })).toMatch(/at least 4% from the live price \(this one is 3\.0%\)/);
    // Measured from the live price, either side.
    expect(surgeSaleBlocker("BTC", "SURGE", { ...base, duration: "1h", strike: 103.9 })).toMatch(/at least 4%/);
    expect(surgeSaleBlocker("BTC", "SURGE", { ...base, duration: "1h", strike: 104 })).toBeNull();
    expect([...SURGE_MOVE_OPTIONS]).toEqual([5, 8]);
    expect(surgeSaleBlocker("BTC", "SURGE", { ...base, duration: "5m", demo: true })).toBeNull();
    for (const m of ["NORMAL", "ELEVATED", "HARD", null] as const) expect(surgeSaleBlocker("BTC", m, { ...base, duration: "5m", strike: 99.5 })).toBeNull();
  });

  it("one-third size and ×1.15 price in SURGE only, never on demo", () => {
    expect(modeSizeFrac("SURGE")).toBe(0.33);
    expect(modeSizeFrac("SURGE", true)).toBe(1);
    expect(modeSizeFrac("ELEVATED")).toBe(1);
    expect(modePriceMult("SURGE")).toBe(1.15);
    expect(modePriceMult("SURGE", true)).toBe(1);
    expect(modePriceMult("HARD")).toBe(1);
  });

  it("the halt/pull zone widens to 1.5% ELEVATED and 2.5% SURGE, and is never under 1%", () => {
    const zones = (["NORMAL", "ELEVATED", "SURGE", "HARD", null] as const).map((m) => modeHaltPct(m));
    expect(zones).toEqual([1, 1.5, 2.5, 1, 1]);
    expect(modeHaltPct("ELEVATED", 2)).toBe(2);
    expect(modeHaltPct("SURGE", 2)).toBe(2.5);
    expect(modeHaltPct("NORMAL", 0.2)).toBe(1);
    expect(modeHaltPct("NORMAL", Number.NaN)).toBe(1);
  });

  it("SURGE seed ≥ max(3% floor, 1.15 × 1.3 × p_model at σ_eff), and the page's floor is 0.85 × that", () => {
    const sigma = Math.max(DEFAULT_VOL.BTC, 1.25 * 1.8);
    for (const [strike, secs] of [
      [96, 3600],
      [90, 3600],
      [99.5, 300],
    ] as const) {
      const p = touchProbability(100, strike, sigma, secs);
      const bps = seedPriceBps(100, strike, sigma, secs, seedMult(false, 1, modePriceMult("SURGE")));
      expect(bps / 10_000).toBeGreaterThanOrEqual(Math.max(0.03, Math.min(0.95, 1.15 * 1.3 * p)) - 0.00005);
      expect(floorMult(false, 1, modePriceMult("SURGE"))).toBeCloseTo(0.85 * 1.3 * 1.15, 12);
    }
    // Busy-side still stacks; a demo pool keeps its own 1.05 (floor 1), whatever the mode.
    expect(seedMult(false, 2, 1.15)).toBeCloseTo(1.3 * 2 * 1.15, 12);
    expect(seedMult(true, 2, 1.15)).toBe(1.05);
    expect(floorMult(true, 2, 1.15)).toBe(1);
    expect(seedMult(false)).toBe(1.3);
    expect(floorMult(false)).toBeCloseTo(1.105, 12);
  });

  it("the buy page reads the keeper's mode: ×1.15 on the floor in SURGE, nothing when the keeper publishes none", () => {
    const keeper = (mode?: RiskMode) =>
      ({ risk: { BTC: { sigmaEff: 0.75, realizedSigma: null, crisis: null, ...(mode ? { mode: { mode } } : {}) } } }) as unknown as KeeperState;
    const pool = { symbol: "BTC" as const, dir: "DN" as const, demo: false };
    expect(modeFrom(keeper("SURGE"), "BTC")).toBe("SURGE");
    expect(modeFrom(keeper(), "BTC")).toBeNull();
    expect(floorMultFrom(keeper("SURGE"), pool)).toBeCloseTo(0.85 * 1.3 * 1.15, 12);
    expect(floorMultFrom(keeper("ELEVATED"), pool)).toBeCloseTo(0.85 * 1.3, 12);
    expect(floorMultFrom(keeper(), pool)).toBeCloseTo(0.85 * 1.3, 12);
    expect(floorMultFrom(keeper("SURGE"), { ...pool, demo: true })).toBe(1);
  });

  it("the buy page offers in SURGE what the keeper sells: the 1-hour window, triggers 4% away, a third of the cap", () => {
    // The window picked reads as 1 hour while SURGE lasts, and comes back after; demo keeps its pick.
    for (const d of ["5m", "15m", "1h", "24h"] as const) expect(modeDuration(d, "SURGE")).toBe("1h");
    for (const m of ["NORMAL", "ELEVATED", "HARD", null] as const) expect(modeDuration("5m", m)).toBe("5m");
    expect(modeDuration("5m", "SURGE", true)).toBe("5m");
    // The presets: 5% and 8% in SURGE, whatever the position allows otherwise.
    expect(modeMoveChoices([2, 3, 5, 8], "SURGE")).toEqual([5, 8]);
    expect(modeMoveChoices([2, 3], "SURGE")).toEqual([]);
    expect(modeMoveChoices([2, 3, 5], "ELEVATED")).toEqual([2, 3, 5]);
    expect(modeMoveChoices([2, 3], "SURGE", true)).toEqual([2, 3]);
    // The liquidation line: only when its strike (up to 0.5% inside it) still sits 4% from the price.
    expect(modeLiqOk(0.045, "SURGE")).toBe(true);
    expect(modeLiqOk(0.044, "SURGE")).toBe(false);
    expect(modeLiqOk(null, "SURGE")).toBe(false);
    expect(modeLiqOk(0.02, "NORMAL")).toBe(true);
    expect(modeLiqOk(0.02, "SURGE", true)).toBe(true);
    // The size: the keeper's own rounding (src/lib/risk/modes.ts modePayoutCap, keeper/core.ts getMarket).
    expect(modePayoutCap(500, "SURGE")).toBe(165);
    expect(modePayoutCap(500, "ELEVATED")).toBe(500);
    expect(modePayoutCap(500, "SURGE", true)).toBe(500);
  });

  it("while an asset is paused the card names the assets still open (spec §4.5 item 4), never one it has not measured", () => {
    const r = (regime: "NORMAL" | "ELEVATED" | "CRISIS" | null, mode?: RiskMode) =>
      ({ sigmaEff: 0.8, realizedSigma: null, crisis: null, regime, ...(mode ? { mode: { mode } } : {}) }) as unknown as NonNullable<KeeperState["risk"]>["SOL"];
    const fresh = () => true;
    // Without the flag: a CRISIS regime is the pause.
    expect(openAssetsLine("BTC", { BTC: r("CRISIS"), SOL: r("NORMAL"), ETH: r("ELEVATED") }, fresh)).toBe(
      "SOL and ETH cover is open right now: load a position on either to get covered.",
    );
    // With it: HARD is the pause; SURGE still sells, so it is named as open.
    expect(openAssetsLine("BTC", { BTC: r("CRISIS", "HARD"), SOL: r("ELEVATED", "SURGE"), ETH: r("CRISIS", "HARD") }, fresh)).toBe(
      "SOL cover is open right now: load a position on it to get covered.",
    );
    // Not paused, nothing else open, an unmeasured asset, a stale price: no line.
    expect(openAssetsLine("BTC", { BTC: r("ELEVATED", "SURGE"), SOL: r("NORMAL") }, fresh)).toBeNull();
    expect(openAssetsLine("BTC", { BTC: r("CRISIS"), SOL: r("CRISIS") }, fresh)).toBeNull();
    expect(openAssetsLine("BTC", { BTC: r("CRISIS"), SOL: r(null) }, fresh)).toBeNull();
    expect(openAssetsLine("BTC", { BTC: r("CRISIS"), SOL: r("NORMAL") }, (s) => s !== "SOL")).toBeNull();
    expect(openAssetsLine("BTC", undefined, fresh)).toBeNull();
  });
});

// ---- §5.2 replays of real minutes ------------------------------------------------------------------

interface Fixture {
  bars: Record<string, MinuteBar[]>;
  prefill: Record<string, MinuteBar[]>;
}

/** tests/fixtures/risk-modes/<name>.csv: 1-minute bars, and 15-minute envelopes spread over their minutes for the ring. */
function fixture(name: string): Fixture {
  const out: Fixture = { bars: {}, prefill: {} };
  for (const line of fs.readFileSync(path.join(__dirname, "fixtures", "risk-modes", `${name}.csv`), "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const [sym, k, minute, o, h, l, c] = line.split(",");
    const bar = { t: Number(minute) * MIN, o: Number(o), h: Number(h), l: Number(l), c: Number(c) };
    if (k === "m") (out.bars[sym] ??= []).push(bar);
    else for (let i = 0; i < 15; i++) (out.prefill[sym] ??= []).push({ ...bar, t: bar.t + i * MIN });
  }
  return out;
}

/** The series over a fixture window (its warm-up stepped through, then dropped). */
function windowSeries(name: string, sym: Sym, rules: "today" | "v2", fromIso: string) {
  const f = fixture(name);
  const bars = f.bars[sym];
  const from = Date.parse(fromIso);
  const s = modeSeries(sym, rules, bars, { prefill: f.prefill[sym] });
  const i0 = bars.findIndex((b) => b.t >= from);
  return { bars: bars.slice(i0), modes: s.modes.slice(i0), triggers: s.triggers.slice(i0), guard: s.guard.slice(i0), all: { bars, modes: s.modes } };
}

describe("§5.2 replays (Binance 1-minute bars in tests/fixtures/risk-modes)", () => {
  it("Dec 6 06:00–07:45 CST: BTC's 5.4% hour still enters at least SURGE", () => {
    const w = windowSeries("dec6", "BTC", "v2", "2026-12-06T12:00Z");
    expect(w.bars.length).toBeGreaterThan(100);
    expect(w.modes.some((m) => m === "SURGE" || m === "HARD")).toBe(true);
    const hi = Math.max(...w.bars.map((b) => b.h));
    const lo = Math.min(...w.bars.map((b) => b.l));
    expect((hi - lo) / lo).toBeGreaterThan(0.04);
  });

  for (const [name, from, to] of [
    ["ftx", "2022-11-08T00:00Z", "FTX, Nov 8–10 2022"],
    ["aug5", "2024-08-05T00:00Z", "Aug 5 2024, 00:00–12:00 UTC"],
  ] as const) {
    it(`${to}: SURGE or HARD covers ≥ 70% of the minutes in the top 1% of 60-minute moves, every asset`, () => {
      for (const sym of ["SOL", "BTC", "ETH"] as Sym[]) {
        const w = windowSeries(name, sym, "v2", from);
        const cov = topMoveCoverage(w.bars, w.modes);
        expect(cov.minutes, `${sym} top-move minutes`).toBeGreaterThan(5);
        expect(cov.pct, `${sym}: ${cov.covered}/${cov.minutes}`).toBeGreaterThanOrEqual(70);
      }
    });
  }

  it("FTX: the crash guard keeps SOL shut about as long as today's rules do", () => {
    const today = windowSeries("ftx", "SOL", "today", "2022-11-08T00:00Z");
    const v2 = windowSeries("ftx", "SOL", "v2", "2022-11-08T00:00Z");
    const share = (ms: (RiskMode | null)[]) => ms.filter((m) => m === "HARD").length / ms.length;
    expect(v2.guard.filter(Boolean).length / v2.guard.length).toBeGreaterThan(0.9);
    expect(share(v2.modes)).toBeGreaterThanOrEqual(0.9 * share(today.modes));
  });
});

/**
 * P0-3 (SOLVENCY_ANTIGAMING_SPEC R-VOL-1, R-DATA-1, R-HALT-3): the volatility regime machine (U8),
 * the 10 s sale freshness and 30 s CRISIS rule, the last-minute freeze (U4's last-60 s case), and
 * the health fields built on them (regime, utilization, haltReason).
 */
import { describe, expect, it } from "vitest";
import { healthOf, pauseReason, utilizationOf, type HealthInput } from "../keeper/health";
import { CRISIS_CLEAR_SECS, RISK } from "../src/lib/risk/config";
import {
  lastMinuteBlocker,
  nextVolMark,
  regimeOf,
  regimeRefusal,
  saleFeedBlocker,
  volLevel,
  worstRegime,
  type VolMark,
} from "../src/lib/risk/regime";

const BASE = 0.85; // SOL base σ

describe("U8: regime machine", () => {
  it("volatility level: NORMAL up to 1.5x base σ, ELEVATED to 2.0x (REGIME_BACKTEST §5 item 3; was 2.5x), CRISIS over; null when not measured", () => {
    expect(RISK.CRISIS_X).toBe(2.0);
    expect(volLevel(null, BASE)).toBeNull();
    expect(volLevel(Number.NaN, BASE)).toBeNull();
    expect(volLevel(BASE * 1.5, BASE)).toBe("NORMAL");
    expect(volLevel(BASE * 1.51, BASE)).toBe("ELEVATED");
    expect(volLevel(BASE * 2.0, BASE)).toBe("ELEVATED");
    expect(volLevel(BASE * 2.01, BASE)).toBe("CRISIS");
    expect(volLevel(BASE * 2.5, BASE)).toBe("CRISIS");
  });

  it("leaves a volatility CRISIS only after 5 calm minutes plus the 15-minute cooldown (§5 item 3) in a row below the ELEVATED line", () => {
    expect(CRISIS_CLEAR_SECS).toBe(RISK.VOL_CALM_SECS + 15 * 60);
    let m: VolMark | null = nextVolMark(null, "CRISIS", 1000);
    expect(m).toEqual({ level: "CRISIS", since: 1000, calmSince: null });
    m = nextVolMark(m, "NORMAL", 1100);
    expect(m?.level).toBe("CRISIS");
    expect(m?.calmSince).toBe(1100);
    // ELEVATED is not calm: the spell restarts.
    m = nextVolMark(m, "ELEVATED", 1200);
    expect(m).toMatchObject({ level: "CRISIS", calmSince: null });
    m = nextVolMark(m, "NORMAL", 1300);
    m = nextVolMark(m, "NORMAL", 1300 + RISK.VOL_CALM_SECS - 1);
    expect(m?.level).toBe("CRISIS");
    // An unmeasured tick inside a CRISIS changes nothing.
    expect(nextVolMark(m, null, 1350)).toBe(m);
    // The 5-minute hysteresis alone no longer ends it: the 15-minute cooldown follows (was: NORMAL here).
    m = nextVolMark(m, "NORMAL", 1300 + RISK.VOL_CALM_SECS);
    expect(m?.level).toBe("CRISIS");
    m = nextVolMark(m, "NORMAL", 1300 + CRISIS_CLEAR_SECS - 1);
    expect(m?.level).toBe("CRISIS");
    m = nextVolMark(m, "NORMAL", 1300 + CRISIS_CLEAR_SECS);
    expect(m).toEqual({ level: "NORMAL", since: 1300 + CRISIS_CLEAR_SECS, calmSince: null });
  });

  it("NORMAL and ELEVATED follow the measurement at once and keep their start time while unchanged", () => {
    let m = nextVolMark(null, "NORMAL", 10);
    m = nextVolMark(m, "NORMAL", 20);
    expect(m?.since).toBe(10);
    m = nextVolMark(m, "ELEVATED", 30);
    expect(m).toEqual({ level: "ELEVATED", since: 30, calmSince: null });
    expect(nextVolMark(m, "NORMAL", 40)?.level).toBe("NORMAL");
    expect(nextVolMark(m, null, 40)).toBeNull();
  });

  it("CRISIS from Block C's 5-minute move, from a price older than 30 s, or from volatility; null when there is no price", () => {
    const base = { symbol: "SOL", crisis: null, vol: null, realized: null, base: BASE };
    expect(regimeOf({ ...base, feedAgeSecs: null })).toMatchObject({ regime: null, reason: null });
    // A fresh price and no σ yet (a keeper restart): "not measured", never NORMAL.
    expect(regimeOf({ ...base, feedAgeSecs: 2 })).toMatchObject({ regime: null, sigmaRatio: null, measuringUntil: null });
    expect(regimeOf({ ...base, feedAgeSecs: 2 }).reason).toMatch(/^The keeper is still measuring SOL volatility, which takes about 6 minutes after it restarts\./);
    expect(regimeOf({ ...base, realized: BASE, feedAgeSecs: 2 })).toMatchObject({ regime: "NORMAL", reason: null, sigmaRatio: 1 });
    expect(regimeOf({ ...base, realized: BASE, feedAgeSecs: RISK.STALE_CRISIS_SECS })).toMatchObject({ regime: "NORMAL" });
    const stale = regimeOf({ ...base, feedAgeSecs: RISK.STALE_CRISIS_SECS + 1 });
    expect(stale.regime).toBe("CRISIS");
    expect(stale.reason).toMatch(/31 s old/);
    const moved = regimeOf({ ...base, crisis: { movePct: 3.14, feed: "mark" }, feedAgeSecs: 1 });
    expect(moved).toMatchObject({ regime: "CRISIS", reason: "A SOL price feed moved 3.1% within 5 minutes." });
    const vol = regimeOf({ ...base, vol: { level: "CRISIS", since: 5, calmSince: null }, realized: BASE * 2.7, feedAgeSecs: 1 });
    expect(vol).toMatchObject({ regime: "CRISIS", since: 5, sigmaRatio: 2.7 });
    expect(vol.reason).toMatch(/2\.7x its usual/);
    // Cooling down: back under the crisis line, the reason says the pause is the calm wait, not "1.1x".
    const cooling = regimeOf({ ...base, vol: { level: "CRISIS", since: 5, calmSince: 50 }, realized: BASE * 1.1, feedAgeSecs: 1 });
    expect(cooling).toMatchObject({ regime: "CRISIS", sigmaRatio: 1.1 });
    expect(cooling.reason).toBe(
      `SOL volatility went over ${RISK.CRISIS_X.toFixed(1)}x its usual level and is 1.1x now; new cover resumes after ${Math.round(CRISIS_CLEAR_SECS / 60)} calm minutes.`,
    );
    expect(regimeRefusal("SOL", cooling)).toBe(
      `New SOL cover is paused (market volatility): ${cooling.reason} Covers already bought keep tracking and settle as usual.`,
    );
    const between = regimeOf({ ...base, vol: { level: "CRISIS", since: 5, calmSince: null }, realized: BASE * 1.7, feedAgeSecs: 1 });
    expect(between.reason).toMatch(/and is 1\.7x now; new cover resumes after \d+ calm minutes\.$/);
    const elevated = regimeOf({ ...base, vol: { level: "ELEVATED", since: 5, calmSince: null }, realized: BASE * 1.8, feedAgeSecs: 1 });
    expect(elevated).toMatchObject({ regime: "ELEVATED", sigmaRatio: 1.8 });
  });

  it("worst regime over the assets; null when none is measured", () => {
    expect(worstRegime([null, undefined])).toBeNull();
    expect(worstRegime(["NORMAL", null])).toBe("NORMAL");
    expect(worstRegime(["NORMAL", "ELEVATED", null])).toBe("ELEVATED");
    expect(worstRegime(["ELEVATED", "CRISIS", "NORMAL"])).toBe("CRISIS");
  });

  it("only CRISIS refuses a buyer, with the reason and that existing covers keep settling", () => {
    expect(regimeRefusal("SOL", { regime: "ELEVATED", reason: "x" })).toBeNull();
    expect(regimeRefusal("SOL", null)).toBeNull();
    const r = regimeRefusal("SOL", { regime: "CRISIS", reason: "A SOL price feed moved 3.1% within 5 minutes." });
    expect(r).toMatch(/^New SOL cover is paused \(market volatility\): A SOL price feed moved 3\.1%/);
    expect(r).toMatch(/keep tracking and settle as usual/);
  });
});

describe("R-DATA-1 and R-HALT-3 at sale time", () => {
  it("a price older than 10 s sells nothing; 10 s exactly still sells; a missing age is left to the caller", () => {
    expect(saleFeedBlocker("SOL", 0)).toBeNull();
    expect(saleFeedBlocker("SOL", RISK.STALE_SALES_SECS)).toBeNull();
    expect(saleFeedBlocker("SOL", RISK.STALE_SALES_SECS + 0.5)).toMatch(/SOL price is 11 s old\. Cover is not sold on a price older than 10 s/);
    expect(saleFeedBlocker("SOL", null)).toBeNull();
  });

  it("no sale in the last 60 s before a pool's end", () => {
    const end = 10_000;
    expect(lastMinuteBlocker(end, end - 61)).toBeNull();
    expect(lastMinuteBlocker(end, end - 60)).toBeNull();
    expect(lastMinuteBlocker(end, end - 59)).toMatch(/closes in under a minute/);
    expect(lastMinuteBlocker(end, end - 1)).toMatch(/closes in under a minute/);
    expect(lastMinuteBlocker(end, end)).toMatch(/has closed/);
  });
});

describe("health: regime, utilization and haltReason (P0-3)", () => {
  const input = (over: Partial<HealthInput> = {}): HealthInput => ({
    configured: true,
    keeperPubkey: "Keeper1111111111111111111111111111111111111",
    lastTickTs: 1000,
    now: 1002,
    sol: 8,
    usdc: 50_000,
    openPools: 4,
    standingEnabled: false,
    standing: null,
    ...over,
  });
  const view = (regime: "NORMAL" | "ELEVATED" | "CRISIS" | null, reason: string | null = null) => ({ regime, reason, since: null, feedAgeSecs: 1, sigmaRatio: null });

  it("utilization is deployed ÷ cap; zero is zero; unknown is null, never zero", () => {
    expect(utilizationOf({ seededOpenUsdc: 0, capUsdc: 40_000 })).toEqual({ deployedUsdc: 0, capUsdc: 40_000, pct: 0 });
    expect(utilizationOf({ seededOpenUsdc: 10_000, capUsdc: 40_000 })).toEqual({ deployedUsdc: 10_000, capUsdc: 40_000, pct: 25 });
    expect(utilizationOf(null)).toBeNull();
    expect(utilizationOf({ seededOpenUsdc: 5, capUsdc: 0 })).toBeNull();
  });

  it("no regime reported: regime null and no haltReason (older keepers, tests)", () => {
    const h = healthOf(input({ deployed: { seededOpenUsdc: 5_000, capUsdc: 44_000 } }));
    expect(h.status).toBe("green");
    expect(h.regime).toBeNull();
    expect(h.regimeByAsset).toBeNull();
    expect(h.utilization).toEqual({ deployedUsdc: 5_000, capUsdc: 44_000, pct: 11.4 });
    expect(h.haltReason).toBeUndefined();
  });

  it("an asset in CRISIS: amber, the worst regime, and why new cover is paused", () => {
    const h = healthOf(input({ regimes: { SOL: view("CRISIS", "A SOL price feed moved 3.1% within 5 minutes."), BTC: view("NORMAL"), ETH: view(null) } }));
    expect(h.status).toBe("amber");
    expect(h.regime).toBe("CRISIS");
    expect(h.regimeByAsset).toEqual({ SOL: "CRISIS", BTC: "NORMAL", ETH: null });
    expect(h.alerts.map((a) => a.signal)).toContain("regime");
    // FINAL_SWEEP J1: a pause by design reads as the safety system at work; the asset's own reason stays on its alert.
    expect(h.mode).toBe("safety-pause");
    expect(h.haltReason).toBe("Safety pause: new cover is paused on SOL because the market moved too fast. Open covers keep tracking and settle as usual.");
    expect(h.alerts.find((a) => a.signal === "regime")!.detail).toMatch(/^SOL is in the CRISIS regime: A SOL price feed moved 3\.1% within 5 minutes\. New SOL cover is paused\.$/);
    expect(h.utilization).toBeNull();
  });

  it("red keeps its own reason; ELEVATED alone is green", () => {
    expect(healthOf(input({ regimes: { SOL: view("ELEVATED", "x") } }))).toMatchObject({ status: "green", regime: "ELEVATED" });
    const red = healthOf(input({ sol: 0.5, regimes: { SOL: view("CRISIS", "y") } }));
    expect(red.status).toBe("red");
    expect(red.haltReason).toMatch(/under its 1 SOL reserve/);
  });

  it("pauseReason: crisis assets and a keeper under its SOL reserve; null while selling", () => {
    expect(pauseReason({ regimes: { SOL: view("NORMAL") }, keeperSol: 5 })).toBeNull();
    expect(pauseReason({ regimes: {}, keeperSol: null })).toBeNull();
    expect(pauseReason({ regimes: { ETH: view("CRISIS", "z.") } })).toMatch(/^New ETH cover is paused/);
    expect(pauseReason({ keeperSol: 0.4 })).toMatch(/no new pool opens until it is topped up/);
  });
});

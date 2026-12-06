/**
 * MASTER_DEV_HANDOFF §2 B3 / FINAL_SWEEP_e2ac717 B2: the keeper's SOL runway counts down to its
 * KEEPER_MIN_SOL reserve, health warns under 5 days and pages under 2 (firm rate only), and /health
 * carries the figure. Pure: no RPC.
 */
import { describe, expect, it } from "vitest";
import { healthHttpStatus, healthOf, type HealthInput } from "../keeper/health";
import { KEEPER_MIN_SOL } from "../keeper/limits";
import { keeperRunway, RUNWAY_PAGE_DAYS, RUNWAY_WARN_DAYS, runwayAlert } from "../keeper/runway";
import { KEEPER_FLOOR_SOL } from "../src/lib/engine/keeper-status";

const NOW = Date.UTC(2026, 11, 6, 13, 35) / 1000; // Sun Dec 6, 7:35 CST
const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";

const base = (over: Partial<HealthInput> = {}): HealthInput => ({
  configured: true,
  keeperPubkey: KEEPER,
  lastTickTs: NOW - 2,
  now: NOW,
  sol: 30,
  usdc: 50_000,
  seedUsdc: 5000,
  openPools: 6,
  standingEnabled: true,
  standing: { wanted: 6, filled: 6, dropped: 0, next: null },
  ...over,
});

describe("keeper runway: days to the reserve", () => {
  it("is (SOL − KEEPER_MIN_SOL) / SOL a day, the floor the site's copy agrees with", () => {
    expect(KEEPER_MIN_SOL).toBe(1);
    expect(KEEPER_FLOOR_SOL).toBe(KEEPER_MIN_SOL);
    // The live keeper at 7:35 CST Dec 6: 13.79 SOL at 5.05 SOL/day over 12.7 h.
    const r = keeperRunway(13.79, { perDay: 5.05, hours: 12.7, samples: 39, earlyPerDay: null });
    expect(r).toEqual({ days: 2.5, perDay: 5.05, hours: 12.7, early: false, floorSol: 1 });
    // Handoff target: 30 SOL at ≤ 1.5 SOL/day lasts past Dec 15 (19.3 days).
    expect(keeperRunway(30, { perDay: 1.5, hours: 24, samples: 72 })!.days).toBe(19.3);
  });

  it("uses the early estimate when that is all there is, and says so", () => {
    const r = keeperRunway(10, { perDay: null, hours: 3, samples: 10, earlyPerDay: 3 });
    expect(r).toEqual({ days: 3, perDay: 3, hours: 3, early: true, floorSol: 1 });
  });

  it("says nothing it has not measured: no burn, no balance, or no SOL spent", () => {
    expect(keeperRunway(null, { perDay: 1, hours: 8, samples: 20 })).toBeNull();
    expect(keeperRunway(10, null)).toBeNull();
    expect(keeperRunway(10, { perDay: null, hours: 0.5, samples: 2, earlyPerDay: null })).toEqual({ days: null, perDay: null, hours: 0.5, early: false, floorSol: 1 });
    // Nothing spent: no count of days (Infinity would serialise as null anyway), the rate says 0.
    expect(keeperRunway(10, { perDay: 0, hours: 8, samples: 20 })).toEqual({ days: null, perDay: 0, hours: 8, early: false, floorSol: 1 });
  });
});

describe("keeper runway: the health alert", () => {
  const firm = (sol: number, perDay: number) => keeperRunway(sol, { perDay, hours: 12, samples: 36 });

  it("warns under 5 days and pages under 2, at the firm rate", () => {
    expect(RUNWAY_WARN_DAYS).toBe(5);
    expect(RUNWAY_PAGE_DAYS).toBe(2);
    expect(runwayAlert(30, firm(30, 1.5))).toBeNull(); // 19.3 days
    expect(runwayAlert(6, firm(6, 1))).toBeNull(); // exactly 5 days
    const warn = runwayAlert(13.79, firm(13.79, 5.05)); // 2.5 days
    expect(warn?.level).toBe("warn");
    expect(warn?.detail).toBe("Keeper SOL lasts 2.5 days to its 1 SOL reserve at 5.050 SOL/day over 12 h. Top it up with devnet SOL.");
    const page = runwayAlert(4, firm(4, 2)); // 1.5 days
    expect(page?.level).toBe("page");
    expect(page?.detail).toMatch(/^Keeper SOL lasts 1\.5 days to its 1 SOL reserve/);
  });

  it("an early estimate warns at most, and names itself", () => {
    const early = keeperRunway(4, { perDay: null, hours: 2, samples: 7, earlyPerDay: 3 }); // 1 day
    const a = runwayAlert(4, early);
    expect(a?.level).toBe("warn");
    expect(a?.detail).toBe("Keeper SOL lasts 1 day to its 1 SOL reserve at an early estimate of 3.000 SOL/day over 2 h. Top it up with devnet SOL.");
  });

  it("a keeper already under its reserve is the keeper-sol page's, not a second one", () => {
    expect(runwayAlert(0.9, firm(0.9, 1))).toBeNull();
    expect(runwayAlert(1, firm(1, 1))?.level).toBe("page"); // at the floor: 0 days, still above "under"
  });
});

describe("/health carries the runway", () => {
  it("green with a long runway, and the figure is on the answer", () => {
    const h = healthOf(base({ solBurn: { perDay: 1.2, hours: 30, samples: 91 } }));
    expect(h.status).toBe("green");
    expect(h.runway).toEqual({ days: 24.2, perDay: 1.2, hours: 30, early: false, floorSol: 1 });
  });

  it("amber under 5 days, red (503) under 2", () => {
    const amber = healthOf(base({ sol: 13.79, solBurn: { perDay: 5.05, hours: 12.7, samples: 39 } }));
    expect(amber.status).toBe("amber");
    expect(amber.alerts).toEqual([{ signal: "runway", level: "warn", detail: expect.stringMatching(/^Keeper SOL lasts 2\.5 days/) }]);
    expect(healthHttpStatus(amber)).toBe(200);
    const red = healthOf(base({ sol: 4, solBurn: { perDay: 2, hours: 12, samples: 36 } }));
    expect(red.status).toBe("red");
    expect(red.haltReason).toMatch(/^Keeper SOL lasts 1\.5 days to its 1 SOL reserve/);
    expect(healthHttpStatus(red)).toBe(503);
  });

  it("no SOL log is no runway and no alert, never a made-up one", () => {
    const h = healthOf(base());
    expect(h.runway).toBeNull();
    expect(h.alerts).toEqual([]);
  });
});

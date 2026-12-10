/**
 * LP lever 1 (src/config/lp-levers.ts LEAD_FLOOR): the delta-scaled minimum price near the trigger and the
 * post-move surcharge. Pure functions, and the flag-off proof: with the lever off the page's floor is today's.
 */
import { describe, expect, it } from "vitest";
import { LP_LEVERS } from "../src/config/lp-levers";
import { touchProbability, SECONDS_PER_YEAR } from "../src/lib/engine/barrier";
import { leadFrom, modelFloor, modelFloorRefusal } from "../src/lib/engine/model-floor";
import { fastMoves, headStartValue, leadFloor, leadFloorAdd, sideSurcharges, surchargeMult } from "../src/lib/risk/lead-floor";
import { floorMult } from "../src/lib/risk/pricing";
import { floorInputs } from "../src/lib/venues/hl-sale";
import { underLeadFloor } from "../keeper/lead-floor";

const P = LP_LEVERS.LEAD_FLOOR;
const SIG = 0.85;
const S = 100;
const H1 = 3600;
const D1 = 86_400;
const dn = (pct: number) => S * (1 - pct / 100);

describe("LP lever 1: lead floor (pure)", () => {
  it("is off by default", () => {
    expect(LP_LEVERS.LEAD_FLOOR.ENABLED).toBe(false);
  });

  it("head start = 2φ(d)·√(lead/T), the delta × spot × a one-minute σ move", () => {
    const K = dn(1.2);
    const v = headStartValue({ spot: S, strike: K, sigma: SIG, secsLeft: H1, leadSecs: 60 });
    // Finite difference: |∂P/∂S| × S × σ × √(lead in years).
    const h = 1e-4;
    const dPdS = (touchProbability(S + h, K, SIG, H1) - touchProbability(S - h, K, SIG, H1)) / (2 * h);
    const fd = Math.abs(dPdS) * S * SIG * Math.sqrt(60 / SECONDS_PER_YEAR);
    expect(v).toBeCloseTo(fd, 4);
    expect(v).toBeGreaterThan(0.03);
  });

  it("is highest near the trigger and late in the window", () => {
    const at = (pct: number, secs: number) => headStartValue({ spot: S, strike: dn(pct), sigma: SIG, secsLeft: secs, leadSecs: 60 });
    expect(at(1.2, H1)).toBeGreaterThan(at(2, H1));
    expect(at(2, H1)).toBeGreaterThan(at(3, H1));
    expect(at(0.5, 600)).toBeGreaterThan(at(0.5, H1)); // near the trigger, later is worth more
    expect(at(3, H1 / 4)).toBeLessThan(at(3, H1)); // far: a shorter window makes a 3% move less likely, not more
    expect(at(1, 1200)).toBeGreaterThan(at(1, D1));
  });

  it("honest quotes far from the trigger barely change: under a tenth of a cent at 1h 3%, under 0.02 for 24h 5%", () => {
    expect(leadFloorAdd({ spot: S, strike: dn(3), sigma: SIG, secsLeft: H1 })).toBeLessThan(0.001);
    expect(leadFloorAdd({ spot: S, strike: dn(5), sigma: SIG, secsLeft: D1 })).toBeLessThan(0.02);
    // The 5-minute live minimum (1.5%) and 15 minutes at 2%: nothing at all to speak of.
    expect(leadFloorAdd({ spot: S, strike: dn(1.5), sigma: SIG, secsLeft: 300 })).toBeLessThan(1e-4);
    expect(leadFloorAdd({ spot: S, strike: dn(2), sigma: SIG, secsLeft: 900 })).toBeLessThan(1e-3);
    // A fresh pool far away, seeded at max(3%, 1.3 × p_model), still sells under the lead floor.
    for (const [pct, secs] of [[3, H1], [5, D1], [8, D1]] as const) {
      const p = touchProbability(S, dn(pct), SIG, secs);
      expect(Math.max(0.03, 1.3 * p)).toBeGreaterThan(leadFloor({ spot: S, strike: dn(pct), sigma: SIG, secsLeft: secs, mult: floorMult(false) }));
    }
  });

  it("near the trigger a pool at its opening price stops selling", () => {
    const K = dn(1.2);
    const p = touchProbability(S, K, SIG, H1);
    const today = modelFloor({ spot: S, strike: K, sigma: SIG, secsLeft: H1, mult: floorMult(false) });
    const lead = leadFloor({ spot: S, strike: K, sigma: SIG, secsLeft: H1, mult: floorMult(false) });
    expect(1.3 * p).toBeGreaterThan(today);
    expect(1.3 * p).toBeLessThan(lead);
  });

  it("the head-start term is capped at MAX_ADD", () => {
    expect(leadFloorAdd({ spot: S, strike: dn(0.3), sigma: SIG, secsLeft: 120 })).toBe(P.MAX_ADD);
    expect(leadFloorAdd({ spot: S, strike: dn(0.3), sigma: SIG, secsLeft: 120 }, { ...P, MAX_ADD: 0.02 })).toBe(0.02);
  });

  it("bad inputs add nothing", () => {
    for (const a of [{ spot: 0 }, { strike: Number.NaN }, { sigma: 0 }, { secsLeft: 0 }, { secsLeft: -5 }]) {
      expect(leadFloorAdd({ spot: S, strike: dn(1), sigma: SIG, secsLeft: H1, ...a })).toBe(0);
    }
  });
});

describe("LP lever 1: the post-move surcharge", () => {
  const t0 = 1_800_000_000_000;
  const walk = (pts: [number, number][]) => pts.map(([s, px]) => ({ t: t0 + s * 1000, px }));

  it("a fast drop sets off the long side only, a fast rise the short side only", () => {
    const drop = walk([[0, 100], [20, 99.9], [40, 99.6], [60, 99.4]]); // −0.6% within a minute
    const f = fastMoves(drop, t0 + 60_000);
    expect(f.long).toBe(t0 + 60_000);
    expect(f.short).toBeNull();
    const rise = walk([[0, 100], [30, 100.3], [55, 100.6]]);
    expect(fastMoves(rise, t0 + 55_000)).toEqual({ long: null, short: t0 + 55_000 });
  });

  it("a slow move of the same size sets off nothing", () => {
    const slow = walk([[0, 100], [61, 99.8], [122, 99.6], [183, 99.4]]); // −0.6% over three minutes
    expect(fastMoves(slow, t0 + 183_000)).toEqual({ long: null, short: null });
  });

  it("fades in a straight line to nothing over SURCHARGE_SECS", () => {
    expect(surchargeMult(t0, t0)).toBeCloseTo(1 + P.SURCHARGE, 10);
    expect(surchargeMult(t0, t0 + (P.SURCHARGE_SECS / 2) * 1000)).toBeCloseTo(1 + P.SURCHARGE / 2, 10);
    expect(surchargeMult(t0, t0 + P.SURCHARGE_SECS * 1000)).toBe(1);
    expect(surchargeMult(null, t0)).toBe(1);
    const drop = walk([[0, 100], [30, 99.4]]);
    expect(sideSurcharges(drop, t0 + 30_000)).toEqual({ long: 1 + P.SURCHARGE, short: 1 });
    expect(sideSurcharges(drop, t0 + 30_000 + P.SURCHARGE_SECS * 1000)).toEqual({ long: 1, short: 1 });
  });

  it("multiplies the side's floor", () => {
    const a = { spot: S, strike: dn(2), sigma: SIG, secsLeft: H1, mult: 1.105 };
    expect(leadFloor({ ...a, surcharge: 1.15 }) - leadFloorAdd(a)).toBeCloseTo((leadFloor(a) - leadFloorAdd(a)) * 1.15, 10);
    // Never under 1.
    expect(leadFloor({ ...a, surcharge: 0.5 })).toBe(leadFloor(a));
  });
});

describe("LP lever 1 off: the page's floor is today's", () => {
  const keeper = { risk: { SOL: { sigmaEff: 0.9, realizedSigma: null, crisis: null, leadFloor: { long: 2, short: 2 } } } };
  const pool = { symbol: "SOL" as const, dir: "DN" as const, demo: false };

  it("leadFrom is null, floorInputs carries no lead, and the refusal is unchanged", () => {
    expect(leadFrom(keeper, pool)).toBeNull();
    const at = floorInputs({ ...pool, venue: undefined }, keeper, { SOL: { mark: 100, oracle: 100 } });
    expect("lead" in at).toBe(false);
    const a = { poolPrice: 0.3, spot: 100, strike: dn(1.2), sigma: 0.9, secsLeft: H1, mult: 1.105 };
    expect(modelFloorRefusal({ ...a, lead: at.lead })).toBe(modelFloorRefusal(a));
    expect(modelFloor({ ...a, lead: null })).toBe(modelFloor(a));
  });

  it("with a lead passed explicitly (the lever on), the floor is the lead floor", () => {
    const a = { spot: 100, strike: dn(1.2), sigma: 0.9, secsLeft: H1, mult: 1.105 };
    expect(modelFloor({ ...a, lead: { surcharge: 1 } })).toBe(leadFloor(a));
    expect(modelFloor({ ...a, lead: { surcharge: 1 } })).toBeGreaterThan(modelFloor(a));
  });
});

describe("LP lever 1: the keeper's floor pull decision", () => {
  const pool = { pda: "P", symbol: "SOL" as const, dir: "DN" as const, strike: dn(1.2), endTs: 1_000 + H1 };
  const at = { tick: { mark: 100, oracle: 100 }, sigma: SIG, mult: () => floorMult(false), surcharge: () => 1 };

  it("pulls a pool priced under the lead floor, not one over it", () => {
    const floor = leadFloor({ spot: 100, strike: pool.strike, sigma: SIG, secsLeft: H1, mult: floorMult(false) });
    expect(underLeadFloor(floor - 0.01, pool, at, 1_000)).toEqual({ under: true, floor });
    expect(underLeadFloor(floor + 0.01, pool, at, 1_000)?.under).toBe(false);
    // Inside the tolerance a fresh pool rounded to whole bps is not pulled.
    expect(underLeadFloor(floor - 0.00005, pool, at, 1_000)?.under).toBe(false);
  });

  it("decides nothing without a price or time left", () => {
    expect(underLeadFloor(0.1, pool, { ...at, tick: null }, 1_000)).toBeNull();
    expect(underLeadFloor(0.1, pool, at, pool.endTs)).toBeNull();
  });
});

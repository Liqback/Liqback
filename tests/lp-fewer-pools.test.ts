/**
 * LP lever 3 (src/config/lp-levers.ts FEWER_POOLS), with the lever OFF as built: the join rule and the standing set
 * are today's. The lever switched on is tested in tests/lp-levers-on.test.ts.
 */
import { describe, expect, it } from "vitest";
import { LP_LEVERS } from "../src/config/lp-levers";
import { joinRule, MAX_STRIKE_GAP, MIN_REMAINING_FRACTION, MOVE_JOIN_TOLERANCE, strikeBounds, strikeQualifies } from "../src/lib/engine/strikes";
import { affordableSlots, STANDING_SLOTS, STANDING_UNTIL_TS, standingSlotCap } from "../keeper/standing";

describe("LP lever 3 off: today's pool rules", () => {
  it("is off by default", () => {
    expect(LP_LEVERS.FEWER_POOLS.ENABLED).toBe(false);
  });

  it("the join rule is today's for live and sandbox requests", () => {
    const today = { minRemainingFraction: MIN_REMAINING_FRACTION, moveJoinTolerance: MOVE_JOIN_TOLERANCE, maxStrikeGap: MAX_STRIKE_GAP };
    expect(joinRule(false)).toEqual(today);
    expect(joinRule(true)).toEqual(today);
    expect(today).toEqual({ minRemainingFraction: 0.5, moveJoinTolerance: 0.15, maxStrikeGap: 0.015 });
  });

  it("strikeQualifies with its default gap is the old bounds check", () => {
    for (const side of ["long", "short"] as const) {
      const { lo, hi } = strikeBounds(side, 100);
      for (const k of [lo - 0.01, lo, (lo + hi) / 2, hi, hi + 0.01]) {
        expect(strikeQualifies(side, 100, k)).toBe(k >= lo - 1e-9 && k <= hi + 1e-9);
      }
    }
  });

  it("all six standing slots are kept, as the budget allows", () => {
    expect(standingSlotCap()).toBe(STANDING_SLOTS.length);
    expect(affordableSlots(1_000, STANDING_UNTIL_TS - 86_400)).toBe(6);
  });
});

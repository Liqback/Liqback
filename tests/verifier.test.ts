/** The independent resolution verifier (REAL_MONEY_TEST_PLAN P7): pure, with hand-built candles. */
import { describe, expect, it } from "vitest";
import { compareOutcome, expectedOutcome, poolsToVerify, verifyPools, type VerifierCandle, type VerifyPool } from "../keeper/verifier";
import type { TouchProof } from "../src/lib/types";

const T0 = 1_796_500_040; // 20 s past a minute
const pool = (over: Partial<VerifyPool> = {}): VerifyPool => ({
  pda: "Pool",
  name: "ABG:SOL:DN:50:x",
  dir: "DN",
  strike: 50,
  createdAt: T0,
  endTs: T0 + 300,
  touch: null,
  resolved: { side: "no", sig: "s", ts: T0 + 302 },
  ...over,
});
/** One candle per minute from `from` (unix s, on the minute), low/high per entry. */
const candles = (from: number, rows: [number, number][]): VerifierCandle[] =>
  rows.map(([lo, hi], i) => ({ time: (from + i * 60) * 1000, markLow: lo, markHigh: hi }));
const minute = (s: number) => s - (s % 60);
const touch = { price: 49.9, source: "phoenix-mark", ts: T0 + 100, mark: 49.9, oracle: 50.1, min: 49.9, max: 52, simulated: false } as TouchProof;

describe("expectedOutcome", () => {
  const first = minute(T0) + 60; // first whole minute inside the window
  const full = candles(minute(T0), Array.from({ length: 7 }, () => [51, 52] as [number, number]));

  it("is no only when every whole minute is covered and none crossed", () => {
    expect(expectedOutcome(pool(), full).verdict).toBe("no");
  });

  it("is yes on a cross inside the window, or with a touch receipt", () => {
    const crossed = full.map((c) => (Number(c.time) / 1000 === first + 120 ? { ...c, markLow: 49.5 } : c));
    expect(expectedOutcome(pool(), crossed).verdict).toBe("yes");
    expect(expectedOutcome(pool({ touch }), null).verdict).toBe("yes");
    const up = full.map((c) => (Number(c.time) / 1000 === first ? { ...c, markHigh: 60 } : c));
    expect(expectedOutcome(pool({ dir: "UP", strike: 55 }), up).verdict).toBe("yes");
  });

  it("is unknown on a gap, a failed read, or a cross only in an edge candle", () => {
    expect(expectedOutcome(pool(), full.filter((c) => Number(c.time) / 1000 !== first + 60)).verdict).toBe("unknown");
    expect(expectedOutcome(pool(), null).verdict).toBe("unknown");
    const edge = full.map((c) => (Number(c.time) / 1000 === minute(T0) ? { ...c, markLow: 40 } : c));
    expect(expectedOutcome(pool(), edge)).toMatchObject({ verdict: "unknown" });
  });
});

describe("compareOutcome and the run", () => {
  it("flags a wrong NO and a wrong YES, never an unknown", () => {
    expect(compareOutcome(pool(), { verdict: "yes", reason: "" })).toBe("mismatch");
    expect(compareOutcome(pool({ resolved: { side: "yes", sig: "s", ts: 0 } }), { verdict: "no", reason: "" })).toBe("mismatch");
    expect(compareOutcome(pool(), { verdict: "no", reason: "" })).toBe("match");
    expect(compareOutcome(pool(), { verdict: "unknown", reason: "" })).toBe("unknown");
    expect(compareOutcome(pool({ resolved: null }), { verdict: "no", reason: "" })).toBe("unknown");
  });

  it("cannot check a demo pool's YES without a receipt here (a simulated wick), but checks its NO and every real pool", () => {
    const yes = { side: "yes" as const, sig: "s", ts: 0 };
    expect(compareOutcome(pool({ demo: true, resolved: yes }), { verdict: "no", reason: "" })).toBe("unknown");
    expect(compareOutcome(pool({ demo: false, resolved: yes }), { verdict: "no", reason: "" })).toBe("mismatch");
    expect(compareOutcome(pool({ resolved: yes }), { verdict: "no", reason: "" })).toBe("mismatch");
    expect(compareOutcome(pool({ demo: true }), { verdict: "yes", reason: "" })).toBe("mismatch");
    expect(compareOutcome(pool({ demo: true, touch, resolved: yes }), { verdict: "yes", reason: "" })).toBe("match");
  });

  it("checks pools resolved in the last hour, asks for [createdAt−60, endTs+60], and skips the read when a receipt decides", async () => {
    const now = T0 + 1000;
    const due = poolsToVerify([pool({ pda: "a" }), pool({ pda: "old", endTs: T0 - 4000, resolved: { side: "no", sig: "s", ts: T0 - 3998 } }), pool({ pda: "open", resolved: null })], now);
    expect(due.map((p) => p.pda)).toEqual(["a"]);
    const asked: [number, number][] = [];
    const run = await verifyPools(
      [pool({ pda: "a" }), pool({ pda: "b", touch, resolved: { side: "yes", sig: "s", ts: 0 } }), pool({ pda: "c" })],
      async (p, s, e) => {
        asked.push([s, e]);
        if (p.pda === "c") throw new Error("phoenix down");
        return candles(minute(T0), Array.from({ length: 7 }, () => [49, 52] as [number, number]));
      },
      now,
    );
    expect(asked).toEqual([
      [T0 - 60, T0 + 360],
      [T0 - 60, T0 + 360],
    ]);
    expect(run).toMatchObject({ checked: 3, mismatches: 1, unknown: 1 });
    expect(run.details[0]).toMatchObject({ pda: "a", resolved: "no", expected: "yes" });
  });
});

import { describe, expect, it } from "vitest";
import { candleX, markAt } from "@/lib/chart";
import { lpClaimState, type LpClaimInput } from "@/lib/engine/lp-claim";

// Read from devnet after a real claim (pool 9UhRGpXy…, the test wallet's position): the pool has
// accrued to its end and the position's checkpoints equal the pool's counters. `shares` is unchanged.
const CLAIMED: LpClaimInput = {
  resolved: true,
  pool: { endTs: "1796358393", lastAccrualTs: "1796358393", cumYesPerShare: "254361377063716", cumNoPerShare: "2778042996940" },
  lp: {
    shares: "19568142630187629699356",
    yesPerShareCheckpoint: "254361377063716",
    noPerShareCheckpoint: "2778042996940",
    excessYes: "0",
    excessNo: "0",
  },
  winningTokensRaw: 0n,
};
const withPool = (p: Partial<NonNullable<LpClaimInput["pool"]>>): LpClaimInput => ({ ...CLAIMED, pool: { ...CLAIMED.pool!, ...p } });
const withLp = (p: Partial<NonNullable<LpClaimInput["lp"]>>): LpClaimInput => ({ ...CLAIMED, lp: { ...CLAIMED.lp!, ...p } });

describe("lpClaimState: when the Claim residuals key may go", () => {
  it("a position that has taken everything is claimed", () => {
    expect(lpClaimState(CLAIMED)).toBe("claimed");
  });

  it("an unresolved pool is still resolving, whatever else is true", () => {
    expect(lpClaimState({ ...CLAIMED, resolved: false })).toBe("resolving");
  });

  it("a pool that has not accrued to its end still owes its last release", () => {
    // Deposit at t0, nobody trades, the pool resolves: counters and checkpoints are equal but stale.
    expect(lpClaimState(withPool({ lastAccrualTs: "1796358392" }))).toBe("claimable");
  });

  it("a checkpoint behind either counter is claimable", () => {
    expect(lpClaimState(withLp({ yesPerShareCheckpoint: "254361377063715" }))).toBe("claimable");
    expect(lpClaimState(withLp({ noPerShareCheckpoint: "0" }))).toBe("claimable");
  });

  it("entry-side surplus not yet minted is claimable", () => {
    expect(lpClaimState(withLp({ excessYes: "1" }))).toBe("claimable");
    expect(lpClaimState(withLp({ excessNo: "1" }))).toBe("claimable");
  });

  it("winning tokens left in the wallet are claimable: the release landed, the redemption did not", () => {
    expect(lpClaimState({ ...CLAIMED, winningTokensRaw: 50_000_000n })).toBe("claimable");
    expect(lpClaimState({ ...CLAIMED, winningTokensRaw: 1 })).toBe("claimable");
  });

  it("anything unknown keeps the key: no pool read, no position read, no balance read, or garbage", () => {
    expect(lpClaimState({ ...CLAIMED, pool: null })).toBe("claimable");
    expect(lpClaimState({ ...CLAIMED, lp: null })).toBe("claimable");
    expect(lpClaimState({ ...CLAIMED, winningTokensRaw: null })).toBe("claimable");
    expect(lpClaimState(withPool({ cumYesPerShare: "not a number" }))).toBe("claimable");
    expect(lpClaimState(withLp({ shares: "1e3" }))).toBe("claimable");
  });

  it("a position with no shares left is owed nothing by the pool", () => {
    expect(lpClaimState({ ...withLp({ shares: "0", yesPerShareCheckpoint: "1" }), pool: { ...CLAIMED.pool!, lastAccrualTs: "0" } })).toBe("claimed");
    // …but tokens from an earlier withdrawal can still be redeemed.
    expect(lpClaimState({ ...withLp({ shares: "0" }), winningTokensRaw: 7n })).toBe("claimable");
  });

  it("reads the SDK's big-number objects, far past what a double can hold", () => {
    const bn = (v: string) => ({ toString: () => v });
    const state = lpClaimState({
      resolved: true,
      pool: { endTs: bn("1796358393"), lastAccrualTs: bn("1796358393"), cumYesPerShare: bn("340282366920938463463374607431768211455"), cumNoPerShare: bn("5") },
      lp: {
        shares: bn("19568142630187629699356"),
        yesPerShareCheckpoint: bn("340282366920938463463374607431768211454"),
        noPerShareCheckpoint: bn("5"),
        excessYes: bn("0"),
        excessNo: bn("0"),
      },
      winningTokensRaw: 0n,
    });
    expect(state).toBe("claimable");
  });
});

describe("markAt: where a past moment sits on the mark line", () => {
  const pts = [
    { t: 1_000, mark: 100 },
    { t: 2_000, mark: 110 },
    { t: 4_000, mark: 90 },
  ];

  it("now, or any time not yet drawn, is the last point", () => {
    expect(markAt(pts, null)).toEqual({ t: 4_000, mark: 90 });
    expect(markAt(pts, 4_000)).toEqual({ t: 4_000, mark: 90 });
    expect(markAt(pts, 9_999)).toEqual({ t: 4_000, mark: 90 });
    expect(markAt(pts, Number.NaN)).toEqual({ t: 4_000, mark: 90 });
  });

  it("a past moment keeps its own time and reads the price off the line", () => {
    expect(markAt(pts, 1_500)).toEqual({ t: 1_500, mark: 105 });
    expect(markAt(pts, 3_000)).toEqual({ t: 3_000, mark: 100 });
    expect(markAt(pts, 2_000)).toEqual({ t: 2_000, mark: 110 });
    expect(markAt(pts, 1_000)).toEqual({ t: 1_000, mark: 100 });
  });

  it("a moment older than the chart is not drawn at all", () => {
    expect(markAt(pts, 999)).toBeNull();
    expect(markAt([], 1_500)).toBeNull();
    expect(markAt([], null)).toBeNull();
  });

  it("holds on a long, uneven series", () => {
    const long = Array.from({ length: 900 }, (_, i) => ({ t: i * 2_000 + (i % 7) * 100, mark: 60 + Math.sin(i / 9) * 3 }));
    for (let i = 0; i < 899; i += 37) {
      const at = (long[i].t + long[i + 1].t) / 2;
      const got = markAt(long, at)!;
      expect(got.t).toBe(at);
      expect(got.mark).toBeCloseTo((long[i].mark + long[i + 1].mark) / 2, 9);
    }
  });

  it("two points at the same instant do not divide by zero", () => {
    const dup = [
      { t: 1_000, mark: 100 },
      { t: 1_000, mark: 104 },
      { t: 2_000, mark: 106 },
    ];
    const got = markAt(dup, 1_000)!;
    expect(Number.isFinite(got.mark)).toBe(true);
  });
});

describe("candleX: the candle settles on the time of the touch", () => {
  it("fresh, it sits the full offset to the right of the live price", () => {
    expect(candleX(500, 500, 22)).toBe(522);
  });

  it("gives the offset back as the touch falls behind, without a jump", () => {
    expect(candleX(490, 500, 22)).toBe(502);
    expect(candleX(478, 500, 22)).toBe(478);
    let prev = candleX(500, 500, 22);
    for (let behind = 1; behind <= 60; behind++) {
      const x = candleX(500 - behind, 500, 22);
      expect(x).toBeLessThanOrEqual(prev);
      expect(prev - x).toBeLessThanOrEqual(2);
      prev = x;
    }
  });

  it("once the offset is spent it is exactly the touch, and never left of it", () => {
    expect(candleX(300, 500, 22)).toBe(300);
    expect(candleX(520, 500, 22)).toBe(542);
    for (let touch = 0; touch <= 500; touch += 13) expect(candleX(touch, 500, 22)).toBeGreaterThanOrEqual(touch);
  });
});

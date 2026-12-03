import { describe, expect, it } from "vitest";
import {
  bucketStrikes,
  chooseStrike,
  roundStrike,
  strikeBounds,
  type PoolCandidate,
} from "@/lib/engine/strikes";
import { demoPosition, distanceToLiqPct, liqPriceIsolated } from "@/lib/engine/liq";

const NOW = 2_000_000_000;
const pool = (over: Partial<PoolCandidate>): PoolCandidate => ({
  pda: "p",
  symbol: "SOL",
  dir: "DN",
  strike: 97,
  endTs: NOW + 300,
  demo: true,
  touched: false,
  resolved: false,
  ...over,
});
const base = { symbol: "SOL" as const, spot: 100, duration: "5m" as const, demo: true, now: NOW, pools: [] };

describe("liquidation maths", () => {
  it("25x isolated long is wiped 4% below entry; short 4% above", () => {
    expect(liqPriceIsolated("long", 100, 25)).toBeCloseTo(96, 9);
    expect(liqPriceIsolated("short", 100, 25)).toBeCloseTo(104, 9);
  });
  it("distance to liq is positive on the safe side for both directions", () => {
    expect(distanceToLiqPct("long", 100, 96)).toBeCloseTo(4, 9);
    expect(distanceToLiqPct("short", 100, 104)).toBeCloseTo(4, 9);
    expect(distanceToLiqPct("long", 100, null)).toBeNull();
  });
  it("builds the 25x Long SOL demo perp with $500 margin", () => {
    const p = demoPosition({ entryPrice: 70, openedAt: 0 }, 70.7, 70.72);
    expect(p.collateralUsd).toBe(500);
    expect(p.leverage).toBe(25);
    expect(p.liqPrice).toBeCloseTo(67.2, 9);
    expect(p.unrealizedPnlUsd).toBeCloseTo((12_500 / 70) * 0.7, 6);
    expect(p.source).toBe("simulated");
  });
});

describe("strike grid", () => {
  it("rounds toward the safe side: up for longs, down for shorts", () => {
    expect(roundStrike("SOL", 67.5312, "long")).toBe(67.54);
    expect(roundStrike("SOL", 67.5312, "short")).toBe(67.53);
    expect(roundStrike("BTC", 91234.2, "long")).toBe(91235);
    expect(roundStrike("SOL", 67.54, "long")).toBe(67.54);
  });
  it("adds the ±0.25% bucket only for 5m Fast", () => {
    expect(bucketStrikes("SOL", "long", 100, "5m").map((b) => b.strike)).toEqual([99.75, 97, 95, 92, 88]);
    expect(bucketStrikes("SOL", "long", 100, "1h").map((b) => b.strike)).toEqual([97, 95, 92, 88]);
    expect(bucketStrikes("SOL", "short", 100, "1h").map((b) => b.strike)).toEqual([103, 105, 108, 112]);
  });
});

describe("chooseStrike", () => {
  it("applies the 0.5% pre-liquidation buffer", () => {
    const { lo, hi } = strikeBounds("long", 96);
    expect(lo).toBeCloseTo(96.48, 9);
    expect(hi).toBeCloseTo(97.44, 9);
    const s = strikeBounds("short", 104);
    expect(s.hi).toBeCloseTo(103.48, 9);
  });

  it("25x long (liq −4%) lands on the shared −3% bucket, not the pricier −0.25% one", () => {
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96 });
    expect(c).toEqual({ kind: "bucket", strike: 97, offset: 0.03 });
  });

  it("25x short (liq +4%) lands on the +3% bucket", () => {
    const c = chooseStrike({ ...base, side: "short", liqPrice: 104 });
    expect(c).toEqual({ kind: "bucket", strike: 103, offset: 0.03 });
  });

  it("falls back to a custom strike at the buffer when no bucket is within 1.5%", () => {
    // 10x long: liq at 90. Buckets 88 (below liq) and 92 (2.2% above) both fail.
    const c = chooseStrike({ ...base, duration: "1h", side: "long", liqPrice: 90 });
    expect(c.kind).toBe("custom");
    if (c.kind === "custom") {
      expect(c.strike).toBe(90.45);
      expect(c.strike).toBeGreaterThanOrEqual(90 * 1.005);
    }
  });

  it("joins an open pool that qualifies instead of fragmenting liquidity", () => {
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96, pools: [pool({ pda: "live", strike: 96.9 })] });
    expect(c.kind).toBe("existing");
    if (c.kind === "existing") expect(c.pool.pda).toBe("live");
  });

  it("prefers the qualifying pool closest to liquidation (cheapest valid cover)", () => {
    const pools = [pool({ pda: "far", strike: 97.4 }), pool({ pda: "near", strike: 96.6 })];
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96, pools });
    expect(c.kind === "existing" && c.pool.pda).toBe("near");
  });

  it("never joins a pool that is touched, resolved, nearly expired, wrong side, or outside the buffer", () => {
    const rejects = [
      pool({ touched: true }),
      pool({ resolved: true }),
      pool({ endTs: NOW + 60 }),
      pool({ dir: "UP" }),
      pool({ strike: 96.2 }), // inside the 0.5% buffer: could pay late
      pool({ strike: 98.5 }), // more than 1.5% from liq: overpriced
      pool({ demo: false }), // a real pool is never mixed with demo cover
      pool({ symbol: "BTC" }),
    ];
    for (const p of rejects) {
      expect(chooseStrike({ ...base, side: "long", liqPrice: 96, pools: [p] }).kind).toBe("bucket");
    }
  });

  it("refuses positions that cannot be insured", () => {
    expect(chooseStrike({ ...base, side: "long", liqPrice: null }).kind).toBe("uninsurable");
    // price already inside the buffer above liq
    expect(chooseStrike({ ...base, side: "long", liqPrice: 99.8 }).kind).toBe("uninsurable");
    expect(chooseStrike({ ...base, side: "short", liqPrice: 100.2 }).kind).toBe("uninsurable");
  });
});

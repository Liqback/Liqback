import { describe, expect, it } from "vitest";
import { ANCHOR_MAX_AGE_SECS, anchorIsStale, demoPosition, demoPositionId, liqPriceIsolated, policyPosition } from "@/lib/engine/liq";
import { chooseStrike, strikeBounds, type PoolCandidate } from "@/lib/engine/strikes";

/**
 * The 25x Short SOL demo preset, end to end on the pure side: the position, its liquidation line
 * above entry, and the up-barrier (UP) strike its cover is priced against.
 */
const NOW = 2_000_000_000;

describe("the 25x Short SOL demo position", () => {
  const anchor = { entryPrice: 100, openedAt: NOW };

  it("is liquidated 4% above entry, and Long stays the default", () => {
    const short = demoPosition(anchor, 100, 100, "short");
    expect(short.side).toBe("short");
    expect(short.liqPrice).toBeCloseTo(104, 9);
    expect(short.liqPrice).toBe(liqPriceIsolated("short", 100, 25));
    expect(short.distanceToLiqPct).toBeCloseTo(4, 9);
    expect(short.leverage).toBe(25);
    expect(short.collateralUsd).toBe(500);
    expect(short.id).toBe("demo-sol-25x-short");
    // No side asked for: the long the demo video uses.
    const long = demoPosition(anchor, 100, 100);
    expect(long.side).toBe("long");
    expect(long.liqPrice).toBeCloseTo(96, 9);
    expect(long.id).toBe(demoPositionId("long"));
    expect(long.id).not.toBe(short.id);
  });

  it("gains as the price falls and cannot lose more than its margin as it rises", () => {
    expect(demoPosition(anchor, 99, 99, "short").unrealizedPnlUsd).toBeCloseTo(125, 6);
    expect(demoPosition(anchor, 102, 102, "short").unrealizedPnlUsd).toBeCloseTo(-250, 6);
    expect(demoPosition(anchor, 104, 104, "short").unrealizedPnlUsd).toBeCloseTo(-500, 6);
    expect(demoPosition(anchor, 110, 110, "short").unrealizedPnlUsd).toBe(-500);
  });

  it("is re-opened at the price by the short's own rule: 2.5% to 5.5% from its liquidation line", () => {
    // liq 104: at 101.5 the short is 2.46% away (re-open), at 101.4 2.56% (keep).
    expect(anchorIsStale(anchor, 101.4, NOW, "short")).toBe(false);
    expect(anchorIsStale(anchor, 101.5, NOW, "short")).toBe(true);
    expect(anchorIsStale(anchor, 98.6, NOW, "short")).toBe(false); // 5.48% away
    expect(anchorIsStale(anchor, 98.5, NOW, "short")).toBe(true); // 5.58% away
    expect(anchorIsStale(anchor, 104.5, NOW, "short")).toBe(true); // through the line
    expect(anchorIsStale({ ...anchor, openedAt: NOW - ANCHOR_MAX_AGE_SECS - 1 }, 100, NOW, "short")).toBe(true);
    // The same price is judged per side: 101.5 is fine for the long (5.42% away), not for the short.
    expect(anchorIsStale(anchor, 101.5, NOW, "long")).toBe(false);
  });

  it("a simulated short policy is drawn as the short it covers, at its own entry", () => {
    const pos = policyPosition({
      policy: { id: "r", positionSource: "simulated", symbol: "SOL", side: "short", leverage: 25, collateralUsd: 500, entryPrice: 80, createdAt: NOW },
      live: null,
      tick: { mark: 81, oracle: 81.02 },
      // The page's idle anchor (a long's) must not be used for it.
      anchor: { entryPrice: 70, openedAt: NOW },
    })!;
    expect(pos.side).toBe("short");
    expect(pos.entryPrice).toBe(80);
    expect(pos.liqPrice).toBeCloseTo(83.2, 9);
    expect(pos.markPrice).toBe(81);
  });
});

describe("strike selection for a short (up barrier)", () => {
  const pool = (over: Partial<PoolCandidate>): PoolCandidate => ({
    pda: "p",
    symbol: "SOL",
    dir: "UP",
    strike: 103,
    endTs: NOW + 300,
    demo: true,
    touched: false,
    resolved: false,
    ...over,
  });
  const base = { symbol: "SOL" as const, side: "short" as const, spot: 100, duration: "5m" as const, demo: true, now: NOW };

  it("the strike sits at or under 0.995 x liq and above the price: it fires before Phoenix liquidates", () => {
    const { lo, hi } = strikeBounds("short", 104);
    expect(hi).toBeCloseTo(0.995 * 104, 9);
    expect(lo).toBeCloseTo(0.985 * 104, 9);
    const c = chooseStrike({ ...base, liqPrice: 104, pools: [] });
    expect(c).toEqual({ kind: "bucket", strike: 103, offset: 0.03 });
    if (c.kind === "bucket") {
      expect(c.strike).toBeLessThanOrEqual(0.995 * 104);
      expect(c.strike).toBeGreaterThan(base.spot);
    }
  });

  it("among qualifying open pools it takes the HIGHEST K <= 0.995 x liq (closest to liquidation), not the lowest", () => {
    // What the code does, pinned. The spec's wording ("lowest active K <= 0.995 P_liq", mirrored by
    // "highest K >= 1.005 P_liq" for longs) would take the strike furthest from liquidation inside the
    // 1.5% window. The code takes the one closest to it on both sides: the cheapest cover that still
    // fires at or before the liquidation line. Both keep the 0.5% buffer.
    const pools = [pool({ pda: "low", strike: 102.5 }), pool({ pda: "high", strike: 103.4 }), pool({ pda: "mid", strike: 103 })];
    const c = chooseStrike({ ...base, liqPrice: 104, pools });
    expect(c.kind === "existing" && c.pool.pda).toBe("high");
    expect(c.kind === "existing" && c.strike).toBeLessThanOrEqual(0.995 * 104);
  });

  it("never joins a short pool past the buffer, more than 1.5% under liq, on the long side, or at or below the price", () => {
    const rejects = [
      pool({ strike: 103.6 }), // above 0.995 x 104 = 103.48: could pay after Phoenix liquidates
      pool({ strike: 102.3 }), // under 0.985 x 104 = 102.44: overpriced
      pool({ dir: "DN", strike: 103 }),
      pool({ strike: 100 }), // not above the price: already through
      pool({ demo: false }),
    ];
    for (const p of rejects) {
      expect(chooseStrike({ ...base, liqPrice: 104, pools: [p] }).kind).toBe("bucket");
    }
  });
});

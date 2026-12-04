import { describe, expect, it } from "vitest";
import { ANCHOR_MAX_AGE_SECS, DEMO_PRESET, anchorIsStale, demoPosition, liqPriceIsolated, policyAnchor } from "@/lib/engine/liq";

const NOW = 1_796_390_000;

describe("anchorIsStale: when the idle demo position is re-opened at the current price", () => {
  it("a fresh position near its entry is kept", () => {
    expect(anchorIsStale({ entryPrice: 66.7, openedAt: NOW - 30 }, 66.7, NOW)).toBe(false);
    expect(anchorIsStale({ entryPrice: 66.7, openedAt: NOW - 30 }, 66.49, NOW)).toBe(false);
    // Seen in the demo: the price a fifth of a percent away from the entry.
    expect(anchorIsStale({ entryPrice: 66.7 * 1.002, openedAt: NOW }, 66.7, NOW)).toBe(false);
  });

  it("no position, or a broken one, is opened", () => {
    expect(anchorIsStale(null, 66.7, NOW)).toBe(true);
    expect(anchorIsStale({ entryPrice: 0, openedAt: NOW }, 66.7, NOW)).toBe(true);
    expect(anchorIsStale({ entryPrice: Number.NaN, openedAt: NOW }, 66.7, NOW)).toBe(true);
    expect(anchorIsStale({ entryPrice: 66.7, openedAt: Number.NaN }, 66.7, NOW)).toBe(true);
  });

  it("one that has sat for more than 15 minutes is re-opened, not a second sooner", () => {
    expect(anchorIsStale({ entryPrice: 66.7, openedAt: NOW - ANCHOR_MAX_AGE_SECS }, 66.7, NOW)).toBe(false);
    expect(anchorIsStale({ entryPrice: 66.7, openedAt: NOW - ANCHOR_MAX_AGE_SECS - 1 }, 66.7, NOW)).toBe(true);
  });

  it("one whose liquidation line has drifted out of the insurable band is re-opened", () => {
    const entry = 100; // liquidation at 96
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 100, NOW)).toBe(false); // 4.0% away
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 98.4, NOW)).toBe(true); // 2.44% away
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 98.5, NOW)).toBe(false); // 2.54% away
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 101.5, NOW)).toBe(false); // 5.42% away
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 101.7, NOW)).toBe(true); // 5.60% away
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 95, NOW)).toBe(true); // through the line
    expect(anchorIsStale({ entryPrice: entry, openedAt: NOW }, 0, NOW)).toBe(true);
  });
});

describe("policyAnchor: a policy is drawn against the position it was bought for", () => {
  it("uses the entry its receipt recorded", () => {
    expect(policyAnchor({ positionSource: "simulated", entryPrice: 66.7, createdAt: NOW - 400 })).toEqual({ entryPrice: 66.7, openedAt: NOW - 400 });
  });

  it("the liquidation line drawn is the one the strike was chosen against, whatever the price does later", () => {
    const at = policyAnchor({ positionSource: "simulated", entryPrice: 66.7, createdAt: NOW - 400 })!;
    const liqAtPurchase = liqPriceIsolated(DEMO_PRESET.side, 66.7, DEMO_PRESET.leverage);
    for (const mark of [66.7, 66.1, 67.9, 64.9, 70]) {
      const pos = demoPosition(at, mark, mark);
      expect(pos.entryPrice).toBe(66.7);
      expect(pos.liqPrice).toBe(liqAtPurchase);
      expect(pos.markPrice).toBe(mark);
    }
  });

  it("gives nothing for no policy, a live Phoenix position, or a receipt without an entry", () => {
    expect(policyAnchor(null)).toBeNull();
    expect(policyAnchor({ positionSource: "phoenix-live", entryPrice: 66.7, createdAt: NOW })).toBeNull();
    expect(policyAnchor({ positionSource: "simulated", createdAt: NOW })).toBeNull();
    expect(policyAnchor({ positionSource: "simulated", entryPrice: 0, createdAt: NOW })).toBeNull();
    expect(policyAnchor({ positionSource: "simulated", entryPrice: Number.NaN, createdAt: NOW })).toBeNull();
  });
});

describe("demoPosition: an isolated position cannot lose more than its margin", () => {
  const anchor = { entryPrice: 100, openedAt: NOW };

  it("profit and loss follow the price while the position is alive", () => {
    expect(demoPosition(anchor, 101, 101).unrealizedPnlUsd).toBeCloseTo(125, 6);
    expect(demoPosition(anchor, 98, 98).unrealizedPnlUsd).toBeCloseTo(-250, 6);
    expect(demoPosition(anchor, 96, 96).unrealizedPnlUsd).toBeCloseTo(-500, 6);
  });

  it("past the liquidation line the loss stays at the margin, and the distance reads as crossed", () => {
    const pos = demoPosition(anchor, 93, 93);
    expect(pos.unrealizedPnlUsd).toBe(-DEMO_PRESET.collateralUsd);
    expect(pos.distanceToLiqPct).toBeLessThan(0);
  });
});

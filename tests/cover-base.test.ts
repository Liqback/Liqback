import { describe, expect, it } from "vitest";
import { coverBase, coverPaysLine, coverSizeLabel, sharesCollateral } from "@/lib/engine/cover-base";
import { quoteCover, syntheticMarket } from "@/lib/engine/quote";

const NOW = 2_000_000_000;
const pool = () => syntheticMarket({ seedUsdc: 5000, priceBps: 300, durationSecs: 300, now: NOW });

/** The demo perp: 25x long SOL on $500 of its own margin. */
const isolated = { notionalUsd: 12_500, collateralUsd: 500, sizeBase: 178.57, markPrice: 70, liqPrice: 67.2 };
/** One small BTC long among 70 positions on $394,000 of shared collateral, liquidation 9% below. */
const cross = { notionalUsd: 672.98, collateralUsd: 394_000, sizeBase: 0.0133, markPrice: 50_600, liqPrice: 46_046, marginShared: 70 };

describe("what cover % is a percentage of", () => {
  it("a position with collateral of its own: liquidation cover is a share of the margin", () => {
    expect(coverBase(isolated, null)).toEqual({ usd: 500, kind: "margin" });
    expect(coverBase({ ...isolated, marginShared: 1 }, null)).toEqual({ usd: 500, kind: "margin" });
    // The margin is the margin whatever the liquidation price reads.
    expect(coverBase({ ...isolated, liqPrice: null }, null)).toEqual({ usd: 500, kind: "margin" });
  });

  it("price-move cover is a share of the loss that move causes, shared collateral or not", () => {
    expect(coverBase(isolated, 3)).toEqual({ usd: 375, kind: "move-loss" });
    const c = coverBase(cross, 5);
    expect(c.kind).toBe("move-loss");
    expect(c.usd).toBeCloseTo(33.649, 3);
  });

  it("cross margin, liquidation cover: this position's loss on the way to its liquidation price, not the account's collateral", () => {
    const long = coverBase(cross, null);
    expect(long.kind).toBe("liq-loss");
    expect(long.usd).toBeCloseTo(0.0133 * (50_600 - 46_046), 6); // $60.57
    expect(long.usd).toBeLessThan(cross.notionalUsd);

    // A short loses as the price rises to a liquidation price above it.
    const short = coverBase({ notionalUsd: 227.5, collateralUsd: 394_000, sizeBase: 3.54, markPrice: 64.27, liqPrice: 70, marginShared: 70 }, null);
    expect(short.kind).toBe("liq-loss");
    expect(short.usd).toBeCloseTo(3.54 * (70 - 64.27), 6);
  });

  it("it follows the live price: nearer the liquidation price, less is left to lose", () => {
    const far = coverBase(cross, null).usd;
    const near = coverBase({ ...cross, markPrice: 47_000 }, null).usd;
    expect(near).toBeCloseTo(0.0133 * (47_000 - 46_046), 6);
    expect(near).toBeLessThan(far);
  });

  it("is never more than the collateral there is to lose", () => {
    const big = { notionalUsd: 80_000, collateralUsd: 1500, sizeBase: 1000, markPrice: 80, liqPrice: 72, marginShared: 2 };
    expect(coverBase(big, null)).toEqual({ usd: 1500, kind: "liq-loss" }); // 1000 x $8 = $8,000 of loss, $1,500 of collateral
    // With no collateral figure at all, the loss stands as it is.
    expect(coverBase({ ...big, collateralUsd: 0 }, null)).toEqual({ usd: 8000, kind: "liq-loss" });
  });

  it("a loss that cannot be worked out is zero, never the account's collateral", () => {
    for (const bad of [
      { liqPrice: null },
      { liqPrice: Number.NaN },
      { liqPrice: -1 },
      { liqPrice: 0 },
      { liqPrice: cross.markPrice }, // already at the line
      { sizeBase: 0 },
      { sizeBase: Number.NaN },
      { markPrice: 0 },
      { markPrice: Number.NaN },
    ]) {
      expect(coverBase({ ...cross, ...bad }, null), JSON.stringify(bad)).toEqual({ usd: 0, kind: "liq-loss" });
    }
  });

  it("'shares its collateral' means more than one position on the account", () => {
    expect(sharesCollateral({ marginShared: 70 })).toBe(true);
    expect(sharesCollateral({ marginShared: 2 })).toBe(true);
    expect(sharesCollateral({ marginShared: 1 })).toBe(false);
    expect(sharesCollateral({})).toBe(false);
    expect(sharesCollateral(null)).toBe(false);
  });
});

describe("the quote that follows from it", () => {
  const ask = (baseUsd: number, marginUsdc: number, notionalUsd: number) =>
    quoteCover({ market: pool(), marginUsdc, coverBaseUsdc: baseUsd, alpha: 1, notionalUsd, maxPayoutUsdc: 500, now: NOW })!;

  it("the small cross-margin position asks for its own loss, where it used to ask for the account's collateral and hit the cap", () => {
    const before = ask(cross.collateralUsd, cross.collateralUsd, cross.notionalUsd); // what cycle 14 noticed
    expect(before.requestedUsdc).toBe(394_000);
    expect(before.clamped).toBe(true);
    expect(before.payoutUsdc).toBeLessThanOrEqual(500);
    expect(before.payoutUsdc).toBeGreaterThan(cross.notionalUsd * 0.5); // a payout most of the size of the position itself

    const now = ask(coverBase(cross, null).usd, cross.collateralUsd, cross.notionalUsd);
    expect(now.requestedUsdc).toBeCloseTo(60.5682, 4);
    expect(now.payoutUsdc).toBeCloseTo(60.5682, 4);
    expect(now.clamped).toBe(false);
    expect(now.premiumUsdc).toBeLessThan(before.premiumUsdc / 5);
  });

  it("a zero base is not quoted", () => {
    expect(quoteCover({ market: pool(), marginUsdc: 394_000, coverBaseUsdc: 0, alpha: 1, notionalUsd: 673, maxPayoutUsdc: 500, now: NOW })).toBeNull();
  });
});

describe("what the card says the cover is a share of", () => {
  it("names the margin only where the margin is the position's own", () => {
    expect(coverSizeLabel("margin", "−", null)).toBe("Cover — share of margin");
    expect(coverSizeLabel("liq-loss", "−", null)).toBe("Cover — share of this position's loss at liquidation");
    expect(coverSizeLabel("move-loss", "−", 3)).toBe("Cover — share of the loss at −3%");
    expect(coverSizeLabel("move-loss", "+", 5)).toBe("Cover — share of the loss at +5%");
  });

  it("and what Liqback pays in place of a stop-loss", () => {
    expect(coverPaysLine("margin")).toContain("pays the margin instead");
    expect(coverPaysLine("move-loss")).toContain("leaves it open and pays the loss instead");
    expect(coverPaysLine("liq-loss")).toContain("pays what this position loses on the way to its liquidation price instead");
    expect(coverPaysLine("liq-loss")).not.toContain("margin");
    for (const k of ["margin", "move-loss", "liq-loss"] as const) expect(coverPaysLine(k).endsWith(", ")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { REAL_TRADERS } from "@/config/real-traders";
import { isSolanaAddress } from "@/lib/engine/guards";
import { liqTier, noPickReason, pickRealTrader, type TraderRead } from "@/lib/engine/real-trader";
import { WALK_MAX_ACCOUNTS } from "@/lib/server/real-trader-walk";
import type { PerpPosition } from "@/lib/types";

const pos = (id: string, liqPrice: number | null, distanceToLiqPct: number | null): PerpPosition => ({
  id,
  source: "phoenix-live",
  authority: "a",
  symbol: "SOL",
  side: "short",
  sizeBase: 1,
  notionalUsd: 56,
  entryPrice: 56,
  markPrice: 56,
  oraclePrice: 56,
  leverage: 10,
  collateralUsd: 5.6,
  liqPrice,
  distanceToLiqPct,
  unrealizedPnlUsd: 0,
});

describe("liqTier: which positions count as having a real liquidation price", () => {
  it("Phoenix's -1 (read as null) never counts", () => {
    expect(liqTier(pos("x", null, null))).toBe(0);
  });
  it("in front of the price and within 15%: liquidation cover can be priced", () => {
    expect(liqTier(pos("x", 57.97, 2.5))).toBe(1);
    expect(liqTier(pos("x", 64.4, 15))).toBe(1);
  });
  it("further than 15% but a real figure: price-move cover only", () => {
    expect(liqTier(pos("x", 44.19, 21.8))).toBe(2);
    expect(liqTier(pos("x", 105.76, 87.1))).toBe(2);
  });
  it("a cross-margin figure many multiples away, or a line already crossed, does not count", () => {
    expect(liqTier(pos("x", 86942.73, 153699))).toBe(0);
    expect(liqTier(pos("x", 55, -1.8))).toBe(0);
    expect(liqTier(pos("x", 0, 4))).toBe(0);
    expect(liqTier(pos("x", Number.NaN, 4))).toBe(0);
  });
});

describe("pickRealTrader", () => {
  it("takes the first account, in list order, with a position insurable at its liquidation line", () => {
    const reads: TraderRead[] = [
      { authority: "cross", positions: [pos("c1", null, null), pos("c2", 86942.73, 153699)] },
      { authority: "far", positions: [pos("f1", 44.19, 21.8)] },
      { authority: "near", positions: [pos("n0", null, null), pos("n1", 57.97, 2.5)] },
      { authority: "later", positions: [pos("l1", 57, 1)] },
    ];
    expect(pickRealTrader(reads)).toEqual({ authority: "near", positionId: "n1", tier: 1 });
  });

  it("with nothing insurable at liquidation, the first real liquidation price still beats none", () => {
    const reads: TraderRead[] = [
      { authority: "none", positions: [pos("x", null, null)] },
      { authority: "far", positions: [pos("f1", 44.19, 21.8)] },
      { authority: "farther", positions: [pos("g1", 105, 87)] },
    ];
    expect(pickRealTrader(reads)).toEqual({ authority: "far", positionId: "f1", tier: 2 });
  });

  it("no position with a real liquidation price: no pick, and nothing is made up", () => {
    expect(pickRealTrader([{ authority: "a", positions: [pos("x", null, null)] }, { authority: "b", positions: [] }])).toBeNull();
    expect(pickRealTrader([])).toBeNull();
  });

  it("an unread account is skipped, not counted as empty", () => {
    const reads: TraderRead[] = [
      { authority: "down", positions: null },
      { authority: "up", positions: [pos("u1", 57.97, 2.5)] },
    ];
    expect(pickRealTrader(reads)?.authority).toBe("up");
  });
});

describe("noPickReason", () => {
  it("says none are open only when every account answered", () => {
    expect(noPickReason([{ authority: "a", positions: [] }, { authority: "b", positions: [pos("x", null, null)] }])).toBe("none-open");
  });
  it("one unread account means Phoenix is the reason: it may hold a position", () => {
    expect(noPickReason([{ authority: "a", positions: [] }, { authority: "b", positions: null }])).toBe("phoenix-down");
    expect(noPickReason([{ authority: "a", positions: null }])).toBe("phoenix-down");
    expect(noPickReason([])).toBe("phoenix-down");
  });
});

describe("the short list", () => {
  it("is real mainnet addresses, no duplicates, and no longer than one press can read", () => {
    expect(REAL_TRADERS.length).toBeGreaterThanOrEqual(3);
    expect(REAL_TRADERS.length).toBeLessThanOrEqual(WALK_MAX_ACCOUNTS);
    expect(WALK_MAX_ACCOUNTS).toBe(45);
    expect(new Set(REAL_TRADERS).size).toBe(REAL_TRADERS.length);
    for (const a of REAL_TRADERS) expect(isSolanaAddress(a), a).toBe(true);
  });

  it("ends with the e2e fixture account", () => {
    expect(REAL_TRADERS.at(-1)).toBe("1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba");
  });
});

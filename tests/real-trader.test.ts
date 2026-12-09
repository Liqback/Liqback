import { describe, expect, it } from "vitest";
import { REAL_TRADERS } from "@/config/real-traders";
import { isSolanaAddress } from "@/lib/engine/guards";
import fs from "node:fs";
import path from "node:path";
import { TOO_SMALL_TRADER_NOTE, liqTier, noPickReason, pickRealTrader, type TraderRead } from "@/lib/engine/real-trader";
import { RISK } from "@/lib/risk/config";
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
  collateralUsd: 56,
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
  it("under the margin cover needs: tier 3, readable but never coverable, and only the last resort", () => {
    const small = (id: string, d: number) => ({ ...pos(id, 57.97, d), collateralUsd: 2.14 });
    expect(liqTier(small("x", 2.5))).toBe(3);
    expect(liqTier(small("x", 21.8))).toBe(3);
    expect(liqTier({ ...pos("x", 57.97, 2.5), collateralUsd: RISK.MIN_COLLATERAL_USD })).toBe(1);
    expect(liqTier({ ...small("x", 153699) })).toBe(0);
    // A far position with the margin beats a near one without it; the small one is taken only when nothing else is there.
    expect(pickRealTrader([{ authority: "small", positions: [small("s", 2.5)] }, { authority: "far", positions: [pos("f", 44.19, 21.8)] }])).toEqual({
      authority: "far",
      positionId: "f",
      tier: 2,
    });
    expect(pickRealTrader([{ authority: "small", positions: [small("s", 2.5)] }])).toEqual({ authority: "small", positionId: "s", tier: 3 });
    expect(TOO_SMALL_TRADER_NOTE).toBe(
      "This trader's positions are under the $10 margin cover needs. Showing it read-only; try the demo position to buy cover.",
    );
  });
  it("the page says so under a tier-3 pick, in the card's real-trader line", () => {
    const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    expect(read("src/components/ProtectView.tsx")).toMatch(/setRealTooSmall\(body\.tier === 3\)/);
    expect(read("src/components/PositionCard.tsx")).toMatch(/p\.realTooSmall && \(\s*<span[^>]*data-part="real-trader-too-small">\s*\{TOO_SMALL_TRADER_NOTE\}/);
  });
  it("lists no account recorded with under the margin cover needs", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "src", "config", "real-traders.ts"), "utf8");
    const margins = [...src.matchAll(/margin \$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));
    expect(margins.length).toBe(REAL_TRADERS.length - 1); // every account but the e2e fixture says its margin
    for (const m of margins) expect(m).toBeGreaterThanOrEqual(RISK.MIN_COLLATERAL_USD);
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

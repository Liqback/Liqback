import { describe, expect, it } from "vitest";
import { policyPosition, recordedPosition, withTick, type PolicyPositionRecord } from "@/lib/engine/liq";
import type { PerpPosition } from "@/lib/types";

const WALLET = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const tick = { mark: 64.5, oracle: 64.48 };

const livePolicy: PolicyPositionRecord = {
  id: "sig-live",
  positionSource: "phoenix-live",
  positionAuthority: WALLET,
  positionId: `${WALLET}:0:SOL`,
  sizeBase: 31.2,
  symbol: "SOL",
  side: "long",
  leverage: 8,
  collateralUsd: 260,
  entryPrice: 66.7,
  liqPrice: 59.1,
  createdAt: 1_796_390_000,
};

const demoPolicy: PolicyPositionRecord = {
  id: "sig-demo",
  positionSource: "simulated",
  symbol: "SOL",
  side: "long",
  leverage: 25,
  collateralUsd: 500,
  entryPrice: 68.58,
  liqPrice: 65.84,
  createdAt: 1_796_380_000,
};

const phoenix = (over: Partial<PerpPosition> = {}): PerpPosition => ({
  id: `${WALLET}:0:SOL`,
  source: "phoenix-live",
  authority: WALLET,
  symbol: "SOL",
  side: "long",
  sizeBase: 40,
  notionalUsd: 2600,
  entryPrice: 66.9,
  markPrice: 65,
  oraclePrice: 65,
  leverage: 9,
  collateralUsd: 290,
  liqPrice: 59.4,
  distanceToLiqPct: 8.6,
  unrealizedPnlUsd: -76,
  ...over,
});

describe("policyPosition: the position shown while a policy is open", () => {
  it("a policy bought on the demo position is drawn at its own entry, not the one saved since", () => {
    const p = policyPosition({ policy: demoPolicy, live: null, tick, anchor: { entryPrice: 64.4, openedAt: 1_796_399_000 } });
    expect(p?.source).toBe("simulated");
    expect(p?.entryPrice).toBe(68.58);
    expect(p?.markPrice).toBe(64.5);
  });

  it("an old demo receipt with no entry falls back to the saved position", () => {
    const old = { ...demoPolicy, entryPrice: undefined };
    expect(policyPosition({ policy: old, live: null, tick, anchor: { entryPrice: 64.4, openedAt: 1 } })?.entryPrice).toBe(64.4);
    expect(policyPosition({ policy: old, live: null, tick, anchor: null })).toBeNull();
  });

  it("a policy bought on a Phoenix position is never drawn as the demo position", () => {
    // The reload bug: the page came back in demo mode with a saved demo anchor in hand.
    const p = policyPosition({ policy: livePolicy, live: null, tick, anchor: { entryPrice: 64.4, openedAt: 1_796_399_000 } });
    expect(p?.source).toBe("phoenix-live");
    expect(p?.authority).toBe(WALLET);
    expect(p?.entryPrice).toBe(66.7);
  });

  it("while Phoenix lists the position, it is the live read with the app's price over it", () => {
    const p = policyPosition({ policy: livePolicy, live: [phoenix({ id: `${WALLET}:0:BTC`, symbol: "BTC" }), phoenix()], tick, anchor: null });
    expect(p?.recorded).toBeUndefined();
    // Live figures, not the receipt's: the trader may have added margin since.
    expect(p?.collateralUsd).toBe(290);
    expect(p?.sizeBase).toBe(40);
    expect(p?.markPrice).toBe(64.5);
    expect(p?.distanceToLiqPct).toBeCloseTo(((64.5 - 59.4) / 64.5) * 100, 6);
  });

  it("read and no longer listed (closed or liquidated): the receipt's record, marked gone", () => {
    for (const live of [[], [phoenix({ id: `${WALLET}:0:ETH`, symbol: "ETH" })]]) {
      const p = policyPosition({ policy: livePolicy, live, tick, anchor: null });
      expect(p?.recorded).toBe("gone");
      expect(p?.id).toBe(`${WALLET}:0:SOL`);
      expect(p?.collateralUsd).toBe(260);
      expect(p?.sizeBase).toBe(31.2);
      expect(p?.liqPrice).toBe(59.1);
    }
  });

  it("the same slot re-opened the other way is not the insured position", () => {
    const p = policyPosition({ policy: livePolicy, live: [phoenix({ side: "short" })], tick, anchor: null });
    expect(p?.recorded).toBe("gone");
    expect(p?.side).toBe("long");
  });

  it("not read yet, or a receipt that names no wallet: the record, and nothing is said to be gone", () => {
    expect(policyPosition({ policy: livePolicy, live: null, tick, anchor: null })?.recorded).toBe("as-bought");
    const unnamed = { ...livePolicy, positionAuthority: undefined, positionId: undefined };
    const p = policyPosition({ policy: unnamed, live: [phoenix()], tick, anchor: null });
    expect(p?.recorded).toBe("as-bought");
    expect(p?.id).toBe("receipt:sig-live");
  });
});

describe("recordedPosition: a Phoenix position from its receipt", () => {
  it("prices are live, the rest is the record", () => {
    const p = recordedPosition(livePolicy, tick, "gone");
    expect(p).toMatchObject({ source: "phoenix-live", symbol: "SOL", side: "long", entryPrice: 66.7, markPrice: 64.5, oraclePrice: 64.48, leverage: 8 });
    expect(p?.notionalUsd).toBeCloseTo(31.2 * 64.5, 6);
    expect(p?.distanceToLiqPct).toBeCloseTo(((64.5 - 59.1) / 64.5) * 100, 6);
  });

  it("a crossed liquidation line reads as crossed, not as a negative distance to hide", () => {
    expect(recordedPosition(livePolicy, { mark: 58, oracle: 58 }, "gone")?.distanceToLiqPct).toBeLessThan(0);
  });

  it("no size on the receipt: margin times leverage at the entry price", () => {
    const p = recordedPosition({ ...livePolicy, sizeBase: undefined }, tick, "as-bought");
    expect(p?.sizeBase).toBeCloseTo((260 * 8) / 66.7, 6);
  });

  it("no liquidation line on the receipt: none is invented", () => {
    const p = recordedPosition({ ...livePolicy, liqPrice: undefined }, tick, "as-bought");
    expect(p?.liqPrice).toBeNull();
    expect(p?.distanceToLiqPct).toBeNull();
  });

  it("collateral that was shared at purchase is still marked shared", () => {
    expect(recordedPosition({ ...livePolicy, marginShared: 70 }, tick, "gone")?.marginShared).toBe(70);
    expect(recordedPosition(livePolicy, tick, "gone")?.marginShared).toBeUndefined();
    expect(recordedPosition({ ...livePolicy, marginShared: 1 }, tick, "gone")?.marginShared).toBeUndefined();
  });

  it("nothing to draw without an entry, without a price, or for a simulated position", () => {
    expect(recordedPosition({ ...livePolicy, entryPrice: undefined }, tick, "gone")).toBeNull();
    expect(recordedPosition({ ...livePolicy, entryPrice: 0 }, tick, "gone")).toBeNull();
    expect(recordedPosition(livePolicy, null, "gone")).toBeNull();
    expect(recordedPosition(demoPolicy, tick, "gone")).toBeNull();
  });
});

describe("withTick", () => {
  it("lays the app's price over a Phoenix read and leaves it alone without one", () => {
    const p = phoenix();
    expect(withTick(p, undefined)).toBe(p);
    const t = withTick(p, { mark: 60, oracle: 60.1 });
    expect(t.markPrice).toBe(60);
    expect(t.oraclePrice).toBe(60.1);
    expect(t.distanceToLiqPct).toBeCloseTo(((60 - 59.4) / 60) * 100, 6);
    expect(t.collateralUsd).toBe(290);
  });
});

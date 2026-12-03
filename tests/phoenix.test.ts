import { describe, expect, it } from "vitest";
import { parseTraderState, ui, type PhoenixTraderState } from "@/lib/adapters/phoenix";
import emptyTrader from "./fixtures/phoenix-trader-empty.json";
import withPosition from "./fixtures/phoenix-trader-position.json";

const meta = [
  { symbol: "SOL", baseLotsDecimals: 2 },
  { symbol: "BTC", baseLotsDecimals: 4 },
  { symbol: "ETH", baseLotsDecimals: 3 },
];
const prices = {
  SOL: { mark: 71.1, oracle: 71.14 },
  BTC: { mark: 90_000, oracle: 90_010 },
  ETH: { mark: 3000, oracle: 3001 },
};

describe("ui() — Phoenix {value, decimals, ui} objects", () => {
  it("prefers .ui, falls back to value / 10^decimals, accepts bare strings and numbers", () => {
    expect(ui({ value: 668100, decimals: 4, ui: "66.8100" })).toBe(66.81);
    expect(ui({ value: 150000000, decimals: 6 })).toBe(150);
    expect(ui("72.5")).toBe(72.5);
    expect(ui(3)).toBe(3);
    expect(ui(undefined)).toBeNaN();
  });
});

describe("parseTraderState", () => {
  it("returns nothing for a real recorded response with no positions (field omitted)", () => {
    const state = emptyTrader as unknown as PhoenixTraderState;
    expect(state.snapshot?.subaccounts?.[0]).not.toHaveProperty("positions");
    expect(parseTraderState("1111", state, meta, prices)).toEqual([]);
  });

  const positions = parseTraderState("auth", withPosition as unknown as PhoenixTraderState, meta, prices);

  it("keeps SOL/BTC/ETH and drops other markets", () => {
    expect(positions.map((p) => p.symbol)).toEqual(["SOL", "BTC"]);
  });

  it("derives size, side, notional and leverage (leverage is not a field)", () => {
    const sol = positions[0];
    expect(sol.side).toBe("long");
    expect(sol.sizeBase).toBe(140); // 14000 lots / 10^2
    expect(sol.notionalUsd).toBeCloseTo(140 * 71.1, 9);
    expect(sol.collateralUsd).toBeCloseTo(812.345678, 9);
    expect(sol.leverage).toBeCloseTo((140 * 71.1) / 812.345678, 9);
    expect(sol.entryPrice).toBe(72.5);
    expect(sol.unrealizedPnlUsd).toBe(-196);
    expect(sol.source).toBe("phoenix-live");
  });

  it("reads the liquidation price object and the distance to it", () => {
    const sol = positions[0];
    expect(sol.liqPrice).toBe(66.81);
    expect(sol.distanceToLiqPct).toBeCloseTo(((71.1 - 66.81) / 71.1) * 100, 9);
  });

  it('treats liquidationPrice.ui === "-1" as "no boundary" (cannot insure)', () => {
    const btc = positions[1];
    expect(btc.side).toBe("short");
    expect(btc.sizeBase).toBeCloseTo(0.025, 12);
    expect(btc.liqPrice).toBeNull();
    expect(btc.distanceToLiqPct).toBeNull();
  });
});

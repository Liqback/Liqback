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

  it("positions on one subaccount share its collateral: counted, and no account leverage is claimed without every position's value", () => {
    // The recorded response has three open positions on subaccount 0 (SOL, BTC and TLT) and no position values.
    expect(positions.map((p) => p.marginShared)).toEqual([3, 3]);
    expect(positions.map((p) => p.accountLeverage)).toEqual([undefined, undefined]);
  });

  describe("shared collateral (cross margin)", () => {
    const usd = (n: number) => ({ value: Math.round(n * 1e6), decimals: 6, ui: n.toFixed(6) });
    const account = (over: Record<string, unknown> = {}): PhoenixTraderState =>
      ({
        snapshot: {
          subaccounts: [
            {
              positions: [
                { symbol: "BTC", basePositionLots: "133", entryPriceUsd: "52078" },
                { symbol: "AAPL", basePositionLots: "-4000", entryPriceUsd: "170" },
                { symbol: "ETH", basePositionLots: "27000", entryPriceUsd: "2288.1" },
                { symbol: "DOGE", basePositionLots: "0", entryPriceUsd: "0.1" }, // closed: not a position
              ],
              margin: {
                effectiveCollateral: usd(400_000),
                positions: {
                  BTC: { positionValue: usd(1197), liquidationPrice: { value: -1, decimals: 0, ui: "-1" } },
                  AAPL: { positionValue: usd(-680_000) }, // a short: negative value
                  ETH: { positionValue: usd(81_000) },
                  ...over,
                },
              },
            },
            // A second subaccount with one position: collateral of its own.
            {
              positions: [{ symbol: "SOL", basePositionLots: "14000", entryPriceUsd: "72.5" }],
              margin: { effectiveCollateral: usd(800), positions: { SOL: { positionValue: usd(9954) } } },
            },
          ],
        },
      }) as unknown as PhoenixTraderState;

    it("leverage is the account's: every position's value over the collateral they share", () => {
      const [btc, eth] = parseTraderState("auth", account(), meta, prices);
      const expected = (1197 + 680_000 + 81_000) / 400_000;
      for (const p of [btc, eth]) {
        expect(p.marginShared).toBe(3);
        expect(p.accountLeverage).toBeCloseTo(expected, 9);
        expect(p.leverage).toBeCloseTo(expected, 9);
        expect(p.collateralUsd).toBe(400_000);
      }
      // The figure this replaced: one small perp over the whole account's collateral, shown as "<0.1x".
      expect(btc.notionalUsd / btc.collateralUsd).toBeLessThan(0.05);
      expect(btc.leverage).toBeGreaterThan(1.9);
    });

    it("a position alone on its subaccount keeps its own leverage and is not marked shared", () => {
      const sol = parseTraderState("auth", account(), meta, prices)[2];
      expect(sol.symbol).toBe("SOL");
      expect(sol.marginShared).toBeUndefined();
      expect(sol.accountLeverage).toBeUndefined();
      expect(sol.leverage).toBeCloseTo((140 * 71.1) / 800, 9);
    });

    it("one position without a value: shared is still said, an understated leverage is not", () => {
      const [btc] = parseTraderState("auth", account({ AAPL: {} }), meta, prices);
      expect(btc.marginShared).toBe(3);
      expect(btc.accountLeverage).toBeUndefined();
      expect(btc.leverage).toBeCloseTo(btc.notionalUsd / 400_000, 12);
    });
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

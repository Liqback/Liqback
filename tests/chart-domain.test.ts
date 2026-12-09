import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceChart } from "@/components/PriceChart";
import { DOMAIN_PAD, MIN_HALF_SHARE, NEAR_LINE_SHARE, priceDomain } from "@/lib/chart";

/**
 * The chart's price scale. It used to run from the lowest to the highest value drawn, the K and LIQ lines
 * included, plus a fifth more on the danger side: with a 25x position's liquidation line 4% away and half
 * an hour of price moving 0.3%, the price line always sat against the top of the chart (Nathan, Dec 9).
 */

const LIVE = 140;
// Half an hour of SOL: about 0.3% of movement around the live price.
const PRICES = [139.6, 139.9, 140.2, 140.3, 139.8, 140];
const mid = (d: { lo: number; hi: number }) => (d.lo + d.hi) / 2;

describe("priceDomain: centred on the live price", () => {
  it("a 25x long: the price is the middle, and K and LIQ (4% below) are on the scale with room past them", () => {
    const liq = LIVE * 0.96;
    const strike = LIVE * 0.97;
    const d = priceDomain({ live: LIVE, prices: PRICES, lines: [strike, liq] });
    expect(mid(d)).toBeCloseTo(LIVE, 9);
    expect(d.lo).toBeLessThan(liq);
    expect(d.lo).toBeCloseTo(LIVE - (LIVE - liq) * (1 + DOMAIN_PAD), 9);
    expect(d.hi).toBeGreaterThan(Math.max(...PRICES));
  });

  it("a 25x short is the mirror: K and LIQ above, the price still the middle", () => {
    const liq = LIVE * 1.04;
    const d = priceDomain({ live: LIVE, prices: PRICES, lines: [LIVE * 1.03, liq] });
    expect(mid(d)).toBeCloseTo(LIVE, 9);
    expect(d.hi).toBeCloseTo(LIVE + (liq - LIVE) * (1 + DOMAIN_PAD), 9);
  });

  it("the old scale put the price about a tenth of the way down; the new one puts it at half height", () => {
    const liq = LIVE * 0.96;
    const strike = LIVE * 0.97;
    // The old maths, kept here only to show the difference.
    const values = [...PRICES, liq, strike];
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    const span = Math.max(hi - lo, hi * 0.004);
    lo -= span * 0.22;
    hi += span * 0.08;
    const fromTop = (dom: { lo: number; hi: number }) => (dom.hi - LIVE) / (dom.hi - dom.lo);
    expect(fromTop({ lo, hi })).toBeLessThan(0.11);
    expect(fromTop(priceDomain({ live: LIVE, prices: PRICES, lines: [strike, liq] }))).toBeCloseTo(0.5, 9);
  });

  it("a line further than the near share is left off: a 3x position's LIQ, 33% away, does not flatten the price", () => {
    const d = priceDomain({ live: LIVE, prices: PRICES, lines: [LIVE * 0.7, LIVE * 0.67] });
    const reach = Math.max(...PRICES.map((p) => Math.abs(p - LIVE)));
    expect(d.hi - LIVE).toBeCloseTo(Math.max(reach * (1 + DOMAIN_PAD), LIVE * MIN_HALF_SHARE), 9);
    expect(d.lo).toBeGreaterThan(LIVE * 0.99);
  });

  it("a near K is kept and a far LIQ is dropped, each on its own", () => {
    const strike = LIVE * 0.97;
    const d = priceDomain({ live: LIVE, prices: PRICES, lines: [strike, LIVE * 0.5] });
    expect(d.lo).toBeCloseTo(LIVE - (LIVE - strike) * (1 + DOMAIN_PAD), 9);
  });

  it("the line exactly at the near share is still on the scale", () => {
    const at = LIVE * (1 - NEAR_LINE_SHARE);
    const d = priceDomain({ live: LIVE, prices: PRICES, lines: [at] });
    expect(d.lo).toBeLessThan(at);
  });

  it("a flat half hour with no lines keeps a least half-height, so noise is not blown up", () => {
    const d = priceDomain({ live: LIVE, prices: [LIVE, LIVE, LIVE], lines: [null, null] });
    expect(d.hi - LIVE).toBeCloseTo(LIVE * MIN_HALF_SHARE, 9);
    expect(mid(d)).toBeCloseTo(LIVE, 9);
  });

  it("a wick's low widens the scale, and the price stays the middle", () => {
    const low = LIVE * 0.95;
    const d = priceDomain({ live: LIVE, prices: [...PRICES, low], lines: [LIVE * 0.97] });
    expect(d.lo).toBeLessThan(low);
    expect(mid(d)).toBeCloseTo(LIVE, 9);
  });

  it("with no usable live price it falls back to the prices' own range, never an empty one", () => {
    expect(priceDomain({ live: NaN, prices: [1, 3], lines: [] })).toEqual({ lo: 1, hi: 3 });
    const flat = priceDomain({ live: 0, prices: [2, 2], lines: [] });
    expect(flat.hi).toBeGreaterThan(flat.lo);
  });
});

/** The chart as drawn: the live dot at the plot's half height (16 + 260 / 2 = 146). */
const NOW = 1_796_390_000_000;
const HISTORY = Array.from({ length: 60 }, (_, i) => ({ t: NOW - (59 - i) * 30_000, mark: 140 + Math.sin(i / 5) * 0.3, oracle: 140 }));
const LAST = HISTORY[HISTORY.length - 1].mark;

function draw(liqPrice: number, strike: number, side: "long" | "short" = "long") {
  return renderToStaticMarkup(createElement(PriceChart, { symbol: "SOL", side, history: HISTORY, liqPrice, strike, armed: false, wick: null }));
}
const cy = (html: string) => Number(html.match(/cy="([\d.]+)" r="4"[^>]*data-part="live-dot"/)?.[1]);

describe("PriceChart: the price line in the middle", () => {
  it("long and short at 25x: the live dot is at the plot's half height", () => {
    expect(cy(draw(LAST * 0.96, LAST * 0.97))).toBeCloseTo(146, 0);
    expect(cy(draw(LAST * 1.04, LAST * 1.03, "short"))).toBeCloseTo(146, 0);
  });

  it("a near K draws its hatch; a K far off the scale draws none and no zone label", () => {
    const near = draw(LAST * 0.96, LAST * 0.97);
    expect(near).toContain('data-part="payout-zone"');
    expect(near).toContain("LIQBACK PAYOUT ZONE");
    const far = draw(LAST * 0.66, LAST * 0.7);
    expect(far).not.toContain('data-part="payout-zone"');
    expect(far).not.toContain("LIQBACK PAYOUT ZONE");
    // Both tags still show, on the frame's edge.
    expect([...far.matchAll(/data-part="chart-tag"/g)]).toHaveLength(2);
  });
});

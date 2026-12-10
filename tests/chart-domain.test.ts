import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceChart } from "@/components/PriceChart";
import { FILL_SHARE, layoutTags, MAX_WIDEN, MIN_SPAN_SHARE, niceTicks, pinOf, priceDomain, priceScale } from "@/lib/chart";
import { distanceToLiqPct } from "@/lib/engine/liq";
import { fmtPct, fmtTick } from "@/lib/format";

/**
 * The chart's price scale, zoomed to the prices (Nathan, Dec 9: "increase the y axis so we see more values").
 *
 * The first Dec 9 pass centred the scale on the price but kept the K and LIQ lines on it while within 6%.
 * A 25x position's liquidation line is about 4% away and half an hour of SOL moves about 0.3%, so the
 * scale spanned about ±5% and the line looked flat. Now the prices alone set the scale, and a K or LIQ
 * line off it is pinned to the frame's edge with its distance.
 */

const LIVE = 140;
// Half an hour of SOL: about 0.3% of movement around the live price.
const PRICES = [139.6, 139.9, 140.2, 140.3, 139.8, 140];
const REACH = Math.max(...PRICES.map((p) => Math.abs(p - LIVE)));
const mid = (d: { lo: number; hi: number }) => (d.lo + d.hi) / 2;

describe("priceDomain: fitted to the prices, centred on the live price", () => {
  it("the price is the middle, and the furthest price sits at the edge of the middle 60%", () => {
    const d = priceDomain({ live: LIVE, prices: PRICES });
    expect(mid(d)).toBeCloseTo(LIVE, 9);
    expect(d.hi - LIVE).toBeCloseTo(REACH / FILL_SHARE, 9);
    expect(FILL_SHARE).toBe(0.6);
    // Every price is inside the middle 60% of the height.
    for (const p of PRICES) expect(Math.abs(p - LIVE) / (d.hi - d.lo)).toBeLessThanOrEqual(0.3 + 1e-9);
  });

  it("the first pass let a 25x LIQ (4% away) set the scale: the prices filled about 6% of the height; now 60%", () => {
    const liq = LIVE * 0.96;
    // The first Dec 9 pass, kept here only to show the difference: LIQ within 6% widened the half-height, plus 20%.
    const firstPassHalf = Math.max(REACH, LIVE - liq) * 1.2;
    const filledBefore = (2 * REACH) / (2 * firstPassHalf);
    const d = priceDomain({ live: LIVE, prices: PRICES });
    const filledNow = (2 * REACH) / (d.hi - d.lo);
    expect(filledBefore).toBeLessThan(0.07);
    expect(filledNow).toBeCloseTo(0.6, 9);
  });

  it("a nearly flat feed keeps a least span of 0.15% of the price, so noise is not blown up", () => {
    expect(MIN_SPAN_SHARE).toBe(0.0015);
    const d = priceDomain({ live: LIVE, prices: [LIVE, LIVE + 0.01, LIVE - 0.005] });
    expect(d.hi - d.lo).toBeCloseTo(LIVE * MIN_SPAN_SHARE, 9);
    expect(mid(d)).toBeCloseTo(LIVE, 9);
  });

  it("BTC and ETH scale the same way: half an hour of movement fills the middle 60%, the floor is 0.15% of their price", () => {
    for (const { live, move } of [
      { live: 91_250, move: 180 },
      { live: 3_120, move: 7.5 },
    ]) {
      const prices = [live - move, live - move / 3, live + move / 2, live];
      const d = priceDomain({ live, prices });
      expect(mid(d)).toBeCloseTo(live, 6);
      expect(d.hi - live).toBeCloseTo(move / FILL_SHARE, 6);
      const flat = priceDomain({ live, prices: [live] });
      expect(flat.hi - flat.lo).toBeCloseTo(live * MIN_SPAN_SHARE, 6);
    }
  });

  it("a wick passed with its K and LIQ widens the scale over all three, the price still the middle", () => {
    const low = LIVE * 0.955;
    const d = priceDomain({ live: LIVE, prices: [...PRICES, low, LIVE * 0.97, LIVE * 0.96] });
    expect(d.lo).toBeLessThan(low);
    expect(mid(d)).toBeCloseTo(LIVE, 9);
  });

  it("with no usable live price it falls back to the prices' own range, never an empty one", () => {
    expect(priceDomain({ live: NaN, prices: [1, 3] })).toEqual({ lo: 1, hi: 3 });
    const flat = priceDomain({ live: 0, prices: [2, 2] });
    expect(flat.hi).toBeGreaterThan(flat.lo);
  });
});

describe("niceTicks: 4 or 5 gridlines on a round step, with the decimals it needs", () => {
  it("SOL, BTC and ETH: a round step, 4 or 5 lines inside the plot, labels as the asset is written", () => {
    const sol = niceTicks(139.3, 140.7);
    expect(sol.step).toBe(0.25);
    expect(sol.values.map((v) => fmtTick("SOL", v, sol.decimals))).toEqual(["$139.50", "$139.75", "$140.00", "$140.25", "$140.50"]);
    const btc = niceTicks(91_000, 91_500);
    expect(btc.step).toBe(100);
    expect(btc.values.map((v) => fmtTick("BTC", v, btc.decimals))).toEqual(["$91,100", "$91,200", "$91,300", "$91,400"]);
    const eth = niceTicks(3_107.5, 3_132.5);
    expect(eth.step).toBe(5);
    expect(eth.values.map((v) => fmtTick("ETH", v, eth.decimals))).toEqual(["$3,110.0", "$3,115.0", "$3,120.0", "$3,125.0", "$3,130.0"]);
  });

  it("a fine step shows the decimals it needs: $0.025 on SOL is three", () => {
    const t = niceTicks(140 - 0.06, 140 + 0.06);
    expect(t.step).toBe(0.025);
    expect(t.decimals).toBe(3);
    expect(t.values.map((v) => fmtTick("SOL", v, t.decimals))).toEqual(["$139.950", "$139.975", "$140.000", "$140.025", "$140.050"]);
  });

  it("a span no round step fits with 4 or 5 lines gets the nearest count (3 to 6), every line inside", () => {
    // $61.40 ± 0.096: $0.05 gives 3 lines, $0.025 gives 7.
    const t = niceTicks(61.304, 61.496);
    expect(t.values).toEqual([61.35, 61.4, 61.45]);
  });
});

describe("priceScale: the scale with its gridlines", () => {
  it("over many spans and all three assets, from the 0.15% floor up: 4 or 5 round gridlines, the prices centred and filling 45-60% of the height", () => {
    const counts = new Map<number, number>();
    for (const live of [61.4, 140, 3_120, 91_250]) {
      for (let share = MIN_SPAN_SHARE * 1.01; share < 0.2; share *= 1.07) {
        const reach = ((live * share) / 2) * FILL_SHARE;
        const prices = [live - reach, live, live + reach / 2];
        const s = priceScale({ live, prices });
        const n = s.ticks.values.length;
        counts.set(n, (counts.get(n) ?? 0) + 1);
        expect(n, `${live} ${share}`).toBeGreaterThanOrEqual(3);
        expect(n, `${live} ${share}`).toBeLessThanOrEqual(6);
        expect((s.lo + s.hi) / 2).toBeCloseTo(live, 6);
        const fill = (2 * reach) / (s.hi - s.lo);
        expect(fill).toBeGreaterThanOrEqual(0.6 / MAX_WIDEN - 1e-9);
        expect(fill).toBeLessThanOrEqual(0.6 + 1e-9);
        for (const v of s.ticks.values) {
          expect(v).toBeGreaterThan(s.lo);
          expect(v).toBeLessThan(s.hi);
        }
        const mantissa = s.ticks.step / 10 ** Math.floor(Math.log10(s.ticks.step) + 1e-9);
        expect([1, 2, 2.5, 5].some((m) => Math.abs(m - mantissa) < 1e-9)).toBe(true);
      }
    }
    const all = [...counts.values()].reduce((a, b) => a + b, 0);
    expect(((counts.get(4) ?? 0) + (counts.get(5) ?? 0)) / all).toBeGreaterThan(0.95);
  });

  it("a span that already fits 4 or 5 gridlines is not widened", () => {
    const s = priceScale({ live: LIVE, prices: PRICES });
    expect(s).toMatchObject(priceDomain({ live: LIVE, prices: PRICES }));
  });
});

describe("pinOf: a K or LIQ line off the scale, pinned with its distance", () => {
  const d = { lo: 139.5, hi: 140.5 };

  it("on the scale: not pinned (the edges count as on it)", () => {
    expect(pinOf(140.2, d.lo, d.hi, LIVE)).toBeNull();
    expect(pinOf(d.lo, d.lo, d.hi, LIVE)).toBeNull();
    expect(pinOf(d.hi, d.lo, d.hi, LIVE)).toBeNull();
  });

  it("below: the bottom edge, its distance as the position card shows it, an arrow down", () => {
    const liq = 134.44;
    const pin = pinOf(liq, d.lo, d.hi, LIVE)!;
    expect(pin.edge).toBe("bottom");
    expect(pin.pct).toBeCloseTo(distanceToLiqPct("long", LIVE, liq)!, 12);
    expect(pin.text).toBe(`${fmtPct(distanceToLiqPct("long", LIVE, liq), 2)} ↓`);
    expect(pin.text).toBe("3.97% ↓");
  });

  it("above: the top edge and an arrow up (a short's K and LIQ)", () => {
    const liq = 145.6;
    const pin = pinOf(liq, d.lo, d.hi, LIVE)!;
    expect(pin.edge).toBe("top");
    expect(pin.text).toBe(`${fmtPct(distanceToLiqPct("short", LIVE, liq), 2)} ↑`);
  });
});

describe("layoutTags: the right-hand tags never overlap and stay inside the plot", () => {
  const top = 16;
  const bottom = 276;
  const span = (y: number, h: number) => [y - 8, y - 8 + h] as const;

  it("K and LIQ both pinned to the bottom: LIQ (the lower price) nearest the edge, K's block above it", () => {
    const at = layoutTags(
      [
        { key: "strike", y: bottom - 31 + 8, order: 400, h: 31 },
        { key: "liq", y: bottom - 31 + 8, order: 450, h: 31 },
      ],
      top,
      bottom,
    );
    expect(span(at.liq, 31)[1]).toBe(bottom);
    expect(span(at.strike, 31)[1] + 2).toBeLessThanOrEqual(span(at.liq, 31)[0]);
  });

  it("both pinned to the top, a short's: LIQ (the higher price) nearest the top edge", () => {
    const at = layoutTags(
      [
        { key: "strike", y: top + 8, order: -300, h: 31 },
        { key: "liq", y: top + 8, order: -380, h: 31 },
      ],
      top,
      bottom,
    );
    expect(span(at.liq, 31)[0]).toBe(top);
    expect(span(at.liq, 31)[1] + 2).toBeLessThanOrEqual(span(at.strike, 31)[0]);
  });

  it("two tags on the scale a few px apart are moved apart; one alone stays on its line", () => {
    const at = layoutTags(
      [
        { key: "strike", y: 200, order: 200, h: 16 },
        { key: "liq", y: 205, order: 205, h: 16 },
      ],
      top,
      bottom,
    );
    expect(at.liq - at.strike).toBeGreaterThanOrEqual(18);
    expect(layoutTags([{ key: "liq", y: 123.4, order: 123.4, h: 16 }], top, bottom).liq).toBe(123.4);
  });
});

/** The chart as drawn: the live dot at the plot's half height (16 + 260 / 2 = 146). */
const NOW = 1_796_390_000_000;
const HISTORY = Array.from({ length: 60 }, (_, i) => ({ t: NOW - (59 - i) * 30_000, mark: 140 + Math.sin(i / 5) * 0.3, oracle: 140 }));
const LAST = HISTORY[HISTORY.length - 1].mark;

function draw(liqPrice: number, strike: number, side: "long" | "short" = "long", extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(PriceChart, { symbol: "SOL", side, history: HISTORY, liqPrice, strike, armed: false, wick: null, ...extra }));
}
const cy = (html: string) => Number(html.match(/cy="([\d.]+)" r="4"[^>]*data-part="live-dot"/)?.[1]);
/** An attribute of the element with this data-part (the attribute comes before data-part in the markup). */
const attrOf = (html: string, part: string, name: string) => Number(html.match(new RegExp(`<\\w+ [^>]*?\\b${name}="([\\d.]+)"[^>]*data-part="${part}"`))?.[1]);
const pins = (html: string) =>
  [...html.matchAll(/<g data-part="pin-distance" data-line="(\w+)" data-edge="(\w+)" data-pct="([\d.]+)">(?:<rect[^>]*><\/rect>)?<text[^>]*>([^<]+)<\/text>/g)].map((m) => ({
    line: m[1],
    edge: m[2],
    pct: Number(m[3]),
    text: m[4],
  }));
const tagRows = (html: string) => [...html.matchAll(/<g transform="translate\([\d.]+ ([\d.]+)\)" data-part="chart-tag">/g)].map((m) => Number(m[1]));

describe("PriceChart, zoomed", () => {
  it("long and short at 25x: the live dot is at the plot's half height", () => {
    expect(cy(draw(LAST * 0.96, LAST * 0.97))).toBeCloseTo(146, 0);
    expect(cy(draw(LAST * 1.04, LAST * 1.03, "short"))).toBeCloseTo(146, 0);
  });

  it("a 25x long: K and LIQ are off the scale, so no line is drawn for them, the tags are pinned with the true distances", () => {
    const liq = LAST * 0.96;
    const strike = LAST * 0.97;
    const html = draw(liq, strike);
    // Nothing claims a price nearer than it is: no K or LIQ line on the plot.
    expect(html).not.toContain('data-part="strike-line"');
    expect(html).not.toContain('data-part="liq-line"');
    // The tags carry the true prices and the distances, as the position card works them out.
    expect(html).toContain(`>PAYS $${strike.toFixed(2)}<`);
    expect(html).toContain(`>LIQ $${liq.toFixed(2)}<`);
    expect(pins(html).map((x) => [x.line, x.edge, x.text])).toEqual([
      ["strike", "bottom", `${fmtPct(distanceToLiqPct("long", LAST, strike), 2)} ↓`],
      ["liq", "bottom", `${fmtPct(distanceToLiqPct("long", LAST, liq), 2)} ↓`],
    ]);
    // Both tag blocks are inside the plot (16 … 276), LIQ's under K's.
    const [kRow, liqRow] = tagRows(html);
    expect(kRow + 8 + 15).toBeLessThan(liqRow - 8);
    expect(liqRow - 8 + 31).toBeLessThanOrEqual(276);
    // The payout zone is a 6px strip on the bottom edge, its label says which way.
    expect(html).toMatch(/<rect x="10" y="270" width="530" height="6" fill="url\(#[\w-]+\)" data-part="payout-zone" data-side="long" data-pinned="bottom">/);
    expect(html).toContain(">LIQBACK PAYOUT ZONE ↓<");
  });

  it("a 25x short is the mirror: pinned to the top, arrows up, the strip on the top edge", () => {
    const html = draw(LAST * 1.04, LAST * 1.03, "short");
    expect(pins(html).map((x) => [x.line, x.edge, x.text.slice(-1)])).toEqual([
      ["strike", "top", "↑"],
      ["liq", "top", "↑"],
    ]);
    expect(html).toMatch(/<rect x="10" y="16" width="530" height="6" fill="url\(#[\w-]+\)" data-part="payout-zone" data-side="short" data-pinned="top">/);
    expect(html).toContain(">LIQBACK PAYOUT ZONE ↑<");
    const [kRow, liqRow] = tagRows(html);
    expect(liqRow - 8).toBeGreaterThanOrEqual(16);
    expect(kRow).toBeGreaterThan(liqRow);
  });

  it("once the price comes within range, K and the zone draw where they are, with no pin", () => {
    // K inside the half hour's prices: on the scale.
    const html = draw(LAST * 0.96, 139.9);
    const k = attrOf(html, "strike-line", "y1");
    expect(k).toBeGreaterThan(16);
    expect(k).toBeLessThan(276);
    expect(pins(html).map((x) => x.line)).toEqual(["liq"]);
    expect(attrOf(html, "payout-zone", "y")).toBeCloseTo(k, 6);
    expect(html).not.toContain("data-pinned");
    expect(html).toContain(">LIQBACK PAYOUT ZONE<");
  });

  it("a demo wick: the scale takes in the wick, K and LIQ, so all are drawn where they are and the candle runs past both", () => {
    const liq = LAST * 0.96;
    const html = draw(liq, LAST * 0.97, "long", { wick: { phase: 3, lowPx: LAST * 0.955, atMs: null } });
    expect(pins(html)).toEqual([]);
    const k = attrOf(html, "strike-line", "y1");
    const l = attrOf(html, "liq-line", "y1");
    expect(k).toBeGreaterThan(16);
    expect(l).toBeGreaterThan(k);
    expect(l).toBeLessThan(276);
    const candle = html.match(/data-part="wick-candle"[^>]*><line x1="[\d.]+" y1="[\d.]+" x2="[\d.]+" y2="([\d.]+)"/);
    expect(Number(candle![1]), "the wick runs down past K and LIQ").toBeGreaterThan(l);
    expect(Number(candle![1])).toBeLessThan(276);
  });

  it("an axis price is never drawn under a pinned tag or its distance row", () => {
    const html = draw(LAST * 0.96, LAST * 0.97);
    const rows = tagRows(html).flatMap((r) => [r, r + 15]);
    const prices = [...html.matchAll(/<text x="546" y="([\d.]+)" class="mono fill-ink-3" font-size="10" data-part="axis-price">/g)].map((m) => Number(m[1]) - 3.5);
    expect(prices.length).toBeGreaterThanOrEqual(3);
    for (const p of prices) for (const r of rows) expect(Math.abs(p - r)).toBeGreaterThan(18);
  });

  it("armed with K pinned: the logo sits by K's pinned tag, inside the plot", () => {
    const html = draw(LAST * 0.96, LAST * 0.97, "long", { armed: true });
    const at = Number(html.match(/<g transform="translate\([\d.]+ ([\d.]+)\)" data-part="armed-mark">/)?.[1]);
    expect(at).toBeCloseTo(tagRows(html)[0], 6);
    expect(at - 11).toBeGreaterThanOrEqual(16);
    expect(at + 11).toBeLessThanOrEqual(276);
  });

  it("on a phone the pinned distance rows sit inside the plot's right edge, on a backing", () => {
    const html = draw(LAST * 0.96, LAST * 0.97, "long", { compact: true });
    const rows = [...html.matchAll(/<g data-part="pin-distance"[^>]*><rect x="[\d.]+" y="8" width="\d+" height="13" class="fill-bone"><\/rect><text x="[\d.]+" y="18.5" text-anchor="end"/g)];
    expect(rows).toHaveLength(2);
  });
});

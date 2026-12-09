import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceChart } from "@/components/PriceChart";

/**
 * The chart itself, rendered to markup: where the wick candle is drawn against the live price.
 * It used to be drawn at "now" for as long as it was shown, so ten minutes after a touch (or after
 * a reload) the chart said the wick was happening this second.
 */

const NOW = 1_796_390_000_000;
// Thirty minutes of history: one point a minute, then one every two seconds, as the page builds it.
const HISTORY = (() => {
  const pts: { t: number; mark: number; oracle: number | null }[] = [];
  for (let m = 30; m >= 7; m--) pts.push({ t: NOW - m * 60_000, mark: 66 + Math.sin(m) * 0.3, oracle: 66 });
  for (let s = 400; s >= 0; s -= 2) pts.push({ t: NOW - s * 1000, mark: 66.4 + Math.sin(s / 20) * 0.1, oracle: 66.4 });
  return pts;
})();

function draw(ageSecs: number | null) {
  const html = renderToStaticMarkup(
    createElement(PriceChart, {
      symbol: "SOL",
      side: "long",
      history: HISTORY,
      liqPrice: 64,
      strike: 64.6,
      armed: false,
      wick: { phase: 3, lowPx: 63.8, atMs: ageSecs == null ? null : NOW - ageSecs * 1000 },
    }),
  );
  const num = (part: string) => {
    const m = html.match(new RegExp(`data-part="${part}" data-x="([\\d.]+)"`));
    return m ? Number(m[1]) : null;
  };
  return { candle: num("wick-candle"), live: num("live-dot"), cushion: /class="cushion"/.test(html) };
}

describe("PriceChart: the wick candle is drawn at the time of the touch", () => {
  it("while it is happening, it sits just right of the live price", () => {
    const a = draw(null);
    const b = draw(0);
    expect(a.live).not.toBeNull();
    expect(a.candle! - a.live!).toBeCloseTo(22, 0);
    expect(b.candle).toBe(a.candle);
  });

  it("minutes later it is left of the live price, by the time that has passed", () => {
    const { candle, live } = draw(326);
    // 326 s of a 30-minute window.
    const perSecond = (live! - 10) / 1800;
    expect(live! - candle!).toBeCloseTo(326 * perSecond, 0);
    expect(candle!).toBeLessThan(live! - 60);
  });

  it("keeps moving into the past, and never jumps on the way", () => {
    let prev = draw(0).candle!;
    for (let age = 2; age <= 600; age += 2) {
      const x = draw(age).candle!;
      expect(x).toBeLessThanOrEqual(prev);
      expect(prev - x).toBeLessThan(1.5);
      prev = x;
    }
    expect(draw(600).candle!).toBeLessThan(draw(300).candle! - 60);
  });

  it("a touch older than the chart is not drawn, and neither is its cushion", () => {
    const old = draw(1900);
    expect(old.candle).toBeNull();
    expect(old.cushion).toBe(false);
    expect(old.live).not.toBeNull();
    const inside = draw(1700);
    expect(inside.candle).not.toBeNull();
    expect(inside.cushion).toBe(true);
  });
});

/**
 * The phone layout (`compact`): the plot runs the card's text column edge to edge, and the K / LIQ tags and
 * the axis prices sit inside its right edge, clear of the price line. Drawn here at the 640px the chart
 * starts from: the plot is 12 … 628, and the tags end 4px inside it.
 */
function drawCompact(wick: boolean) {
  const html = renderToStaticMarkup(
    createElement(PriceChart, {
      symbol: "SOL",
      side: "long",
      history: HISTORY,
      liqPrice: 64,
      strike: 64.6,
      armed: !wick,
      wick: wick ? { phase: 3, lowPx: 63.8, atMs: null } : null,
      compact: true,
    }),
  );
  const tags = [...html.matchAll(/<g transform="translate\(([\d.]+) [\d.]+\)" data-part="chart-tag"><rect x="-2" y="-8" width="(\d+)"/g)].map((m) => ({
    left: Number(m[1]) - 2,
    right: Number(m[1]) - 2 + Number(m[2]),
  }));
  const x = (part: string) => Number(html.match(new RegExp(`data-part="${part}" data-x="([\\d.]+)"`))?.[1]);
  const at = (part: string) => Number(html.match(new RegExp(`<g transform="translate\\(([\\d.]+) [\\d.]+\\)" data-part="${part}"`))?.[1]);
  return { html, tags, live: x("live-dot"), candle: x("wick-candle"), cushion: at("cushion-mark"), armed: at("armed-mark") };
}

describe("PriceChart on a phone: an edge-to-edge plot with its labels inside", () => {
  it("the plot is the chart's width less 12px a side, and both tags end 4px inside its right edge", () => {
    const { html, tags } = drawCompact(false);
    expect(html).toContain('<rect x="12" y="16" width="616" height="260" class="fill-bone stroke-ink"');
    expect(tags).toHaveLength(2);
    for (const t of tags) expect(t.right).toBe(624);
    // Each tag is as wide as its words (PAYS $64.60, LIQ $64.00; finding 15 named the strike tag), not the wide screen's 84px.
    expect(tags.map((t) => t.right - t.left).sort()).toEqual([67, 73]);
  });

  it("the price line, the wick candle and both marks stay left of the tags", () => {
    const calm = drawCompact(false);
    const tagsLeft = Math.min(...calm.tags.map((t) => t.left));
    expect(calm.live + 7, "the live dot and its ring").toBeLessThan(tagsLeft);
    // The line runs to 8px short of the wider tag: what is held on the right is the tags' own width, 8px
    // before them and 4px after (it was 30px before them, for a candle beside the live price).
    expect(tagsLeft - calm.live).toBeCloseTo(8, 0);
    expect(628 - calm.live, "held on the right: 73px of tag + 12").toBeCloseTo(85, 0);
    expect(calm.armed + 11, "the armed mark, 22px").toBeLessThan(tagsLeft);
    // The live price is drawn after the armed mark, so the mark never covers it.
    expect(calm.html.indexOf('data-part="armed-mark"')).toBeGreaterThan(0);
    expect(calm.html.indexOf('data-part="live-dot"')).toBeGreaterThan(calm.html.indexOf('data-part="armed-mark"'));
    const hit = drawCompact(true);
    // The candle stands on the line's end, the time of the touch.
    expect(hit.candle - hit.live).toBeCloseTo(0, 0);
    expect(hit.candle + 5, "the candle, 10px").toBeLessThan(tagsLeft);
    expect(hit.cushion + 20, "the logo's mark, 40px").toBeLessThan(tagsLeft);
    expect(hit.html).toContain('<g transform="translate(-20 -20) scale(0.3125)">');
  });

  it("axis prices are right-aligned inside the plot, each on a backing", () => {
    const { html } = drawCompact(false);
    const prices = [...html.matchAll(/<g data-part="axis-price"><rect x="([\d.]+)" y="[\d.]+" width="(\d+)" height="14" class="fill-bone"><\/rect><text x="620" y="[\d.]+" text-anchor="end"/g)];
    expect(prices.length).toBeGreaterThanOrEqual(1);
    for (const p of prices) expect(Number(p[1]) + Number(p[2])).toBe(624);
  });

  it("with the logo's mark on K, the zone's label moves to the zone's far edge, clear of it", () => {
    expect(drawCompact(false).html).toMatch(/<text x="22" y="(?!268")[\d.]+" class="mono fill-orange"/);
    expect(drawCompact(true).html).toContain('<text x="22" y="268" class="mono fill-orange"');
  });

  it("the wide layout is as it was: a 100px gutter beside the plot, 84px tags in it, a 64px logo mark", () => {
    const html = renderToStaticMarkup(
      createElement(PriceChart, { symbol: "SOL", side: "long", history: HISTORY, liqPrice: 64, strike: 64.6, armed: false, wick: { phase: 3, lowPx: 63.8, atMs: null } }),
    );
    expect(html).toContain('<rect x="10" y="16" width="530" height="260" class="fill-bone stroke-ink"');
    expect([...html.matchAll(/<g transform="translate\(546 [\d.]+\)" data-part="chart-tag"><rect x="-2" y="-8" width="84"/g)]).toHaveLength(2);
    expect(html).toMatch(/<text x="546" y="[\d.]+" class="mono fill-ink-3" font-size="10" data-part="axis-price">/);
    expect(html).toContain('<g transform="translate(-32 -32) scale(0.5)">');
    // Armed and calm: the live price 63.6px in from the plot's edge, drawn before the armed mark, as it was.
    const armed = renderToStaticMarkup(createElement(PriceChart, { symbol: "SOL", side: "long", history: HISTORY, liqPrice: 64, strike: 64.6, armed: true, wick: null }));
    expect(armed).toContain('data-part="live-dot" data-x="476.4"');
    expect(armed).toContain('<g transform="translate(524 ');
    expect(armed.indexOf('data-part="live-dot"')).toBeLessThan(armed.indexOf('data-part="armed-mark"'));
  });
});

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

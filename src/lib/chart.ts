/** Small pure helpers for the price chart. */

export interface ChartPoint {
  t: number;
  mark: number;
}

/**
 * Where on the mark line a past moment sits: the time is held inside the drawn points and the
 * price is read off the line between its two neighbours.
 *
 * Returns null when there is nothing to draw against, or when the moment is older than the first
 * drawn point: a marker must not be placed at a time it did not happen.
 * `atMs` of null means "now" (the last point).
 */
export function markAt(pts: readonly ChartPoint[], atMs: number | null): ChartPoint | null {
  if (pts.length === 0) return null;
  const last = pts[pts.length - 1];
  if (atMs == null || !Number.isFinite(atMs) || atMs >= last.t) return { t: last.t, mark: last.mark };
  const first = pts[0];
  if (atMs < first.t) return null;
  // Last point at or before the moment.
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid].t <= atMs) lo = mid;
    else hi = mid - 1;
  }
  const a = pts[lo];
  const b = pts[Math.min(lo + 1, pts.length - 1)];
  if (b.t <= a.t) return { t: atMs, mark: a.mark };
  const k = (atMs - a.t) / (b.t - a.t);
  return { t: atMs, mark: a.mark + (b.mark - a.mark) * k };
}

/** A K or LIQ line further than this from the live price (as a share of it) is left off the scale. */
export const NEAR_LINE_SHARE = 0.06;
/** Room beyond the furthest value drawn, as a share of its distance from the live price. */
export const DOMAIN_PAD = 0.2;
/** The least half-height of the scale, as a share of the live price: a flat half hour is not blown up. */
export const MIN_HALF_SHARE = 0.002;

/**
 * The price scale of the chart: centred on the live price, so the line sits at the middle of the plot.
 *
 * It used to run from the lowest to the highest of every value drawn, the K and LIQ lines included,
 * plus a fifth more on the danger side. A 25x position's liquidation line is 4% away while half an hour
 * of price moves about 0.3%, so the price was always squeezed against the top (long) or bottom (short).
 *
 * The half-height is the furthest of the prices (mark, oracle, a wick's low) and of the K / LIQ lines
 * that are near (within `NEAR_LINE_SHARE` of the price), plus `DOMAIN_PAD` of room. A line further
 * away is off the scale; the chart keeps its tag on the frame's edge.
 */
export function priceDomain(input: { live: number; prices: readonly number[]; lines: readonly (number | null)[] }): { lo: number; hi: number } {
  const { live } = input;
  if (!(live > 0) || !Number.isFinite(live)) {
    const all = input.prices.filter(Number.isFinite);
    const lo = all.length ? Math.min(...all) : 0;
    const hi = all.length ? Math.max(...all) : 1;
    return hi > lo ? { lo, hi } : { lo: lo - 1, hi: hi + 1 };
  }
  let reach = 0;
  for (const v of input.prices) if (Number.isFinite(v)) reach = Math.max(reach, Math.abs(v - live));
  for (const v of input.lines) {
    if (v == null || !Number.isFinite(v)) continue;
    const d = Math.abs(v - live);
    if (d <= live * NEAR_LINE_SHARE * (1 + 1e-9)) reach = Math.max(reach, d);
  }
  const half = Math.max(reach * (1 + DOMAIN_PAD), live * MIN_HALF_SHARE);
  return { lo: live - half, hi: live + half };
}

/**
 * Horizontal place of the wick candle. Fresh, it sits a little to the right of the live price so the
 * two do not overlap; as the touch falls behind "now" that offset is given back, and the candle
 * settles on the time of the touch and stays there.
 */
export function candleX(touchX: number, liveX: number, offset: number): number {
  const behind = Math.max(0, liveX - touchX);
  return touchX + Math.max(0, offset - behind);
}

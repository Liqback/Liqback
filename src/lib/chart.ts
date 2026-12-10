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

/** The share of the plot's height the prices fill: the furthest price drawn is 30% of the height from the live price. */
export const FILL_SHARE = 0.6;
/** The least height of the scale, as a share of the live price (0.15%): a nearly flat feed is not blown up into noise. */
export const MIN_SPAN_SHARE = 0.0015;

/**
 * The price scale of the chart: fitted to the prices on it, centred on the live price.
 *
 * Dec 9, first pass: centred, with the K and LIQ lines kept on the scale while within 6% of the price.
 * A 25x position's liquidation line is about 4% away, so the scale still spanned about ±5% while half an
 * hour of SOL moves about 0.3%, and the line looked flat (Nathan: "increase the y axis so we see more values").
 *
 * Now only the prices set it: the marks and oracle prices over the window, and a demo wick's far end with
 * the K and LIQ lines it runs through (the caller passes those while a wick is shown, so the touch is drawn
 * where it happened). The furthest of them from the live price sits `FILL_SHARE / 2` of the height from the
 * middle, and the scale is never narrower than `MIN_SPAN_SHARE` of the price. K and LIQ lines off the scale
 * are pinned to its edge with their distance (`pinOf`).
 */
export function priceDomain(input: { live: number; prices: readonly number[] }): { lo: number; hi: number } {
  const { live } = input;
  if (!(live > 0) || !Number.isFinite(live)) {
    const all = input.prices.filter(Number.isFinite);
    const lo = all.length ? Math.min(...all) : 0;
    const hi = all.length ? Math.max(...all) : 1;
    return hi > lo ? { lo, hi } : { lo: lo - 1, hi: hi + 1 };
  }
  let reach = 0;
  for (const v of input.prices) if (Number.isFinite(v)) reach = Math.max(reach, Math.abs(v - live));
  const half = Math.max(reach / FILL_SHARE, (live * MIN_SPAN_SHARE) / 2);
  return { lo: live - half, hi: live + half };
}

/** Steps a gridline may take, per power of ten. */
const NICE_STEPS = [1, 2, 2.5, 5];

/**
 * Gridlines for the scale: 4 or 5 of them on a round step (1, 2, 2.5 or 5 times a power of ten; where no
 * round step fits 4 or 5, the nearest count, 3 to 6), each inside the plot, and the decimals that step needs
 * ($61.10, $61.20 on SOL, $90,100 on BTC).
 */
export function niceTicks(lo: number, hi: number): { values: number[]; step: number; decimals: number } {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return { values: [], step: 0, decimals: 0 };
  const inside = (step: number) => {
    const values: number[] = [];
    const margin = span * 0.04;
    for (let k = Math.ceil((lo + margin) / step); k * step <= hi - margin + step * 1e-9; k++) values.push(k * step);
    return values;
  };
  const base = Math.pow(10, Math.floor(Math.log10(span / 4.5)));
  const candidates = [base / 10, base, base * 10].flatMap((p) => NICE_STEPS.map((m) => m * p));
  // 4 or 5 lines is right. Steps can be 2x apart, so a span may offer only 3 or 6, or 3 or 7: then the count
  // nearest 4 to 5, more lines on a tie. Between steps giving equally good counts, the larger step.
  const miss = (n: number) => (n < 4 ? (4 - n) * 2 + 1 : n > 5 ? (n - 5) * 2 : 0);
  let best = { step: candidates[0], values: inside(candidates[0]) };
  for (const step of candidates) {
    const values = inside(step);
    const a = miss(values.length);
    const b = miss(best.values.length);
    if (a < b || (a === b && step > best.step)) best = { step, values };
  }
  // The decimals the step itself has: 0.05 → 2, 0.025 → 3, 2.5 → 1, 25 → 0.
  let decimals = 0;
  while (decimals < 8 && Math.abs(Math.round(best.step * 10 ** decimals) - best.step * 10 ** decimals) > 1e-6) decimals++;
  return { values: best.values.map((v) => Number(v.toFixed(decimals + 2))), step: best.step, decimals };
}

/** How far the scale may widen past `priceDomain` (as a factor of its half-height) to fit 4 or 5 round gridlines. */
export const MAX_WIDEN = 4 / 3;

/**
 * The scale and its gridlines together: `priceDomain`, widened a little (never more than `MAX_WIDEN`, so the
 * prices still fill at least 45% of the height) when that lets a round step give 4 or 5 gridlines.
 */
export function priceScale(input: { live: number; prices: readonly number[] }): { lo: number; hi: number; ticks: ReturnType<typeof niceTicks> } {
  const d = priceDomain(input);
  const first = { ...d, ticks: niceTicks(d.lo, d.hi) };
  if (!(input.live > 0) || !Number.isFinite(input.live)) return first;
  const half = (d.hi - d.lo) / 2;
  const centre = (d.hi + d.lo) / 2;
  for (let k = 1; k <= MAX_WIDEN + 1e-9; k += 1 / 24) {
    const lo = centre - half * k;
    const hi = centre + half * k;
    const ticks = niceTicks(lo, hi);
    if (ticks.values.length >= 4 && ticks.values.length <= 5) return { lo, hi, ticks };
  }
  return first;
}

/** Where a K or LIQ line goes: on the scale (null), or pinned to an edge with its distance from the live price. */
export interface Pin {
  edge: "top" | "bottom";
  /** Distance from the live price in percent of it: as the position card works out "x% away". */
  pct: number;
  /** "3.97% ↓": the distance as the card shows it (2 decimals), and which way the line is. */
  text: string;
}

export function pinOf(v: number, lo: number, hi: number, live: number): Pin | null {
  if (!Number.isFinite(v) || (v >= lo && v <= hi) || !(live > 0)) return null;
  const pct = (Math.abs(v - live) / live) * 100;
  return { edge: v > hi ? "top" : "bottom", pct, text: `${pct.toFixed(2)}% ${v < live ? "↓" : "↑"}` };
}

/** A right-hand tag block: its row's wanted centre, the true place of its line (which may be off the plot), its height. */
export interface TagBlock {
  key: string;
  /** The centre of the tag's own row, wanted (clamped to the plot already). */
  y: number;
  /** Where the line itself is (off the plot for a pinned line): orders the blocks as the prices are ordered. */
  order: number;
  /** Height from the tag row's top: 16 for a tag, 31 with the distance row under it. */
  h: number;
}

/**
 * Places the tag blocks on the right so none overlaps another, each inside [top, bottom]. Blocks keep the
 * order of their lines' prices (a pinned LIQ beyond a pinned K stays nearer the edge), 2px apart.
 */
export function layoutTags(blocks: readonly TagBlock[], top: number, bottom: number, gap = 2): Record<string, number> {
  const s = [...blocks].sort((a, b) => a.order - b.order);
  const y = s.map((b) => Math.min(bottom - b.h + 8, Math.max(top + 8, b.y)));
  for (let i = 1; i < s.length; i++) y[i] = Math.max(y[i], y[i - 1] + s[i - 1].h + gap);
  for (let i = s.length - 1; i >= 0; i--) {
    const limit = i === s.length - 1 ? bottom - s[i].h + 8 : y[i + 1] - s[i].h - gap;
    y[i] = Math.min(y[i], limit);
  }
  for (let i = 0; i < s.length; i++) y[i] = Math.max(y[i], i === 0 ? top + 8 : y[i - 1] + s[i - 1].h + gap);
  return Object.fromEntries(s.map((b, i) => [b.key, y[i]]));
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

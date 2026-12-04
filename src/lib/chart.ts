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

/**
 * Horizontal place of the wick candle. Fresh, it sits a little to the right of the live price so the
 * two do not overlap; as the touch falls behind "now" that offset is given back, and the candle
 * settles on the time of the touch and stays there.
 */
export function candleX(touchX: number, liveX: number, offset: number): number {
  const behind = Math.max(0, liveX - touchX);
  return touchX + Math.max(0, offset - behind);
}

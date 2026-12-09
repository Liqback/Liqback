/**
 * Stuck Phoenix mark: the mark stops moving, or sits far from the other prices, while the market moves.
 * Pure: the keeper (keeper/stuck.ts) feeds it one reading per price sample and keeps its state.
 *
 * Phoenix's own 1-minute candles (Nov 18 2025 – Dec 7 2026, fetched once and cached; FLOOR_FIX Dec 9)
 * show the mark freezing while Binance spot moved:
 *   - Mar 3 2026 22:22–23:19 UTC, all three assets: 57 minutes unchanged while spot moved 0.8–1.8%, then a jump;
 *   - Mar 23 2026 11:05–11:07 UTC: two minutes unchanged through a 3% move (mark 2.9–4.9% from spot);
 *   - May 8 2026 17:30, Jun 5 2026 14:00 (BTC), Dec 23 2025 16:38 (SOL): 2–4 minutes through 0.25–0.5% moves;
 *   - Aug 12 2026 03:48–04:16 and Aug 16 08:56 (BTC): 23–28 minutes unchanged in a calm market.
 * Trading stops too in those minutes (no trades on Phoenix), so the candles alone cannot tell a frozen venue
 * from a quiet one; a second price can.
 *
 * Two rules, either one sets the mark stuck (thresholds measured on that year, Phoenix mark against Binance
 * spot as a stand-in for the oracle and Pyth):
 *   flat: the mark has not changed for STUCK_FLAT_SECS while the oracle or Pyth moved more than
 *         STUCK_FLAT_MOVE from where it was when the mark last changed. A whole minute of unchanged mark
 *         happens ~1,400–1,600 times a year per asset, but with spot moving over 0.25% only in the
 *         freezes above (SOL 4, BTC 4, ETH 3 in the year; none otherwise).
 *   gap:  the mark is more than STUCK_GAP from the nearer of the oracle and Pyth for STUCK_GAP_SECS. Over
 *         1% at two consecutive minute closes: SOL 4 times in the year (Feb 5, Mar 3, Mar 23, May 8),
 *         BTC and ETH once (Mar 23). The closing basis is ±16 bps at p99.9.
 * A mark spike that reaches K is a touch within 2 s (rule (a), src/lib/engine/barrier.ts), long before
 * either rule can call the mark stuck: these rules hold a mark that stays wrong, not a short spike.
 *
 * Fresh again: STUCK_RECOVER_READINGS readings in a row (about a minute at the keeper's 2 s tick) with the
 * mark within STUCK_RECOVER_GAP of the nearer reference and changed within the last STUCK_FLAT_SECS.
 */
import type { MarkStuck, MarkStuckRule, MarkStuckRef } from "../types";

/** Rule flat: unchanged this long (s)... */
export const STUCK_FLAT_SECS = 60;
/** ...while a reference price moved more than this (fraction, 0.25%). */
export const STUCK_FLAT_MOVE = 0.0025;
/** Rule gap: the mark this far from the nearer reference (fraction, 1%)... */
export const STUCK_GAP = 0.01;
/** ...for this long (s). */
export const STUCK_GAP_SECS = 120;
/** Fresh again: within this of the nearer reference (fraction, 0.25%)... */
export const STUCK_RECOVER_GAP = 0.0025;
/** ...for this many readings in a row. */
export const STUCK_RECOVER_READINGS = 30;
/** Readings further apart than this are not consecutive (the keeper slept): the clocks start again. */
export const STUCK_READING_GAP_MS = 90_000;
/** The resolver holds a NO when Phoenix's candles show the mark frozen this many minutes or more inside the window. */
export const STUCK_CANDLE_FREEZE_MINS = 10;

/** One price sample as the detector reads it. `pyth` only when it counts (fresh, tight): see `pythUsable`. */
export interface StuckReading {
  /** Unix ms. */
  t: number;
  mark: number;
  oracle?: number | null;
  pyth?: number | null;
}

export interface StuckTracker {
  lastT: number | null;
  /** The mark's value, and when it first read it (ms). */
  mark: number | null;
  markSince: number | null;
  /** The reference prices at `markSince`. */
  refsAtMark: Partial<Record<MarkStuckRef, number>>;
  /** Since when (ms) the mark has been over STUCK_GAP from the nearer reference; null when it is not. */
  gapSince: number | null;
  stuck: MarkStuck | null;
  /** In-step readings in a row while stuck. */
  inStep: number;
}

export const freshTracker = (): StuckTracker => ({ lastT: null, mark: null, markSince: null, refsAtMark: {}, gapSince: null, stuck: null, inStep: 0 });

/** A tracker that starts stuck (a keeper restarting with a stuck spell open in its store). */
export const stuckTracker = (stuck: MarkStuck): StuckTracker => ({ ...freshTracker(), stuck: { ...stuck, inStep: 0 } });

const pos = (x: number | null | undefined): x is number => x != null && Number.isFinite(x) && x > 0;
const absLog = (a: number, b: number) => Math.abs(Math.log(a / b));
const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

function refsOf(r: StuckReading): Partial<Record<MarkStuckRef, number>> {
  const out: Partial<Record<MarkStuckRef, number>> = {};
  if (pos(r.oracle)) out.oracle = r.oracle;
  if (pos(r.pyth)) out.pyth = r.pyth;
  return out;
}

/** The nearer reference to the mark: its name, price and |ln(mark/ref)|. Null with none. */
function nearest(mark: number, refs: Partial<Record<MarkStuckRef, number>>): { ref: MarkStuckRef; price: number; gap: number } | null {
  let best: { ref: MarkStuckRef; price: number; gap: number } | null = null;
  for (const [ref, price] of Object.entries(refs) as [MarkStuckRef, number][]) {
    const gap = absLog(mark, price);
    if (!best || gap < best.gap) best = { ref, price, gap };
  }
  return best;
}

/** The largest move of any reference since the mark last changed (fraction), over references read both times. */
function refMove(now: Partial<Record<MarkStuckRef, number>>, then: Partial<Record<MarkStuckRef, number>>): number {
  let m = 0;
  for (const k of Object.keys(now) as MarkStuckRef[]) if (pos(then[k])) m = Math.max(m, absLog(now[k]!, then[k]!));
  return m;
}

export type StuckEvent = { kind: "stuck"; stuck: MarkStuck } | { kind: "fresh"; stuck: MarkStuck; at: number } | null;

/**
 * Fold one reading in. Returns the new tracker and what changed: the mark became stuck, or fresh again.
 * A reading no newer than the last is ignored. With no reference price nothing is judged.
 */
export function stepStuckMark(prev: StuckTracker, r: StuckReading): { tracker: StuckTracker; event: StuckEvent } {
  if (!pos(r.mark) || !Number.isFinite(r.t) || (prev.lastT != null && r.t <= prev.lastT)) return { tracker: prev, event: null };
  const refs = refsOf(r);
  const s: StuckTracker = { ...prev, refsAtMark: { ...prev.refsAtMark }, stuck: prev.stuck ? { ...prev.stuck } : null };
  const resumed = prev.lastT == null || r.t - prev.lastT > STUCK_READING_GAP_MS;
  s.lastT = r.t;
  if (resumed || s.mark !== r.mark) {
    // The mark moved (or the readings start again): its clock restarts here, against today's references.
    s.mark = r.mark;
    s.markSince = r.t;
    s.refsAtMark = refs;
  } else {
    // A reference that was missing when the mark last changed starts counting from its first reading.
    for (const k of Object.keys(refs) as MarkStuckRef[]) if (!pos(s.refsAtMark[k])) s.refsAtMark[k] = refs[k];
  }
  if (resumed) {
    s.gapSince = null;
    s.inStep = 0;
  }
  const near = nearest(r.mark, refs);
  if (!near) return { tracker: s, event: null };
  s.gapSince = near.gap > STUCK_GAP ? (s.gapSince ?? r.t) : null;
  const flatFor = r.t - s.markSince!;

  if (s.stuck) {
    s.stuck.mark = r.mark;
    s.stuck.ref = near.ref;
    s.stuck.refPrice = near.price;
    s.stuck.gapPct = round4(near.gap * 100);
    s.stuck.maxGapPct = Math.max(s.stuck.maxGapPct, s.stuck.gapPct);
    s.stuck.unchangedSecs = Math.round(flatFor / 1000);
    const inStep = near.gap <= STUCK_RECOVER_GAP && flatFor < STUCK_FLAT_SECS * 1000;
    s.inStep = inStep ? s.inStep + 1 : 0;
    s.stuck.inStep = s.inStep;
    if (s.inStep >= STUCK_RECOVER_READINGS) {
      const ended = s.stuck;
      s.stuck = null;
      s.inStep = 0;
      return { tracker: s, event: { kind: "fresh", stuck: ended, at: r.t } };
    }
    return { tracker: s, event: null };
  }

  let rule: MarkStuckRule | null = null;
  let since = r.t;
  if (flatFor >= STUCK_FLAT_SECS * 1000 && refMove(refs, s.refsAtMark) > STUCK_FLAT_MOVE) {
    rule = "flat";
    since = s.markSince!;
  } else if (s.gapSince != null && r.t - s.gapSince >= STUCK_GAP_SECS * 1000) {
    rule = "gap";
    since = s.gapSince;
  }
  if (!rule) return { tracker: s, event: null };
  const gapPct = round4(near.gap * 100);
  s.stuck = {
    rule,
    since: Math.floor(since / 1000),
    detectedAt: Math.floor(r.t / 1000),
    mark: r.mark,
    ref: near.ref,
    refPrice: near.price,
    gapPct,
    maxGapPct: gapPct,
    unchangedSecs: Math.round(flatFor / 1000),
    inStep: 0,
    inStepNeeded: STUCK_RECOVER_READINGS,
  };
  s.inStep = 0;
  return { tracker: s, event: { kind: "stuck", stuck: s.stuck } };
}

/** The name of a reference price, as the pages say it. */
export const refWords = (ref: MarkStuckRef): string => (ref === "pyth" ? "Pyth" : "Phoenix's oracle");

/** The short state name (/health, /safety's chip): the cause in plain words. */
export const MARK_STUCK_SHORT = "Phoenix price isn't updating";

/** One sentence: why this asset's cover is paused, from the stuck spell. */
export function markStuckWords(symbol: string, s: MarkStuck): string {
  const what =
    s.rule === "flat"
      ? `the ${symbol} mark has not moved for ${s.unchangedSecs} s while ${refWords(s.ref)} moved`
      : `the ${symbol} mark is ${s.gapPct.toFixed(2)}% from ${refWords(s.ref)}`;
  return `${MARK_STUCK_SHORT}: ${what}. New cover resumes once the mark moves with the other prices again.`;
}

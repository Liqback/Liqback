/**
 * What Phoenix's 1-minute MARK candles prove about a pool's window [createdAt, endTs). Pure: no I/O.
 *
 * The resolver may resolve NO only on complete evidence (REAL_MONEY_TEST_PLAN.md §1.3, invariant I3):
 * every minute that overlaps the window has a final candle, and none of them reaches K. A YES needs a
 * price INSIDE the window, so a move before the pool existed or after it expired can never pay out.
 *
 * Minute by minute:
 *   - a whole minute inside the window: its low (DN) or high (UP) through K is a touch.
 *   - the partial FIRST minute (it started before createdAt): its range may hold prices from before the
 *     pool existed. Only its close counts as a touch: the mark held that value until the minute ended,
 *     which is inside the window. A range through K with a close that is not is "ambiguous".
 *   - the partial LAST minute (it runs past endTs): its range may hold prices from after expiry. It can
 *     clear a NO (its whole range stays on the safe side of K) but never prove a YES; through K is
 *     "ambiguous".
 * "Ambiguous" is never a NO and never a YES: the resolver holds the pool and alerts. The keeper's own
 * evidence from inside the window (its touch receipt, a chain memo) settles most of these before candles
 * are read at all; see resolver.ts.
 */
import { updateExtremes } from "../src/lib/engine/barrier";
import type { Dir, TouchProof } from "../src/lib/types";

/** The candle fields this module reads. `markOpen`/`markClose` may be missing from a back-fill's candles. */
export interface MarkCandle {
  time: number; // ms, start of the minute
  markLow: number;
  markHigh: number;
  markOpen?: number;
  markClose?: number;
}

/** The candle range a NO was decided on (stored with the pool: invariant I9). */
export interface CoverageProof {
  /** Start of the first minute read (unix seconds). */
  from: number;
  /** End of the last minute read. */
  to: number;
  minutes: number;
  /** Lowest mark low and highest mark high across those minutes. */
  low: number;
  high: number;
  /** When the check ran (unix seconds). */
  checkedAt: number;
}

export type WindowVerdict =
  | { kind: "touch"; proof: TouchProof; minute: number }
  | { kind: "clear"; coverage: CoverageProof }
  | { kind: "incomplete"; missing: number[] }
  | { kind: "ambiguous"; minute: number; edge: "first" | "last" };

interface PoolWindow {
  dir: Dir;
  strike: number;
  createdAt: number;
  endTs: number;
  minPx: number | null;
  maxPx: number | null;
}

/** Start (unix seconds) of every minute that overlaps [createdAt, endTs). */
export function windowMinutes(createdAt: number, endTs: number): number[] {
  const out: number[] = [];
  for (let s = Math.floor(createdAt / 60) * 60; s < endTs; s += 60) out.push(s);
  return out;
}

const through = (dir: Dir, strike: number, px: number) => (dir === "DN" ? px <= strike : px >= strike);
const usable = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

function proofAt(m: PoolWindow, price: number, ts: number): TouchProof {
  const ext = updateExtremes(m, price, price);
  return { price, source: "phoenix-mark", ts, mark: price, oracle: price, min: ext.minPx, max: ext.maxPx, simulated: false };
}

/**
 * Judge the window from candles read at `nowSecs`. A candle counts only once its minute has ended
 * (start + 60 <= nowSecs): the minute in progress can still move.
 */
export function judgeWindow(m: PoolWindow, candles: MarkCandle[], nowSecs: number): WindowVerdict {
  const byMinute = new Map<number, MarkCandle>();
  for (const c of candles) {
    const start = Math.floor(Number(c.time) / 1000);
    if (start + 60 > nowSecs) continue; // not final yet
    if (!usable(c.markLow) || !usable(c.markHigh)) continue;
    byMinute.set(start, c);
  }

  const missing: number[] = [];
  let ambiguous: WindowVerdict | null = null;
  let low = Infinity;
  let high = -Infinity;
  const minutes = windowMinutes(m.createdAt, m.endTs);
  for (const s of minutes) {
    const c = byMinute.get(s);
    if (!c) {
      missing.push(s);
      continue;
    }
    low = Math.min(low, c.markLow);
    high = Math.max(high, c.markHigh);
    const extreme = m.dir === "DN" ? c.markLow : c.markHigh;
    const startsBefore = s < m.createdAt;
    const endsAfter = s + 60 > m.endTs;
    if (!startsBefore && !endsAfter) {
      if (through(m.dir, m.strike, extreme)) return { kind: "touch", proof: proofAt(m, extreme, s + 60), minute: s };
      continue;
    }
    if (startsBefore && !endsAfter && usable(c.markClose) && through(m.dir, m.strike, c.markClose)) {
      return { kind: "touch", proof: proofAt(m, c.markClose, s + 60), minute: s };
    }
    if (through(m.dir, m.strike, extreme) && !ambiguous) ambiguous = { kind: "ambiguous", minute: s, edge: startsBefore ? "first" : "last" };
  }
  if (missing.length > 0) return { kind: "incomplete", missing };
  if (ambiguous) return ambiguous;
  return {
    kind: "clear",
    coverage: { from: minutes[0], to: minutes[minutes.length - 1] + 60, minutes: minutes.length, low, high, checkedAt: nowSecs },
  };
}

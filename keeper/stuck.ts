/**
 * Stuck Phoenix mark, in the keeper (rules and thresholds: src/lib/risk/stuck-mark.ts).
 *
 * Every fresh price the keeper reads (./pull `observePrices`, `notePrice`) is one reading. While an asset's
 * mark is stuck:
 *   - the asset is in the CRISIS regime with a stuck-mark reason (./pull `regimeFor`), as for a stale price:
 *     no new pool and no sale on it, the buy page says "Phoenix price isn't updating", and /health and
 *     /safety name the state;
 *   - the mark is not one of the prices a touch reads (./watcher `applySample`): rule (a), the mark alone,
 *     cannot fire, and rule (b) pairs only the oracle and Pyth, so the two of them agreeing through K
 *     within 0.3% still makes a touch (with Pyth off, nothing live can: the oracle alone is never enough);
 *   - the halt zone measures from the oracle alone (./pull `guardOpenPools`);
 *   - each spell is kept in the store (`stuckMarks`), so a pool whose window overlaps one is never resolved
 *     NO without review (./resolver), and a restart in the middle of a spell starts stuck.
 * The resolver also holds a NO when Phoenix's candles show the mark frozen for CANDLE_FREEZE_MINS or more in
 * the window: that covers a freeze while no keeper was reading.
 */
import { pythUsable } from "../src/lib/engine/barrier";
import type { ServerTick } from "../src/lib/adapters/price";
import { freshTracker, stepStuckMark, STUCK_CANDLE_FREEZE_MINS, stuckTracker, STUCK_RECOVER_READINGS, type StuckTracker } from "../src/lib/risk/stuck-mark";
import type { MarkStuck, Sym } from "../src/lib/types";
import type { MarkCandle } from "./coverage";
import { loadStore, markDirty, type StuckMarkRecord } from "./store";

/** Spells kept in the store this long after they end (s): longer than any pool's window plus its resolution. */
export const STUCK_KEEP_SECS = 30 * 24 * 3600;
/**
 * The resolver's candle rule: this many consecutive 1-minute mark candles with no move at all (open = high =
 * low = close = the minute before's close) inside a pool's window hold its NO for review. In the cached year
 * a frozen run this long happened 3–4 times per asset (Mar 3, Aug 8, Aug 12, Aug 16 2026; Nov 18 2025 before
 * Phoenix opened); shorter runs are common in quiet minutes (1–9 minutes: ~1,500–1,650 a year per asset) and
 * are left to the live rules.
 */
export const CANDLE_FREEZE_MINS = STUCK_CANDLE_FREEZE_MINS;

const g = globalThis as unknown as { __airbagStuck?: Partial<Record<Sym, StuckTracker>> };
const trackers = (g.__airbagStuck ??= {});

const openRecord = (symbol: Sym): StuckMarkRecord | undefined =>
  loadStore().stuckMarks?.find((r) => r.symbol === symbol && r.endedAt == null);

/** The asset's tracker; a spell left open in the store (a restart mid-spell) starts it stuck. */
function trackerFor(symbol: Sym): StuckTracker {
  const have = trackers[symbol];
  if (have) return have;
  const open = openRecord(symbol);
  const t = open
    ? stuckTracker({
        rule: open.rule,
        since: open.since,
        detectedAt: open.detectedAt,
        mark: 0,
        ref: "oracle",
        refPrice: 0,
        gapPct: open.maxGapPct,
        maxGapPct: open.maxGapPct,
        unchangedSecs: 0,
        inStep: 0,
        inStepNeeded: STUCK_RECOVER_READINGS,
      })
    : freshTracker();
  trackers[symbol] = t;
  return t;
}

function prune(list: StuckMarkRecord[], nowSecs: number): void {
  const keep = list.filter((r) => r.endedAt == null || nowSecs - r.endedAt <= STUCK_KEEP_SECS);
  if (keep.length !== list.length) {
    list.splice(0, list.length, ...keep);
    markDirty();
  }
}

/** Fold one fresh price into the asset's stuck-mark tracker; records a spell's start and end in the store. */
export function noteStuckReading(tick: Pick<ServerTick, "symbol" | "ts" | "mark" | "oracle" | "pyth" | "pythConf" | "pythMs">, nowMs: number = Date.now()): MarkStuck | null {
  const sym = tick.symbol;
  const pyth = pythUsable(tick, nowMs) ? tick.pyth : null;
  const { tracker, event } = stepStuckMark(trackerFor(sym), { t: tick.ts, mark: tick.mark, oracle: tick.oracle, pyth });
  trackers[sym] = tracker;
  const d = loadStore();
  const list = (d.stuckMarks ??= []);
  if (event?.kind === "stuck") {
    const s = event.stuck;
    list.push({ symbol: sym, rule: s.rule, since: s.since, detectedAt: s.detectedAt, endedAt: null, maxGapPct: s.maxGapPct });
    markDirty();
    const what = s.rule === "flat" ? `unchanged at ${s.mark} for ${s.unchangedSecs} s while the ${s.ref} moved` : `${s.gapPct}% from the ${s.ref} (${s.refPrice})`;
    console.error(`[keeper] ALERT MARK STUCK ${sym}: Phoenix's mark is ${what}. No new ${sym} cover; the mark does not count for touches; pools overlapping are held from a NO.`);
  } else if (event?.kind === "fresh") {
    const open = list.find((r) => r.symbol === sym && r.endedAt == null);
    const at = Math.floor(event.at / 1000);
    if (open) {
      open.endedAt = at;
      open.maxGapPct = Math.max(open.maxGapPct, event.stuck.maxGapPct);
      markDirty();
    }
    console.log(`[keeper] mark fresh again on ${sym}: ${STUCK_RECOVER_READINGS} readings in step with the other prices (stuck since ${new Date(event.stuck.since * 1000).toISOString()}, widest gap ${event.stuck.maxGapPct}%)`);
  } else if (tracker.stuck) {
    const open = list.find((r) => r.symbol === sym && r.endedAt == null);
    if (open && tracker.stuck.maxGapPct > open.maxGapPct) {
      open.maxGapPct = tracker.stuck.maxGapPct;
      markDirty();
    }
  }
  prune(list, Math.floor(nowMs / 1000));
  return tracker.stuck;
}

/** The asset's stuck spell now, or null when its mark is trusted. */
export const markStuckNow = (symbol: Sym): MarkStuck | null => trackerFor(symbol).stuck;

/** Every asset's stuck spell now (null where the mark is trusted). */
export function marksStuckNow(symbols: readonly Sym[]): Partial<Record<Sym, MarkStuck | null>> {
  const out: Partial<Record<Sym, MarkStuck | null>> = {};
  for (const s of symbols) out[s] = markStuckNow(s);
  return out;
}

/** Spells on `symbol` that overlap [fromSecs, toSecs): an open one runs to now. */
export function stuckSpellsOverlapping(symbol: Sym, fromSecs: number, toSecs: number, nowSecs: number): StuckMarkRecord[] {
  return (loadStore().stuckMarks ?? []).filter((r) => r.symbol === symbol && r.since < toSecs && (r.endedAt ?? nowSecs) > fromSecs);
}

/**
 * The longest run of frozen 1-minute mark candles (open = high = low = close = the previous minute's close)
 * that overlaps [fromSecs, toSecs), as its first minute (unix seconds) and length; null below CANDLE_FREEZE_MINS.
 * Candles without an open or a close (some back-fill reads) end a run.
 */
export function frozenMarkRun(candles: MarkCandle[], fromSecs: number, toSecs: number): { start: number; minutes: number } | null {
  const by = [...candles].sort((a, b) => a.time - b.time);
  let best: { start: number; minutes: number } | null = null;
  let run: { start: number; minutes: number } | null = null;
  for (let i = 0; i < by.length; i++) {
    const c = by[i];
    const prev = by[i - 1];
    const frozen =
      prev != null &&
      c.time - prev.time === 60_000 &&
      c.markOpen != null &&
      prev.markClose != null &&
      c.markOpen === c.markHigh &&
      c.markHigh === c.markLow &&
      c.markLow === c.markClose &&
      c.markClose === prev.markClose;
    if (!frozen) {
      run = null;
      continue;
    }
    const sec = Math.floor(c.time / 1000);
    run = run ? { start: run.start, minutes: run.minutes + 1 } : { start: sec, minutes: 1 };
    const end = run.start + run.minutes * 60;
    if (run.start < toSecs && end > fromSecs && (!best || run.minutes > best.minutes)) best = { ...run };
  }
  return best && best.minutes >= CANDLE_FREEZE_MINS ? best : null;
}

/** Tests: forget every tracker (the store's spells are kept). */
export function resetStuckTrackers(): void {
  for (const k of Object.keys(trackers) as Sym[]) delete trackers[k];
}

/**
 * RISK_MODES_V2 on the keeper (PAUSE_REDUCTION_SPEC §4, design P3e): each asset's risk mode, kept as the
 * keeper ticks. The rules themselves are pure and live in ./halt (`nextModeMark`, `modeFor`); this module
 * holds their state.
 *
 *   - The mode mark is on disk (store `modes`), like today's crisis marks, so a restart does not cut a
 *     calm spell short.
 *   - The crash guard's 24 hours of 1-minute highs and lows (./halt `DayRing`) are in memory, not in the
 *     price log. At boot, and while a ring covers less than DAY_MIN_COVERAGE minutes, they are read from
 *     Phoenix's 1-minute mark candles, at most once every BACKFILL_RETRY_SECS per asset and never on the
 *     tick's own path. Until a ring is full the guard is on, so the strict rules apply (fail closed).
 *
 * The price log stays with keeper/pull.ts, which passes it in. With the flag off nothing here runs: no
 * candle reads, no mark, no published mode.
 */
import { fetchCandleWindow, type PhoenixCandle } from "../src/lib/adapters/phoenix";
import { DEFAULT_VOL } from "../src/lib/engine/barrier";
import { RISK_MODES } from "../src/lib/risk/config";
import { SYMBOLS, type AssetMode, type ModeShare, type RiskMode, type RiskModeSummary, type Sym } from "../src/lib/types";
import { keeperEnv } from "./env";
import {
  DAY_MIN_COVERAGE,
  dayRange,
  modeFor,
  modeInputs,
  newDayRing,
  nextModeMark,
  noteDayBar,
  noteDayPrice,
  realizedSigma,
  riskModesOn,
  type DayRing,
  type ModeMark,
  type PriceSample,
} from "./halt";
import { redactError } from "./public";
import { loadStore, markDirty } from "./store";

/** How long a short ring waits before its candle backfill is tried again. */
export const BACKFILL_RETRY_SECS = 300;

/** Phoenix's 1-minute candles over [startSec, endSec]; tests pass their own. */
export type CandleSource = (symbol: Sym, startSec: number, endSec: number) => Promise<Pick<PhoenixCandle, "time" | "markHigh" | "markLow">[]>;

const phoenixCandles: CandleSource = (symbol, startSec, endSec) => fetchCandleWindow(keeperEnv().phoenixUrl, symbol, startSec, endSec);

interface Backfill {
  triedAt: number;
  inflight: Promise<number> | null;
}

const g = globalThis as unknown as {
  __airbagDayRings?: Partial<Record<Sym, DayRing>>;
  __airbagDayBackfill?: Partial<Record<Sym, Backfill>>;
};
const rings = (g.__airbagDayRings ??= {});
const backfills = (g.__airbagDayBackfill ??= {});

/** One asset's ring of 1-minute highs and lows (created empty). */
export const dayRingFor = (symbol: Sym): DayRing => (rings[symbol] ??= newDayRing());

/** Tests: forget every ring and backfill. */
export function resetModeRings(): void {
  for (const s of SYMBOLS) {
    delete rings[s];
    delete backfills[s];
  }
}

/** Every price the keeper logs goes into its asset's day ring too. */
export function noteModePrice(symbol: Sym, s: PriceSample): void {
  if (riskModesOn()) noteDayPrice(dayRingFor(symbol), s);
}

/**
 * Fill one asset's ring from Phoenix's 1-minute mark candles over the last 24 hours. Returns the minutes
 * the ring covers afterwards. Throws when Phoenix does not answer.
 */
export async function backfillDayRing(symbol: Sym, nowMs: number, candles: CandleSource = phoenixCandles): Promise<number> {
  const end = Math.floor(nowMs / 1000);
  const rows = await candles(symbol, end - RISK_MODES.CRASH_GUARD_WINDOW_SECS, end);
  const ring = dayRingFor(symbol);
  for (const c of rows) {
    const hi = Number(c?.markHigh);
    const lo = Number(c?.markLow);
    if (hi >= lo) noteDayBar(ring, Number(c?.time), hi, lo);
  }
  return dayRange(ring, nowMs).minutes;
}

/**
 * Start a candle backfill for every asset whose ring is short, in the background (the tick never waits
 * for it), at most once every BACKFILL_RETRY_SECS per asset. Returns the backfills started.
 */
export function backfillShortRings(nowMs: number, candles: CandleSource = phoenixCandles): Promise<number>[] {
  if (!riskModesOn()) return [];
  const now = Math.floor(nowMs / 1000);
  const started: Promise<number>[] = [];
  for (const s of SYMBOLS) {
    const b = backfills[s];
    if (b?.inflight || (b && now - b.triedAt < BACKFILL_RETRY_SECS)) continue;
    if (dayRange(dayRingFor(s), nowMs).minutes >= DAY_MIN_COVERAGE) continue;
    const entry: Backfill = { triedAt: now, inflight: null };
    const job = backfillDayRing(s, nowMs, candles)
      .then((minutes) => {
        if (minutes < DAY_MIN_COVERAGE) {
          console.warn(`[keeper] modes: ${s} has ${minutes} of the last 1440 minutes after the candle backfill; the crash guard stays on`);
        } else console.log(`[keeper] modes: ${s} 24-hour range backfilled (${minutes} minutes)`);
        return minutes;
      })
      .catch((e: unknown) => {
        console.warn(`[keeper] modes: ${s} candle backfill failed (${redactError(e instanceof Error ? e.message : String(e))}); the crash guard stays on`);
        return dayRange(dayRingFor(s), nowMs).minutes;
      })
      .finally(() => {
        entry.inflight = null;
      });
    entry.inflight = job;
    backfills[s] = entry;
    started.push(job);
  }
  return started;
}

/**
 * Fold this tick into an asset's mode mark (keeper/pull.ts `observePrices`, once the tick's price is
 * logged). The store is marked for writing only when the mode, a trigger time or the crash guard
 * changes. Null with the flag off.
 */
export function updateMode(symbol: Sym, log: PriceSample[], nowMs: number): ModeMark | null {
  if (!riskModesOn()) return null;
  const d = loadStore();
  const prev = d.modes?.[symbol] ?? null;
  const next = nextModeMark(prev, modeInputs(log, dayRingFor(symbol), nowMs, DEFAULT_VOL[symbol]), nowMs);
  (d.modes ??= {})[symbol] = next;
  if (!prev || prev.mode !== next.mode || prev.hardAt !== next.hardAt || prev.surgeAt !== next.surgeAt || prev.guard !== next.guard) {
    markDirty();
  }
  if (prev?.mode !== next.mode) {
    const view = modeFor(symbol, { mark: next, nowSecs: Math.floor(nowMs / 1000), feedAgeSecs: 0 });
    const words = view?.reason ? `: ${view.reason}` : "";
    if (next.mode === "HARD") console.error(`[keeper] MODE ${symbol} HARD${words} Pulling every live ${symbol} pool.`);
    else console.log(`[keeper] mode ${symbol} ${prev?.mode ?? "(none)"} -> ${next.mode}${words}`);
  }
  return next;
}

// ---- minutes per mode: /safety's "Risk modes" row (PAUSE_REDUCTION_SPEC §4.5 item 5) --------------

/** One CST day's minutes per mode per asset (store `modeDays`). */
export interface ModeDay {
  /** YYYY-MM-DD in America/Chicago. */
  day: string;
  minutes: Partial<Record<Sym, Record<RiskMode, number>>>;
}

/** Days kept: today and the 30 before it. */
export const MODE_DAYS_KEPT = 31;

const cstDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });
/** The CST calendar day of `nowMs`, YYYY-MM-DD. */
export const cstDay = (nowMs: number): string => cstDayFmt.format(new Date(nowMs));

const counted = ((g as { __airbagModeMinute?: Partial<Record<Sym, number>> }).__airbagModeMinute ??= {});

/**
 * Count this minute once per asset in the mode `modeOf` gives it (keeper/pull.ts `observePrices`, each
 * tick). An asset with no mode (no price since the keeper started) is not counted: the share is of the
 * minutes the keeper measured. Returns true when anything was counted.
 */
export function countModeMinutes(nowMs: number, modeOf: (symbol: Sym) => RiskMode | null): boolean {
  if (!riskModesOn()) return false;
  const minute = Math.floor(nowMs / 60_000);
  const day = cstDay(nowMs);
  const d = loadStore();
  let changed = false;
  for (const s of SYMBOLS) {
    if (counted[s] === minute) continue;
    const mode = modeOf(s);
    if (!mode) continue;
    counted[s] = minute;
    const days = (d.modeDays ??= []);
    let rec = days[days.length - 1];
    if (!rec || rec.day !== day) {
      rec = { day, minutes: {} };
      days.push(rec);
      if (days.length > MODE_DAYS_KEPT) days.splice(0, days.length - MODE_DAYS_KEPT);
    }
    (rec.minutes[s] ??= { NORMAL: 0, ELEVATED: 0, SURGE: 0, HARD: 0 })[mode]++;
    changed = true;
  }
  if (changed) markDirty();
  return changed;
}

const pct2 = (x: number, n: number) => (n > 0 ? Math.round((10_000 * x) / n) / 100 : 0);

/** The share of `counts`' minutes in each mode, %. */
export function modeShare(counts: Record<RiskMode, number>): ModeShare {
  const n = counts.NORMAL + counts.ELEVATED + counts.SURGE + counts.HARD;
  return { minutes: n, hardPct: pct2(counts.HARD, n), surgePct: pct2(counts.SURGE, n), elevatedPct: pct2(counts.ELEVATED, n), normalPct: pct2(counts.NORMAL, n) };
}

/**
 * Today's share per mode per asset, and over the kept days up to 30 before today (with how many days
 * and from which one), against §4.3's 3% targets. Null with the flag off.
 */
export function modeSummary(days: readonly ModeDay[] | undefined, nowMs: number): RiskModeSummary | null {
  if (!riskModesOn()) return null;
  const today = cstDay(nowMs);
  const out: RiskModeSummary = { today: {}, last30: {}, targetHardPct: RISK_MODES.TARGET_HARD_PCT, targetSurgePct: RISK_MODES.TARGET_SURGE_PCT };
  const recent = (days ?? []).filter((x) => x.day <= today).slice(-(MODE_DAYS_KEPT - 1));
  for (const s of SYMBOLS) {
    const t = recent.find((x) => x.day === today)?.minutes[s];
    if (t) out.today[s] = modeShare(t);
    const withAsset = recent.filter((x) => x.minutes[s]);
    if (!withAsset.length) continue;
    const sum: Record<RiskMode, number> = { NORMAL: 0, ELEVATED: 0, SURGE: 0, HARD: 0 };
    for (const x of withAsset) for (const m of Object.keys(sum) as RiskMode[]) sum[m] += x.minutes[s]![m];
    out.last30[s] = { ...modeShare(sum), days: withAsset.length, since: withAsset[0].day };
  }
  return out;
}

/** σ over the asset's base now, or undefined when the log is too short to say (the mark's last ratio stands). */
function sigmaRatioNow(symbol: Sym, log: PriceSample[], nowMs: number): number | undefined {
  const realized = realizedSigma(log, nowMs);
  return realized != null ? realized / DEFAULT_VOL[symbol] : undefined;
}

/**
 * One asset's mode now, as `/state` publishes it and the keeper's gates read it: the mark, the age of
 * the newest logged price (stale is HARD) and σ now. Null with the flag off, and while the keeper has
 * had no price for the asset since it started, unless the mark on disk still holds a pause (HARD or
 * SURGE): a calm mode is never published from before a restart.
 */
export function modeNow(symbol: Sym, log: PriceSample[], nowMs: number): AssetMode | null {
  if (!riskModesOn()) return null;
  // A candle close from the start-up backfill (keeper/pull.ts `backfillPriceLog`) is not a price the keeper read.
  const newest = log[log.length - 1];
  const last = newest && !newest.candle ? newest : undefined;
  const view = modeFor(symbol, {
    mark: loadStore().modes?.[symbol] ?? null,
    nowSecs: Math.floor(nowMs / 1000),
    feedAgeSecs: last ? Math.max(0, Math.round((nowMs - last.t) / 1000)) : null,
    sigmaRatio: sigmaRatioNow(symbol, log, nowMs),
  });
  if (!last && view && view.mode !== "HARD" && view.mode !== "SURGE") return null;
  return view;
}

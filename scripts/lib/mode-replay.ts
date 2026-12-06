/**
 * PAUSE_REDUCTION_SPEC §5.2–5.3: an asset's risk mode, minute by minute, on a price path, through the
 * keeper's own code (keeper/halt.ts, src/lib/risk/regime.ts). The port of pause-study/modes.cjs onto
 * the keeper's functions, shared by tests/risk-modes.test.ts (synthetic paths and the committed
 * fixtures), scripts/pause-backtest.ts (12 months of Binance 1-minute history) and the LP replay
 * (scripts/lib/regime-replay.ts).
 *
 * Two rule sets, both the keeper's:
 *   "today"  RISK_MODES_V2 off: Block C's crisis marks (1.5% / 5 min, 4% / 60 min) and the volatility
 *            regime (2.0 × base, 20 calm minutes), exactly as keeper/pull.ts runs them. CRISIS reads as
 *            HARD, ELEVATED as ELEVATED.
 *   "v2"     RISK_MODES_V2 on: `nextModeMark` / `modeFor` (SURGE, fresh 60-minute ranges, the 24-hour
 *            crash guard).
 * A price older than RISK.STALE_CRISIS_SECS is HARD under both (a gap in the data longer than that).
 */
import {
  CRISIS_LONG_WINDOW_SECS,
  inCrisis,
  largestMove,
  modeFor,
  modeInputs,
  newDayRing,
  nextModeMark,
  noteDayBar,
  noteDayPrice,
  realizedSigma,
  recordSample,
  updateCrisis,
  type CrisisMark,
  type DayRing,
  type ModeMark,
  type PriceSample,
} from "../../keeper/halt";
import { DEFAULT_VOL } from "../../src/lib/engine/barrier";
import { nextVolMark, regimeOf, volLevel, type RegimeView, type VolMark } from "../../src/lib/risk/regime";
import { regimeOfMode } from "../../src/lib/risk/modes";
import type { AssetMode, RiskMode, Sym } from "../../src/lib/types";

export type RuleSet = "today" | "v2";

/** One 1-minute bar: open time in ms, open, high, low, close. */
export interface MinuteBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

/** What one step decided. */
export interface ModeStep {
  mode: RiskMode | null;
  /** v2 only: the full view (trigger, calmAt, crash guard). */
  view: AssetMode | null;
  /** The regime the existing gates read (CRISIS / ELEVATED / NORMAL), with its reason. */
  regime: RegimeView;
  /** 15-minute realized σ (annualised), null until measured. */
  realized: number | null;
}

/**
 * The keeper's per-asset state on a replay: the price log, the day ring, and (today's rules) the crisis
 * and volatility marks or (v2) the mode mark. `step` takes one price at a time, as a keeper tick does.
 */
export class ModeTracker {
  readonly log: PriceSample[] = [];
  readonly ring: DayRing = newDayRing();
  crisis: CrisisMark | null = null;
  vol: VolMark | null = null;
  mark: ModeMark | null = null;

  constructor(
    readonly symbol: Sym,
    readonly rules: RuleSet,
    /** Base σ; the keeper's DEFAULT_VOL[symbol] when not given. */
    readonly base: number = DEFAULT_VOL[symbol],
  ) {}

  /** Fill the crash guard's ring from earlier bars (the keeper's candle backfill). */
  prefill(bars: Iterable<Pick<MinuteBar, "t" | "h" | "l">>): void {
    for (const b of bars) noteDayBar(this.ring, b.t, b.h, b.l);
  }

  /** One tick at `nowMs` with price `px` (mark and oracle alike); `feedAgeSecs` 0 unless the data had a gap. */
  step(nowMs: number, px: number, feedAgeSecs = 0): ModeStep {
    const now = Math.floor(nowMs / 1000);
    const s: PriceSample = { t: nowMs, mark: px, oracle: px };
    recordSample(this.log, s);
    noteDayPrice(this.ring, s);
    const realized = realizedSigma(this.log, nowMs);
    if (this.rules === "v2") {
      this.mark = nextModeMark(this.mark, modeInputs(this.log, this.ring, nowMs, this.base), nowMs);
      const view = modeFor(this.symbol, { mark: this.mark, nowSecs: now, feedAgeSecs });
      const regime: RegimeView = {
        regime: regimeOfMode(view?.mode),
        reason: view?.reason ?? null,
        since: view?.since ?? null,
        feedAgeSecs,
        sigmaRatio: this.mark.sigmaRatio,
      };
      return { mode: view?.mode ?? null, view, regime, realized };
    }
    this.crisis = updateCrisis(this.crisis, largestMove(this.log, nowMs), now, largestMove(this.log, nowMs, CRISIS_LONG_WINDOW_SECS));
    this.vol = nextVolMark(this.vol, volLevel(realized, this.base), now);
    const c = inCrisis(this.crisis, now) ? this.crisis : null;
    const regime = regimeOf({
      symbol: this.symbol,
      crisis: c ? { movePct: c.movePct, feed: c.feed, windowMins: c.windowMins } : null,
      vol: this.vol,
      realized,
      base: this.base,
      feedAgeSecs,
    });
    const mode: RiskMode | null = regime.regime === "CRISIS" ? "HARD" : regime.regime;
    return { mode, view: null, regime, realized };
  }
}

/**
 * A 1-minute bar as the four prices a keeper would see inside it, 15 s apart: the open, then the low and
 * the high (the low first on an up bar, the high first on a down bar), then the close. Touches and
 * ranges see the wicks (scripts/regime-replay-real.ts does the same).
 */
export function barPrices(b: MinuteBar): [number, number, number, number] {
  const up = b.c >= b.o;
  return [b.o, up ? b.l : b.h, up ? b.h : b.l, b.c];
}

/** A gap longer than this between bars reads as a stale feed (pause-study/modes.cjs: more than 3 missing minutes). */
export const GAP_STALE_MS = 3 * 61_000;

export interface ModeSeries {
  /** The mode at each bar's close (null: not measured yet). */
  modes: (RiskMode | null)[];
  /** v2: the trigger behind SURGE/HARD at each bar's close. */
  triggers: (string | null)[];
  /** v2: the crash guard at each bar's close. */
  guard: boolean[];
}

/**
 * Replay `bars` through one rule set: four ticks a bar (`barPrices`), the mode read at each bar's close.
 * A gap of more than GAP_STALE_MS since the previous bar puts the bar in HARD ("stale"), as a feed
 * that stopped answering would.
 */
export function modeSeries(symbol: Sym, rules: RuleSet, bars: MinuteBar[], opts: { base?: number; prefill?: MinuteBar[] } = {}): ModeSeries {
  const tr = new ModeTracker(symbol, rules, opts.base);
  if (opts.prefill) tr.prefill(opts.prefill);
  const modes: (RiskMode | null)[] = [];
  const triggers: (string | null)[] = [];
  const guard: boolean[] = [];
  let prevT: number | null = null;
  for (const b of bars) {
    const gap = prevT != null && b.t - prevT > GAP_STALE_MS;
    prevT = b.t;
    const px = barPrices(b);
    let last: ModeStep | null = null;
    for (let k = 0; k < 4; k++) last = tr.step(b.t + k * 15_000, px[k]);
    if (gap) {
      modes.push("HARD");
      triggers.push("stale");
    } else {
      modes.push(last!.mode);
      triggers.push(last!.view?.trigger ?? (last!.mode === "HARD" ? (last!.regime.reason ?? "crisis") : null));
    }
    guard.push(last!.view?.crashGuard ?? false);
  }
  return { modes, triggers, guard };
}

/** Share of minutes (%) in each mode, the pause episodes, and the standing pools' closed share. */
export interface ModeStats {
  minutes: number;
  hardPct: number;
  surgePct: number;
  elevatedPct: number;
  normalPct: number;
  /** HARD spells, and how many a week. */
  episodes: number;
  perWeek: number;
  /** Median / p90 / longest HARD spell, minutes. */
  medianMin: number;
  p90Min: number;
  maxMin: number;
  /** Minutes the standing pools are closed: HARD, plus the hold after each HARD spell begins. */
  standingClosedPct: number;
}

/**
 * Pause statistics of a mode series (pause-study/modes.cjs `stats`). `standingHoldMin`: how long standing
 * pools stay shut after a HARD pull (120 today, RISK_MODES.STANDING_HARD_HOLD_SECS / 60 with v2).
 */
export function modeStats(modes: (RiskMode | null)[], standingHoldMin: number): ModeStats {
  const n = modes.length;
  const count = { HARD: 0, SURGE: 0, ELEVATED: 0, NORMAL: 0 };
  const spells: number[] = [];
  let start = -1;
  let lastPull = -Infinity;
  let standClosed = 0;
  for (let i = 0; i < n; i++) {
    const m = modes[i] ?? "NORMAL";
    count[m]++;
    const hard = m === "HARD";
    const wasHard = i > 0 && modes[i - 1] === "HARD";
    if (hard && !wasHard) {
      start = i;
      lastPull = i;
    }
    if (!hard && wasHard && start >= 0) {
      spells.push(i - start);
      start = -1;
    }
    if (hard || i - lastPull < standingHoldMin) standClosed++;
  }
  if (start >= 0) spells.push(n - start);
  spells.sort((a, b) => a - b);
  const q = (p: number) => (spells.length ? spells[Math.min(spells.length - 1, Math.floor(p * spells.length))] : 0);
  const pct = (x: number) => (n > 0 ? Math.round((10_000 * x) / n) / 100 : 0);
  return {
    minutes: n,
    hardPct: pct(count.HARD),
    surgePct: pct(count.SURGE),
    elevatedPct: pct(count.ELEVATED),
    normalPct: pct(count.NORMAL),
    episodes: spells.length,
    perWeek: n > 0 ? Math.round((spells.length / (n / 10_080)) * 100) / 100 : 0,
    medianMin: q(0.5),
    p90Min: q(0.9),
    maxMin: spells.length ? spells[spells.length - 1] : 0,
    standingClosedPct: pct(standClosed),
  };
}

/**
 * FINAL_SWEEP §6 c / PAUSE spec §5.2: the share of the minutes in the window's top 1% of absolute
 * 60-minute moves (|close / close 60 minutes earlier − 1|) that the series has in SURGE or HARD.
 */
export function topMoveCoverage(bars: MinuteBar[], modes: (RiskMode | null)[], from = 0): { minutes: number; covered: number; pct: number } {
  const moves: { i: number; m: number }[] = [];
  for (let i = Math.max(60, from); i < bars.length; i++) moves.push({ i, m: Math.abs(bars[i].c / bars[i - 60].c - 1) });
  moves.sort((a, b) => b.m - a.m);
  const top = moves.slice(0, Math.max(1, Math.ceil(moves.length * 0.01)));
  const covered = top.filter((x) => modes[x.i] === "SURGE" || modes[x.i] === "HARD").length;
  return { minutes: top.length, covered, pct: top.length ? Math.round((10_000 * covered) / top.length) / 100 : 0 };
}

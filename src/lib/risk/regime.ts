/**
 * Volatility regimes and the sale-time freshness and timing rules (DEV_POLISH_ROUND P0-3;
 * SOLVENCY_ANTIGAMING_SPEC R-VOL-1, R-DATA-1, R-HALT-3). Pure: the keeper and the buy page both
 * read them, so the page says what the keeper enforces.
 *
 * Regime, per asset (REGIME_BACKTEST §5 item 3):
 *   CRISIS    Block C's crisis (a feed ranged ≥ 1.5% within 5 minutes or ≥ 4% within 60,
 *             keeper/halt.ts), or the price older than STALE_CRISIS_SECS, or Phoenix's mark stuck
 *             (./stuck-mark, set by the keeper over the rest), or 15-minute realized σ
 *             over CRISIS_X (2.0) × base σ
 *   ELEVATED  realized σ over ELEVATED_X × base σ: no live 24h cover is sold (§5 item 4)
 *   NORMAL    otherwise, with a fresh price
 *   null      not measured: the keeper has no price for the asset yet, or (with `measuringUntil`) its
 *             realized σ is still being measured, about VOL_WARMUP_SECS of prices after a keeper
 *             restart. No live cover is sold then: calling an unmeasured market NORMAL would sell
 *             cover at calm prices into whatever it is doing. The sandbox runs as usual.
 *
 * CRISIS sells nothing and opens no pool, and on a market move (volatility or a price move) the
 * keeper pulls its liquidity from the asset's open pools; covers already sold keep tracking and
 * settle. Leaving a volatility CRISIS takes CRISIS_CLEAR_SECS in a row below the ELEVATED line (the
 * 5-minute hysteresis plus the 15-minute cooldown); Block C's crisis takes the same 20 minutes with
 * no new move. A stale-price CRISIS ends when the price is fresh again (a jump over the gap is
 * caught by Block C's move checks, which span it), and does not pull.
 *
 * Sales also stop when the price is older than STALE_SALES_SECS, and in the last LAST_SALE_SECS
 * before a pool's end.
 */
import type { MarkStuck, Regime } from "../types";
import { CRISIS_CLEAR_SECS, RISK, VOL_WARMUP_SECS } from "./config";
import { MARK_STUCK_SHORT } from "./stuck-mark";

export type { Regime };

const RANK: Record<Regime, number> = { NORMAL: 0, ELEVATED: 1, CRISIS: 2 };

/** The worse of the regimes given; null when none is measured. */
export function worstRegime(list: Iterable<Regime | null | undefined>): Regime | null {
  let worst: Regime | null = null;
  for (const r of list) if (r && (worst == null || RANK[r] > RANK[worst])) worst = r;
  return worst;
}

/** The volatility level alone: realized σ against the asset's base σ. Null when σ is not measured. */
export function volLevel(realized: number | null | undefined, base: number): Regime | null {
  if (realized == null || !Number.isFinite(realized) || !(base > 0)) return null;
  const x = realized / base;
  return x > RISK.CRISIS_X ? "CRISIS" : x > RISK.ELEVATED_X ? "ELEVATED" : "NORMAL";
}

/** The volatility level as last decided, with the start of a calm spell inside a CRISIS. */
export interface VolMark {
  level: Regime;
  /** Unix seconds the level began. */
  since: number;
  /** Inside a CRISIS: unix seconds σ went back under the ELEVATED line, or null. */
  calmSince: number | null;
}

/**
 * Fold this tick's volatility level into the mark. A CRISIS ends only after CRISIS_CLEAR_SECS in a
 * row below the ELEVATED line (VOL_CALM_SECS of hysteresis plus the CRISIS_COOLDOWN_MIN cooldown);
 * an unmeasured tick (null) changes nothing in a CRISIS and is otherwise not measured.
 */
export function nextVolMark(prev: VolMark | null | undefined, level: Regime | null, now: number): VolMark | null {
  const inCrisis = prev?.level === "CRISIS";
  if (level == null) return inCrisis ? prev! : null;
  if (level === "CRISIS") return { level, since: inCrisis ? prev!.since : now, calmSince: null };
  if (inCrisis) {
    if (level === "ELEVATED") return { ...prev!, calmSince: null };
    const calmSince = prev!.calmSince ?? now;
    if (now - calmSince >= CRISIS_CLEAR_SECS) return { level: "NORMAL", since: now, calmSince: null };
    return { ...prev!, calmSince };
  }
  return { level, since: prev?.level === level ? prev.since : now, calmSince: null };
}

/** One asset's regime as `/api/keeper/state` and `/api/health` publish it. */
export interface RegimeView {
  regime: Regime | null;
  /** Why it is not NORMAL (one sentence), else null. */
  reason: string | null;
  /** Unix seconds the volatility level began (null when it is not measured). */
  since: number | null;
  /** Seconds since the keeper last had a fresh price for the asset; null when it never had one. */
  feedAgeSecs: number | null;
  /** 15-minute realized σ over the asset's base σ; null until measured. */
  sigmaRatio: number | null;
  /**
   * While realized σ is still being measured (after a keeper restart), the unix seconds it should be
   * measured by, and the regime is null ("not measured"); null otherwise.
   */
  measuringUntil?: number | null;
  /**
   * Set while Phoenix's mark is stuck (./stuck-mark): the regime is CRISIS, as for a stale price, and the
   * reason says the price isn't updating. Absent otherwise.
   */
  markStuck?: MarkStuck | null;
}

export function regimeOf(a: {
  symbol: string;
  /** Block C's crisis, while it is on (`windowMins`: the move's window, 5 when absent). */
  crisis: { movePct: number; feed: string; windowMins?: number } | null;
  vol: VolMark | null;
  realized: number | null;
  base: number;
  feedAgeSecs: number | null;
  /** While σ is not measured: the unix seconds it should be (the keeper's first price in its σ window + VOL_WARMUP_SECS). */
  measuringUntil?: number | null;
}): RegimeView {
  const sigmaRatio = a.realized != null && Number.isFinite(a.realized) && a.base > 0 ? Math.round((a.realized / a.base) * 100) / 100 : null;
  const out = (regime: Regime | null, reason: string | null): RegimeView => ({
    regime,
    reason,
    since: a.vol?.since ?? null,
    feedAgeSecs: a.feedAgeSecs,
    sigmaRatio,
  });
  if (a.feedAgeSecs != null && a.feedAgeSecs > RISK.STALE_CRISIS_SECS) {
    return out("CRISIS", staleReason(a.symbol, a.feedAgeSecs));
  }
  if (a.crisis) return out("CRISIS", `A ${a.symbol} price feed moved ${a.crisis.movePct.toFixed(1)}% within ${a.crisis.windowMins ?? 5} minutes.`);
  if (a.vol?.level === "CRISIS") {
    // Back under the crisis line, the pause is §5's calm wait: "volatility is 1.1x its usual level" alone
    // would read as the reason for a pause it no longer explains.
    if (sigmaRatio != null && sigmaRatio <= RISK.CRISIS_X) {
      const mins = Math.round(CRISIS_CLEAR_SECS / 60);
      return out(
        "CRISIS",
        `${a.symbol} volatility went over ${RISK.CRISIS_X.toFixed(1)}x its usual level and is ${sigmaRatio.toFixed(1)}x now; new cover resumes after ${mins} calm minutes.`,
      );
    }
    const x = sigmaRatio != null ? `${sigmaRatio.toFixed(1)}x` : "far over";
    return out("CRISIS", `${a.symbol} volatility is ${x} its usual level.`);
  }
  if (a.feedAgeSecs == null) return out(null, null);
  // σ not measured yet (a keeper restart): "not measured", never NORMAL. A CRISIS mark carries through it (above).
  if (a.realized == null || !Number.isFinite(a.realized)) {
    return { ...out(null, measuringWords(a.symbol)), measuringUntil: a.measuringUntil ?? null };
  }
  if (a.vol?.level === "ELEVATED") {
    return out("ELEVATED", `${a.symbol} volatility is ${sigmaRatio != null ? `${sigmaRatio.toFixed(1)}x` : "above"} its usual level.`);
  }
  return out("NORMAL", null);
}

export const SETTLE_AS_USUAL = "Covers already bought keep tracking and settle as usual.";

/** How long the keeper needs after a restart, as the pages say it. */
export const MEASURING_TAKES = `about ${Math.round(VOL_WARMUP_SECS / 60)} minutes`;

/**
 * The one sentence for a live asset the keeper has not measured: its refusal, /state's regime reason and halt
 * reason, /health, and the cover card (the home page's cover card says the same words). `left`: how much of
 * the wait is left, when /state gives the time (" (about 4 min left)").
 */
export function measuringWords(symbol: string, left = ""): string {
  return `The keeper is still measuring ${symbol} volatility, which takes ${MEASURING_TAKES} after it restarts${left}. Live ${symbol} cover opens as soon as it is measured. ${SETTLE_AS_USUAL}`;
}

/**
 * The words a refused live buyer sees while the asset's volatility is still being measured (a keeper
 * restart: `measuringUntil` set), with how long is left, or null. The sandbox is not held: it sells test
 * mUSDC on a simulated wick.
 */
export function unmeasuredRefusal(
  symbol: string,
  view: { regime?: Regime | null; measuringUntil?: number | null } | null | undefined,
  now: number,
): string | null {
  if (view == null || view.regime != null || view.measuringUntil == null) return null;
  const left = view.measuringUntil - now;
  const when = left > 60 ? ` (about ${Math.ceil(left / 60)} min left)` : left > 0 ? " (under a minute left)" : "";
  return measuringWords(symbol, when);
}

/**
 * The keeper's own guard, which fails closed: the words for a refused live sale or live pool whenever the
 * asset's regime is not measured, with the time it should be when there is one, else null. Not only after
 * a restart: a price stamped ahead of the keeper's clock is fresh but not yet in the σ window, so there is
 * no time to give. The site reads `unmeasuredRefusal`, which holds only with a time (older keepers give none).
 */
export function unmeasuredLiveRefusal(symbol: string, view: { regime?: Regime | null; measuringUntil?: number | null }, now: number): string | null {
  if (view.regime != null) return null;
  return unmeasuredRefusal(symbol, view, now) ?? measuringWords(symbol);
}

/** A CRISIS reason for a price Phoenix has stopped sending: not market volatility (finding 12). */
export const staleReason = (symbol: string, ageSecs: number): string => `The ${symbol} price is ${Math.round(ageSecs)} s old: Phoenix has stopped answering.`;

/** The asset and age in a stale-price reason (staleReason's words), or null for any other reason. */
export function staleOf(reason: string | null | undefined): { symbol: string; ageSecs: number } | null {
  const m = /^The ([A-Z]{2,6}) price is (\d+) s old: Phoenix has stopped answering\.$/.exec(reason?.trim() ?? "");
  return m ? { symbol: m[1], ageSecs: Number(m[2]) } : null;
}

/**
 * The words a refused buyer sees while the asset is in CRISIS, or null when it is not. The label comes
 * from the reason's kind: a stale price is not market volatility, so it says what is missing and that it
 * resumes by itself ("New SOL cover is paused: Phoenix's SOL price is 35 s old. It resumes by itself when
 * the price is fresh."); a stuck Phoenix mark says so (MARK_STUCK_SHORT); anything else is the market
 * ("New SOL cover is paused (market volatility): …").
 */
export function regimeRefusal(
  symbol: string,
  view: (Pick<RegimeView, "regime" | "reason"> & { markStuck?: MarkStuck | null }) | null | undefined,
): string | null {
  if (view?.regime !== "CRISIS") return null;
  const stale = staleOf(view.reason);
  if (stale) return `New ${symbol} cover is paused: Phoenix's ${symbol} price is ${stale.ageSecs} s old. It resumes by itself when the price is fresh. ${SETTLE_AS_USUAL}`;
  // A stuck Phoenix mark is not market volatility: the pause says what it is.
  const cause = view.markStuck ? MARK_STUCK_SHORT : "market volatility";
  return `New ${symbol} cover is paused (${cause})${view.reason ? `: ${view.reason}` : "."} ${SETTLE_AS_USUAL}`;
}

/** measuringWords for any asset and any time left, as one pattern (what pauseLine folds into one line). */
function measuringRe(): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const src = esc(measuringWords("@SYM@", "@LEFT@"))
    .replace(/@SYM@/g, "[A-Z]{2,6}")
    .replace("@LEFT@", "(?: \\(about (\\d+) min left\\)| \\(under a minute left\\))?");
  return new RegExp(src, "g");
}

/**
 * The measuring sentences in a keeper's pause reason (one per asset after a restart), taken out, and the
 * longest wait they gave in minutes (0: under a minute; null: no time given). `rest` is what is left.
 */
export function takeMeasuring(text: string): { found: number; leftMins: number | null; rest: string } {
  let found = 0;
  let leftMins: number | null = null;
  const rest = text.replace(measuringRe(), (whole: string, mins: string | undefined) => {
    found += 1;
    const m = mins != null ? Number(mins) : whole.includes("(under a minute left)") ? 0 : null;
    if (m != null) leftMins = Math.max(leftMins ?? 0, m);
    return " ";
  });
  return { found, leftMins, rest: rest.replace(/\s+/g, " ").trim() };
}

/** Why no cover is sold against a price this old (seconds), or null. A missing age is the caller's to handle. */
export function saleFeedBlocker(symbol: string, ageSecs: number | null | undefined): string | null {
  if (ageSecs == null || !Number.isFinite(ageSecs) || ageSecs <= RISK.STALE_SALES_SECS) return null;
  return `The ${symbol} price is ${Math.round(ageSecs)} s old. Cover is not sold on a price older than ${RISK.STALE_SALES_SECS} s; this resumes by itself.`;
}

/** Why a pool ending at `endTs` no longer sells cover at `now` (the last LAST_SALE_SECS), or null. */
export function lastMinuteBlocker(endTs: number, now: number): string | null {
  const left = endTs - now;
  if (left >= RISK.LAST_SALE_SECS) return null;
  if (left <= 0) return "This cover window has closed. Pick a window to open a new one.";
  return "This cover window closes in under a minute, so it no longer sells cover. Cover already bought settles at expiry; a new window opens a new pool.";
}

/**
 * No live 24h cover while the asset is ELEVATED (REGIME_BACKTEST §5 item 4): the words, or null.
 * CRISIS has its own refusal (`regimeRefusal`); demo pools are exempt.
 */
export function dayCoverBlocker(symbol: string, duration: string, demo: boolean, regime: Regime | null | undefined): string | null {
  if (demo || duration !== "24h" || regime !== "ELEVATED") return null;
  return `24-hour ${symbol} cover is paused while ${symbol} volatility is elevated. Shorter windows still sell; 24h cover resumes when it calms down.`;
}

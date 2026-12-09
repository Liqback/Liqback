/**
 * The control room's two live rows, as text: the status strip above the header (what each asset's cover
 * is doing, Phoenix liquidations over 24 hours) and the tape of the latest liquidations on the home page.
 * Pure, so every state is unit-tested. Every value is read from the keeper state the app already polls
 * (`/api/keeper/state`); nothing here is invented:
 *
 *   the first read still in flight      "reading…"
 *   a failed read, or a field an older keeper does not report      "unavailable"
 *   a signal the keeper reports as not measured (null)             "not measured"
 *   volatility being measured again after a keeper restart         "measuring" (the regime chip beside the
 *                                                                  rules says when live cover should open)
 *   a tape snapshot older than 30 minutes                          "stale", with no number
 *   zero                                                           zero
 */
import { fmtAgo } from "../format";
import { measuringUntilOf, regimeChips } from "../risk/breaker";
import { assetPaused } from "../risk/modes";
import { fmtCompactUsd, isTapeSnapshot, tapeStatus, type TapeSnapshot, type TapeStatus } from "../tape/tape";
import type { KeeperState, Sym } from "../types";

export const STRIP_READING = "reading…";
export const STRIP_UNAVAILABLE = "unavailable";
export const STRIP_NOT_MEASURED = "not measured";
/** The keeper is measuring the asset's volatility again after a restart, and says when it should be done. */
export const STRIP_MEASURING = "measuring";
/** An asset that sells no new cover right now (HARD with risk modes, a CRISIS regime without). */
export const STRIP_PAUSED = "PAUSED";

export type StripTone = "ok" | "warn" | "quiet";

export interface StripValue {
  text: string;
  tone: StripTone;
  /** The longer words for a pointer that rests on it: the regime chip's, with the time. */
  note?: string;
}

/**
 * One asset's cover right now: its risk mode where the keeper publishes one (RISK_MODES_V2), else its
 * volatility regime. A pause reads PAUSED in both, since that is what it means to a buyer.
 */
export function assetStripStatus(keeper: KeeperState | null | undefined, unreachable: boolean, symbol: Sym): StripValue {
  if (unreachable) return { text: STRIP_UNAVAILABLE, tone: "quiet" };
  if (!keeper) return { text: STRIP_READING, tone: "quiet" };
  const r = keeper.risk?.[symbol];
  if (!r) return { text: STRIP_UNAVAILABLE, tone: "quiet" };
  if (assetPaused(r)) return { text: STRIP_PAUSED, tone: "warn" };
  // Not measured is said before any mode, never NORMAL by default, and as the regime chip says it
  // (src/lib/risk/breaker.ts): "measuring" while the keeper measures volatility again after a restart (the
  // chip: "Measuring volatility · live cover ~7:52 PM CST", kept here as the note), "not measured" otherwise.
  if ("regime" in r && r.regime == null) {
    if (measuringUntilOf(keeper, symbol) == null) return { text: STRIP_NOT_MEASURED, tone: "quiet" };
    const chip = regimeChips(keeper, false).find((c) => c.symbol === symbol);
    return { text: STRIP_MEASURING, tone: "quiet", ...(chip ? { note: `${symbol}: ${chip.text}` } : {}) };
  }
  if (r.mode?.mode) return { text: r.mode.mode, tone: r.mode.mode === "NORMAL" ? "ok" : "warn" };
  if (r.regime == null) return { text: STRIP_UNAVAILABLE, tone: "quiet" };
  return { text: r.regime, tone: r.regime === "NORMAL" ? "ok" : "warn" };
}

export type TapeRead = TapeStatus | "loading";

/** How the tape reads right now. `loading`: the keeper state has not answered yet (not "the job has not run"). */
export function tapeRead(tape: TapeSnapshot | null | undefined, nowSecs: number, loading: boolean): TapeRead {
  return loading && !isTapeSnapshot(tape) ? "loading" : tapeStatus(tape, nowSecs);
}

/** What the hero's tape says, whole, while the feed is paused; "Wick Tape" is the link to the full list. */
export const TAPE_PAUSED_LEAD = "Phoenix liquidations: feed paused · see";

/**
 * Whether the liquidation feed is paused for the first screen (trader walkthrough #21): a snapshot older than
 * 30 minutes (TAPE_STALE_SECS, the tape's own "stale" rule). Then the hero's tape collapses to one line
 * pointing at the Wick Tape, and the status strip drops its 24h item, so a visitor's first sight beside the
 * call to action is not old data. No snapshot, or a first read in flight, is not a pause: those keep saying
 * "unavailable" and "reading…".
 */
export function tapeFeedPaused(tape: TapeSnapshot | null | undefined, nowSecs: number): boolean {
  return tapeStatus(tape, nowSecs) === "stale";
}

/**
 * Phoenix liquidations over the last 24 hours, for the strip: "1,204 fills · $1.32M". A pass that ran
 * out of its request budget is a lower bound ("≥"). Stale or missing carries no number.
 */
export function tape24h(tape: TapeSnapshot | null | undefined, nowSecs: number, loading: boolean): StripValue & { state: TapeRead } {
  const state = tapeRead(tape, nowSecs, loading);
  if (state === "loading") return { text: STRIP_READING, tone: "quiet", state };
  if (state === "unavailable" || !isTapeSnapshot(tape)) return { text: STRIP_UNAVAILABLE, tone: "quiet", state: "unavailable" };
  if (state === "stale") return { text: "stale", tone: "warn", state };
  const ge = tape.total.complete ? "" : "≥ ";
  return { text: `${ge}${tape.total.fills.toLocaleString("en-US")} fills · ${ge}${fmtCompactUsd(tape.total.notionalUsd)}`, tone: "ok", state };
}

/** One chip of the tape: a liquidation transaction, newest first. */
export interface TapeChip {
  key: string;
  /** "SOL · LONG · $1.2K · 3m ago" */
  text: string;
  sig: string;
}

/** How many of the latest liquidations the home page's one-row tape shows. The full list is lower on the page. */
export const TAPE_CHIPS = 6;

export function tapeChips(tape: TapeSnapshot | null | undefined, nowSecs: number, max: number = TAPE_CHIPS): TapeChip[] {
  if (!isTapeSnapshot(tape)) return [];
  return tape.latest.slice(0, max).map((r) => ({
    key: `${r.sig}:${r.asset}:${r.liquidated}`,
    text: `${r.asset} · ${r.liquidated.toUpperCase()} · ${fmtCompactUsd(r.notionalUsd)} · ${fmtAgo(r.ts, nowSecs)}`,
    sig: r.sig,
  }));
}

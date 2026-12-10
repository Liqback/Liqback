/**
 * LP lever 2 (src/config/lp-levers.ts CEX_LEAD, off): the CEX-lead pull trigger. Pure.
 *
 * A fast buyer's edge is seeing the price before the pool's oracle does. Binance spot usually moves first, so the
 * keeper watches it too (keeper/cex-lead.ts polls Binance's public market data, no key) and, for one open live
 * pool, pulls the keeper's liquidity and halts its sales, exactly as at the halt zone, when either
 *
 *   zone  Binance is already inside the pool's halt zone (the same distance keeper/halt.ts `haltCheck` uses), or
 *   lead  over the last WINDOW_SECS Binance moved toward the trigger LEAD_MOVE_PCT more than Phoenix's own feed did.
 *
 * The lead price can only pull or halt. A missing, stale or implausible Binance price (more than MAX_BASIS_PCT from
 * Phoenix) decides nothing, so the pool runs on Phoenix's rules alone, as it does with the lever off: nothing here
 * can reopen a pool, widen a sale or lower a price.
 */
import { LP_LEVERS } from "../../config/lp-levers";
import type { Dir } from "../types";

export type CexLeadParams = { readonly [k in "MAX_AGE_MS" | "WINDOW_SECS" | "LEAD_MOVE_PCT" | "MAX_BASIS_PCT"]: number };

/** One price reading: unix ms and a price. */
export interface LeadPoint {
  t: number;
  px: number;
}

export type LeadWhy = "zone" | "lead";

export interface CexLeadCheck {
  /** Pull the keeper's liquidity from this pool and sell nothing more from it. */
  pull: boolean;
  why: LeadWhy | null;
  /** Binance's distance from the strike on the side the cover pays (% of the strike); null without a usable price. */
  leadDistPct: number | null;
  /** How far (%) Binance and Phoenix moved toward the trigger over the window; null when unmeasured. */
  leadMovePct: number | null;
  feedMovePct: number | null;
}

const NONE: CexLeadCheck = { pull: false, why: null, leadDistPct: null, leadMovePct: null, feedMovePct: null };

const usable = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** The newest reading at or before `atMs`, or null. `log` is in time order. */
export function pointAt(log: readonly LeadPoint[], atMs: number): LeadPoint | null {
  for (let i = log.length - 1; i >= 0; i--) if (log[i].t <= atMs && usable(log[i].px)) return log[i];
  return null;
}

/** The oldest reading inside [fromMs, toMs], or null. */
function firstFrom(log: readonly LeadPoint[], fromMs: number, toMs: number): LeadPoint | null {
  for (const p of log) if (p.t >= fromMs && p.t <= toMs && usable(p.px)) return p;
  return null;
}

/** % moved toward a `dir` trigger from `from` to `to`: a drop for DN, a rise for UP; 0 the other way. */
export function towardPct(dir: Dir, from: number, to: number): number {
  const move = ((to - from) / from) * 100;
  return Math.max(0, dir === "DN" ? -move : move);
}

/** A price's distance from the strike on the side the cover pays (% of the strike; ≤ 0 once through). */
export function distPct(dir: Dir, strike: number, px: number): number {
  return dir === "DN" ? ((px - strike) / strike) * 100 : ((strike - px) / strike) * 100;
}

/**
 * The rule for one pool. `zonePct` is the halt distance in force for it (keeper/halt.ts `haltCheck(...).haltPct`),
 * `lead` the Binance readings and `feed` Phoenix's, both in time order.
 */
export function cexLeadCheck(
  a: { dir: Dir; strike: number; zonePct: number; lead: readonly LeadPoint[]; feed: readonly LeadPoint[]; nowMs: number },
  p: CexLeadParams = LP_LEVERS.CEX_LEAD,
): CexLeadCheck {
  if (!usable(a.strike) || !Number.isFinite(a.zonePct)) return NONE;
  const now = pointAt(a.lead, a.nowMs);
  if (!now || a.nowMs - now.t > p.MAX_AGE_MS) return NONE;
  const feedNow = pointAt(a.feed, a.nowMs);
  // A Binance price far from Phoenix's is a bad read or a different market, not a lead: it decides nothing.
  if (!feedNow || (Math.abs(now.px - feedNow.px) / feedNow.px) * 100 > p.MAX_BASIS_PCT) return NONE;
  const leadDistPct = distPct(a.dir, a.strike, now.px);
  const from = a.nowMs - p.WINDOW_SECS * 1000;
  const leadThen = firstFrom(a.lead, from, now.t);
  const feedThen = firstFrom(a.feed, from, feedNow.t);
  const leadMovePct = leadThen && leadThen !== now ? towardPct(a.dir, leadThen.px, now.px) : null;
  const feedMovePct = feedThen ? towardPct(a.dir, feedThen.px, feedNow.px) : null;
  const base = { leadDistPct, leadMovePct, feedMovePct };
  if (leadDistPct <= a.zonePct + 1e-12) return { pull: true, why: "zone", ...base };
  if (leadMovePct != null && leadMovePct - (feedMovePct ?? 0) >= p.LEAD_MOVE_PCT - 1e-12) return { pull: true, why: "lead", ...base };
  return { pull: false, why: null, ...base };
}

/** The sale refusal while the rule holds a pool (keeper/core.ts `saleClosed`), or null. */
export function cexLeadRefusal(check: CexLeadCheck, symbol: string): string | null {
  if (!check.pull) return null;
  return check.why === "zone"
    ? `Too close to the trigger: ${symbol} on Binance is already within this pool's halt zone, so it sells no more cover. Cover already bought still pays if it is touched.`
    : `${symbol} is moving fast toward this trigger on Binance, ahead of the price this pool settles on, so it sells no more cover. Cover already bought still pays if it is touched.`;
}

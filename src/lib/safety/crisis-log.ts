/**
 * /safety's crisis log (FINAL_SWEEP J5) and the line above a ledger of pulled pools (B7), in words.
 * Pure, from the keeper's own records (`/state` crisisLog, built in keeper/crisis.ts from each pool's
 * pull), so every branch is unit-tested. Nothing is estimated: a figure the keeper did not record
 * says so.
 */
import { fmtCstClock, fmtUsd } from "../format";
import { RISK } from "../risk/config";
import type { CrisisLogEntry, CrisisTrigger, PullReason, Sym } from "../types";

/** One trigger in words: "BTC moved 5.4% in 60 min", "ETH volatility 2.1× normal", "SOL price stale 45 s". */
export function triggerWords(symbol: Sym, t: CrisisTrigger): string {
  if (t.kind === "move") return `${symbol} moved ${t.movePct.toFixed(1)}% in ${t.windowMins} min`;
  if (t.kind === "volatility") {
    return t.sigmaRatio != null && Number.isFinite(t.sigmaRatio)
      ? `${symbol} volatility ${t.sigmaRatio.toFixed(1)}× normal`
      : `${symbol} volatility over ${RISK.CRISIS_X}× normal`;
  }
  if (t.kind === "stuck-mark") {
    return t.rule === "flat" ? `${symbol} Phoenix price not updating` : `${symbol} Phoenix price ${t.gapPct.toFixed(1)}% off the other prices`;
  }
  return t.feedAgeSecs != null && Number.isFinite(t.feedAgeSecs)
    ? `${symbol} price stale ${Math.round(t.feedAgeSecs)} s`
    : `${symbol} price stale over ${RISK.STALE_CRISIS_SECS} s`;
}

/** What set an entry off. Pulls from before the keeper kept a crisis record (Dec 6) have no trigger on file. */
export function entryTrigger(e: Pick<CrisisLogEntry, "assets">): string {
  const words = e.assets.flatMap((a) => a.triggers.map((t) => triggerWords(a.symbol, t)));
  if (words.length > 0) return words.join(" · ");
  const syms = e.assets.map((a) => a.symbol);
  return `${syms.length ? `${syms.join(", ")}: ` : ""}trigger not on record (the keeper kept no crisis record before Dec 6)`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4 pools (3 by the crisis rule, 1 at its halt zone)". */
export function poolsWords(e: Pick<CrisisLogEntry, "pools">): string {
  const crisis = e.pools.filter((p) => p.reason === "crisis").length;
  const halt = e.pools.length - crisis;
  const parts = [crisis ? `${crisis} by the crisis rule` : null, halt ? `${halt} at ${halt === 1 ? "its" : "their"} halt zone` : null].filter(Boolean);
  return `${plural(e.pools.length, "pool")}${parts.length > 1 ? ` (${parts.join(", ")})` : parts.length === 1 && halt ? ` (${parts[0]})` : ""}`;
}

/**
 * "first withdraw 1 s after detection, all 4 in 36 s". An event that pulled no pool (none was open on the
 * paused asset) has nothing to wait for, so it never reads "yet".
 */
export const NO_POOL_PULLED = "no pool was pulled";
export function latencyWords(e: Pick<CrisisLogEntry, "firstWithdrawSecs" | "allWithdrawnSecs" | "pools">): string {
  if (e.pools.length === 0) return `none: ${NO_POOL_PULLED}`;
  if (e.firstWithdrawSecs == null) return "no withdraw has landed yet";
  const landed = e.pools.filter((p) => p.landedAt != null).length;
  const first = `first withdraw ${Math.round(e.firstWithdrawSecs)} s after detection`;
  if (landed <= 1 || e.allWithdrawnSecs == null) return first;
  const all = landed === e.pools.length ? `all ${landed}` : `${landed} of ${e.pools.length}`;
  return `${first}, ${all} in ${Math.round(e.allWithdrawnSecs)} s`;
}

/** The mUSDC the keeper took back: known pools only, and it says when some are not known yet. */
export function withdrawnWords(e: Pick<CrisisLogEntry, "withdrawnUsdc" | "pools">): string {
  // No pool pulled: zero, shown as zero (the keeper records no amount, as there was none to take back).
  if (e.pools.length === 0) return `${fmtUsd(0)} mUSDC (${NO_POOL_PULLED})`;
  if (e.withdrawnUsdc == null) return "not recorded yet";
  const known = e.pools.filter((p) => p.withdrawnUsdc != null).length;
  const amount = `${fmtUsd(e.withdrawnUsdc)} mUSDC`;
  return known < e.pools.length ? `${amount} (${known} of ${e.pools.length} pools recorded)` : amount;
}

/** How long new cover stayed paused. */
export function pausedWords(e: Pick<CrisisLogEntry, "at" | "endedAt" | "ongoing">, now: number): string {
  // "min" is an abbreviation: "1 min", "24 min".
  const mins = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;
  if (e.ongoing) return `still paused (${mins(now - e.at)} so far)`;
  if (e.endedAt != null) return `paused ${mins(e.endedAt - e.at)}, resumed ${fmtCstClock(e.endedAt)}`;
  return "end not on record";
}

export function buysWords(n: number): string {
  return `${plural(n, "buy")} on live pools after their pull`;
}

const REASON_WORDS: Partial<Record<PullReason, string>> = {
  crisis: "by the crisis rule",
  "halt-zone": "at the halt zone",
  touch: "on a touch",
  "kill-switch": "by the kill switch",
  unsold: "unsold in the sandbox",
};

/**
 * B7: the line above a ledger where every open pool is pulled and nothing is owed, so twelve rows of
 * $0.00 read as what they are. Null when it does not apply (a pool still holds liquidity, an amount
 * owed, or a figure unknown).
 */
export function pulledSummary(
  pools: { pulled: boolean; owedUsd: number | null; pullReason?: PullReason | null; pulledAt?: number | null }[],
): string | null {
  if (pools.length === 0 || !pools.every((p) => p.pulled && p.owedUsd === 0)) return null;
  const counts = new Map<string, number>();
  for (const p of pools) {
    const w = (p.pullReason && REASON_WORDS[p.pullReason]) ?? "other";
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const known = [...counts].filter(([w]) => w !== "other");
  const why = known.length > 0 ? ` (${[...counts].map(([w, n]) => `${n} ${w === "other" ? "other" : w}`).join(", ")})` : "";
  const times = pools.map((p) => p.pulledAt).filter((t): t is number => t != null && Number.isFinite(t));
  const latest = times.length ? `, the latest at ${fmtCstClock(Math.max(...times))}` : "";
  const all = pools.length === 1 ? "The one open pool is paused" : `All ${pools.length} open pools are paused`;
  return `${all}: the keeper withdrew its liquidity${pools.length === 1 ? "" : " from each"}${why}${latest}. No cover is outstanding, so $0 owed is correct.`;
}

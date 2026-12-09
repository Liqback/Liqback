/**
 * Risk state for Hyperliquid pools, per (venue, symbol): its own price log, crisis marks and volatility marks, fed
 * by Hyperliquid's mark and oracle only (docs/MULTI_VENUE.md §4 step 7; default, owner can change). Phoenix's state
 * (keeper/pull.ts: `crisis`, `volMarks`, the RISK_MODES_V2 modes) is never read or written here, and this is never
 * read for a Phoenix pool, so a move on one venue pauses only that venue's pools on that asset.
 *
 * The rules are Block C's, run on Hyperliquid's prices: a 5-minute or 60-minute move (keeper/halt.ts
 * `updateCrisis`), and realized volatility against the asset's base (src/lib/risk/regime.ts). RISK_MODES_V2's
 * modes (SURGE, the crash guard) are not run for Hyperliquid: with that flag on, Hyperliquid pools still answer to
 * these rules. A restart starts the log empty, so live Hyperliquid cover waits for the volatility to be measured
 * (about six minutes); there is no candle back-fill, because Hyperliquid's candles are trades, not the mark.
 *
 * Only runs with VENUES.HYPERLIQUID_ENABLED on (keeper/core.ts).
 */
import { DEFAULT_VOL } from "../src/lib/engine/barrier";
import { nextVolMark, volLevel, type VolMark } from "../src/lib/risk/regime";
import { SYMBOLS, type HlAssetRisk, type Sym } from "../src/lib/types";
import type { HlMarkTick } from "../src/lib/venues/hyperliquid";
import {
  CRISIS_CALM_SECS,
  CRISIS_LONG_WINDOW_SECS,
  inCrisis,
  largestMove,
  measuringUntilOf,
  realizedSigma,
  recordSample,
  sigmaEffective,
  updateCrisis,
  type CrisisMark,
  type PriceSample,
} from "./halt";
import { loadStore, markDirty } from "./store";

/** On disk with the store (`venueRisk.hyperliquid`): a restart keeps a crisis and its calm clock. */
export interface HlRiskStore {
  crisis?: Partial<Record<Sym, CrisisMark>>;
  volMarks?: Partial<Record<Sym, VolMark>>;
}

/** No sale on a Hyperliquid price older than this (R-DATA-1's 10 s, as for Phoenix). */
export const HL_SALE_STALE_MS = 10_000;

const g = globalThis as unknown as { __liqbackHlLog?: Partial<Record<Sym, PriceSample[]>> };
const logs = (g.__liqbackHlLog ??= {});
export const hlLogFor = (s: Sym): PriceSample[] => (logs[s] ??= []);

function riskStore(): HlRiskStore {
  const d = loadStore();
  return ((d.venueRisk ??= {}).hyperliquid ??= {});
}

const sameVol = (a: VolMark | null | undefined, b: VolMark | null | undefined): boolean =>
  (a?.level ?? null) === (b?.level ?? null) && (a?.since ?? null) === (b?.since ?? null) && (a?.calmSince ?? null) === (b?.calmSince ?? null);

/** Fold one read into each asset's log, crisis mark and volatility mark. */
export function noteHlPrices(ticks: Partial<Record<Sym, HlMarkTick>>, nowMs: number = Date.now()): void {
  const r = riskStore();
  const now = Math.floor(nowMs / 1000);
  for (const sym of SYMBOLS) {
    const t = ticks[sym];
    if (!t || !(t.mark > 0) || nowMs - t.readMs > HL_SALE_STALE_MS) continue;
    const log = hlLogFor(sym);
    recordSample(log, { t: t.readMs, mark: t.mark, oracle: t.oracle });
    const prev = r.crisis?.[sym] ?? null;
    const next = updateCrisis(prev, largestMove(log, nowMs), now, largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS));
    if (JSON.stringify(next) !== JSON.stringify(prev)) {
      if (next && !inCrisis(prev, now)) console.error(`[keeper] CRISIS ${sym} on Hyperliquid: ${next.movePct.toFixed(1)}% in ${next.windowMins ?? 5} min`);
      r.crisis ??= {};
      if (next) r.crisis[sym] = next;
      else delete r.crisis[sym];
      markDirty();
    }
    const prevVol = r.volMarks?.[sym] ?? null;
    const vol = nextVolMark(prevVol, volLevel(realizedSigma(log, nowMs), DEFAULT_VOL[sym]), now);
    if (!sameVol(vol, prevVol)) {
      if (vol?.level === "CRISIS" && prevVol?.level !== "CRISIS") console.error(`[keeper] REGIME ${sym} CRISIS on Hyperliquid`);
      r.volMarks ??= {};
      if (vol) r.volMarks[sym] = vol;
      else delete r.volMarks[sym];
      markDirty();
    }
  }
}

/** The asset's crisis mark on Hyperliquid while it is in force, else null. */
export function hlCrisisNow(sym: Sym, now: number): CrisisMark | null {
  const c = riskStore().crisis?.[sym];
  return c && inCrisis(c, now) ? c : null;
}

export const hlVolCrisis = (sym: Sym): boolean => riskStore().volMarks?.[sym]?.level === "CRISIS";

/** σ_eff from Hyperliquid's own log (seeds a Hyperliquid pool). */
export const hlSigmaEff = (sym: Sym, nowMs: number = Date.now()): number => sigmaEffective(sym, realizedSigma(hlLogFor(sym), nowMs));

/**
 * Why no Hyperliquid pool opens or sells on this asset now, or null: a move crisis, a volatility crisis, or volatility
 * not yet measured (live cover only).
 */
export function hlRiskBlock(sym: Sym, nowMs: number = Date.now()): string | null {
  const now = Math.floor(nowMs / 1000);
  const c = hlCrisisNow(sym, now);
  if (c) {
    const mins = Math.max(1, Math.ceil((c.lastBreach + CRISIS_CALM_SECS - now) / 60));
    return `Cover on ${sym} (Hyperliquid) is paused: its price moved ${c.movePct.toFixed(1)}% within ${c.windowMins ?? 5} minutes. New pools open after ${Math.round(CRISIS_CALM_SECS / 60)} calm minutes (about ${mins} min from now).`;
  }
  if (hlVolCrisis(sym)) return `Cover on ${sym} (Hyperliquid) is paused: volatility is far over its usual level.`;
  const until = measuringUntilOf(hlLogFor(sym), nowMs);
  if (until == null || now < until) {
    const left = until == null ? null : Math.max(1, Math.ceil((until - now) / 60));
    return `Cover on ${sym} (Hyperliquid) opens once the keeper has measured its volatility${left != null ? ` (about ${left} min)` : ""}.`;
  }
  return null;
}

/**
 * Hyperliquid's risk view per asset for /state (`hlRisk`): the σ its pools are seeded and floored with, the keeper's
 * own refusal word for word, and the last mark and oracle it read. The page prices and holds Hyperliquid cover on
 * these, never on Phoenix's `risk`. `ticks` is the last read in hand (keeper/hl-watch.ts `hlMarksCached`).
 */
export function hlRiskView(ticks: Partial<Record<Sym, HlMarkTick>>, nowMs: number = Date.now()): Partial<Record<Sym, HlAssetRisk>> {
  const out: Partial<Record<Sym, HlAssetRisk>> = {};
  for (const sym of SYMBOLS) {
    const t = ticks[sym];
    const realized = realizedSigma(hlLogFor(sym), nowMs);
    out[sym] = {
      sigmaEff: sigmaEffective(sym, realized),
      realizedSigma: realized,
      block: hlRiskBlock(sym, nowMs),
      mark: t && t.mark > 0 ? t.mark : null,
      oracle: t && t.oracle > 0 ? t.oracle : null,
      hlTs: t?.hlTs ?? null,
      feedAgeSecs: t ? Math.max(0, Math.floor((nowMs - t.readMs) / 1000)) : null,
    };
  }
  return out;
}

/** Why a Hyperliquid price cannot be sold on, or null. */
export function hlFeedBlock(sym: Sym, t: HlMarkTick | null | undefined, nowMs: number = Date.now()): string | null {
  if (!t || !(t.mark > 0)) return `No live ${sym} price from Hyperliquid right now.`;
  if (nowMs - t.readMs > HL_SALE_STALE_MS) return `The ${sym} price from Hyperliquid is more than ${HL_SALE_STALE_MS / 1000} s old.`;
  return null;
}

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
 *
 * Jupiter pools get the same state of their own (`venueRisk.jupiter`, fed by Jupiter's dovesAg oracle: keeper/jup-watch.ts)
 * from the same factory, `venueRiskState`.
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

/** On disk with the store (`venueRisk.<venue>`): a restart keeps a crisis and its calm clock. */
export interface HlRiskStore {
  crisis?: Partial<Record<Sym, CrisisMark>>;
  volMarks?: Partial<Record<Sym, VolMark>>;
}

/** No sale on a venue price older than this (R-DATA-1's 10 s, as for Phoenix). */
export const HL_SALE_STALE_MS = 10_000;

const sameVol = (a: VolMark | null | undefined, b: VolMark | null | undefined): boolean =>
  (a?.level ?? null) === (b?.level ?? null) && (a?.since ?? null) === (b?.since ?? null) && (a?.calmSince ?? null) === (b?.calmSince ?? null);

/** A venue's price, as its risk state reads it: Hyperliquid's mark and oracle, or Jupiter's oracle in both. */
export type RiskTick = Pick<HlMarkTick, "mark" | "oracle" | "hlTs" | "readMs">;

/** The risk state of one venue's pools: Hyperliquid's or Jupiter's, never Phoenix's. */
export function venueRiskState(venue: "hyperliquid" | "jupiter", label: string) {
  const g = globalThis as unknown as { __liqbackVenueLog?: Partial<Record<string, Partial<Record<Sym, PriceSample[]>>>> };
  const logs = ((g.__liqbackVenueLog ??= {})[venue] ??= {});
  const logFor = (s: Sym): PriceSample[] => (logs[s] ??= []);

  function riskStore(): HlRiskStore {
    const d = loadStore();
    return ((d.venueRisk ??= {})[venue] ??= {});
  }

  /** Fold one read into each asset's log, crisis mark and volatility mark. */
  function note(ticks: Partial<Record<Sym, RiskTick>>, nowMs: number = Date.now()): void {
    const r = riskStore();
    const now = Math.floor(nowMs / 1000);
    for (const sym of SYMBOLS) {
      const t = ticks[sym];
      if (!t || !(t.mark > 0) || nowMs - t.readMs > HL_SALE_STALE_MS) continue;
      const log = logFor(sym);
      recordSample(log, { t: t.readMs, mark: t.mark, oracle: t.oracle });
      const prev = r.crisis?.[sym] ?? null;
      const next = updateCrisis(prev, largestMove(log, nowMs), now, largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS));
      if (JSON.stringify(next) !== JSON.stringify(prev)) {
        if (next && !inCrisis(prev, now)) console.error(`[keeper] CRISIS ${sym} on ${label}: ${next.movePct.toFixed(1)}% in ${next.windowMins ?? 5} min`);
        r.crisis ??= {};
        if (next) r.crisis[sym] = next;
        else delete r.crisis[sym];
        markDirty();
      }
      const prevVol = r.volMarks?.[sym] ?? null;
      const vol = nextVolMark(prevVol, volLevel(realizedSigma(log, nowMs), DEFAULT_VOL[sym]), now);
      if (!sameVol(vol, prevVol)) {
        if (vol?.level === "CRISIS" && prevVol?.level !== "CRISIS") console.error(`[keeper] REGIME ${sym} CRISIS on ${label}`);
        r.volMarks ??= {};
        if (vol) r.volMarks[sym] = vol;
        else delete r.volMarks[sym];
        markDirty();
      }
    }
  }

  /** The asset's crisis mark on this venue while it is in force, else null. */
  function crisisNow(sym: Sym, now: number): CrisisMark | null {
    const c = riskStore().crisis?.[sym];
    return c && inCrisis(c, now) ? c : null;
  }

  const volCrisis = (sym: Sym): boolean => riskStore().volMarks?.[sym]?.level === "CRISIS";

  /** σ_eff from this venue's own log (seeds its pools). */
  const sigmaEff = (sym: Sym, nowMs: number = Date.now()): number => sigmaEffective(sym, realizedSigma(logFor(sym), nowMs));

  /**
   * Why no pool of this venue opens or sells on this asset now, or null: a move crisis, a volatility crisis, or
   * volatility not yet measured (live cover only).
   */
  function riskBlock(sym: Sym, nowMs: number = Date.now()): string | null {
    const now = Math.floor(nowMs / 1000);
    const c = crisisNow(sym, now);
    if (c) {
      const mins = Math.max(1, Math.ceil((c.lastBreach + CRISIS_CALM_SECS - now) / 60));
      return `Cover on ${sym} (${label}) is paused: its price moved ${c.movePct.toFixed(1)}% within ${c.windowMins ?? 5} minutes. New pools open after ${Math.round(CRISIS_CALM_SECS / 60)} calm minutes (about ${mins} min from now).`;
    }
    if (volCrisis(sym)) return `Cover on ${sym} (${label}) is paused: volatility is far over its usual level.`;
    const until = measuringUntilOf(logFor(sym), nowMs);
    if (until == null || now < until) {
      const left = until == null ? null : Math.max(1, Math.ceil((until - now) / 60));
      return `Cover on ${sym} (${label}) opens once the keeper has measured its volatility${left != null ? ` (about ${left} min)` : ""}.`;
    }
    return null;
  }

  /**
   * The venue's risk view per asset for /state (`hlRisk`, `jupRisk`): the σ its pools are seeded and floored with, the
   * keeper's own refusal word for word, and the last price it read. The page prices and holds this venue's cover on
   * these, never on Phoenix's `risk`.
   */
  function riskView(ticks: Partial<Record<Sym, RiskTick>>, nowMs: number = Date.now()): Partial<Record<Sym, HlAssetRisk>> {
    const out: Partial<Record<Sym, HlAssetRisk>> = {};
    for (const sym of SYMBOLS) {
      const t = ticks[sym];
      const realized = realizedSigma(logFor(sym), nowMs);
      out[sym] = {
        sigmaEff: sigmaEffective(sym, realized),
        realizedSigma: realized,
        block: riskBlock(sym, nowMs),
        mark: t && t.mark > 0 ? t.mark : null,
        oracle: t && t.oracle > 0 ? t.oracle : null,
        hlTs: t?.hlTs ?? null,
        feedAgeSecs: t ? Math.max(0, Math.floor((nowMs - t.readMs) / 1000)) : null,
      };
    }
    return out;
  }

  /** Why this venue's price cannot be sold on, or null. */
  function feedBlock(sym: Sym, t: RiskTick | null | undefined, nowMs: number = Date.now()): string | null {
    if (!t || !(t.mark > 0)) return `No live ${sym} price from ${label} right now.`;
    if (nowMs - t.readMs > HL_SALE_STALE_MS) return `The ${sym} price from ${label} is more than ${HL_SALE_STALE_MS / 1000} s old.`;
    return null;
  }

  return { logFor, note, crisisNow, volCrisis, sigmaEff, riskBlock, riskView, feedBlock };
}

const HL = venueRiskState("hyperliquid", "Hyperliquid");

export const hlLogFor = HL.logFor;
/** Fold one read into each asset's log, crisis mark and volatility mark. */
export const noteHlPrices = HL.note;
/** The asset's crisis mark on Hyperliquid while it is in force, else null. */
export const hlCrisisNow = HL.crisisNow;
export const hlVolCrisis = HL.volCrisis;
/** σ_eff from Hyperliquid's own log (seeds a Hyperliquid pool). */
export const hlSigmaEff = HL.sigmaEff;
/**
 * Why no Hyperliquid pool opens or sells on this asset now, or null: a move crisis, a volatility crisis, or volatility
 * not yet measured (live cover only).
 */
export const hlRiskBlock = HL.riskBlock;
/** Hyperliquid's risk view per asset for /state (`hlRisk`). `ticks`: keeper/hl-watch.ts `hlMarksCached`. */
export const hlRiskView = HL.riskView;
/** Why a Hyperliquid price cannot be sold on, or null. */
export const hlFeedBlock = HL.feedBlock;

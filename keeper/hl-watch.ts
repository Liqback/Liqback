/**
 * The keeper's Hyperliquid side (docs/MULTI_VENUE.md §4): sampling Hyperliquid's mark for `ABG-HL:` pools, the touch
 * rule on it, gaps in the samples, the halt-zone and crisis pulls, the evidence a pool resolves on, and the
 * independent cross-check against public trade candles. Runs only with VENUES.HYPERLIQUID_ENABLED on, and only on
 * pools with `venue: "hyperliquid"`, which exist only then (keeper/core.ts `discover` and the open path). A Phoenix
 * pool never comes through here, and nothing here reads a Phoenix price.
 *
 * Settlement (owner's decision, Dec 8 2026): Hyperliquid pools resolve on Hyperliquid's MARK price as the keeper
 * samples it. Every sample that decides a touch is written into the on-chain receipt (src/lib/venues/hl-touch.ts):
 * value, Hyperliquid's own time, and the endpoint read. The checker re-derives every resolution from public trade
 * candles within a 0.5% band and keeps the verdict with the pool, so /proof shows each disagreement.
 *
 * Gaps (security review, Dec 8 2026). Any stretch of the window more than HL_GAP_SECS (10 s) without a keeper sample,
 * the start of the window before the first sample and the end after the last included, is a gap, judged from
 * Hyperliquid's TRADE candles with the band (src/lib/venues/hyperliquid-check.ts `judgeGapFromTrades`): a touch needs a
 * minute through K by more than the band CONFIRMED by the next minute or by the keeper's first sample after the gap; a
 * gap whose every minute stayed further than the band from K is clear; anything else stays open, and an open gap holds
 * the pool for review at expiry. And no pool resolves NO on samples alone: the trade candles over the whole window must
 * also have stayed further than the band from K (`weighHlWindow`), or the pool is held for review.
 *
 * Jupiter pools (VENUES.JUPITER_ENABLED, keeper/jup-watch.ts) run through the same functions with `JUP_WATCH`: Jupiter's
 * dovesAg oracle in place of the mark, Pyth's candles in place of trade candles. Every function takes the venue's
 * `VenueWatch` last, and Hyperliquid's (`HL_WATCH`) is the default, so Hyperliquid's behaviour and words are unchanged.
 */
import { updateExtremes } from "../src/lib/engine/barrier";
import type { CrossCheck, Sym, TouchProof } from "../src/lib/types";
import { crossCheckResolution, expectedOutcomeFromTrades, HL_TRADE_BAND_REL, HL_TRADES, judgeGapFromTrades, type CheckSource } from "../src/lib/venues/hyperliquid-check";
import { fetchHlCandles, HL_CANDLE_ENDPOINT, hlMarkUsable, readHlMarks, type HlMarkTick } from "../src/lib/venues/hyperliquid";
import { hlTouchProof, hlTradeProof, stepHlMark } from "../src/lib/venues/hl-touch";
import type { VenueCandle } from "../src/lib/venues/types";
import { adoptedEmpty } from "./adopt";
import { windowMinutes, type CoverageProof } from "./coverage";
import { haltCheck, haltPctFromEnv } from "./halt";
import { hlCrisisNow, hlVolCrisis } from "./hl-risk";
import { alertIfLate, pullKeeperLiquidity, type PullDetail } from "./pull";
import { flushStore, markDirty, type StoredMarket } from "./store";
import type { PullReason } from "../src/lib/types";

/**
 * Samples further apart than this leave a gap, judged from candles. The keeper samples about every 2 s, so 10 s is
 * a few missed passes: a cascade with the venue's API timing out or rate-limited for longer can no longer hide a touch.
 */
export const HL_GAP_SECS = 10;
/** The most a pass waits for the candle reads that judge new gaps, all of them together (they run at once). */
export const HL_CANDLE_BUDGET_MS = 3000;
/** Resolved pools are cross-checked for this long after they resolve (as keeper/verifier.ts). */
export const HL_CHECK_LOOKBACK_SECS = 3600;

/** A stretch of a pool's window with no keeper sample, and what the trade candles said about it. */
export interface HlGap {
  from: number;
  to: number;
  state: "open" | "clear" | "touch";
  reason?: string;
  /** The keeper's first sample after the gap (the price that closed it): it can confirm a touch seen in one minute. */
  after?: number;
}

/** Which part of a pool's window the keeper sampled (unix seconds), and the gaps in it. */
export interface HlCover {
  first: number;
  last: number;
  gaps: HlGap[];
}

export type HlCandleRead = (symbol: Sym, startSec: number, endSec: number) => Promise<VenueCandle[]>;

/** What differs between the venues whose pools this module watches. */
export interface VenueWatch {
  venue: "hyperliquid" | "jupiter";
  /** "Hyperliquid", "Jupiter". */
  name: string;
  /** The price sampled: "mark" (Hyperliquid), "oracle" (Jupiter). */
  price: string;
  /** The receipt source of a sampled touch. */
  source: "hyperliquid-mark" | "jupiter-oracle";
  /** The candles a gap is judged from, and the words for them. */
  check: CheckSource;
  /** "Hyperliquid trade candle", "Pyth candle". */
  candleName: string;
  /** What cannot settle an open stretch: "trades", "Pyth candles". */
  settles: string;
  candleEndpoint: string;
  read: HlCandleRead;
  crisisNow: (sym: Sym, now: number) => { movePct: number; windowMins?: number } | null;
  volCrisis: (sym: Sym) => boolean;
}

export const HL_WATCH: VenueWatch = {
  venue: "hyperliquid",
  name: "Hyperliquid",
  price: "mark",
  source: "hyperliquid-mark",
  check: HL_TRADES,
  candleName: "Hyperliquid trade candle",
  settles: "trades",
  candleEndpoint: HL_CANDLE_ENDPOINT,
  read: (s, a, b) => fetchHlCandles(s, a, b),
  crisisNow: (s, n) => hlCrisisNow(s, n),
  volCrisis: (s) => hlVolCrisis(s),
};

export const isHlPool = (m: Pick<StoredMarket, "venue">): boolean => m.venue === "hyperliquid";
/** A pool this module watches: Hyperliquid's or Jupiter's (never Phoenix's). */
export const isVenuePool = (m: Pick<StoredMarket, "venue">): boolean => m.venue === "hyperliquid" || m.venue === "jupiter";

const gm = globalThis as unknown as {
  __liqbackHlMarks?: { at: number; data: Partial<Record<Sym, HlMarkTick>> | null; inflight: Promise<Partial<Record<Sym, HlMarkTick>>> | null };
};
const marks = (gm.__liqbackHlMarks ??= { at: 0, data: null, inflight: null });

/** The last read in hand, without reading again (for /state: a page load never calls Hyperliquid). */
export const hlMarksCached = (): Partial<Record<Sym, HlMarkTick>> => marks.data ?? {};

/**
 * Hyperliquid's mark, oracle and server time for SOL, BTC and ETH: one `metaAndAssetCtxs` read (weight 20 of the
 * 1,200 a minute Hyperliquid allows per IP), shared by every caller within `maxAgeMs`. The keeper's pass reads it once
 * every pass (about every 2 s: half the budget, on the keeper's own IP); the open path reuses that read.
 */
export async function hlMarksNow(maxAgeMs = 2000, read: () => Promise<Partial<Record<Sym, HlMarkTick>>> = readHlMarks): Promise<Partial<Record<Sym, HlMarkTick>>> {
  if (marks.data && Date.now() - marks.at <= maxAgeMs) return marks.data;
  if (marks.inflight) return marks.inflight;
  marks.inflight = read()
    .then((data) => {
      marks.data = data;
      marks.at = Date.now();
      return data;
    })
    .finally(() => {
      marks.inflight = null;
    });
  return marks.inflight;
}

const hhmm = (s: number) => new Date(s * 1000).toISOString().slice(11, 16);

/** Final candles only: a minute still in progress can still move. */
const finalOnly = (rows: VenueCandle[], nowSecs: number): VenueCandle[] => rows.filter((c) => Math.floor(c.time / 1000) + 60 <= nowSecs);

/**
 * Apply one Hyperliquid sample to a pool. Returns the receipt when this sample confirms the first touch. The caller
 * passes only samples that carry Hyperliquid's own time (`hlMarkUsable`).
 */
export function applyHlSample(m: StoredMarket, t: HlMarkTick & { hlTs: number; slot?: number }, nowSecs: number, w: VenueWatch = HL_WATCH): TouchProof | null {
  if (m.resolved || nowSecs >= m.endTs) return null;
  // Which part of the window was watched. `last` is written to disk only with other changes: a restart then sees a
  // gap that was in fact sampled, and judges it from trades, never the other way round.
  if (!m.hlCover) {
    m.hlCover = { first: nowSecs, last: nowSecs, gaps: [] };
    // The window's start before the first sample is a gap like any other (a pool is not watched from its creation).
    if (nowSecs - m.createdAt > HL_GAP_SECS) m.hlCover.gaps.push({ from: m.createdAt, to: nowSecs, state: "open", after: t.mark });
    markDirty();
  } else {
    if (nowSecs - m.hlCover.last > HL_GAP_SECS) {
      m.hlCover.gaps.push({ from: m.hlCover.last, to: nowSecs, state: "open", after: t.mark });
      markDirty();
    }
    m.hlCover.last = nowSecs;
  }
  const ext = updateExtremes(m, t.mark, t.mark);
  if (ext.minPx !== m.minPx || ext.maxPx !== m.maxPx) markDirty();
  m.minPx = ext.minPx;
  m.maxPx = ext.maxPx;
  m.samples = (m.samples ?? 0) + 1;
  m.lastSampleMs = Date.now();
  if (m.touch) {
    if (m.hlCross) {
      delete m.hlCross;
      markDirty();
    }
    return null;
  }
  const step = stepHlMark(m.hlCross, m.dir, m.strike, { mark: t.mark, oracle: t.oracle, hlTs: t.hlTs, readMs: t.readMs, endpoint: t.endpoint, ...(t.slot != null ? { slot: t.slot } : {}) }, nowSecs);
  if (Boolean(step.state.mark) !== Boolean(m.hlCross?.mark)) markDirty();
  m.hlCross = step.state;
  if (!step.fired) return null;
  const proof = hlTouchProof(step.fired, ext, nowSecs, w.source);
  m.touch = proof;
  delete m.hlCross;
  markDirty();
  return proof;
}

/** Rejects once `deadline` (unix ms) has passed: a slow candle read never holds a pass past its budget. */
function byDeadline<T>(p: Promise<T>, deadline: number): Promise<T> {
  const left = deadline - Date.now();
  if (left <= 0) return Promise.reject(new Error("candle budget spent"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("candle budget spent")), left);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** One read of the whole window, every stretch judged from it (the resolver: a pool may have many short gaps). */
function windowRead(m: StoredMarket, read: HlCandleRead): HlCandleRead {
  let rows: Promise<VenueCandle[]> | null = null;
  return async (sym, a, b) => {
    rows ??= read(sym, m.createdAt - 120, m.endTs + 120);
    return (await rows).filter((c) => {
      const s = Math.floor(c.time / 1000);
      return s >= a && s <= b;
    });
  };
}

/** Judge one stretch with no samples from the trade candles. Touch: the receipt (also set on the pool). */
async function judgeGap(m: StoredMarket, gap: { from: number; to: number; after?: number }, nowSecs: number, read: HlCandleRead, w: VenueWatch = HL_WATCH): Promise<{ kind: "touch"; proof: TouchProof } | { kind: "clear" | "open"; reason: string }> {
  const from = Math.max(gap.from, m.createdAt);
  const to = Math.min(gap.to, m.endTs);
  if (!(to > from)) return { kind: "clear", reason: "outside the window" };
  // The candle of the minute still in progress holds every trade up to the read, which is at or after `to`: it
  // covers the stretch's last part, so it is used as read (a later trade cannot fall inside the stretch).
  let rows: VenueCandle[] | null;
  try {
    rows = (await read(m.symbol, from - 60, to + 60)).filter((c) => Math.floor(c.time / 1000) <= nowSecs);
  } catch {
    rows = null;
  }
  const v = judgeGapFromTrades(m.dir, m.strike, from, to, rows, HL_TRADE_BAND_REL, w.check, gap.after ?? null);
  if (v.kind !== "touch") return v;
  const ext = updateExtremes(m, v.price, v.price);
  return { kind: "touch", proof: hlTradeProof(v.minute, v.price, ext, w.candleEndpoint, w.check.gapSource) };
}

/**
 * Sample every open Hyperliquid pool with one read (`ticks`, from keeper/core.ts; the same read feeds ./hl-risk). A gap
 * that has just closed is judged at once from the trade candles; what they cannot settle stays open for the resolver.
 * Every sample is applied first; then the new gaps are judged together, their candle reads at once and all within
 * `budgetMs`, so a slow venue never holds the pass (a read past the budget leaves its gap open, judged at expiry).
 */
export async function sampleHlMarkets(
  markets: StoredMarket[],
  ticks: Partial<Record<Sym, HlMarkTick & { slot?: number }>>,
  nowSecs: number,
  read: HlCandleRead = fetchHlCandles,
  w: VenueWatch = HL_WATCH,
  usable: (t: HlMarkTick | null | undefined) => t is HlMarkTick & { hlTs: number } = hlMarkUsable,
  budgetMs: number = HL_CANDLE_BUDGET_MS,
): Promise<{ market: StoredMarket; proof: TouchProof }[]> {
  const touches: { market: StoredMarket; proof: TouchProof }[] = [];
  const fresh: { m: StoredMarket; gaps: HlGap[] }[] = [];
  for (const m of markets) {
    if (m.venue !== w.venue || m.resolved || nowSecs >= m.endTs) continue;
    const t = ticks[m.symbol];
    if (!usable(t)) continue;
    // A stale read must not be recorded as "now".
    if (Date.now() - t.readMs > 15_000) continue;
    const gapsBefore = m.hlCover?.gaps.length ?? 0;
    const proof = applyHlSample(m, t, nowSecs, w);
    if (proof) touches.push({ market: m, proof });
    const gaps = (m.hlCover?.gaps ?? []).slice(gapsBefore);
    if (gaps.length > 0) fresh.push({ m, gaps });
  }
  if (fresh.length === 0) return touches;
  const deadline = Date.now() + budgetMs;
  const timed: HlCandleRead = (s, a, b) => byDeadline(read(s, a, b), deadline);
  await Promise.all(
    fresh.map(async ({ m, gaps }) => {
      for (const gap of gaps) {
        if (m.touch) break;
        const v = await judgeGap(m, gap, nowSecs, timed, w);
        if (v.kind === "touch") {
          gap.state = "touch";
          m.touch = v.proof;
          m.minPx = v.proof.min;
          m.maxPx = v.proof.max;
          delete m.hlCross;
          touches.push({ market: m, proof: v.proof });
        } else {
          gap.state = v.kind;
          gap.reason = v.reason;
        }
        markDirty();
      }
    }),
  );
  return touches;
}

/**
 * The halt-zone and crisis pulls for Hyperliquid pools, on Hyperliquid's prices and its own risk state (./hl-risk).
 * keeper/pull.ts `guardOpenPools` skips these pools; this is their twin. A touch's pull runs through `pullThenPublish`
 * as for Phoenix; one left over (a restart) is pulled here.
 */
export async function guardHlPools(markets: StoredMarket[], ticks: Partial<Record<Sym, HlMarkTick>>, now: number, w: VenueWatch = HL_WATCH): Promise<string[]> {
  const haltPct = haltPctFromEnv();
  const jobs: { m: StoredMarket; reason: PullReason; detail?: PullDetail }[] = [];
  const fresh: string[] = [];
  for (const m of markets) {
    if (m.venue !== w.venue) continue;
    if (m.resolved || now >= m.endTs) {
      if (m.pull?.state === "pending") {
        m.pull.state = "expired";
        markDirty();
      }
      continue;
    }
    if (m.pull) {
      if (m.pull.state === "pending") alertIfLate(m, now);
      if (m.pull.state === "pending" || (m.pull.state === "landed" && m.pull.redeemedUsdc == null)) jobs.push({ m, reason: m.pull.reason });
      continue;
    }
    if (adoptedEmpty(m)) continue;
    if (m.touch) {
      jobs.push({ m, reason: "touch" });
      fresh.push(m.name);
      continue;
    }
    const c = w.crisisNow(m.symbol, now);
    if (c) {
      jobs.push({ m, reason: "crisis", detail: { movePct: Math.round(c.movePct * 100) / 100, windowMins: c.windowMins ?? 5 } });
      fresh.push(m.name);
      continue;
    }
    if (!m.demo && w.volCrisis(m.symbol)) {
      jobs.push({ m, reason: "crisis", detail: {} });
      fresh.push(m.name);
      continue;
    }
    const t = ticks[m.symbol];
    if (!t || Date.now() - t.readMs > 15_000) continue;
    const h = haltCheck(m, t, haltPct);
    if (h?.halt) {
      console.log(`[keeper] HALT ${m.name}: ${w.name} ${w.price} ${h.distPct.toFixed(3)}% from the strike (halt distance ${h.haltPct.toFixed(3)}%)`);
      jobs.push({ m, reason: "halt-zone", detail: { distPct: Math.round(h.distPct * 100) / 100, haltPct: Math.round(h.haltPct * 100) / 100 } });
      fresh.push(m.name);
    }
  }
  await Promise.all(jobs.map((j) => pullKeeperLiquidity(j.m, j.reason, j.detail).catch(() => null)));
  if (jobs.length) flushStore();
  return fresh;
}

export type HlEvidence =
  | { side: "yes"; proof: TouchProof; via: string }
  | { side: "no"; coverage: CoverageProof; via: string }
  | { side: null; reason: string };

/**
 * What settles a Hyperliquid pool with no receipt on record (the resolver has already looked for one on chain):
 * the keeper's mark samples over the whole window, with every stretch it did not sample judged from trade candles.
 * YES from a confirmed trade touch in such a stretch (see `judgeGapFromTrades`). NO only when every stretch is settled,
 * the samples covered the rest, AND the trade candles over the whole window agree: every minute there, none within the
 * band of K. Anything less holds the pool (`side: null`).
 */
export async function weighHlWindow(m: StoredMarket, nowSecs: number, read: HlCandleRead = fetchHlCandles, w: VenueWatch = HL_WATCH): Promise<HlEvidence> {
  const cover = m.hlCover;
  if (!cover || m.minPx == null || m.maxPx == null) return { side: null, reason: `the keeper took no ${w.name} ${w.price} sample in this pool's window; needs review` };
  read = windowRead(m, read);
  const stretches: { gap: HlGap | null; from: number; to: number }[] = [];
  // A pool sampled before the start was recorded as a gap (older stores) still has its start judged.
  if (cover.first - m.createdAt > HL_GAP_SECS && !cover.gaps.some((g) => g.from <= m.createdAt)) stretches.push({ gap: null, from: m.createdAt, to: cover.first });
  for (const gap of cover.gaps) if (gap.state === "open") stretches.push({ gap, from: gap.from, to: gap.to });
  const lastSeen = Math.min(cover.last, m.endTs);
  if (m.endTs - lastSeen > HL_GAP_SECS) stretches.push({ gap: null, from: lastSeen, to: m.endTs });
  const open: string[] = [];
  for (const s of stretches) {
    const v = await judgeGap(m, { from: s.from, to: s.to, after: s.gap?.after }, nowSecs, read, w);
    if (v.kind === "touch") {
      if (s.gap) s.gap.state = "touch";
      markDirty();
      return { side: "yes", proof: v.proof, via: `the ${hhmm(v.proof.ts - 60)} UTC ${w.candleName}, in ${hhmm(s.from)}–${hhmm(s.to)} UTC when the keeper had no ${w.price} sample` };
    }
    if (v.kind === "clear") {
      if (s.gap) {
        s.gap.state = "clear";
        s.gap.reason = v.reason;
        markDirty();
      }
      continue;
    }
    open.push(`${hhmm(s.from)}–${hhmm(s.to)} UTC: ${v.reason}`);
  }
  if (open.length > 0) {
    return { side: null, reason: `${open.length} stretch(es) without a keeper ${w.price} sample that ${w.settles} cannot settle (${open[0]}); needs review` };
  }
  // No NO on the keeper's samples alone: the candles over the whole window must agree (security review H1).
  let rows: VenueCandle[] | null;
  try {
    rows = finalOnly(await read(m.symbol, m.createdAt - 60, m.endTs + 60), nowSecs);
  } catch {
    rows = null;
  }
  const whole = expectedOutcomeFromTrades({ dir: m.dir, strike: m.strike, createdAt: m.createdAt, endTs: m.endTs, touched: false }, rows, HL_TRADE_BAND_REL, w.check);
  if (whole.verdict !== "no") {
    return { side: null, reason: `the keeper's ${w.price} samples never reached K, but the ${w.check.candles} do not confirm a NO (${whole.reason}); needs review` };
  }
  const minutes = windowMinutes(m.createdAt, m.endTs);
  const filled = stretches.length;
  return {
    side: "no",
    coverage: { from: m.createdAt, to: m.endTs, minutes: minutes.length, low: m.minPx, high: m.maxPx, checkedAt: nowSecs },
    via: `the keeper's ${w.name} ${w.price} samples over the whole window${filled ? ` (${filled} stretch(es) without one settled from ${w.check.candles})` : ""}, none through K, and ${w.check.candles} over the window all more than ${(HL_TRADE_BAND_REL * 100).toFixed(1)}% from it`,
  };
}

export interface HlCheckRun {
  checked: number;
  disagreements: number;
  unknown: number;
  details: { pda: string; name: string; resolved: "yes" | "no"; reason: string }[];
}

/**
 * The cross-check: each Hyperliquid pool resolved in the last hour, re-derived from public trade candles
 * (src/lib/venues/hyperliquid-check.ts `crossCheckResolution`). The verdict is kept with the pool (`crossCheck`) and
 * shown on /proof; a disagreement is also logged and counted in /health's verifier figures. Never changes a pool's
 * side. A verdict of "agrees" or "disagrees" is final; "unknown" is read again until the lookback ends.
 */
export async function crossCheckHlPools(markets: StoredMarket[], now: number, read: HlCandleRead = fetchHlCandles): Promise<HlCheckRun> {
  const run: HlCheckRun = { checked: 0, disagreements: 0, unknown: 0, details: [] };
  for (const m of markets) {
    if (!isHlPool(m) || !m.resolved) continue;
    if (m.crossCheck && m.crossCheck.verdict !== "unknown") continue;
    if (now - Math.max(m.endTs, m.resolved.ts) > HL_CHECK_LOOKBACK_SECS) continue;
    let rows: VenueCandle[] | null;
    try {
      rows = finalOnly(await read(m.symbol, m.createdAt - 60, m.endTs + 60), now);
    } catch {
      rows = null;
    }
    const v = crossCheckResolution(
      { dir: m.dir, strike: m.strike, createdAt: m.createdAt, endTs: m.endTs, side: m.resolved.side, touch: m.touch ?? null },
      rows,
    );
    const check: CrossCheck = { verdict: v.verdict, reason: v.reason, checkedAt: now };
    m.crossCheck = check;
    markDirty();
    run.checked += 1;
    if (v.verdict === "unknown") run.unknown += 1;
    if (v.verdict === "disagrees") {
      run.disagreements += 1;
      run.details.push({ pda: m.pda, name: m.name, resolved: m.resolved.side, reason: v.reason });
    }
  }
  return run;
}

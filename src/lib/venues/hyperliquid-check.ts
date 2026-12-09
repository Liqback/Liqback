/**
 * The independent check of a Hyperliquid pool's outcome, from public data only (the Hyperliquid twin of
 * keeper/verifier.ts `expectedOutcome`, which reads Phoenix MARK candles).
 *
 * Hyperliquid liquidates on its mark price but publishes no mark-price history: its public 1-minute candles are
 * TRADE prices. Trades and the mark sit close together but are not the same series, so a candle that only just
 * reaches the strike cannot settle a touch either way. The rule, with `band` the relative distance (0.5% by
 * default) that trades and mark are taken never to be apart in a minute:
 *
 *   yes      a keeper touch receipt exists (it records the mark itself), or a candle wholly inside the window
 *            traded through the strike by more than the band
 *   no       every minute wholly inside the window has a candle, and none of them traded within the band of it
 *   unknown  anything else: a candle that came within the band, a gap, a failed read, or a cross only in a candle
 *            straddling the window's edge
 *
 * So a Hyperliquid pool is checked less tightly than a Phoenix one: a path that came within the band of the strike
 * without a receipt is "unknown", never a match and never a mismatch. The band is a starting figure: the keeper
 * should record its own mark samples beside the trade candles and set it from the widest gap seen
 * (docs/MULTI_VENUE.md).
 */
import type { Dir } from "../types";
import type { VenueCandle } from "./types";

export const HL_TRADE_BAND_REL = 0.005;
const MINUTE = 60;
const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);

export type Verdict = "yes" | "no" | "unknown";

export interface CheckPool {
  dir: Dir;
  strike: number;
  /** Unix seconds. */
  createdAt: number;
  endTs: number;
  /** A keeper touch receipt exists for the pool. */
  touched: boolean;
}

export function expectedOutcomeFromTrades(
  pool: CheckPool,
  candles: Pick<VenueCandle, "time" | "low" | "high" | "basis">[] | null,
  band: number = HL_TRADE_BAND_REL,
): { verdict: Verdict; reason: string; minute?: number; price?: number } {
  if (pool.touched) return { verdict: "yes", reason: "a keeper touch receipt exists" };
  if (candles == null) return { verdict: "unknown", reason: "the candles could not be read" };
  if (candles.some((c) => c.basis !== "trade")) return { verdict: "unknown", reason: "these are not trade candles" };
  const K = pool.strike;
  const dn = pool.dir === "DN";
  // How far through the strike a candle traded (> 0: through), relative to the strike.
  const depth = (c: Pick<VenueCandle, "low" | "high">) => (dn ? (K - c.low) / K : (c.high - K) / K);
  const firstFull = Math.ceil(pool.createdAt / MINUTE) * MINUTE;
  const lastFullEnd = Math.floor(pool.endTs / MINUTE) * MINUTE;
  const byMinute = new Map<number, Pick<VenueCandle, "low" | "high">>();
  for (const c of candles) {
    const t = Math.floor(Number(c.time) / 1000);
    if (Number.isFinite(t)) byMinute.set(t - (t % MINUTE), c);
  }
  let missing = 0;
  let near = 0;
  for (let t = firstFull; t + MINUTE <= lastFullEnd; t += MINUTE) {
    const c = byMinute.get(t);
    if (!c) {
      missing += 1;
      continue;
    }
    const d = depth(c);
    if (d > band) {
      const price = dn ? c.low : c.high;
      return { verdict: "yes", reason: `the ${hhmm(t)} UTC candle traded ${(d * 100).toFixed(2)}% through ${K}`, minute: t, price };
    }
    if (d > -band) near += 1;
  }
  const edges = [firstFull - MINUTE, lastFullEnd].map((t) => byMinute.get(t)).filter((c): c is Pick<VenueCandle, "low" | "high"> => Boolean(c));
  if (edges.some((c) => depth(c) > -band)) return { verdict: "unknown", reason: "only a candle straddling the window's edge came near the strike" };
  if (near > 0) return { verdict: "unknown", reason: `${near} minute(s) traded within ${(band * 100).toFixed(1)}% of the strike: trades cannot settle it` };
  if (missing > 0) return { verdict: "unknown", reason: `${missing} minute(s) of the window have no candle` };
  return { verdict: "no", reason: `every minute of the window is covered and none traded within ${(band * 100).toFixed(1)}% of the strike` };
}

// ---- gaps in the keeper's mark samples ------------------------------------------------------------------------

/**
 * What the trade candles say about a stretch [from, to] (unix seconds) in which the keeper took no mark sample, inside
 * a pool's window. The same rule as a Phoenix gap (filled from candles), with Hyperliquid's band because its candles are
 * trades:
 *
 *   touch   a minute wholly inside the stretch traded through K by more than the band (the receipt is that candle's)
 *   clear   every minute overlapping the stretch has a candle, and none came within the band of K
 *   open    anything else: a missing minute, a minute within the band, or a cross only in a minute that straddles the
 *           stretch's edge. An open stretch is never a NO: the resolver holds the pool for review.
 */
export type GapVerdict = { kind: "touch"; minute: number; price: number; reason: string } | { kind: "clear"; reason: string } | { kind: "open"; reason: string };

export function judgeGapFromTrades(
  dir: Dir,
  strike: number,
  from: number,
  to: number,
  candles: Pick<VenueCandle, "time" | "low" | "high" | "basis">[] | null,
  band: number = HL_TRADE_BAND_REL,
): GapVerdict {
  if (candles == null) return { kind: "open", reason: "the trade candles could not be read" };
  if (!(to > from)) return { kind: "clear", reason: "no time without a sample" };
  const whole = expectedOutcomeFromTrades({ dir, strike, createdAt: from, endTs: to, touched: false }, candles, band);
  if (whole.verdict === "yes" && whole.minute != null && whole.price != null) return { kind: "touch", minute: whole.minute, price: whole.price, reason: whole.reason };
  // Every minute that overlaps the stretch, edges included, must be there: an edge minute is half the stretch.
  const have = new Set(candles.map((c) => Math.floor(Number(c.time) / 1000 / MINUTE) * MINUTE));
  let missing = 0;
  for (let t = Math.floor(from / MINUTE) * MINUTE; t < to; t += MINUTE) if (!have.has(t)) missing += 1;
  if (missing > 0) return { kind: "open", reason: `${missing} minute(s) of ${hhmm(from)}–${hhmm(to)} UTC have no trade candle` };
  if (whole.verdict === "no") return { kind: "clear", reason: whole.reason };
  return { kind: "open", reason: whole.reason };
}

// ---- the cross-check of a resolved pool ------------------------------------------------------------------------

export interface ResolvedPool extends Omit<CheckPool, "touched"> {
  side: "yes" | "no";
  /** The keeper's receipt, when the pool resolved on one. */
  touch: { source: string; price: number; ts: number; confirmTs?: number; markTs?: number; confirmMarkTs?: number } | null;
}

export interface CrossCheckVerdict {
  verdict: "agrees" | "disagrees" | "unknown";
  reason: string;
}

/**
 * The independent re-derivation of a resolved Hyperliquid pool from public trade candles (docs/MULTI_VENUE.md §5).
 * The pool resolved on the keeper's own mark samples, which nobody else can read back; this says whether the public
 * trades agree within the band, and is shown on /proof whatever it finds.
 *
 *   YES on a mark receipt   agrees when a trade in the receipt's minute(s) came within the band of K; disagrees when every
 *                           one of those minutes has a candle and all of them stayed further than the band from K
 *   YES on a trade candle   agrees when that candle traded through K by more than the band
 *   NO, or YES with none    the window rule above: trades through K by more than the band contradict a NO; a window
 *                           with every minute present and none within the band contradicts a YES
 *
 * "unknown" is never a disagreement: it is shown as "trades cannot settle it", with the reason.
 */
export function crossCheckResolution(pool: ResolvedPool, candles: Pick<VenueCandle, "time" | "low" | "high" | "basis">[] | null, band: number = HL_TRADE_BAND_REL): CrossCheckVerdict {
  if (candles == null) return { verdict: "unknown", reason: "the trade candles could not be read" };
  if (candles.some((c) => c.basis !== "trade")) return { verdict: "unknown", reason: "these are not trade candles" };
  const K = pool.strike;
  const dn = pool.dir === "DN";
  const pct = (band * 100).toFixed(1);
  const byMinute = new Map<number, Pick<VenueCandle, "low" | "high">>();
  for (const c of candles) {
    const t = Math.floor(Number(c.time) / 1000);
    if (Number.isFinite(t)) byMinute.set(t - (t % MINUTE), c);
  }
  const depth = (c: Pick<VenueCandle, "low" | "high">) => (dn ? (K - c.low) / K : (c.high - K) / K);
  const r = pool.touch;
  if (pool.side === "yes" && r && r.source !== "hyperliquid-trade") {
    // The receipt's own minutes, on Hyperliquid's clock when it gave one.
    const first = r.markTs ?? r.ts;
    const last = r.confirmMarkTs ?? r.confirmTs ?? first;
    const minutes: number[] = [];
    for (let t = Math.floor(first / MINUTE) * MINUTE; t <= last; t += MINUTE) minutes.push(t);
    let seen = 0;
    for (const t of minutes) {
      const c = byMinute.get(t);
      if (!c) continue;
      seen += 1;
      if (depth(c) > -band) return { verdict: "agrees", reason: `trades in the ${hhmm(t)} UTC minute came within ${pct}% of ${K}, where the keeper's mark sample was ${r.price}` };
    }
    if (seen < minutes.length) return { verdict: "unknown", reason: `the receipt's minute has no trade candle` };
    const c = byMinute.get(minutes[0])!;
    return {
      verdict: "disagrees",
      reason: `the keeper's receipt has the mark at ${r.price} at ${hhmm(minutes[0])} UTC, but trades that minute stayed more than ${pct}% from ${K} (${dn ? "low" : "high"} ${dn ? c.low : c.high})`,
    };
  }
  if (pool.side === "yes" && r) {
    const t = Math.floor(r.ts / MINUTE) * MINUTE - MINUTE; // a trade receipt is stamped at its minute's end
    const c = byMinute.get(t);
    if (!c) return { verdict: "unknown", reason: "the receipt's minute has no trade candle" };
    return depth(c) > band
      ? { verdict: "agrees", reason: `the ${hhmm(t)} UTC candle traded through ${K} by more than ${pct}%` }
      : { verdict: "disagrees", reason: `the receipt's ${hhmm(t)} UTC candle did not trade through ${K} by more than ${pct}%` };
  }
  const w = expectedOutcomeFromTrades({ dir: pool.dir, strike: K, createdAt: pool.createdAt, endTs: pool.endTs, touched: false }, candles, band);
  if (w.verdict === "unknown") return { verdict: "unknown", reason: w.reason };
  return w.verdict === pool.side
    ? { verdict: "agrees", reason: w.reason }
    : { verdict: "disagrees", reason: `resolved ${pool.side.toUpperCase()}, but ${w.reason}` };
}

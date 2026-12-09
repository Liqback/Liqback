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
): { verdict: Verdict; reason: string } {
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
    if (d > band) return { verdict: "yes", reason: `the ${new Date(t * 1000).toISOString().slice(11, 16)} UTC candle traded ${(d * 100).toFixed(2)}% through ${K}` };
    if (d > -band) near += 1;
  }
  const edges = [firstFull - MINUTE, lastFullEnd].map((t) => byMinute.get(t)).filter((c): c is Pick<VenueCandle, "low" | "high"> => Boolean(c));
  if (edges.some((c) => depth(c) > -band)) return { verdict: "unknown", reason: "only a candle straddling the window's edge came near the strike" };
  if (near > 0) return { verdict: "unknown", reason: `${near} minute(s) traded within ${(band * 100).toFixed(1)}% of the strike: trades cannot settle it` };
  if (missing > 0) return { verdict: "unknown", reason: `${missing} minute(s) of the window have no candle` };
  return { verdict: "no", reason: `every minute of the window is covered and none traded within ${(band * 100).toFixed(1)}% of the strike` };
}

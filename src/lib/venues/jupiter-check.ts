/**
 * What can be re-derived about a resolved Jupiter pool, and how (docs/MULTI_VENUE.md §9b). Pure: no I/O.
 *
 * Jupiter publishes no history of its dovesAg oracle, so nobody can read back the prices a Jupiter pool resolved on.
 * Two checks are made instead, and /proof shows what they find:
 *
 *   1. The keeper's own record. A YES receipt names two oracle reads (price, on-chain publish time, account, slot) that
 *      must both be through the strike, on two different publish times, at least PERSIST_MS apart on the keeper's clock,
 *      the confirming slot not before the first. A NO must have the keeper's sampled path (min and max) on the safe side
 *      of the strike. A record that breaks its own rule DISAGREES.
 *   2. Pyth's 1-minute candles (src/lib/venues/pyth-candles.ts), within the band, by the same rules as Hyperliquid's
 *      trade candles (`crossCheckResolution` with `JUP_PYTH`). Pyth is one of the oracle's sources, not the oracle.
 *      Without a Pyth key on the keeper this part is "unknown".
 *
 * What neither can show: that the account held those values at those slots. Reading that back needs the oracle
 * account's update transactions from an archive node, which nothing here does.
 */
import { PERSIST_MS } from "../engine/barrier";
import type { CrossCheck, Dir, TouchProof } from "../types";
import { crossCheckResolution, HL_TRADE_BAND_REL, JUP_PYTH, type CrossCheckVerdict } from "./hyperliquid-check";
import type { VenueCandle } from "./types";

export interface JupResolvedPool {
  dir: Dir;
  strike: number;
  createdAt: number;
  endTs: number;
  side: "yes" | "no";
  touch: TouchProof | null;
  /** The keeper's sampled oracle path over the window (null: never sampled). */
  minPx: number | null;
  maxPx: number | null;
}

const through = (dir: Dir, K: number, px: number) => (dir === "DN" ? px <= K : px >= K);

/** Check 1: does the keeper's own record follow its rule? `null`: nothing in it to check. */
export function jupRecordCheck(p: JupResolvedPool): CrossCheckVerdict | null {
  const K = p.strike;
  const r = p.touch;
  if (p.side === "yes") {
    if (!r || r.source !== "jupiter-oracle") return null;
    const bad: string[] = [];
    if (!through(p.dir, K, r.price)) bad.push(`its first read ${r.price} is not through ${K}`);
    if (r.confirmPx == null || !through(p.dir, K, r.confirmPx)) bad.push(`its confirming read ${r.confirmPx ?? "is missing and"} is not through ${K}`);
    if (r.markTs == null || r.confirmMarkTs == null || !(r.confirmMarkTs > r.markTs)) bad.push("its two reads do not carry two different on-chain publish times");
    if (r.confirmTs == null || (r.confirmTs - r.ts) * 1000 < PERSIST_MS) bad.push(`its two reads are less than ${PERSIST_MS / 1000} s apart`);
    if (r.slot != null && r.confirmSlot != null && r.confirmSlot < r.slot) bad.push("its confirming slot is before the first");
    if (!r.endpoint?.startsWith("solana:")) bad.push("it names no oracle account");
    return bad.length
      ? { verdict: "disagrees", reason: `the keeper's receipt breaks its own touch rule: ${bad.join("; ")}` }
      : { verdict: "agrees", reason: `the keeper's receipt holds two oracle reads through ${K}, at publish times ${r.markTs} and ${r.confirmMarkTs}` };
  }
  if (p.minPx == null || p.maxPx == null) return null;
  const reached = p.dir === "DN" ? p.minPx <= K : p.maxPx >= K;
  return reached
    ? { verdict: "disagrees", reason: `resolved NO, but the keeper's own oracle samples reached ${p.dir === "DN" ? p.minPx : p.maxPx}, through ${K}` }
    : { verdict: "agrees", reason: `the keeper's oracle samples stayed ${p.dir === "DN" ? `above ${K} (low ${p.minPx})` : `below ${K} (high ${p.maxPx})`}` };
}

/**
 * Both checks, as one verdict for /proof: a record that breaks its rule disagrees whatever Pyth says; otherwise Pyth's
 * verdict, with the record's finding in the reason. "unknown" when Pyth cannot settle it (or was not read).
 */
export function jupCrossCheck(p: JupResolvedPool, pyth: Pick<VenueCandle, "time" | "low" | "high" | "basis">[] | null, pythError: string | null, nowSecs: number, band: number = HL_TRADE_BAND_REL): CrossCheck {
  const own = jupRecordCheck(p);
  if (own?.verdict === "disagrees") return { ...own, checkedAt: nowSecs };
  const ownWords = own ? `${own.reason}; ` : "";
  if (pyth == null) {
    return { verdict: "unknown", reason: `${ownWords}Pyth could not be read (${pythError ?? "no answer"})`, checkedAt: nowSecs };
  }
  const v = crossCheckResolution({ dir: p.dir, strike: p.strike, createdAt: p.createdAt, endTs: p.endTs, side: p.side, touch: p.touch }, pyth, band, JUP_PYTH);
  return { verdict: v.verdict, reason: `${ownWords}${v.reason}`, checkedAt: nowSecs };
}

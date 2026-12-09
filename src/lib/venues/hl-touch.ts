/**
 * The touch rule for a Hyperliquid pool, on Hyperliquid's mark price as the keeper samples it (owner's decision,
 * Dec 8 2026: "Mark price, cross-check"). Pure: no I/O.
 *
 * Phoenix's rule (src/lib/engine/barrier.ts `stepTouch`) has two arms: (a) the mark, (b) two feeds that agree. A
 * Hyperliquid pool has only arm (a): Hyperliquid liquidates on its mark, and that is the price the pool settles on.
 * The oracle is read with the mark and written into the receipt, but it never decides. The persistence is Phoenix's:
 * the mark at or through K in consecutive samples at least PERSIST_MS apart on our clock, none of them more than
 * PERSIST_MAX_GAP_MS after the last, and the two deciding samples in answers Hyperliquid sent on DIFFERENT seconds (its
 * Date header), so the receipt names two answers Hyperliquid gave, not one answer read twice. That header is a response
 * time: it shows each answer was fresh, not when Hyperliquid computed the mark, and nobody can read it back later.
 *
 * Every sample that decides a touch goes into the receipt: the first (price `px`, our time `ts`, Hyperliquid's response
 * time `mts`) and the confirming one (`cpx`, `cts`, `cmts`), with the endpoint both were read from (`ep`).
 */
import { PERSIST_MAX_GAP_MS, PERSIST_MS } from "../engine/barrier";
import type { Dir, TouchProof } from "../types";

export interface HlSample {
  mark: number;
  oracle: number;
  /** When Hyperliquid's server sent the answer (its Date header, unix s); Jupiter: the oracle's publish time. */
  hlTs: number;
  /** Our clock when the answer arrived (unix ms): orders samples and measures PERSIST_MS. */
  readMs: number;
  endpoint: string;
  /** Jupiter: the Solana slot the read was answered at (written into the receipt). */
  slot?: number;
}

export interface HlCrossStart {
  /** Our clock at the sample (unix ms). */
  atMs: number;
  /** Our clock at the sample (unix s), as a receipt's `ts`. */
  ts: number;
  mark: number;
  oracle: number;
  hlTs: number;
  endpoint: string;
  slot?: number;
}

/** What the rule carries from one sample to the next (kept with the market, so a restart keeps it). */
export interface HlCrossState {
  lastMs?: number;
  mark?: HlCrossStart;
}

export interface HlFired {
  first: HlCrossStart;
  confirm: { price: number; atMs: number; hlTs: number; slot?: number };
}

export const hlThrough = (dir: Dir, strike: number, px: number): boolean => (dir === "DN" ? px <= strike : px >= strike);

/**
 * Fold one sample into the cross state. `state` is not modified; the new state is returned. A repeat (not newer than
 * the last sample counted) changes nothing.
 */
export function stepHlMark(
  state: HlCrossState | undefined,
  dir: Dir,
  strike: number,
  s: HlSample,
  nowSecs: number,
): { state: HlCrossState; through: boolean; fired: HlFired | null } {
  const prev = state ?? {};
  if (!(s.mark > 0) || !Number.isFinite(s.readMs) || !Number.isFinite(s.hlTs)) return { state: prev, through: false, fired: null };
  if (prev.lastMs != null && s.readMs <= prev.lastMs) return { state: prev, through: false, fired: null };
  const through = hlThrough(dir, strike, s.mark);
  const next: HlCrossState = { lastMs: s.readMs };
  if (!through) return { state: next, through, fired: null };
  const fresh = prev.lastMs == null || s.readMs - prev.lastMs <= PERSIST_MAX_GAP_MS;
  const open = fresh ? prev.mark : undefined;
  if (!open) {
    next.mark = { atMs: s.readMs, ts: nowSecs, mark: s.mark, oracle: s.oracle, hlTs: s.hlTs, endpoint: s.endpoint, ...(s.slot != null ? { slot: s.slot } : {}) };
    return { state: next, through, fired: null };
  }
  next.mark = open;
  const held = s.readMs - open.atMs >= PERSIST_MS && s.hlTs > open.hlTs;
  return { state: next, through, fired: held ? { first: open, confirm: { price: s.mark, atMs: s.readMs, hlTs: s.hlTs, ...(s.slot != null ? { slot: s.slot } : {}) } } : null };
}

/**
 * The receipt for a fired touch. `min`/`max` are the pool's mark path including this sample. The same rule settles a
 * Jupiter pool on its oracle (`source` "jupiter-oracle", keeper/jup-watch.ts), whose receipt adds the two slots.
 */
export function hlTouchProof(f: HlFired, ext: { minPx: number; maxPx: number }, nowSecs: number, source: "hyperliquid-mark" | "jupiter-oracle" = "hyperliquid-mark"): TouchProof {
  return {
    price: f.first.mark,
    source,
    ts: f.first.ts,
    mark: f.first.mark,
    oracle: f.first.oracle,
    min: ext.minPx,
    max: ext.maxPx,
    simulated: false,
    rule: "mark",
    confirmTs: nowSecs,
    confirmPx: f.confirm.price,
    markTs: f.first.hlTs,
    confirmMarkTs: f.confirm.hlTs,
    endpoint: f.first.endpoint,
    ...(f.first.slot != null ? { slot: f.first.slot } : {}),
    ...(f.confirm.slot != null ? { confirmSlot: f.confirm.slot } : {}),
  };
}

/**
 * The receipt for a touch found in a trade candle while the keeper had no samples (a gap), stamped at the end of that
 * minute. `mark` and `oracle` hold the candle's price: the source (`hyperliquid-trade`) says it is a trade, not a mark.
 */
export function hlTradeProof(minute: number, price: number, ext: { minPx: number; maxPx: number }, endpoint: string, source: "hyperliquid-trade" | "jupiter-pyth" = "hyperliquid-trade"): TouchProof {
  return { price, source, ts: minute + 60, mark: price, oracle: price, min: ext.minPx, max: ext.maxPx, simulated: false, endpoint };
}

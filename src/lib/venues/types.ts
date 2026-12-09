/**
 * The venue layer (MULTI_VENUE). Everything Liqback needs from a perp venue, read-only:
 *
 *   positions(account)        a wallet's open SOL/BTC/ETH perps, with the venue's liquidation price
 *   markPrice(symbol)         the price the venue liquidates on, now (and its oracle)
 *   candles(symbol, from, to) 1-minute history for an independent touch check, and which price it is
 *   liquidationFills(symbol)  recent liquidations, for the tape (null: the venue publishes no such feed)
 *   liqPrice(raw)             the liquidation price of one raw position: the venue's own figure, and ours
 *                             worked out from the same read where the venue publishes its formula
 *
 * Phoenix (./phoenix) wraps the code the site and keeper already run, unchanged. Hyperliquid (./hyperliquid)
 * is read-only behind VENUES.HYPERLIQUID_ENABLED. Cover itself settles on Solana devnet pm-AMM whatever the venue.
 */
import type { PositionsRead } from "../server/phoenix-positions";
import type { Side, Sym, VenueId } from "../types";

export type { PositionsRead, VenueId };

/** The venue's price now. `sourceMs` is the venue's own time for it, when it gives one. */
export interface VenueTick {
  symbol: Sym;
  mark: number;
  oracle: number;
  /** Our clock when read (unix ms). */
  ts: number;
  sourceMs?: number;
}

/**
 * Which price a venue's public candles follow. A touch checked on "mark" candles is checked on the price the venue
 * liquidates on (Phoenix, Pacifica). On "trade" candles it is not (Hyperliquid): the checker needs a band
 * (./hyperliquid-check). "none": the venue publishes no history of the price it liquidates on (Jupiter's oracle), so
 * `candles` answers an empty list and only the keeper's own samples could judge a touch.
 */
/** "pyth": Pyth Benchmarks 1-minute candles, read to check Jupiter pools (src/lib/venues/pyth-candles.ts). */
export type CandleBasis = "mark" | "trade" | "pyth" | "none";

/** One 1-minute candle, the same shape for every venue. */
export interface VenueCandle {
  /** Start of the minute, unix ms. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  basis: CandleBasis;
}

/** One liquidation fill, for the tape. */
export interface VenueLiquidation {
  symbol: Sym;
  /** The side of the position that was liquidated. */
  liquidated: Side;
  /** Unix seconds. */
  ts: number;
  baseQty: number;
  notionalUsd: number;
  /** A transaction signature or hash. */
  ref: string;
}

/**
 * A liquidation price and where it came from. `reported` is the venue's own figure (null: the venue says there is
 * none); `computed` is ours from the same read, or null where the venue does not publish a formula we can follow.
 * `price` is the one Liqback uses: the venue's own.
 */
export interface LiqRead {
  price: number | null;
  reported: number | null;
  computed: number | null;
  /** True when ours and the venue's agree within LIQ_AGREE_REL (both "none" agrees); null when ours was not worked out. */
  agrees: boolean | null;
}

/** Our liquidation price and the venue's agree when within this relative difference (0.01%). */
export const LIQ_AGREE_REL = 1e-4;

export interface Venue<Raw = unknown> {
  id: VenueId;
  /** As a person reads it: "Phoenix", "Hyperliquid". */
  name: string;
  /** Where the venue's positions live. Cover is always on Solana devnet. */
  chain: string;
  /** True when `account` is an address this venue's positions are read by. */
  isAccount(account: string): boolean;
  positions(account: string): Promise<PositionsRead>;
  markPrice(symbol: Sym): Promise<VenueTick | null>;
  candleBasis: CandleBasis;
  candles(symbol: Sym, startSec: number, endSec: number): Promise<VenueCandle[]>;
  /** Liquidations at or after `sinceSec`, newest first; null when the venue has no public liquidation feed. */
  liquidationFills(symbol: Sym, sinceSec: number): Promise<VenueLiquidation[] | null>;
  liqPrice(raw: Raw): LiqRead;
}

/**
 * Compare two liquidation prices (see LiqRead). `computed` undefined: not worked out (the venue publishes no
 * formula), so `agrees` is null. Worked out, "none" (null) agrees with the venue's "none".
 */
export function liqRead(reported: number | null, computed?: number | null): LiqRead {
  const ok = (x: number | null | undefined) => (x != null && Number.isFinite(x) && x > 0 ? x : null);
  const r = ok(reported);
  const c = ok(computed);
  const agrees =
    computed === undefined ? null : r == null || c == null ? r == null && c == null : Math.abs(r - c) / r <= LIQ_AGREE_REL;
  return { price: r, reported: r, computed: c, agrees };
}

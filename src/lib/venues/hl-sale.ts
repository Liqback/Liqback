/**
 * Selling cover on a Hyperliquid position, the page's side (VENUES.HYPERLIQUID_ENABLED, off). The steps are
 * Activate's and Guardian's own (src/lib/use-cover.ts, src/lib/guardian/buy.ts); what differs by venue is here, so
 * both read it the same way:
 *
 * - whether the page sells cover on a position at all, and the account the keeper reads it from (a 0x account);
 * - the price a Hyperliquid cover is held and floored on: Hyperliquid's mark and oracle as the keeper last read
 *   them (/state `hlRisk`), never Phoenix's;
 * - the keeper's own refusal for the asset on Hyperliquid, word for word, and no 24-hour window;
 * - the model floor's σ and multiplier for a Hyperliquid pool: Hyperliquid's σ, with no busy-side or mode surcharge
 *   (the keeper seeds Hyperliquid pools the same way, keeper/core.ts `findOrCreateHlMarket`).
 *
 * The keeper checks all of this again on its own read before it opens or names a pool, and reads the position from
 * Hyperliquid itself: the page never decides alone.
 */
import { VENUES, type VenueFlags } from "../../config/venues";
import { DEFAULT_VOL } from "../engine/barrier";
import { isSolanaAddress } from "../engine/guards";
import { floorMultFrom, sigmaEffFrom, spotTowardStrike } from "../engine/model-floor";
import { modePriceMult } from "../risk/modes";
import { floorMult } from "../risk/pricing";
import type { DurationPreset, KeeperMarket, KeeperState, PerpPosition, PoolVenueId, PriceTick, Sym } from "../types";
import { isEvmAddress } from "./meta";

/** No sale on a Hyperliquid price older than this (R-DATA-1's 10 s, as the keeper's HL_SALE_STALE_MS). */
export const HL_SALE_STALE_SECS = 10;

/** The keeper's words for a 24-hour window on a Hyperliquid position (keeper/core.ts `findOrCreateHlMarket`). */
export const HL_NO_DAY_COVER = "24-hour cover is not offered on Hyperliquid positions yet. Pick a shorter window.";

/**
 * The venue whose pools sell cover on this position, or null when the page sells none for it. A typed-in position
 * (Any position mode, src/config/any-position.ts) is sold on Phoenix pools: its cover pays on Phoenix's price.
 */
export function saleVenue(p: Pick<PerpPosition, "source">, flags: VenueFlags = VENUES): PoolVenueId | null {
  if (p.source === "phoenix-live" || p.source === "simulated" || p.source === "declared") return "phoenix";
  if (p.source === "hyperliquid-live" && flags.HYPERLIQUID_ENABLED) return "hyperliquid";
  return null;
}

/** The account the keeper reads a live position from (base58 on Phoenix, 0x in lower case on Hyperliquid), or null. */
export function saleAuthority(p: Pick<PerpPosition, "source" | "authority">): string | null {
  if (p.source === "phoenix-live") return isSolanaAddress(p.authority) ? p.authority : null;
  if (p.source === "hyperliquid-live") return isEvmAddress(p.authority) ? p.authority.trim().toLowerCase() : null;
  return null;
}

/** Hyperliquid's last mark and oracle on /state, as a tick the model floor reads; null without both. */
export function hlTick(keeper: Pick<KeeperState, "hlRisk"> | null | undefined, symbol: Sym): Pick<PriceTick, "mark" | "oracle"> | null {
  const r = keeper?.hlRisk?.[symbol];
  if (!r || r.mark == null || !(r.mark > 0)) return null;
  // An oracle missing from the read leaves the mark alone to stand for it (spotTowardStrike takes the usable feeds).
  return { mark: r.mark, oracle: r.oracle != null && r.oracle > 0 ? r.oracle : r.mark };
}

/** Why no Hyperliquid price can be sold on right now (the keeper's words, keeper/hl-risk.ts `hlFeedBlock`), or null. */
export function hlFeedBlocker(keeper: Pick<KeeperState, "hlRisk"> | null | undefined, symbol: Sym): string | null {
  if (keeper && !keeper.hlRisk) return "The keeper is not selling Hyperliquid cover right now.";
  const r = keeper?.hlRisk?.[symbol];
  if (!r || r.mark == null || !(r.mark > 0) || r.feedAgeSecs == null) return `No live ${symbol} price from Hyperliquid right now.`;
  if (r.feedAgeSecs > HL_SALE_STALE_SECS) return `The ${symbol} price from Hyperliquid is more than ${HL_SALE_STALE_SECS} s old.`;
  return null;
}

/** Why the keeper sells no Hyperliquid cover on this asset and window now (its own words), or null. */
export function hlSaleHold(keeper: Pick<KeeperState, "hlRisk"> | null | undefined, symbol: Sym, duration: DurationPreset): string | null {
  if (duration === "24h") return HL_NO_DAY_COVER;
  return keeper?.hlRisk?.[symbol]?.block ?? null;
}

/** σ_eff for the model floor on a Hyperliquid pool: max(base σ, what the keeper reports for Hyperliquid). */
export function hlSigma(keeper: Pick<KeeperState, "hlRisk"> | null | undefined, symbol: Sym): number {
  const reported = keeper?.hlRisk?.[symbol]?.sigmaEff;
  const base = DEFAULT_VOL[symbol];
  return typeof reported === "number" && Number.isFinite(reported) ? Math.max(base, reported) : base;
}

/**
 * The model floor's inputs for a pool, by the venue that settles it: the feed nearest the trigger, σ_eff and the
 * multiplier. A Hyperliquid pool reads Hyperliquid's (no busy-side or mode surcharge, as the keeper seeds it); every
 * other pool reads Phoenix's, exactly as before.
 */
export function floorInputs(
  pool: Pick<KeeperMarket, "symbol" | "dir" | "demo" | "venue">,
  keeper: Pick<KeeperState, "risk" | "hlRisk"> | null | undefined,
  prices: Partial<Record<Sym, Pick<PriceTick, "mark" | "oracle">>>,
): { spot: number | null; sigma: number; mult: number } {
  if (pool.venue === "hyperliquid") {
    return { spot: spotTowardStrike(pool.dir, hlTick(keeper, pool.symbol)), sigma: hlSigma(keeper, pool.symbol), mult: floorMult(false, 1, modePriceMult(null, false)) };
  }
  return { spot: spotTowardStrike(pool.dir, prices[pool.symbol]), sigma: sigmaEffFrom(keeper, pool.symbol), mult: floorMultFrom(keeper, pool) };
}

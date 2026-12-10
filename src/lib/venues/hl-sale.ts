/**
 * Selling cover on a Hyperliquid or Jupiter position, the page's side (VENUES.HYPERLIQUID_ENABLED and
 * VENUES.JUPITER_ENABLED, both off). Every helper takes the venue last (Hyperliquid by default) and reads that venue's
 * view on /state (`hlRisk`, `jupRisk`); what is said below of Hyperliquid holds for Jupiter on its oracle. The steps are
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
import { floorMultFrom, leadFrom, sigmaEffFrom, spotTowardStrike } from "../engine/model-floor";
import { modePriceMult } from "../risk/modes";
import { floorMult } from "../risk/pricing";
import type { DurationPreset, KeeperMarket, KeeperState, PerpPosition, PoolVenueId, PriceTick, Sym } from "../types";
import { isEvmAddress } from "./meta";

/** No sale on a Hyperliquid price older than this (R-DATA-1's 10 s, as the keeper's HL_SALE_STALE_MS). */
export const HL_SALE_STALE_SECS = 10;

/** The keeper's words for a 24-hour window on a Hyperliquid position (keeper/core.ts `findOrCreateHlMarket`). */
export const HL_NO_DAY_COVER = "24-hour cover is not offered on Hyperliquid positions yet. Pick a shorter window.";
/** The same, on a Jupiter position. */
export const JUP_NO_DAY_COVER = "24-hour cover is not offered on Jupiter positions yet. Pick a shorter window.";

/** A venue whose pools settle on a price the keeper samples itself (not Phoenix's). */
export type SampledVenue = "hyperliquid" | "jupiter";
const NAME: Record<SampledVenue, string> = { hyperliquid: "Hyperliquid", jupiter: "Jupiter" };
type VenueView = Pick<KeeperState, "hlRisk" | "jupRisk">;
/** The keeper's view of a venue's prices and risk on /state. */
const viewOf = (keeper: VenueView | null | undefined, venue: SampledVenue) => (venue === "jupiter" ? keeper?.jupRisk : keeper?.hlRisk);

/**
 * The venue whose pools sell cover on this position, or null when the page sells none for it. A typed-in position
 * (Any position mode, src/config/any-position.ts) is sold on Phoenix pools: its cover pays on Phoenix's price.
 */
export function saleVenue(p: Pick<PerpPosition, "source">, flags: VenueFlags = VENUES): PoolVenueId | null {
  if (p.source === "phoenix-live" || p.source === "simulated" || p.source === "declared") return "phoenix";
  if (p.source === "hyperliquid-live" && flags.HYPERLIQUID_ENABLED) return "hyperliquid";
  if (p.source === "jupiter-live" && flags.JUPITER_ENABLED) return "jupiter";
  return null;
}

/** "Hyperliquid", "Jupiter", "Phoenix": the venue's name, for the words the page says. */
export const saleVenueName = (venue: PoolVenueId): string => (venue === "phoenix" ? "Phoenix" : NAME[venue]);

/** The account the keeper reads a live position from (base58 on Phoenix and Jupiter, 0x in lower case on Hyperliquid), or null. */
export function saleAuthority(p: Pick<PerpPosition, "source" | "authority">): string | null {
  if (p.source === "phoenix-live" || p.source === "jupiter-live") return isSolanaAddress(p.authority) ? p.authority.trim() : null;
  if (p.source === "hyperliquid-live") return isEvmAddress(p.authority) ? p.authority.trim().toLowerCase() : null;
  return null;
}

/** The venue's last price on /state (Hyperliquid's mark and oracle; Jupiter's oracle in both), as a tick the model floor reads; null without one. */
export function hlTick(keeper: VenueView | null | undefined, symbol: Sym, venue: SampledVenue = "hyperliquid"): Pick<PriceTick, "mark" | "oracle"> | null {
  const r = viewOf(keeper, venue)?.[symbol];
  if (!r || r.mark == null || !(r.mark > 0)) return null;
  // An oracle missing from the read leaves the mark alone to stand for it (spotTowardStrike takes the usable feeds).
  return { mark: r.mark, oracle: r.oracle != null && r.oracle > 0 ? r.oracle : r.mark };
}

/** Why no price of this venue can be sold on right now (the keeper's words, keeper/hl-risk.ts `feedBlock`), or null. */
export function hlFeedBlocker(keeper: VenueView | null | undefined, symbol: Sym, venue: SampledVenue = "hyperliquid"): string | null {
  const name = NAME[venue];
  const view = viewOf(keeper, venue);
  if (keeper && !view) return `The keeper is not selling ${name} cover right now.`;
  const r = view?.[symbol];
  if (!r || r.mark == null || !(r.mark > 0) || r.feedAgeSecs == null) return `No live ${symbol} price from ${name} right now.`;
  if (r.feedAgeSecs > HL_SALE_STALE_SECS) return `The ${symbol} price from ${name} is more than ${HL_SALE_STALE_SECS} s old.`;
  return null;
}

/** Why the keeper sells no cover of this venue on this asset and window now (its own words), or null. */
export function hlSaleHold(keeper: VenueView | null | undefined, symbol: Sym, duration: DurationPreset, venue: SampledVenue = "hyperliquid"): string | null {
  if (duration === "24h") return venue === "jupiter" ? JUP_NO_DAY_COVER : HL_NO_DAY_COVER;
  return viewOf(keeper, venue)?.[symbol]?.block ?? null;
}

/** σ_eff for the model floor on this venue's pool: max(base σ, what the keeper reports for the venue). */
export function hlSigma(keeper: VenueView | null | undefined, symbol: Sym, venue: SampledVenue = "hyperliquid"): number {
  const reported = viewOf(keeper, venue)?.[symbol]?.sigmaEff;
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
  keeper: Pick<KeeperState, "risk" | "hlRisk" | "jupRisk"> | null | undefined,
  prices: Partial<Record<Sym, Pick<PriceTick, "mark" | "oracle">>>,
): { spot: number | null; sigma: number; mult: number; lead?: { surcharge: number } | null } {
  if (pool.venue === "hyperliquid" || pool.venue === "jupiter") {
    const v = pool.venue;
    return { spot: spotTowardStrike(pool.dir, hlTick(keeper, pool.symbol, v)), sigma: hlSigma(keeper, pool.symbol, v), mult: floorMult(false, 1, modePriceMult(null, false)) };
  }
  // LP lever 1 (LEAD_FLOOR, off): the lead floor's inputs for a live Phoenix pool; absent while the lever is off.
  const lead = leadFrom(keeper, pool);
  return { spot: spotTowardStrike(pool.dir, prices[pool.symbol]), sigma: sigmaEffFrom(keeper, pool.symbol), mult: floorMultFrom(keeper, pool), ...(lead ? { lead } : {}) };
}

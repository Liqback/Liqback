/**
 * The venue registry, server-side. `getVenue` hands out only venues that are on: Phoenix always, Hyperliquid
 * with VENUES.HYPERLIQUID_ENABLED. The browser uses ./meta (names and address formats, no I/O).
 */
import { VENUES } from "../../config/venues";
import type { VenueId } from "../types";
import { hyperliquidVenue } from "./hyperliquid";
import { venuesOn } from "./meta";
import { phoenixVenue } from "./phoenix";
import type { Venue } from "./types";

const ALL: Record<VenueId, Venue<never>> = {
  phoenix: phoenixVenue,
  hyperliquid: hyperliquidVenue,
};

/** The venue, or null when it is switched off. */
export function getVenue(id: VenueId, flags: { HYPERLIQUID_ENABLED: boolean } = VENUES): Venue<never> | null {
  return venuesOn(flags).includes(id) ? ALL[id] : null;
}

export { hyperliquidVenue, phoenixVenue };

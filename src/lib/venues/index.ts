/**
 * The venue registry, server-side. `getVenue` hands out only venues that are on: Phoenix always, Hyperliquid, Pacifica and
 * Jupiter each with its own switch. The browser uses ./meta (names and address formats, no I/O).
 */
import { VENUES, type VenueFlags } from "../../config/venues";
import type { VenueId } from "../types";
import { hyperliquidVenue } from "./hyperliquid";
import { venuesOn } from "./meta";
import { jupiterVenue } from "./jupiter";
import { pacificaVenue } from "./pacifica";
import { phoenixVenue } from "./phoenix";
import type { Venue } from "./types";

const ALL: Record<VenueId, Venue<never>> = {
  phoenix: phoenixVenue,
  hyperliquid: hyperliquidVenue,
  pacifica: pacificaVenue,
  jupiter: jupiterVenue,
};

/** The venue, or null when it is switched off. */
export function getVenue(id: VenueId, flags: VenueFlags = VENUES): Venue<never> | null {
  return venuesOn(flags).includes(id) ? ALL[id] : null;
}

export { hyperliquidVenue, jupiterVenue, pacificaVenue, phoenixVenue };

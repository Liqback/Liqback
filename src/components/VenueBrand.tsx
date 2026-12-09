"use client";

import { useAppMaybe } from "@/lib/app-context";
import { brandFor } from "@/lib/brand";
import { clusterLabelFor } from "@/lib/config";
import { VENUE_META } from "@/lib/venues/meta";

/**
 * The footer's name and position line, for the venue of the position on screen: "Liqback for Hyperliquid" and
 * "Position: Hyperliquid mainnet (read-only)" while a Hyperliquid position is loaded, Phoenix otherwise (and on pages
 * with no position, or rendered without the app's provider).
 */
const useShownVenueName = (): string => VENUE_META[useAppMaybe()?.shownVenue ?? "phoenix"].name;

export function VenueBrandName() {
  return <>{brandFor(useShownVenueName())}</>;
}

export function VenueClusterLine() {
  return <>{clusterLabelFor(useShownVenueName())}</>;
}

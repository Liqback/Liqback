/**
 * What the page knows about each venue without reading it: names, address formats, and which venues are on.
 * Safe in the browser (no I/O). The readers are ./phoenix and ./hyperliquid, server-side.
 */
import { HYPERLIQUID_COVER_HOLD, HYPERLIQUID_LABEL, PACIFICA_COVER_HOLD, PACIFICA_LABEL, VENUES, type VenueFlags } from "../../config/venues";
import { isSolanaAddress } from "../engine/guards";
import type { PerpPosition, VenueId } from "../types";

/** A 20-byte EVM address, 0x and 40 hex digits (any case). Hyperliquid accounts are these. */
export const isEvmAddress = (input: string | null | undefined): boolean => /^0x[0-9a-fA-F]{40}$/.test((input ?? "").trim());

export interface VenueMeta {
  id: VenueId;
  name: string;
  /** Where its positions live, as the page says it. */
  network: string;
  /** The paste field's placeholder. */
  placeholder: string;
  isAccount: (a: string) => boolean;
  /** An address as the venue's API takes it (Hyperliquid: lower case). */
  normalize: (a: string) => string;
  /** Said when the pasted text is not an address of this venue. */
  badAddress: string;
  /** Said beside every position of this venue; null for Phoenix, the venue cover is sold on. */
  label: string | null;
  /** Said in place of a quote on this venue's position while the page sells no cover on it; null for Phoenix. */
  coverHold: string | null;
}

export const VENUE_META: Record<VenueId, VenueMeta> = {
  phoenix: {
    id: "phoenix",
    name: "Phoenix",
    network: "Solana mainnet",
    placeholder: "Phoenix trader wallet (mainnet pubkey)",
    isAccount: isSolanaAddress,
    normalize: (a) => a.trim(),
    badAddress: "That is not a Solana wallet address. Paste the 32–44 character public key of the Phoenix trader.",
    label: null,
    coverHold: null,
  },
  hyperliquid: {
    id: "hyperliquid",
    name: "Hyperliquid",
    network: "Hyperliquid mainnet",
    placeholder: "Hyperliquid address (0x…)",
    isAccount: isEvmAddress,
    normalize: (a) => a.trim().toLowerCase(),
    badAddress: "That is not a Hyperliquid address. Paste the 0x address (42 characters) that holds the perp.",
    label: HYPERLIQUID_LABEL,
    coverHold: HYPERLIQUID_COVER_HOLD,
  },
  pacifica: {
    id: "pacifica",
    name: "Pacifica",
    network: "Pacifica mainnet",
    placeholder: "Pacifica account (Solana wallet pubkey)",
    isAccount: isSolanaAddress,
    normalize: (a) => a.trim(),
    badAddress: "That is not a Solana wallet address. Paste the 32–44 character public key of the Pacifica account.",
    label: PACIFICA_LABEL,
    coverHold: PACIFICA_COVER_HOLD,
  },
};

/** Venues the paste flow offers. Phoenix always; the others only with their switch on. */
export function venuesOn(flags: VenueFlags = VENUES): VenueId[] {
  const on: VenueId[] = ["phoenix"];
  if (flags.HYPERLIQUID_ENABLED) on.push("hyperliquid");
  if (flags.PACIFICA_ENABLED) on.push("pacifica");
  return on;
}

/**
 * The venue a pasted address is read on, among those on; null when it is no venue's. The venue picked keeps any
 * address it reads (a Solana wallet stays on Pacifica when Pacifica is picked); otherwise the first venue that
 * reads it (a 0x address goes to Hyperliquid, a Solana wallet to Phoenix).
 */
export function venueOfAccount(account: string, on: VenueId[] = venuesOn(), picked?: VenueId): VenueId | null {
  if (picked && on.includes(picked) && VENUE_META[picked].isAccount(account)) return picked;
  for (const id of on) if (VENUE_META[id].isAccount(account)) return id;
  return null;
}

/** A position's venue: one that names none was read before venues existed, so it is Phoenix's. */
export const positionVenue = (p: Pick<PerpPosition, "venue">): VenueId => p.venue ?? "phoenix";

/** The position route for a venue and account (already validated). */
export function positionsUrl(venue: VenueId, account: string): string {
  if (venue === "hyperliquid") return `/api/venues/hyperliquid/position?user=${encodeURIComponent(account)}`;
  if (venue === "pacifica") return `/api/venues/pacifica/position?account=${encodeURIComponent(account)}`;
  return `/api/phoenix/position?authority=${encodeURIComponent(account)}`;
}

/**
 * A position's source as a cover receipt records it. Cover is sold on Phoenix positions and the simulated one only:
 * the keeper records touches from Phoenix prices. Any other venue's position throws before anything is bought.
 */
export function receiptSource(source: PerpPosition["source"]): "phoenix-live" | "simulated" {
  if (source === "phoenix-live" || source === "simulated") return source;
  throw new Error("Cover is not sold on this venue's positions yet.");
}

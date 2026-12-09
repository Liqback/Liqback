/**
 * Venues beyond Phoenix (MULTI_VENUE, Dec 8 2026). Phoenix is the venue Liqback was built on and needs no switch.
 *
 * `HYPERLIQUID_ENABLED` turns on, read-only: pasting a Hyperliquid (EVM) address in the paste flow, the
 * `/api/venues/hyperliquid/position` route, and the venue's name on positions. It does NOT sell cover on a
 * Hyperliquid position: the keeper samples Phoenix prices only, so a pool on a Hyperliquid liquidation line
 * would be resolved against the wrong price. The cover card says so in place of a quote. What the keeper and
 * the checker need first is written up in docs/MULTI_VENUE.md. Off until the owner turns it on.
 */
export const VENUES = Object.freeze({
  /** Read Hyperliquid positions in the paste flow. Off: nothing about Hyperliquid shows, and its route answers 404. */
  HYPERLIQUID_ENABLED: false,
  /** Hyperliquid's public info API (mainnet). POST, JSON, no key. */
  HYPERLIQUID_API_URL: "https://api.hyperliquid.xyz",
});

/** What the page says beside a Hyperliquid position, wherever one is shown. */
export const HYPERLIQUID_LABEL = "Hyperliquid mainnet, read-only; cover on Solana devnet, test money";

/** Said in place of a quote on a Hyperliquid position, while the keeper does not sample Hyperliquid prices. */
export const HYPERLIQUID_COVER_HOLD =
  "Cover for Hyperliquid positions is not sold yet. The keeper records touches from Phoenix prices only, and a pool on this line must be resolved from Hyperliquid's own mark price.";

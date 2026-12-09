/**
 * Venues beyond Phoenix (MULTI_VENUE, Dec 8 2026). Phoenix is the venue Liqback was built on and needs no switch.
 *
 * `HYPERLIQUID_ENABLED` turns on:
 *   - the page, read-only: pasting a Hyperliquid (EVM) address in the paste flow, the
 *     `/api/venues/hyperliquid/position` route, and the venue's name on positions;
 *   - the keeper's Hyperliquid side (keeper/hl-watch.ts, keeper/hl-risk.ts): it samples Hyperliquid's mark every pass,
 *     adopts and opens `ABG-HL:` pools, resolves them on that mark (owner's decision, Dec 8: "Mark price,
 *     cross-check"), and cross-checks each resolution against Hyperliquid's public trade candles for /proof;
 *   - Hyperliquid requests at POST /api/cover/quote and /api/cover/market (0x account, `venue: "hyperliquid"`).
 * The cover card still does not offer cover on a Hyperliquid position: it says so in place of a quote. See
 * docs/MULTI_VENUE.md. Off until the owner turns it on.
 */
export const VENUES = Object.freeze({
  /** Read Hyperliquid positions in the paste flow. Off: nothing about Hyperliquid shows, and its route answers 404. */
  HYPERLIQUID_ENABLED: false,
  /** Hyperliquid's public info API (mainnet). POST, JSON, no key. */
  HYPERLIQUID_API_URL: "https://api.hyperliquid.xyz",
});

/** What the page says beside a Hyperliquid position, wherever one is shown. */
export const HYPERLIQUID_LABEL = "Hyperliquid mainnet, read-only; cover on Solana devnet, test money";

/** Said in place of a quote on a Hyperliquid position, while the page does not sell cover on one. */
export const HYPERLIQUID_COVER_HOLD = "Cover for Hyperliquid positions is not on sale on this page yet.";

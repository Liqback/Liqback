/**
 * Venues beyond Phoenix (MULTI_VENUE, Dec 8 2026). Phoenix is the venue Liqback was built on and needs no switch.
 *
 * `HYPERLIQUID_ENABLED` turns on:
 *   - the page, read-only: pasting a Hyperliquid (EVM) address in the paste flow, the
 *     `/api/venues/hyperliquid/position` route, and the venue's name on positions;
 *   - the keeper's Hyperliquid side (keeper/hl-watch.ts, keeper/hl-risk.ts): it samples Hyperliquid's mark every pass,
 *     opens `ABG-HL:` pools, resolves them on that mark (owner's decision, Dec 8: "Mark price, cross-check"), and
 *     cross-checks each resolution against Hyperliquid's public trade candles for /proof. Off, the keeper still adopts,
 *     samples, guards and resolves any `ABG-HL:` pool of its own that is open: the switch stops NEW pools only;
 *   - Hyperliquid requests at POST /api/cover/quote and /api/cover/market (0x account, `venue: "hyperliquid"`);
 *   - the buy side: the cover card quotes and sells cover on a Hyperliquid position, and Guardian watches its account.
 * `JUPITER_ENABLED` does the same for Jupiter Perps on Jupiter's dovesAg oracle (keeper/jup-watch.ts, `ABG-JP:` pools,
 * base58 account, `venue: "jupiter"`). See docs/MULTI_VENUE.md. Both off until the owner turns them on.
 */
export const VENUES = Object.freeze({
  /** Read Hyperliquid positions in the paste flow. Off: nothing about Hyperliquid shows, and its route answers 404. */
  HYPERLIQUID_ENABLED: false,
  /** Hyperliquid's public info API (mainnet). POST, JSON, no key. */
  HYPERLIQUID_API_URL: "https://api.hyperliquid.xyz",
  /**
   * Read Pacifica positions in the paste flow (read-only: shown with Pacifica's own liquidation price, no cover sold).
   * Off: nothing about Pacifica shows, and its route answers 404. The keeper never reads Pacifica.
   */
  PACIFICA_ENABLED: false,
  /** Pacifica's public REST API (mainnet). GET, JSON, no key. */
  PACIFICA_API_URL: "https://api.pacifica.fi",
  /**
   * Read Jupiter Perps positions (the JLP pool's SOL, ETH and BTC markets) in the paste flow, read-only: straight from
   * the position accounts over Solana RPC, with our liquidation price worked out the way Jupiter's own code does. Off:
   * nothing about Jupiter shows, its route answers 404, and the keeper opens no `ABG-JP:` pool; it reads Jupiter's
   * oracle only while one of its own is still open (to guard and resolve it). On: the keeper samples the oracle every pass and cover is sold on Jupiter positions.
   */
  JUPITER_ENABLED: false,
  /** Solana mainnet RPC for Jupiter's accounts (public endpoint; getMultipleAccounts only). */
  JUPITER_RPC_URL: "https://api.mainnet-beta.solana.com",
});

/** The switches `venuesOn` reads (tests pass their own; one left out is off). */
export interface VenueFlags {
  HYPERLIQUID_ENABLED?: boolean;
  PACIFICA_ENABLED?: boolean;
  JUPITER_ENABLED?: boolean;
}

/** What the page says beside a Hyperliquid position, wherever one is shown. */
export const HYPERLIQUID_LABEL = "Hyperliquid mainnet, read-only; cover on Solana devnet, test money";

/** Said in place of a quote on a Hyperliquid position, while the page does not sell cover on one. */
export const HYPERLIQUID_COVER_HOLD = "Cover for Hyperliquid positions is not on sale on this page yet.";

/** What the page says beside a Pacifica position, wherever one is shown. */
export const PACIFICA_LABEL = "Pacifica mainnet, read-only; cover on Solana devnet, test money";

/** Said in place of a quote on a Pacifica position: the keeper does not sample Pacifica's price. */
export const PACIFICA_COVER_HOLD = "Cover for Pacifica positions is not on sale on this page yet.";

/** What the page says beside a Jupiter Perps position, wherever one is shown. */
export const JUPITER_LABEL = "Jupiter Perps on Solana mainnet, read-only; cover on Solana devnet, test money";

/** Said in place of a quote on a Jupiter position while its cover is not sold (never with VENUES.JUPITER_ENABLED on). */
export const JUPITER_COVER_HOLD = "Cover for Jupiter positions is not on sale on this page yet.";

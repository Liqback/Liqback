/**
 * Cover-pool names with a venue (MULTI_VENUE). Every pool on chain today is a Phoenix pool named
 *
 *   ABG:{SYM}:{DN|UP}:{K}:{endTs}[:D]                     (src/lib/market-name.ts, unchanged)
 *
 * A pool on another venue's price puts the venue in the prefix:
 *
 *   ABG-HL:{SYM}:{DN|UP}:{K}:{endTs}[:D]                  Hyperliquid
 *   ABG-JP:{SYM}:{DN|UP}:{K}:{endTs}[:D]                  Jupiter Perps
 *
 * Why the prefix and not a new field: every reader deployed today (the keeper's discover, the resolver, the verifier,
 * /proof, /safety's `startsWith("ABG:")`) calls `decodeMarketName`, which answers null for any prefix but "ABG". So
 * an older keeper never adopts a Hyperliquid pool and can never resolve one against Phoenix prices, and an "ABG:"
 * name keeps meaning Phoenix with nothing renamed. The touch memo needs no change: it carries the pool's name
 * (`ABG-TOUCH/1|ABG-HL:SOL:…|src=hyperliquid-mark|…`), and its decoder reads any name and any `src`.
 */
import { decodeMarketName, encodeMarketName, formatStrike, MAX_NAME_BYTES, NAME_PREFIX, type CoverMarketName } from "../market-name";
import type { PoolVenueId } from "../types";

/** The prefix of each venue's pools. Phoenix keeps the original one. */
export const VENUE_PREFIX: Record<PoolVenueId, string> = {
  phoenix: NAME_PREFIX,
  hyperliquid: `${NAME_PREFIX}-HL`,
  jupiter: `${NAME_PREFIX}-JP`,
};

export interface VenueMarketName extends CoverMarketName {
  venue: PoolVenueId;
}

export function encodeVenueMarketName(m: VenueMarketName): string {
  if (m.venue === "phoenix") return encodeMarketName(m);
  // Same fields and checks as a Phoenix name; only the prefix differs.
  const phoenixName = encodeMarketName(m);
  const name = `${VENUE_PREFIX[m.venue]}${phoenixName.slice(NAME_PREFIX.length)}`;
  const bytes = new TextEncoder().encode(name).length;
  if (bytes > MAX_NAME_BYTES) throw new Error(`name is ${bytes} bytes (max 64)`);
  return name;
}

/** Any venue's pool name, or null. An "ABG:" name decodes exactly as `decodeMarketName` does, with venue "phoenix". */
export function decodeVenueMarketName(name: string): VenueMarketName | null {
  const head = name.slice(0, name.indexOf(":"));
  const venue = (Object.keys(VENUE_PREFIX) as PoolVenueId[]).find((v) => VENUE_PREFIX[v] === head);
  if (!venue) return null;
  const decoded = decodeMarketName(`${NAME_PREFIX}${name.slice(head.length)}`);
  return decoded ? { ...decoded, venue } : null;
}

const POOL_VENUE_NAME: Record<PoolVenueId, string> = { phoenix: "Phoenix", hyperliquid: "Hyperliquid", jupiter: "Jupiter" };

/** "Phoenix", "Hyperliquid", "Jupiter": the venue a pool's price comes from, for any page that shows a pool. */
export function poolVenueName(name: string): string | null {
  const v = decodeVenueMarketName(name)?.venue;
  return v ? POOL_VENUE_NAME[v] : null;
}

export { formatStrike };

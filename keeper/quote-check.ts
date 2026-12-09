/**
 * The signed quote at the sale boundary (SOLVENCY_ANTIGAMING_SPEC R-API-3, DEV_POLISH_ROUND P0-3):
 * POST /market for a sale (not a `findOnly` lookup) needs a quote from `/api/cover/quote`, which
 * the site signs only after reading the position from Phoenix itself and checking the payout
 * against the verified margin (src/lib/risk/margin.ts). Pure: no chain, no network.
 *
 *   checkSaleQuote  before anything is looked up or spent: signature, expiry, and that the quote is
 *                   for this sale (buyer, asset, side, window, trigger, account, venue, live or sandbox)
 *   quoteFitsPool   once the pool is chosen: the quote names that pool, or its strike (a pool the
 *                   keeper is about to open, or one opened at that strike since the quote)
 *
 * A live sale without a quote is refused. A sandbox (`demo`) request without one is let through:
 * the simulated preset is exempt from the margin check (R-GAME-2), and the Earn page and the P0-1
 * burst test open sandbox pools without buying. A sandbox quote that is present is still checked.
 * Because of that, a new sandbox pool meets its own caps (./limits DEMO_POOL_LIMITS and
 * DEMO_MAX_OPEN_POOLS), never the live pools' buckets.
 *
 * Block E's per-wallet caps (keeper/sales.ts) sit at the same boundary; `claims.payoutRaw` is the
 * verified size of the sale when a size is wanted there.
 */
import { ANY_POSITION } from "../src/config/any-position";
import { RISK } from "../src/lib/risk/config";
import { verifyQuote, type QuoteClaims } from "../src/lib/server/quote-token";
import type { DurationPreset, PoolVenueId, Side, Sym } from "../src/lib/types";

/** A new pool's strike moves with spot between the page's lookup and the sale: this much is the same pool. */
export const STRIKE_BIND_TOLERANCE = 0.005;

export interface SaleAsk {
  symbol: Sym;
  side: Side;
  duration: DurationPreset;
  demo: boolean;
  movePct?: number;
  authority?: string;
  /** A position the trader typed in (Any position mode, src/config/any-position.ts): no account. */
  declared?: boolean;
  /** The venue of the position (absent: Phoenix). */
  venue?: PoolVenueId;
  findOnly?: boolean;
  buyer?: string;
  quote?: string;
}

export type SaleQuote = { ok: true; claims: QuoteClaims | null } | { ok: false; error: string };

const AGAIN = "Tap again for a fresh quote.";

export function checkSaleQuote(req: SaleAsk, secret: string, now: number, maxPayoutUsdc: number = RISK.MAX_PAYOUT_PER_COVER_USDC): SaleQuote {
  if (req.findOnly) return { ok: true, claims: null };
  if (req.quote == null && req.demo) return { ok: true, claims: null };
  const v = verifyQuote(req.quote, secret, now);
  if (!v.ok) return { ok: false, error: v.error };
  const c = v.claims;
  const sameSale =
    c.buyer === req.buyer &&
    c.symbol === req.symbol &&
    c.side === req.side &&
    c.duration === req.duration &&
    c.demo === req.demo &&
    c.trigger === (req.movePct ?? "liq") &&
    (c.venue ?? "phoenix") === (req.venue ?? "phoenix") &&
    (req.demo
      ? c.exempt === "demo"
      : req.declared
        ? // Any position mode: only while it is on, and only on a quote the site signed for a typed-in position.
          ANY_POSITION.ENABLED && c.exempt === "declared" && c.authority == null && req.authority == null
        : c.exempt == null && c.authority != null && c.authority === req.authority);
  if (!sameSale) return { ok: false, error: `This quote is for a different cover or wallet. ${AGAIN}` };
  const cap = Math.min(
    RISK.MAX_PAYOUT_PER_COVER_USDC,
    maxPayoutUsdc > 0 ? maxPayoutUsdc : Infinity,
    c.exempt === "declared" ? ANY_POSITION.MAX_PAYOUT_USDC : Infinity,
  );
  if (!(c.payoutRaw > 0) || c.payoutRaw / 1_000_000 > cap * (1 + RISK.QUOTE_OVERFILL)) {
    return { ok: false, error: `This quote is over the ${cap} USDC cap per policy. ${AGAIN}` };
  }
  return { ok: true, claims: c };
}

const sameStrike = (a: number, b: number): boolean => a > 0 && b > 0 && Math.abs(a - b) / b <= STRIKE_BIND_TOLERANCE;

/** Null when the quote is for `pool` (pda null: a pool about to be opened at `strike`), else why not. */
export function quoteFitsPool(claims: QuoteClaims | null, pool: { pda: string | null; strike: number }): string | null {
  if (!claims) return null;
  const fits = claims.pool != null ? claims.pool === pool.pda : sameStrike(claims.strike, pool.strike);
  return fits ? null : `The cover pool changed since this quote. ${AGAIN}`;
}

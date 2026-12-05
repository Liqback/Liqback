import type { SignedQuoteResponse } from "../types";

/**
 * What a sale sends to POST /api/cover/market after asking /api/cover/quote (P0-3, R-API-3): the
 * signed quote, or why the sale stops here.
 *
 * A deployment with no quote key (a local server, the browser tests) answers `unconfigured`. The
 * keeper takes a sandbox (`demo`) sale with no quote (keeper/quote-check.ts: the simulated preset is
 * exempt from the margin check), so only the simulated preset goes on unsigned there. A live
 * position is never sold without a signed quote, whatever the deployment.
 */
export type SaleQuote = { ok: true; quote: string | null } | { ok: false; error: string };

export function saleQuote(signed: SignedQuoteResponse | null | undefined, demo: boolean): SaleQuote {
  if (signed?.ok) return { ok: true, quote: signed.quote };
  if (demo && signed?.code === "unconfigured") return { ok: true, quote: null };
  return { ok: false, error: signed?.error ?? "Could not quote this cover right now." };
}

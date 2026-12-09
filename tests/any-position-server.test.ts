/**
 * Any position mode at the sale boundary, with the switch OFF (this build): the server refuses a typed-in
 * position's ask, and the keeper refuses a quote marked for one. The ON half is in any-position-on.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { checkSaleQuote, type SaleAsk } from "../keeper/quote-check";
import { issueQuote } from "../src/lib/server/cover-quote";
import { quoteClaims, signQuote } from "../src/lib/server/quote-token";
import { coverMarketSchema, coverQuoteSchema } from "../src/lib/server/schemas";

const SECRET = "test-proxy-secret-not-a-real-one";
const NOW = 1_800_000_000;
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

const quoteAsk = { buyer: BUYER, symbol: "SOL", side: "long", duration: "15m", declared: true, pool: null, strike: 90.5, payoutUsdc: 50 };

describe("Any position, switched off", () => {
  it("the quote and market schemas refuse a typed-in position", () => {
    expect(coverQuoteSchema.safeParse(quoteAsk).success).toBe(false);
    expect(coverMarketSchema.safeParse({ symbol: "SOL", side: "long", liqPrice: 90, duration: "15m", declared: true, findOnly: true }).success).toBe(false);
    // Nothing else changed: a Phoenix ask still parses.
    expect(coverQuoteSchema.safeParse({ ...quoteAsk, declared: undefined, authority: BUYER }).success).toBe(true);
  });

  it("issueQuote refuses a typed-in ask without reading anything", async () => {
    const readPositions = vi.fn();
    const r = await issueQuote({ ...quoteAsk, symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true }, { readPositions, secret: SECRET, now: NOW });
    expect(r).toEqual({ status: 200, body: { ok: false, code: "refused", error: "Cover for a typed-in position is not sold here." } });
    expect(readPositions).not.toHaveBeenCalled();
  });

  it("the keeper refuses a quote marked for a typed-in position", () => {
    const c = quoteClaims(
      { buyer: BUYER, authority: null, symbol: "SOL", side: "long", duration: "15m", trigger: "liq", demo: false, pool: null, strike: 90.5, payoutRaw: 50_000_000, collateralUsd: null, exempt: "declared" },
      NOW,
    );
    const ask: SaleAsk = { symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true, buyer: BUYER, quote: signQuote(c, SECRET) };
    expect(checkSaleQuote(ask, SECRET, NOW)).toMatchObject({ ok: false });
    // Nor does it pass as a Phoenix sale.
    expect(checkSaleQuote({ ...ask, declared: undefined, authority: BUYER }, SECRET, NOW)).toMatchObject({ ok: false });
  });
});

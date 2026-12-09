/**
 * Any position mode at the sale boundary with the switch ON (mocked here; it is off in the build): the server
 * signs a typed-in position's quote without a Phoenix read, held to the mode's cap, and the keeper takes it only
 * for a typed-in sale. A Phoenix quote never stands in for a typed-in one, nor the other way round.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/any-position", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/config/any-position")>();
  return { ...real, ANY_POSITION: Object.freeze({ ...real.ANY_POSITION, ENABLED: true }) };
});

const { checkSaleQuote } = await import("../keeper/quote-check");
const { issueQuote } = await import("../src/lib/server/cover-quote");
const { quoteClaims, signQuote, verifyQuote } = await import("../src/lib/server/quote-token");
const { coverMarketSchema, coverQuoteSchema } = await import("../src/lib/server/schemas");

const SECRET = "test-proxy-secret-not-a-real-one";
const NOW = 1_800_000_000;
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TRADER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const input = (over: Record<string, unknown> = {}) =>
  ({ buyer: BUYER, symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true, pool: null, strike: 90.5, payoutUsdc: 50, ...over }) as Parameters<typeof issueQuote>[0];

describe("Any position, switched on", () => {
  it("the schemas take a typed-in liquidation ask, and nothing else typed in", () => {
    expect(coverQuoteSchema.safeParse(input()).success).toBe(true);
    expect(coverMarketSchema.safeParse({ symbol: "SOL", side: "long", liqPrice: 90, duration: "15m", declared: true, findOnly: true }).success).toBe(true);
    // Not with an account, not on the sandbox, not price-move cover.
    expect(coverQuoteSchema.safeParse(input({ authority: TRADER })).success).toBe(false);
    expect(coverQuoteSchema.safeParse(input({ demo: true })).success).toBe(false);
    expect(coverQuoteSchema.safeParse(input({ movePct: 3 })).success).toBe(false);
    expect(coverMarketSchema.safeParse({ symbol: "SOL", side: "long", movePct: 3, duration: "15m", declared: true }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ symbol: "SOL", side: "long", liqPrice: 90, duration: "15m", declared: true, authority: TRADER }).success).toBe(false);
  });

  it("issueQuote signs without reading Phoenix, marked declared, with no account and no margin", async () => {
    const readPositions = vi.fn();
    const r = await issueQuote(input(), { readPositions, secret: SECRET, now: NOW });
    expect(readPositions).not.toHaveBeenCalled();
    expect(r.body).toMatchObject({ ok: true, payoutUsdc: 50, capUsdc: 100, collateralUsd: null, exempt: "declared" });
    if (!r.body.ok) throw new Error("expected a quote");
    expect(verifyQuote(r.body.quote, SECRET, NOW)).toMatchObject({ ok: true, claims: { authority: null, exempt: "declared", payoutRaw: 50_000_000, strike: 90.5 } });
  });

  it("holds the payout to the mode's 100 mUSDC cap, and to a lower deployment cap", async () => {
    const over = await issueQuote(input({ payoutUsdc: 250 }), { readPositions: vi.fn(), secret: SECRET, now: NOW });
    expect(over.body).toEqual({ ok: false, code: "refused", error: "Cover is capped at $100 per policy, and this asks for $250.00." });
    const low = await issueQuote(input({ payoutUsdc: 50 }), { readPositions: vi.fn(), secret: SECRET, now: NOW, maxPayoutUsdc: 40 });
    expect(low.body).toMatchObject({ ok: false, code: "refused" });
  });

  const declaredQuote = (over: Record<string, unknown> = {}) =>
    signQuote(
      quoteClaims(
        { buyer: BUYER, authority: null, symbol: "SOL", side: "long", duration: "15m", trigger: "liq", demo: false, pool: null, strike: 90.5, payoutRaw: 50_000_000, collateralUsd: null, exempt: "declared", ...over },
        NOW,
      ),
      SECRET,
    );

  it("the keeper takes a typed-in quote for a typed-in sale", () => {
    const r = checkSaleQuote({ symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true, buyer: BUYER, quote: declaredQuote() }, SECRET, NOW);
    expect(r).toMatchObject({ ok: true, claims: { exempt: "declared" } });
  });

  it("the keeper refuses a typed-in quote over the mode's cap, even one signed", () => {
    const r = checkSaleQuote({ symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true, buyer: BUYER, quote: declaredQuote({ payoutRaw: 300_000_000 }) }, SECRET, NOW);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/100 USDC cap/) });
  });

  it("a typed-in quote is never a Phoenix sale, and a Phoenix quote is never a typed-in one", () => {
    expect(checkSaleQuote({ symbol: "SOL", side: "long", duration: "15m", demo: false, authority: TRADER, buyer: BUYER, quote: declaredQuote() }, SECRET, NOW)).toMatchObject({ ok: false });
    const phoenix = declaredQuote({ authority: TRADER, exempt: null, collateralUsd: 200 });
    expect(checkSaleQuote({ symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true, buyer: BUYER, quote: phoenix }, SECRET, NOW)).toMatchObject({ ok: false });
    expect(checkSaleQuote({ symbol: "SOL", side: "long", duration: "15m", demo: false, declared: true, authority: TRADER, buyer: BUYER, quote: declaredQuote() }, SECRET, NOW)).toMatchObject({ ok: false });
  });
});

/**
 * A2 (SOLVENCY_ANTIGAMING_SPEC R-API-3): the keeper never trusts a size or a margin from the page.
 * POST /market for a live sale needs a quote the site signed after its own Phoenix read; a missing,
 * forged, expired or borrowed quote, or one over the per-policy cap, is refused.
 */
import { describe, expect, it } from "vitest";
import { checkSaleQuote, quoteFitsPool, STRIKE_BIND_TOLERANCE, type SaleAsk } from "../keeper/quote-check";
import { RISK } from "../src/lib/risk/config";
import { quoteClaims, signQuote, type QuoteClaims } from "../src/lib/server/quote-token";

const SECRET = "test-proxy-secret-not-a-real-one";
const NOW = 1_800_000_000;
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TRADER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const POOL = "Pool111111111111111111111111111111111111111";

const claims = (over: Partial<Omit<QuoteClaims, "v" | "iat" | "exp">> = {}) =>
  quoteClaims(
    {
      buyer: BUYER,
      authority: TRADER,
      symbol: "SOL",
      side: "long",
      duration: "15m",
      trigger: "liq",
      demo: false,
      pool: POOL,
      strike: 82.5,
      payoutRaw: 150_000_000,
      collateralUsd: 200,
      exempt: null,
      ...over,
    },
    NOW,
  );

const ask = (over: Partial<SaleAsk> = {}): SaleAsk => ({
  symbol: "SOL",
  side: "long",
  duration: "15m",
  demo: false,
  authority: TRADER,
  buyer: BUYER,
  quote: signQuote(claims(), SECRET),
  ...over,
});

describe("the quote names the venue its account was read on (security review L1)", () => {
  it("a quote for one venue never buys cover on another", () => {
    const jq = signQuote(claims({ venue: "jupiter" }), SECRET);
    expect(checkSaleQuote(ask({ quote: jq, venue: "jupiter" }), SECRET, NOW).ok).toBe(true);
    expect(checkSaleQuote(ask({ quote: jq }), SECRET, NOW).ok).toBe(false);
    expect(checkSaleQuote(ask({ quote: jq, venue: "hyperliquid" }), SECRET, NOW).ok).toBe(false);
    expect(checkSaleQuote(ask({ quote: jq, venue: "phoenix" }), SECRET, NOW).ok).toBe(false);
  });

  it("a quote signed before the field is a Phoenix quote", () => {
    expect(claims().venue).toBeUndefined();
    expect(checkSaleQuote(ask({ venue: "phoenix" }), SECRET, NOW).ok).toBe(true);
    expect(checkSaleQuote(ask({ venue: "jupiter" }), SECRET, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/different cover or wallet/) });
  });
});

describe("A2: the sale needs a signed quote", () => {
  it("a valid quote for this sale passes and hands back its claims", () => {
    const r = checkSaleQuote(ask(), SECRET, NOW);
    expect(r).toMatchObject({ ok: true, claims: { buyer: BUYER, payoutRaw: 150_000_000 } });
  });

  it("a live sale without a quote is refused; a lookup needs none", () => {
    const r = checkSaleQuote(ask({ quote: undefined }), SECRET, NOW);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/no signed quote/);
    expect(checkSaleQuote(ask({ quote: undefined, findOnly: true }), SECRET, NOW)).toEqual({ ok: true, claims: null });
  });

  it("forged: a quote with a raised payout keeps the old signature and fails", () => {
    const token = signQuote(claims(), SECRET);
    const [body, sig] = token.split(".");
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as QuoteClaims;
    const forged = `${Buffer.from(JSON.stringify({ ...c, payoutRaw: 500_000_000, collateralUsd: 10_000 })).toString("base64url")}.${sig}`;
    const r = checkSaleQuote(ask({ quote: forged }), SECRET, NOW);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/did not check out/);
    // Signed with another key (a site that does not share the keeper's secret).
    expect(checkSaleQuote(ask({ quote: signQuote(claims(), "another-secret") }), SECRET, NOW).ok).toBe(false);
  });

  it("expired after 20 s", () => {
    const r = checkSaleQuote(ask(), SECRET, NOW + RISK.QUOTE_TTL_SECS + 1);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/expired/);
  });

  it("a quote for another wallet, asset, side, window, trigger or account is refused", () => {
    const other = "Other111111111111111111111111111111111111111";
    const cases: Partial<SaleAsk>[] = [
      { buyer: other },
      { buyer: undefined },
      { symbol: "BTC" },
      { side: "short" },
      { duration: "1h" },
      { movePct: 2 },
      { authority: other },
      { demo: true },
    ];
    for (const c of cases) {
      const r = checkSaleQuote(ask(c), SECRET, NOW);
      expect(r, JSON.stringify(c)).toMatchObject({ ok: false });
      if (!r.ok) expect(r.error).toMatch(/different cover or wallet/);
    }
  });

  it("a live quote must name the account it checked; a sandbox quote must say it is exempt", () => {
    const noAccount = signQuote(claims({ authority: null }), SECRET);
    expect(checkSaleQuote(ask({ quote: noAccount }), SECRET, NOW).ok).toBe(false);
    const liveMarkedDemo = signQuote(claims({ exempt: "demo" }), SECRET);
    expect(checkSaleQuote(ask({ quote: liveMarkedDemo }), SECRET, NOW).ok).toBe(false);
    const demoNotExempt = signQuote(claims({ demo: true, authority: null, exempt: null }), SECRET);
    expect(checkSaleQuote(ask({ demo: true, authority: undefined, quote: demoNotExempt }), SECRET, NOW).ok).toBe(false);
    const demo = signQuote(claims({ demo: true, authority: null, exempt: "demo", trigger: 2, collateralUsd: null }), SECRET);
    expect(checkSaleQuote(ask({ demo: true, authority: undefined, movePct: 2, quote: demo }), SECRET, NOW).ok).toBe(true);
  });

  it("the sandbox without a quote is let through (exempt; the Earn page opens sandbox pools)", () => {
    expect(checkSaleQuote(ask({ demo: true, authority: undefined, quote: undefined }), SECRET, NOW)).toEqual({ ok: true, claims: null });
  });

  it("over the per-policy cap (or the deployment's lower cap) is refused even when signed", () => {
    const over = signQuote(claims({ payoutRaw: 520_000_000 }), SECRET);
    const r = checkSaleQuote(ask({ quote: over }), SECRET, NOW);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/over the 500 USDC cap/);
    expect(checkSaleQuote(ask(), SECRET, NOW, 100).ok).toBe(false);
    const zero = signQuote(claims({ payoutRaw: 0 }), SECRET);
    expect(checkSaleQuote(ask({ quote: zero }), SECRET, NOW).ok).toBe(false);
  });
});

describe("quoteFitsPool", () => {
  it("a quote naming a pool fits only that pool", () => {
    expect(quoteFitsPool(claims(), { pda: POOL, strike: 82.5 })).toBeNull();
    expect(quoteFitsPool(claims(), { pda: "Pool222222222222222222222222222222222222222", strike: 82.5 })).toMatch(/pool changed since this quote/);
    expect(quoteFitsPool(claims(), { pda: null, strike: 82.5 })).toMatch(/pool changed/);
  });

  it("a quote for a pool not yet open fits a pool at the same strike (within 0.5%)", () => {
    const c = claims({ pool: null, strike: 100 });
    expect(quoteFitsPool(c, { pda: null, strike: 100 * (1 + STRIKE_BIND_TOLERANCE) })).toBeNull();
    expect(quoteFitsPool(c, { pda: "Any11111111111111111111111111111111111111111", strike: 99.6 })).toBeNull();
    expect(quoteFitsPool(c, { pda: null, strike: 101 })).toMatch(/pool changed/);
  });

  it("no claims (a lookup or a sandbox sale without a quote): nothing to bind", () => {
    expect(quoteFitsPool(null, { pda: null, strike: 1 })).toBeNull();
  });
});

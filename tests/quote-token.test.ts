/**
 * U12 (SOLVENCY_ANTIGAMING_SPEC R-API-3): the signed cover quote. HMAC-SHA256 under a key derived
 * from KEEPER_PROXY_SECRET and a domain-separation label, good for 20 s, bound to the buyer, the
 * pool and the payout. Any change to the claims, another secret, or an expired quote is refused.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { RISK } from "../src/lib/risk/config";
import { QUOTE_KEY_LABEL, quoteClaims, quoteKey, signQuote, verifyQuote, type QuoteClaims } from "../src/lib/server/quote-token";

const SECRET = "test-proxy-secret-not-a-real-one";
const NOW = 1_800_000_000;

const claims = (over: Partial<Omit<QuoteClaims, "v" | "iat" | "exp">> = {}): QuoteClaims =>
  quoteClaims(
    {
      buyer: "Buyer11111111111111111111111111111111111111",
      authority: "Trader1111111111111111111111111111111111111",
      symbol: "SOL",
      side: "long",
      duration: "15m",
      trigger: "liq",
      demo: false,
      pool: "Pool111111111111111111111111111111111111111",
      strike: 98.5,
      payoutRaw: 120_000_000,
      collateralUsd: 150,
      exempt: null,
      ...over,
    },
    NOW,
  );

/** Re-encode a token's claims with `edit` applied, keeping the original signature (a forgery). */
const tamper = (token: string, edit: (c: QuoteClaims) => QuoteClaims): string => {
  const [body, sig] = token.split(".");
  const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as QuoteClaims;
  return `${Buffer.from(JSON.stringify(edit(c)), "utf8").toString("base64url")}.${sig}`;
};

describe("U12: quote signing", () => {
  it("a quote verifies under the same secret and gives back its claims; it lasts 20 s", () => {
    const c = claims();
    expect(c.exp - c.iat).toBe(RISK.QUOTE_TTL_SECS);
    const token = signQuote(c, SECRET);
    expect(verifyQuote(token, SECRET, NOW)).toEqual({ ok: true, claims: c });
    expect(verifyQuote(token, SECRET, NOW + RISK.QUOTE_TTL_SECS).ok).toBe(true);
  });

  it("expired one second after its 20 s", () => {
    const token = signQuote(claims(), SECRET);
    const r = verifyQuote(token, SECRET, NOW + RISK.QUOTE_TTL_SECS + 1);
    expect(r).toMatchObject({ ok: false, code: "expired" });
    if (!r.ok) expect(r.error).toMatch(/expired.*Tap again for a fresh quote\./);
  });

  it("a changed buyer, payout, pool, margin or expiry fails the signature", () => {
    const token = signQuote(claims(), SECRET);
    const edits: ((c: QuoteClaims) => QuoteClaims)[] = [
      (c) => ({ ...c, buyer: "Other111111111111111111111111111111111111111" }),
      (c) => ({ ...c, payoutRaw: 500_000_000 }),
      (c) => ({ ...c, pool: "Pool222222222222222222222222222222222222222" }),
      (c) => ({ ...c, collateralUsd: 10_000 }),
      (c) => ({ ...c, exp: c.exp + 3600 }),
      (c) => ({ ...c, exempt: "demo" }),
    ];
    for (const edit of edits) {
      const r = verifyQuote(tamper(token, edit), SECRET, NOW);
      expect(r).toMatchObject({ ok: false, code: "signature" });
    }
  });

  it("a quote signed with another secret, or checked without one, is refused", () => {
    const token = signQuote(claims(), "some-other-secret");
    expect(verifyQuote(token, SECRET, NOW)).toMatchObject({ ok: false, code: "signature" });
    expect(verifyQuote(signQuote(claims(), SECRET), "", NOW)).toMatchObject({ ok: false, code: "signature" });
    expect(() => signQuote(claims(), "")).toThrow();
  });

  it("missing or unreadable tokens are refused with a friendly reason", () => {
    expect(verifyQuote(undefined, SECRET, NOW)).toMatchObject({ ok: false, code: "missing" });
    expect(verifyQuote("", SECRET, NOW)).toMatchObject({ ok: false, code: "missing" });
    expect(verifyQuote(42, SECRET, NOW)).toMatchObject({ ok: false, code: "missing" });
    for (const bad of ["abc", "a.b.c", ".sig", "body.", "x".repeat(2049) + ".y"]) {
      expect(verifyQuote(bad, SECRET, NOW)).toMatchObject({ ok: false });
    }
    // A correctly signed body that is not a v1 quote is still refused.
    const body = Buffer.from(JSON.stringify({ v: 2, exp: NOW + 10, payoutRaw: 1 }), "utf8").toString("base64url");
    const sig = createHmac("sha256", quoteKey(SECRET)).update(body).digest("base64url");
    expect(verifyQuote(`${body}.${sig}`, SECRET, NOW)).toMatchObject({ ok: false, code: "malformed" });
  });

  it("the quote key is derived with a label: a MAC under the raw proxy secret does not verify", () => {
    expect(quoteKey(SECRET).equals(createHmac("sha256", SECRET).update(QUOTE_KEY_LABEL).digest())).toBe(true);
    expect(quoteKey(SECRET).equals(Buffer.from(SECRET))).toBe(false);
    const body = Buffer.from(JSON.stringify(claims()), "utf8").toString("base64url");
    const rawSig = createHmac("sha256", SECRET).update(body).digest("base64url");
    expect(verifyQuote(`${body}.${rawSig}`, SECRET, NOW)).toMatchObject({ ok: false, code: "signature" });
  });
});

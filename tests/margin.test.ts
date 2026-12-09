/**
 * U5/U6 (SOLVENCY_ANTIGAMING_SPEC R-GAME-1/2/3) and POST /api/cover/quote without the HTTP: the
 * server reads the position from Phoenix itself and signs only a cover the verified margin backs.
 * A forged margin (a large payout asked on a small position) and a position near its strike are
 * refused with a friendly reason. The simulated preset is exempt and says so.
 */
import { describe, expect, it, vi } from "vitest";
import { RISK } from "../src/lib/risk/config";
import { DRIFT_ALLOWANCE, liqDistancePct, verifyDemoPayout, verifyMargin } from "../src/lib/risk/margin";
import { issueQuote, type CoverQuoteInput } from "../src/lib/server/cover-quote";
import type { PositionsRead } from "../src/lib/server/phoenix-positions";
import { verifyQuote } from "../src/lib/server/quote-token";
import { coverQuoteSchema } from "../src/lib/server/schemas";
import type { PerpPosition } from "../src/lib/types";

const SECRET = "test-proxy-secret-not-a-real-one";
const NOW = 1_800_000_000;
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TRADER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const pos = (over: Partial<PerpPosition> = {}): PerpPosition => ({
  id: "p1",
  source: "phoenix-live",
  authority: TRADER,
  symbol: "SOL",
  side: "long",
  sizeBase: 10,
  notionalUsd: 1000,
  entryPrice: 100,
  markPrice: 100,
  oraclePrice: 100,
  leverage: 5,
  collateralUsd: 200,
  liqPrice: 82,
  distanceToLiqPct: 18,
  unrealizedPnlUsd: 0,
  ...over,
});

describe("U5/U6: margin check", () => {
  it("a live long with margin: the ask is signed as asked", () => {
    const r = verifyMargin({ positions: [pos()], symbol: "SOL", side: "long", payoutUsdc: 150 });
    expect(r).toEqual({ ok: true, payoutUsdc: 150, capUsdc: 200, collateralUsd: 200, liqPrice: 82, mark: 100, trimmed: false });
  });

  it("cover is capped at α × margin (α = 1) and at $500 per policy", () => {
    expect(RISK.ALPHA_MAX).toBe(1);
    const small = verifyMargin({ positions: [pos({ collateralUsd: 80 })], symbol: "SOL", side: "long", payoutUsdc: 80 });
    expect(small).toMatchObject({ ok: true, capUsdc: 80, payoutUsdc: 80 });
    const big = verifyMargin({ positions: [pos({ collateralUsd: 5000 })], symbol: "SOL", side: "long", payoutUsdc: 500 });
    expect(big).toMatchObject({ ok: true, capUsdc: RISK.MAX_PAYOUT_PER_COVER_USDC });
    const overPolicy = verifyMargin({ positions: [pos({ collateralUsd: 5000 })], symbol: "SOL", side: "long", payoutUsdc: 900 });
    expect(overPolicy).toMatchObject({ ok: false, code: "over-margin" });
    if (!overPolicy.ok) expect(overPolicy.error).toBe("Cover is capped at $500 per policy, and this asks for $900.00.");
    // A lower per-deployment cap wins.
    expect(verifyMargin({ positions: [pos()], symbol: "SOL", side: "long", payoutUsdc: 150, maxPayoutUsdc: 100 })).toMatchObject({ ok: false, code: "over-margin" });
  });

  it("forged margin: a payout far over the verified margin is refused with a friendly reason", () => {
    const r = verifyMargin({ positions: [pos({ collateralUsd: 40 })], symbol: "SOL", side: "long", payoutUsdc: 500 });
    expect(r).toMatchObject({ ok: false, code: "over-margin" });
    if (!r.ok) expect(r.error).toBe("Cover is capped at your verified Phoenix margin: $40.00 for this position, and this asks for $500.00. Pick a smaller cover size.");
  });

  it("an ask just over the cap (margin moved since the page read it) is trimmed, not refused", () => {
    const ask = 200 * (1 + DRIFT_ALLOWANCE);
    const r = verifyMargin({ positions: [pos()], symbol: "SOL", side: "long", payoutUsdc: ask });
    expect(r).toMatchObject({ ok: true, payoutUsdc: 200, capUsdc: 200, trimmed: true });
    expect(verifyMargin({ positions: [pos()], symbol: "SOL", side: "long", payoutUsdc: ask + 0.01 })).toMatchObject({ ok: false, code: "over-margin" });
  });

  it("no position, a closed one, or one on another asset: nothing to cover", () => {
    for (const positions of [[], [pos({ sizeBase: 0 })], [pos({ symbol: "BTC" })]]) {
      const r = verifyMargin({ positions, symbol: "SOL", side: "long", payoutUsdc: 50 });
      expect(r).toMatchObject({ ok: false, code: "no-position" });
      if (!r.ok) expect(r.error).toMatch(/no open SOL long position/);
    }
  });

  it("the cover side has to match the position's side", () => {
    const r = verifyMargin({ positions: [pos({ side: "short", liqPrice: 118 })], symbol: "SOL", side: "long", payoutUsdc: 50 });
    expect(r).toMatchObject({ ok: false, code: "side" });
    if (!r.ok) expect(r.error).toBe("Phoenix shows a short SOL position, not a long. Cover has to protect the side the position is on.");
  });

  it("Phoenix's -1 (no liquidation price) is refused, never treated as a boundary", () => {
    for (const liqPrice of [null, -1, 0]) {
      const r = verifyMargin({ positions: [pos({ liqPrice })], symbol: "SOL", side: "long", payoutUsdc: 50 });
      expect(r).toMatchObject({ ok: false, code: "no-liq" });
      if (!r.ok) expect(r.error).toMatch(/no liquidation price/);
    }
  });

  it("collateral under $10 is refused", () => {
    const r = verifyMargin({ positions: [pos({ collateralUsd: 9.99 })], symbol: "SOL", side: "long", payoutUsdc: 5 });
    expect(r).toMatchObject({ ok: false, code: "collateral" });
    if (!r.ok) expect(r.error).toBe("This position's verified margin is $9.99; cover needs at least $10 of margin.");
    expect(verifyMargin({ positions: [pos({ collateralUsd: 10 })], symbol: "SOL", side: "long", payoutUsdc: 5 }).ok).toBe(true);
  });

  it("near the strike: a liquidation price within 1% of mark is refused, long or short", () => {
    const long = verifyMargin({ positions: [pos({ liqPrice: 99.2 })], symbol: "SOL", side: "long", payoutUsdc: 50 });
    expect(long).toMatchObject({ ok: false, code: "near-liq" });
    if (!long.ok) expect(long.error).toBe("Too close to the strike: this position's liquidation price is 0.80% from the mark. Cover has to be bought before the danger zone (at least 1% away).");
    const short = verifyMargin({ positions: [pos({ side: "short", liqPrice: 100.5 })], symbol: "SOL", side: "short", payoutUsdc: 50 });
    expect(short).toMatchObject({ ok: false, code: "near-liq" });
    expect(verifyMargin({ positions: [pos({ liqPrice: 99 })], symbol: "SOL", side: "long", payoutUsdc: 50 }).ok).toBe(true);
    expect(liqDistancePct(100, 99)).toBeCloseTo(1, 10);
  });

  it("the simulated preset: only the per-policy cap applies", () => {
    expect(verifyDemoPayout(500)).toMatchObject({ ok: true, payoutUsdc: 500, capUsdc: 500 });
    expect(verifyDemoPayout(510)).toMatchObject({ ok: true, payoutUsdc: 500, trimmed: true });
    expect(verifyDemoPayout(600)).toMatchObject({ ok: false, code: "over-margin" });
    expect(verifyDemoPayout(0)).toMatchObject({ ok: false });
  });
});

const live = (over: Partial<CoverQuoteInput> = {}): CoverQuoteInput => ({
  buyer: BUYER,
  symbol: "SOL",
  side: "long",
  duration: "15m",
  demo: false,
  authority: TRADER,
  pool: null,
  strike: 82.5,
  payoutUsdc: 150,
  ...over,
});

const deps = (read: PositionsRead, over: Partial<Parameters<typeof issueQuote>[1]> = {}) => ({
  readPositions: vi.fn(async () => read),
  secret: SECRET,
  now: NOW,
  ...over,
});

describe("POST /api/cover/quote (issueQuote)", () => {
  it("reads the position on the server and signs a quote bound to the buyer, pool and payout", async () => {
    const d = deps({ ok: true, positions: [pos()] });
    const r = await issueQuote(live(), d);
    expect(d.readPositions).toHaveBeenCalledWith(TRADER);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, payoutUsdc: 150, capUsdc: 200, collateralUsd: 200, exempt: null, exp: NOW + RISK.QUOTE_TTL_SECS });
    if (!r.body.ok) throw new Error("expected a quote");
    const v = verifyQuote(r.body.quote, SECRET, NOW);
    expect(v).toMatchObject({
      ok: true,
      claims: { buyer: BUYER, authority: TRADER, venue: "phoenix", symbol: "SOL", side: "long", duration: "15m", trigger: "liq", demo: false, pool: null, strike: 82.5, payoutRaw: 150_000_000, collateralUsd: 200, exempt: null },
    });
  });

  it("signs the venue the position was read on, so the keeper can refuse the quote on any other (security review L1)", async () => {
    const r = await issueQuote(live({ venue: "jupiter" }), deps({ ok: true, positions: [pos()] }, { venueName: "Jupiter" }));
    if (!r.body.ok) throw new Error("expected a quote");
    expect(verifyQuote(r.body.quote, SECRET, NOW)).toMatchObject({ ok: true, claims: { venue: "jupiter", authority: TRADER } });
  });

  it("refuses a forged margin: the page says $10,000 of margin, Phoenix says $40", async () => {
    const r = await issueQuote(live({ payoutUsdc: 500 }), deps({ ok: true, positions: [pos({ collateralUsd: 40 })] }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      ok: false,
      code: "refused",
      error: "Cover is capped at your verified Phoenix margin: $40.00 for this position, and this asks for $500.00. Pick a smaller cover size.",
    });
  });

  it("refuses a position near its strike", async () => {
    const r = await issueQuote(live(), deps({ ok: true, positions: [pos({ liqPrice: 99.5 })] }));
    expect(r.body).toMatchObject({ ok: false, code: "refused" });
    if (!r.body.ok) expect(r.body.error).toMatch(/^Too close to the strike/);
  });

  it("refuses a wrong side, Phoenix's -1 and too little collateral", async () => {
    for (const p of [pos({ side: "short", liqPrice: 118 }), pos({ liqPrice: -1 }), pos({ collateralUsd: 5 })]) {
      const r = await issueQuote(live({ payoutUsdc: 5 }), deps({ ok: true, positions: [p] }));
      expect(r.body).toMatchObject({ ok: false, code: "refused" });
    }
  });

  it("never checks margin against a stale copy: Phoenix busy or a fallback read is a 429", async () => {
    const busy = await issueQuote(live(), deps({ ok: false, busy: true, retryAfterSecs: 3 }));
    expect(busy).toMatchObject({ status: 429, body: { ok: false, code: "busy", retryAfter: 3 } });
    const stale = await issueQuote(live(), deps({ ok: true, positions: [pos()], stale: true }));
    expect(stale).toMatchObject({ status: 429, body: { ok: false, code: "busy" } });
    const down = await issueQuote(live(), deps({ ok: false, busy: false }));
    expect(down).toMatchObject({ status: 502, body: { ok: false, code: "error" } });
  });

  it("no secret on the deployment: 503, nothing signed", async () => {
    const d = deps({ ok: true, positions: [pos()] }, { secret: "" });
    const r = await issueQuote(live(), d);
    expect(r).toMatchObject({ status: 503, body: { ok: false, code: "unconfigured" } });
    expect(d.readPositions).not.toHaveBeenCalled();
  });

  it("the simulated preset is exempt from the margin check (and says so) but held to $500", async () => {
    const d = deps({ ok: true, positions: [] });
    const r = await issueQuote(live({ demo: true, authority: undefined, movePct: 2, payoutUsdc: 300 }), d);
    expect(d.readPositions).not.toHaveBeenCalled();
    expect(r.body).toMatchObject({ ok: true, exempt: "demo", collateralUsd: null, payoutUsdc: 300 });
    if (r.body.ok) expect(verifyQuote(r.body.quote, SECRET, NOW)).toMatchObject({ ok: true, claims: { demo: true, exempt: "demo", authority: null, trigger: 2 } });
    const over = await issueQuote(live({ demo: true, authority: undefined, payoutUsdc: 900 }), d);
    expect(over.body).toMatchObject({ ok: false, code: "refused" });
  });

  it("the request schema needs an account for a live quote and caps the ask", () => {
    const base = { buyer: BUYER, symbol: "SOL", side: "long", duration: "15m", strike: 82.5, payoutUsdc: 100 };
    expect(coverQuoteSchema.safeParse(base).success).toBe(false);
    expect(coverQuoteSchema.safeParse({ ...base, authority: TRADER }).success).toBe(true);
    expect(coverQuoteSchema.safeParse({ ...base, demo: true }).success).toBe(true);
    expect(coverQuoteSchema.safeParse({ ...base, authority: TRADER, payoutUsdc: -1 }).success).toBe(false);
    expect(coverQuoteSchema.safeParse({ ...base, authority: TRADER, buyer: "not-an-address" }).success).toBe(false);
  });
});

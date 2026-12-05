import { describe, expect, it } from "vitest";
import { saleQuote } from "@/lib/engine/sale-quote";
import { checkSaleQuote } from "@keeper/quote-check";

const unconfigured = { ok: false as const, code: "unconfigured" as const, error: "Signed quotes are not configured on this deployment, so cover cannot be sold here." };

describe("saleQuote: what a sale sends after /api/cover/quote", () => {
  it("a signed quote goes with the sale, live or sandbox", () => {
    const signed = { ok: true as const, quote: "q.sig", payoutUsdc: 400, capUsdc: 500, collateralUsd: 500, exempt: null, exp: 1 };
    expect(saleQuote(signed, false)).toEqual({ ok: true, quote: "q.sig" });
    expect(saleQuote({ ...signed, exempt: "demo", collateralUsd: null }, true)).toEqual({ ok: true, quote: "q.sig" });
  });

  it("a deployment with no quote key sells the simulated preset unsigned, and a live position never", () => {
    expect(saleQuote(unconfigured, true)).toEqual({ ok: true, quote: null });
    expect(saleQuote(unconfigured, false)).toEqual({ ok: false, error: unconfigured.error });
  });

  it("a refusal, a busy Phoenix or a failed call stops the sale with its own words", () => {
    expect(saleQuote({ ok: false, code: "refused", error: "Over your verified margin." }, true)).toEqual({ ok: false, error: "Over your verified margin." });
    expect(saleQuote({ ok: false, code: "busy", error: "Phoenix is busy.", retryAfter: 5 }, false)).toEqual({ ok: false, error: "Phoenix is busy." });
    expect(saleQuote(null, true)).toEqual({ ok: false, error: "Could not quote this cover right now." });
    expect(saleQuote(undefined, false)).toEqual({ ok: false, error: "Could not quote this cover right now." });
  });

  it("matches the keeper: an unsigned sandbox sale passes, an unsigned live sale is refused", () => {
    const ask = { symbol: "SOL" as const, side: "long" as const, duration: "5m" as const, buyer: "B" };
    expect(checkSaleQuote({ ...ask, demo: true }, "secret", 1_800_000_000)).toEqual({ ok: true, claims: null });
    expect(checkSaleQuote({ ...ask, demo: false, authority: "A" }, "secret", 1_800_000_000).ok).toBe(false);
  });
});

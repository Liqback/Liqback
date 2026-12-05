import { afterEach, describe, expect, it } from "vitest";
import { hashIp } from "@keeper/limits";
import { quoteLimits, QUOTES_PER_MINUTE, resetQuoteLimits, takeQuoteSlot } from "@/lib/server/quote-limit";
import { POST as quotePOST } from "@/app/api/cover/quote/route";

describe("POST /api/cover/quote: 20 quotes a minute per visitor", () => {
  afterEach(() => resetQuoteLimits());
  const visitor = (ip: string) => ({ ipKey: hashIp(ip), operator: false });

  it("the 21st quote in a minute waits, the minute frees it, and another visitor is not held up", () => {
    const now = 1_800_000_000;
    expect(QUOTES_PER_MINUTE).toBe(20);
    for (let i = 0; i < 20; i++) expect(takeQuoteSlot(visitor("203.0.113.5"), now + i)).toEqual({ ok: true });
    const refused = takeQuoteSlot(visitor("203.0.113.5"), now + 20);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.retryAfter).toBe(40);
    expect(takeQuoteSlot(visitor("198.51.100.9"), now + 20)).toEqual({ ok: true });
    expect(takeQuoteSlot(visitor("203.0.113.5"), now + 61)).toEqual({ ok: true });
  });

  it("as in P0-1, the operator's local server has no per-visitor cap", () => {
    expect(quoteLimits({ ipKey: "x", operator: true })).toEqual([]);
    expect(quoteLimits(visitor("203.0.113.5"))).toEqual([{ key: `quote:ip:${hashIp("203.0.113.5")}`, max: 20, windowSecs: 60 }]);
  });

  it("the route answers 429 with Retry-After before it reads the body or Phoenix", async () => {
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 20; i++) takeQuoteSlot(visitor("203.0.113.77"), now);
    const res = await quotePOST(
      new Request("http://localhost/api/cover/quote", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.77" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ ok: false, code: "rate-limited" });
  });
});

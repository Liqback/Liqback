/**
 * /api/venues/hyperliquid/position with VENUES.HYPERLIQUID_ENABLED mocked on (it is off in the build): validation,
 * the lower-cased address echoed as `authority` (the page matches answers to the field by it), and recorded answers.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/venues", async (orig) => {
  const real = await orig<typeof import("../src/config/venues")>();
  return { ...real, VENUES: { ...real.VENUES, HYPERLIQUID_ENABLED: true } };
});

const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "hyperliquid", name), "utf8"));
const META = fx("meta-and-asset-ctxs.json").response;
const CROSS = fx("clearinghouse-cross.json");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the Hyperliquid route, switched on", () => {
  // The first import of the route builds it cold; under a full parallel run that alone can pass 5 s.
  beforeAll(async () => {
    await import("../src/app/api/venues/hyperliquid/position/route");
  }, 30_000);

  it("refuses anything but a 0x address, before any read", async () => {
    const { GET } = await import("../src/app/api/venues/hyperliquid/position/route");
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    for (const bad of ["", "0x123", "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5", `${CROSS.user}00`]) {
      const res = await GET(new Request(`http://x/api/venues/hyperliquid/position?user=${encodeURIComponent(bad)}`));
      expect(res.status).toBe(400);
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("answers the account's positions, venue named, address lower-cased", async () => {
    const { GET } = await import("../src/app/api/venues/hyperliquid/position/route");
    const users: string[] = [];
    globalThis.fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { type: string; user?: string };
      if (body.user) users.push(body.user);
      return new Response(JSON.stringify(body.type === "metaAndAssetCtxs" ? META : CROSS.response), { status: 200 });
    }) as typeof fetch;
    const res = await GET(new Request(`http://x/api/venues/hyperliquid/position?user=${CROSS.user.toUpperCase().replace("0X", "0x")}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; authority: string; venue: string; positions: { venue: string; symbol: string; liqPrice: number | null }[] };
    expect(body.ok).toBe(true);
    expect(body.authority).toBe(CROSS.user);
    expect(users).toEqual([CROSS.user]);
    expect(body.venue).toBe("hyperliquid");
    expect(body.positions.map((p) => p.symbol).sort()).toEqual(["BTC", "ETH", "SOL"]);
    expect(body.positions.every((p) => p.venue === "hyperliquid")).toBe(true);
    const btc = body.positions.find((p) => p.symbol === "BTC")!;
    expect(btc.liqPrice).toBe(51342.3986370625);
  });
});

describe("POST /market and /quote with the switch on", () => {
  const HL_USER = "0x98CFE73B3F1E5C4B2D66F3A2C1C6A0D5E3B7F9A1";
  const BASE58 = "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5";
  const live = { symbol: "SOL", side: "long", duration: "1h", liqPrice: 55 };
  const quote = { buyer: BASE58, symbol: "SOL", side: "long", duration: "1h", strike: 55, payoutUsdc: 10 };

  it("take a Hyperliquid request with a 0x account, read in lower case", async () => {
    const { coverMarketSchema, coverQuoteSchema } = await import("../src/lib/server/schemas");
    const m = coverMarketSchema.safeParse({ ...live, venue: "hyperliquid", authority: HL_USER });
    expect(m.success && m.data.authority).toBe(HL_USER.toLowerCase());
    const q = coverQuoteSchema.safeParse({ ...quote, venue: "hyperliquid", authority: HL_USER });
    expect(q.success && q.data.authority).toBe(HL_USER.toLowerCase());
  });

  it("refuse a venue and an account that do not match", async () => {
    const { coverMarketSchema, coverQuoteSchema } = await import("../src/lib/server/schemas");
    expect(coverMarketSchema.safeParse({ ...live, venue: "hyperliquid", authority: BASE58 }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ ...live, venue: "phoenix", authority: HL_USER }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ ...live, authority: HL_USER }).success).toBe(false);
    expect(coverQuoteSchema.safeParse({ ...quote, venue: "hyperliquid", authority: BASE58 }).success).toBe(false);
  });
});

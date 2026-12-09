/**
 * /api/venues/hyperliquid/position with VENUES.HYPERLIQUID_ENABLED mocked on (it is off in the build): validation,
 * the lower-cased address echoed as `authority` (the page matches answers to the field by it), and recorded answers.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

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

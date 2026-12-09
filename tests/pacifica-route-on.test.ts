/**
 * /api/venues/pacifica/position with VENUES.PACIFICA_ENABLED mocked on (it is off in the build): validation before any
 * read, the account echoed as `authority`, and the recorded account read through the route.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/venues", async (orig) => {
  const real = await orig<typeof import("../src/config/venues")>();
  return { ...real, VENUES: { ...real.VENUES, PACIFICA_ENABLED: true } };
});

const CROSS = JSON.parse(readFileSync(join(__dirname, "fixtures", "pacifica", "account-cross.json"), "utf8"));

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the Pacifica route, switched on", () => {
  beforeAll(async () => {
    await import("../src/app/api/venues/pacifica/position/route");
  }, 30_000);

  it("refuses anything but a Solana address, before any read", async () => {
    const { GET } = await import("../src/app/api/venues/pacifica/position/route");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    for (const bad of ["", "0x98cfe73b3f1e5c4b2d66f3a2c1c6a0d5e3b7f9a1", "notanaddress"]) {
      const res = await GET(new Request(`http://x/api/venues/pacifica/position?account=${bad}`));
      expect(res.status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads the recorded account from Pacifica only, answering like the Phoenix route", async () => {
    const { GET } = await import("../src/app/api/venues/pacifica/position/route");
    const hosts = new Set<string>();
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = new URL(String(url));
      hosts.add(u.host);
      const path = u.pathname.replace("/api/v1/", "");
      const r = { positions: CROSS.positions, account: CROSS.accountInfo, info: CROSS.info, "info/prices": CROSS.prices }[path];
      if (!r) throw new Error(`unexpected path ${path}`);
      return new Response(JSON.stringify(r.body), { status: 200 });
    }) as typeof fetch;
    const res = await GET(new Request(`http://x/api/venues/pacifica/position?account=${CROSS.account}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; authority: string; venue: string; positions: { venue: string; symbol: string; liqPrice: number | null }[] };
    expect(body).toMatchObject({ ok: true, authority: CROSS.account, venue: "pacifica" });
    expect([...hosts]).toEqual(["api.pacifica.fi"]);
    expect(body.positions.map((p) => [p.symbol, p.liqPrice]).sort()).toEqual([
      ["BTC", null],
      ["ETH", 18785.901972],
      ["SOL", 153.36967],
    ]);
    expect(body.positions.every((p) => p.venue === "pacifica")).toBe(true);
  });
});

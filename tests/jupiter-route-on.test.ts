/**
 * /api/venues/jupiter/position with VENUES.JUPITER_ENABLED mocked on (it is off in the build): validation before any
 * read, the wallet echoed as `authority`, and a recorded wallet read through the route from Solana RPC only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/venues", async (orig) => {
  const real = await orig<typeof import("../src/config/venues")>();
  return { ...real, VENUES: { ...real.VENUES, JUPITER_ENABLED: true } };
});

type Acct = { data: [string, string] } | null;
type Rpc = { body: { result: { value: Acct[] } } };
const REC = JSON.parse(readFileSync(join(__dirname, "fixtures", "jupiter", "positions.json"), "utf8")) as {
  wallets: Record<string, { pdas: { key: string }[]; positions: Rpc; api: { body: { dataList: { liquidationPrice: string }[] } } }>;
  custodies: { keys: Record<string, string>; read: Rpc };
  oracles: { keys: string[]; read: Rpc };
};
const WALLET = "5tW54mXQxtM7vGc91HrDeDtWkxJeH2uM4yAviqZnMZCN"; // SOL, ETH and BTC longs

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the Jupiter route, switched on", () => {
  beforeAll(async () => {
    await import("../src/app/api/venues/jupiter/position/route");
  }, 30_000);

  it("refuses anything but a Solana address, before any read", async () => {
    const { GET } = await import("../src/app/api/venues/jupiter/position/route");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    for (const bad of ["", "0x98cfe73b3f1e5c4b2d66f3a2c1c6a0d5e3b7f9a1", "notanaddress"]) {
      const res = await GET(new Request(`http://x/api/venues/jupiter/position?wallet=${bad}`));
      expect(res.status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads a recorded wallet's SOL, ETH and BTC positions from Solana RPC only", async () => {
    const { GET } = await import("../src/app/api/venues/jupiter/position/route");
    const byKey = new Map<string, Acct>();
    for (const w of Object.values(REC.wallets)) w.pdas.forEach((p, i) => byKey.set(p.key, w.positions.body.result.value[i]));
    Object.values(REC.custodies.keys).forEach((k, i) => byKey.set(k, REC.custodies.read.body.result.value[i]));
    REC.oracles.keys.forEach((k, i) => byKey.set(k, REC.oracles.read.body.result.value[i]));
    const hosts = new Set<string>();
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      hosts.add(new URL(String(url)).host);
      const keys = (JSON.parse(String(init?.body)) as { params: [string[]] }).params[0];
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: keys.map((k) => byKey.get(k) ?? null) } }), { status: 200 });
    }) as typeof fetch;
    const res = await GET(new Request(`http://x/api/venues/jupiter/position?wallet=${WALLET}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; authority: string; venue: string; positions: { venue: string; symbol: string; liqPrice: number }[] };
    expect(body).toMatchObject({ ok: true, authority: WALLET, venue: "jupiter" });
    expect([...hosts]).toEqual(["api.mainnet-beta.solana.com"]);
    expect(body.positions.map((p) => p.symbol).sort()).toEqual(["BTC", "ETH", "SOL"]);
    expect(body.positions.every((p) => p.venue === "jupiter")).toBe(true);
    // Ours, within 0.01% of the figure Jupiter's app shows (it can be a cent apart: 1379.62 here against the app's 1379.63).
    const app = REC.wallets[WALLET].api.body.dataList.map((a) => Number(a.liquidationPrice)).sort((a, b) => a - b);
    body.positions.map((p) => p.liqPrice).sort((a, b) => a - b).forEach((ours, i) => expect(Math.abs(ours - app[i]) / app[i]).toBeLessThanOrEqual(1e-4));
  });
});

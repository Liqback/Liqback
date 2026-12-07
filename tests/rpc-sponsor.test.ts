/**
 * Dec 7, 2026: the live keeper moves to a sponsor's devnet RPC (HELIUS_RPC_URL), while the site and
 * visitors' browsers stay on the public one. The keeper says which sponsor's RPC it reads through
 * (`chainProvider` on /health and /state), so the site's sponsor line can follow it (tests/site-copy.test.ts).
 *
 * A sponsor's RPC URL carries the API key in its query string. What must hold:
 * - the report is a name ("Helius", "OrbitFlare") or null, read from the URL's host alone;
 * - no part of the URL, and above all not the key, is in the health or the state JSON;
 * - the report follows the RPC the keeper is on now (it rotates to a fallback on rate limits).
 *
 * The chain module is replaced (the SDK cannot send here); its handle carries the URL the real one
 * would: keeperEnv()'s list, at the index `rotateRpc` moved to. Nothing touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HealthInput } from "../keeper/health";
import type { Sym } from "../src/lib/types";

/** Not a real key: it only has to be findable if it leaks. */
const KEY = "TEST-KEY-not-a-real-one";
const HELIUS_HOST = "devnet.helius-rpc.com";

const fake = vi.hoisted(() => ({ rpcIndex: 0 }));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const client = { yesMint: () => KP.generate().publicKey, noMint: () => KP.generate().publicKey };
  const connection = {
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getBalance: async () => 0,
    getSignaturesForAddress: async () => [],
    getParsedTransaction: async () => null,
  };
  // As keeper/chain.ts builds it: the configured RPCs in order, at the index the keeper has rotated to.
  const handle = () => {
    const env = keeperEnv();
    const urls = [env.rpcUrl, ...env.rpcFallbacks];
    return { client, connection, rpcUrl: urls[fake.rpcIndex % urls.length], rpcIndex: fake.rpcIndex % urls.length };
  };
  return {
    MEMO_PROGRAM_ID: new PK("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    MARKET_ACCOUNT_SIZE: 443,
    chain: handle,
    rotateRpc: () => {
      fake.rpcIndex += 1;
    },
    keeperPubkey: () => keeperEnv().keypair?.publicKey ?? null,
    withRpc: async <T,>(fn: (x: ReturnType<typeof handle>) => Promise<T>) => fn(handle()),
    keeperBalances: async () => ({ sol: 5, usdc: 40_000 }),
    fetchKeeperMarkets: async () => [],
    fetchMarketsBatch: async (pdas: string[]) => pdas.map(() => null),
    memoIx: () => {
      throw new Error("no memo in this test");
    },
    referenceIx: () => {
      throw new Error("no reference in this test");
    },
    cuIx: () => {
      throw new Error("no compute budget in this test");
    },
    sleep: async () => undefined,
  };
});

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const PX: Record<Sym, number> = { SOL: 100, BTC: 90_000, ETH: 3_000 };
  const tickFor = (s: Sym) => ({ symbol: s, mark: PX[s], oracle: PX[s], ts: Date.now() });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-rpcsponsor-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
process.env.BURNERS_ENABLED = "false";
// The live keeper's setting after the switch: the sponsor's URL first, the public RPC as its fallback.
process.env.HELIUS_RPC_URL = `https://${HELIUS_HOST}/?api-key=${KEY}`;
for (const k of ["SOLANA_RPC_URL", "ORBITFLARE_RPC_URL", "NEXT_PUBLIC_RPC_URL", "NEXT_PUBLIC_KEEPER_URL"]) delete process.env[k];
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { getHealth, getState } = await import("../keeper/core");
const { keeperEnv } = await import("../keeper/env");
const { healthOf } = await import("../keeper/health");
const { GET: siteHealth } = await import("../src/app/api/health/route");
const { rpcHost, rpcSponsorOf } = await import("../src/lib/rpc-sponsor");

/** No part of the sponsor's URL: not the key, not its parameter, not the host. */
function expectNoUrl(json: string) {
  expect(json).not.toContain(KEY);
  expect(json).not.toMatch(/api[-_]?key/i);
  expect(json).not.toContain(HELIUS_HOST);
  expect(json).not.toMatch(/https?:\/\/[^"]*helius/i);
}

beforeEach(() => {
  fake.rpcIndex = 0;
});

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

describe("the keeper reports the sponsor whose RPC it reads through: a name, never the URL", () => {
  it("the test's keeper is set up as the live one will be: the sponsor's URL with its key first, the public RPC as the fallback", () => {
    const env = keeperEnv();
    expect(env.rpcUrl).toContain(KEY);
    expect(env.rpcFallbacks).toEqual(["https://api.devnet.solana.com"]);
  });

  it("/health: a Helius URL with a key in it yields \"Helius\", and the key appears nowhere in the health JSON", async () => {
    const h = await getHealth();
    expect(h.chainProvider).toBe("Helius");
    expectNoUrl(JSON.stringify(h));
    // The health answer's older rule still holds with the new field in it (tests/keeper-health.test.ts): no "rpc", no URL.
    expect(JSON.stringify(h)).not.toMatch(/secret|rpc|https?:\/\//i);
  });

  it("/state carries the same name (the site's sponsor line reads it there, where it reads the Pyth setting), without the URL", async () => {
    const s = await getState();
    expect(s.chainProvider).toBe("Helius");
    expectNoUrl(JSON.stringify(s));
  });

  it("the site's /api/health relays the name and nothing of the URL", async () => {
    const res = await siteHealth();
    const body = await res.text();
    expect((JSON.parse(body) as { chainProvider?: unknown }).chainProvider).toBe("Helius");
    expectNoUrl(body);
  });

  it("follows the RPC the keeper is on now: after a rotation to the public RPC it reports null, and Helius again when it comes back", async () => {
    const { rotateRpc } = await import("../keeper/chain");
    rotateRpc();
    expect((await getHealth()).chainProvider).toBeNull();
    expect((await getState()).chainProvider).toBeNull();
    rotateRpc();
    expect((await getHealth()).chainProvider).toBe("Helius");
  });

  it("health computed without a report says null, not a guess", () => {
    const NOW = 1_796_645_000;
    const input: HealthInput = { configured: true, keeperPubkey: "KEEPER", lastTickTs: NOW - 2, now: NOW, sol: 8.5, usdc: 50_000, seedUsdc: 5000, openPools: 6, standingEnabled: true, standing: { wanted: 6, filled: 6, dropped: 0, next: null } };
    expect(healthOf(input).chainProvider).toBeNull();
    const h = healthOf({ ...input, chainProvider: "OrbitFlare" });
    expect(h.chainProvider).toBe("OrbitFlare");
    // The name changes no colour and raises no alert.
    expect(h.status).toBe("green");
    expect(h.alerts).toEqual([]);
  });
});

describe("the sponsor's name is read from the host alone", () => {
  it("names the sponsor from the host, whatever the path and the query string say", () => {
    expect(rpcSponsorOf(`https://${HELIUS_HOST}/?api-key=${KEY}`)).toBe("Helius");
    expect(rpcSponsorOf("https://fra.rpc.orbitflare.com/?api_key=abc")).toBe("OrbitFlare");
    expect(rpcSponsorOf("https://api.devnet.solana.com")).toBeNull();
    expect(rpcSponsorOf("https://api.devnet.solana.com/?api-key=helius-orbitflare")).toBeNull();
    expect(rpcSponsorOf("https://api.devnet.solana.com/helius/orbitflare")).toBeNull();
    for (const notAUrl of ["", "sim", "helius", null, undefined]) expect(rpcSponsorOf(notAUrl)).toBeNull();
  });

  it("the host for a log line or an error leaves out the path and the query string", () => {
    expect(rpcHost(`https://${HELIUS_HOST}/v0/x?api-key=${KEY}`)).toBe(HELIUS_HOST);
    expect(rpcHost("http://127.0.0.1:8899")).toBe("127.0.0.1:8899");
    // Something that is not a URL is not echoed back: it could be a key pasted into the wrong setting.
    expect(rpcHost(KEY)).toBe("(not a URL)");
  });
});

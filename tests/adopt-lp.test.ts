/**
 * Pools adopted from chain (keeper/adopt.ts): a pool the store has no record of (no `seedUsdc`, no
 * `pull`) counts toward the seed caps only while the keeper still holds LP shares in it.
 *
 * The case is the smoke's step 3 on 5 Dec 2026: the hosted keeper had eleven standing 24h pools open,
 * eight of them already pulled. An in-process keeper with its own store adopted all eleven from chain
 * and counted each at the 5,000 fallback seed, so it refused the demo pool ("keeper mUSDC is at its
 * seed cap") while the hosted keeper, which knew its pulls, had 8,000 deployed.
 *
 * Direction of error: a failed read, a pool the node does not show in the same read, and an empty
 * read of a pool too new to trust it all keep the pool counted at the fallback seed (an over-count).
 * Nothing here makes an adopted pool look pulled in `/state`.
 *
 * The chain, the price feed and Phoenix are fakes; nothing here touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import type { Dir, Sym } from "../src/lib/types";

interface FakePool {
  pda: string;
  name: string;
  startTs: number;
  endTs: number;
}
type LpRead = { seen: boolean; shares: bigint | null };

const fake = vi.hoisted(() => ({
  pools: [] as FakePool[],
  lp: new Map<string, LpRead>(),
  lpFails: false,
  lpCalls: [] as string[][],
  usdc: 15_000,
  sends: 0,
}));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const client = {
    yesMint: () => KP.generate().publicKey,
    noMint: () => KP.generate().publicKey,
    marketPda: () => KP.generate().publicKey,
    ix: { initializeMarket: async () => ({}), depositLiquidity: async () => ({}) },
    sendIxs: async () => {
      fake.sends += 1;
      return `sig-${fake.sends}`;
    },
    fetchLpPosition: async () => {
      throw new Error("only the batched adoption read reads LP positions in this test");
    },
  };
  const connection = {
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getSignaturesForAddress: async () => [],
    getParsedTransaction: async () => null,
  };
  const c = { client, connection };
  return {
    MEMO_PROGRAM_ID: new PK("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    MARKET_ACCOUNT_SIZE: 443,
    chain: () => c,
    rotateRpc: () => undefined,
    keeperPubkey: () => keeperEnv().keypair?.publicKey ?? null,
    withRpc: async <T,>(fn: (x: typeof c) => Promise<T>) => fn(c),
    keeperBalances: async () => ({ sol: 5, usdc: fake.usdc }),
    fetchKeeperMarkets: async () =>
      fake.pools.map((p) => ({
        publicKey: new PK(p.pda),
        account: {
          name: p.name,
          marketId: { toString: () => "1" },
          startTs: { toNumber: () => p.startTs },
          endTs: { toNumber: () => p.endTs },
          resolved: false,
          winningSide: 0,
        },
      })),
    fetchMarketsBatch: async (pdas: string[]) => pdas.map(() => null),
    fetchKeeperLp: async (pdas: string[]): Promise<LpRead[]> => {
      fake.lpCalls.push([...pdas]);
      if (fake.lpFails) throw new Error("429 Too Many Requests");
      return pdas.map((p) => fake.lp.get(p) ?? { seen: false, shares: null });
    },
    memoIx: () => {
      throw new Error("no memo in this test");
    },
    referenceIx: () => {
      throw new Error("no reference in this test");
    },
    cuIx: () => ({}),
    sleep: async () => undefined,
  };
});

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const px: Record<Sym, number> = { SOL: 100, BTC: 90_000, ETH: 3_000 };
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: px[s], oracle: px[s], ts: Date.now() });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../src/lib/adapters/phoenix", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/adapters/phoenix")>()),
  fetchCandleWindow: async () => [],
}));

vi.mock("../keeper/indexer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/indexer")>()),
  indexMarket: async () => 0,
}));

// No house book here: the caps take their capital from the wallet and the seed in open pools.
vi.mock("../keeper/yield/epoch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/yield/epoch")>()),
  yieldStep: async () => undefined,
  houseCapacityUsdc: () => null,
}));

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-adopt-"));
const storePath = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = storePath;
process.env.KEEPER_AUTO_FAUCET = "false";
delete process.env.HALT_PCT;
delete process.env.KEEPER_STANDING_POOLS;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getHealth, getState, tick } = await import("../keeper/core");
const { loadStore } = await import("../keeper/store");
const { keeperEnv } = await import("../keeper/env");
const { seedCapFracs, OPERATOR } = await import("../keeper/limits");
const { keeperLiquidityIn } = await import("../keeper/pull");
const { LP_SETTLE_SECS, lpHeld, lpUnread, noteKeeperLp } = await import("../keeper/adopt");
const { encodeMarketName } = await import("../src/lib/market-name");
const { DEMO_PRESET, liqPriceIsolated } = await import("../src/lib/engine/liq");
type Stored = import("../keeper/store").StoredMarket;

afterAll(() => fs.rmSync(storeDir, { recursive: true, force: true }));

const nowSecs = () => Math.floor(Date.now() / 1000);
const H = 3600;
const DAY_LIFE = 24 * H + 25;

function pool(symbol: Sym, dir: Dir, strike: number, ageSecs: number): FakePool {
  const startTs = nowSecs() - ageSecs;
  const endTs = startTs + DAY_LIFE;
  return { pda: Keypair.generate().publicKey.toBase58(), name: encodeMarketName({ symbol, dir, strike, endTs, demo: false }), startTs, endTs };
}

/** The hosted keeper's standing set on 5 Dec, far from spot: eight pulled (no shares), three still seeded. */
function standingSet() {
  const pulled = [
    pool("SOL", "UP", 140, 3 * H),
    pool("SOL", "DN", 60, 3 * H),
    pool("SOL", "UP", 150, 6 * H),
    pool("BTC", "UP", 120_000, 2 * H),
    pool("BTC", "DN", 60_000, 2 * H),
    pool("BTC", "UP", 125_000, 6 * H),
    pool("BTC", "DN", 55_000, 6 * H),
    pool("ETH", "DN", 2_000, 6 * H),
  ];
  const held = [pool("ETH", "UP", 4_000, H), pool("BTC", "UP", 130_000, 3 * H), pool("ETH", "UP", 4_100, 6 * H)];
  // An emptied position reads either as no account at all or as an account with 0 shares.
  const lp = new Map<string, LpRead>([
    ...pulled.map((p, i): [string, LpRead] => [p.pda, { seen: true, shares: i % 2 ? 0n : null }]),
    ...held.map((p): [string, LpRead] => [p.pda, { seen: true, shares: 2_000_000_000n }]),
  ]);
  return { pulled, held, all: [...pulled, ...held], lp };
}

/** A keeper process that starts with an empty store, as the smoke's in-process keeper does. */
function freshKeeper(pools: FakePool[], lp: Map<string, LpRead>, lpFails = false): void {
  fake.pools = pools;
  fake.lp = lp;
  fake.lpFails = lpFails;
  fake.lpCalls = [];
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  fs.rmSync(storePath, { force: true });
  const rt = (globalThis as { __airbagKeeper?: { balances: unknown } }).__airbagKeeper;
  if (rt) rt.balances = null;
}

/** Run discover again on the next pass (it runs at most once a minute). */
const discoverDue = () => {
  loadStore().lastDiscoverMs = 0;
};

const deployedUsdc = async () => (await getState()).utilization?.deployedUsdc;

/** The smoke's step 3: a 5m demo pool for a 25x SOL long, as the operator. */
const demoPool = () =>
  findOrCreateMarket({ symbol: "SOL", side: "long", liqPrice: liqPriceIsolated(DEMO_PRESET.side, 100, DEMO_PRESET.leverage), duration: "5m", demo: true }, OPERATOR);

const FALLBACK = 5_000;

describe("what one LP read says about an adopted pool", () => {
  const now = 1_800_000_000;
  const old = now - LP_SETTLE_SECS;
  it("shares held: true, however new the pool", () => {
    expect(lpHeld({ seen: true, shares: 1n }, now - 5, now)).toBe(true);
    expect(lpHeld({ seen: true, shares: 1n }, old, now)).toBe(true);
  });
  it("no shares (no account, or 0) in a pool old enough to trust the read: false", () => {
    expect(lpHeld({ seen: true, shares: null }, old, now)).toBe(false);
    expect(lpHeld({ seen: true, shares: 0n }, old - H, now)).toBe(false);
  });
  it("nothing for sure keeps the pool counted: no read, the pool unseen, too new, or no opening time", () => {
    expect(lpHeld(undefined, old, now)).toBeNull();
    expect(lpHeld({ seen: false, shares: null }, old, now)).toBeNull();
    expect(lpHeld({ seen: false, shares: 5n }, old, now)).toBeNull();
    expect(lpHeld({ seen: true, shares: null }, old + 1, now)).toBeNull();
    expect(lpHeld({ seen: true, shares: 0n }, now, now)).toBeNull();
    expect(lpHeld({ seen: true, shares: null }, 0, now)).toBeNull();
    expect(lpHeld({ seen: true, shares: null }, Number.NaN, now)).toBeNull();
  });
});

describe("which pools are read, and how a read counts", () => {
  const base = { resolved: null, seedUsdc: undefined, pull: undefined, keeperLp: undefined } as Pick<Stored, "resolved" | "seedUsdc" | "pull" | "keeperLp">;
  const pulled = { state: "landed", reason: "crisis", requestedAt: 1, landedAt: 2, withdrawSig: "w", redeemSig: "r", redeemedUsdc: 1, attempts: 1 } as Stored["pull"];

  it("only open pools with no seed, no pull and no read on record are read", () => {
    expect(lpUnread(base)).toBe(true);
    expect(lpUnread({ ...base, resolved: { side: "no", sig: null, ts: 1 } })).toBe(false);
    expect(lpUnread({ ...base, seedUsdc: 2_000 })).toBe(false);
    expect(lpUnread({ ...base, pull: pulled })).toBe(false);
    expect(lpUnread({ ...base, keeperLp: { held: true, readAt: 1 } })).toBe(false);
  });

  it("an adopted pool read without shares holds none of the keeper's seed; read with shares, or unread, it does", () => {
    expect(keeperLiquidityIn({ ...base, keeperLp: { held: false, readAt: 1 } })).toBe(false);
    expect(keeperLiquidityIn({ ...base, keeperLp: { held: true, readAt: 1 } })).toBe(true);
    expect(keeperLiquidityIn(base)).toBe(true);
  });

  it("a pool this store opened (seed on record) is judged by its own pull alone", () => {
    expect(keeperLiquidityIn({ ...base, seedUsdc: 2_000, keeperLp: { held: false, readAt: 1 } })).toBe(true);
    expect(keeperLiquidityIn({ ...base, seedUsdc: 2_000, pull: pulled })).toBe(false);
  });

  it("noteKeeperLp records what a read settles, leaves the rest unread, and leaves everything as it was when the read fails", async () => {
    const now = 1_800_000_000;
    const m = (pda: string, age: number) => ({ ...base, pda, createdAt: now - age }) as Stored;
    const pools = [m("held", H), m("empty", H), m("new", 10), m("unseen", H), m("short", H)];
    const reads: Record<string, LpRead> = { held: { seen: true, shares: 7n }, empty: { seen: true, shares: null }, new: { seen: true, shares: null }, unseen: { seen: false, shares: null } };
    // One call for every unread pool; "short" is past the end of the answer.
    const calls: string[][] = [];
    const n = await noteKeeperLp(pools, now, async (pdas) => {
      calls.push(pdas);
      return pdas.filter((p) => p !== "short").map((p) => reads[p]);
    });
    expect(calls).toEqual([["held", "empty", "new", "unseen", "short"]]);
    expect(n).toBe(2);
    expect(pools.map((p) => p.keeperLp ?? null)).toEqual([{ held: true, readAt: now }, { held: false, readAt: now }, null, null, null]);

    // Next pass: only the three still unread are read; the new pool is now old enough.
    const later = now + LP_SETTLE_SECS;
    const again = await noteKeeperLp(pools, later, async (pdas) => {
      calls.push(pdas);
      return pdas.map((p) => reads[p] ?? { seen: true, shares: 3n });
    });
    expect(calls[1]).toEqual(["new", "unseen", "short"]);
    expect(again).toBe(2);
    expect(pools.map((p) => p.keeperLp?.held ?? null)).toEqual([true, false, false, null, true]);

    const fresh = [m("a", H), m("b", H)];
    await expect(noteKeeperLp(fresh, now, async () => Promise.reject(new Error("429")))).rejects.toThrow("429");
    expect(fresh.map((p) => p.keeperLp)).toEqual([undefined, undefined]);
    // Nothing unread, nothing read.
    expect(await noteKeeperLp([], now, async () => Promise.reject(new Error("not called")))).toBe(0);
  });
});

describe("an in-process keeper that adopts the hosted keeper's pools (the smoke, 5 Dec 2026)", () => {
  const globalFrac = seedCapFracs(keeperEnv().caps, true).globalFrac;
  // Free mUSDC where eleven pools at the fallback leave no room for a demo pool and three leave room.
  const lo = (3 * FALLBACK + FALLBACK) / globalFrac - 3 * FALLBACK;
  const hi = (11 * FALLBACK + FALLBACK) / globalFrac - 11 * FALLBACK;
  fake.usdc = Math.round((lo + hi) / 2);

  it("the free balance chosen separates the two cases", () => {
    expect(keeperEnv().seedUsdc).toBe(FALLBACK);
    expect(lo).toBeLessThan(hi);
    expect(fake.usdc * 0.5).toBeGreaterThanOrEqual(FALLBACK); // the demo pool's seed is the full fallback
  });

  it("a failed LP read keeps every adopted pool counted: the demo pool is refused at the seed cap, as in the smoke", async () => {
    const s = standingSet();
    freshKeeper(s.all, s.lp, true);
    await tick();
    expect(fake.lpCalls).toHaveLength(1);
    const stored = Object.values(loadStore().markets);
    expect(stored).toHaveLength(11);
    expect(stored.every((m) => m.keeperLp == null && m.seedUsdc == null && m.pull == null)).toBe(true);
    expect(await deployedUsdc()).toBe(11 * FALLBACK);
    const r = await demoPool();
    expect(r.ok).toBe(false);
    expect(!r.ok && r.code).toBe("underfunded");
    expect(!r.ok && r.error).toContain("seed cap");
    expect(fake.sends).toBe(0);
  });

  it("the read settles it: only the three pools the keeper still has shares in count, in one batched read, and the demo pool opens", async () => {
    const s = standingSet();
    freshKeeper(s.all, s.lp);
    await tick();
    expect(fake.lpCalls).toEqual([s.all.map((p) => p.pda)]);
    const markets = loadStore().markets;
    for (const p of s.pulled) expect(markets[p.pda].keeperLp?.held).toBe(false);
    for (const p of s.held) expect(markets[p.pda].keeperLp?.held).toBe(true);
    expect(await deployedUsdc()).toBe(3 * FALLBACK);
    expect((await getHealth()).utilization?.deployedUsdc).toBe(3 * FALLBACK);

    // Not a pull: `/state` shows no pull on an adopted pool, and never the store-only read.
    const state = await getState();
    for (const p of s.all) {
      const pub = state.markets.find((m) => m.pda === p.pda);
      expect(pub).toBeDefined();
      expect(pub!.pull).toBeUndefined();
      expect(pub).not.toHaveProperty("keeperLp");
    }

    const sendsBefore = fake.sends;
    const r = await demoPool();
    expect(r.ok && r.created).toBe(true);
    expect(fake.sends).toBe(sendsBefore + 1);
    // The new pool's own seed is on record, and counts.
    expect(await deployedUsdc()).toBe(4 * FALLBACK);

    // Nothing left to read: the next discover pass makes no LP read.
    discoverDue();
    await tick();
    expect(fake.lpCalls).toHaveLength(1);
  });

  it("a failed read is tried again at the next discover pass", async () => {
    const s = standingSet();
    freshKeeper(s.all, s.lp, true);
    await tick();
    expect(await deployedUsdc()).toBe(11 * FALLBACK);
    fake.lpFails = false;
    discoverDue();
    await tick();
    expect(fake.lpCalls).toHaveLength(2);
    expect(await deployedUsdc()).toBe(3 * FALLBACK);
  });

  it("a pool too new to trust an empty read, or one the node does not show, keeps counting at the fallback seed", async () => {
    const s = standingSet();
    const young = pool("SOL", "UP", 145, 60);
    const unseen = pool("BTC", "DN", 50_000, 2 * H);
    const lp = new Map(s.lp);
    lp.set(young.pda, { seen: true, shares: null });
    lp.set(unseen.pda, { seen: false, shares: null });
    freshKeeper([...s.all, young, unseen], lp);
    await tick();
    const markets = loadStore().markets;
    expect(markets[young.pda].keeperLp).toBeUndefined();
    expect(markets[unseen.pda].keeperLp).toBeUndefined();
    expect(await deployedUsdc()).toBe(5 * FALLBACK);

    // Read again at the next pass (still unsettled here), and no other pool is read twice.
    discoverDue();
    await tick();
    expect(fake.lpCalls[1]).toEqual([young.pda, unseen.pda]);
    expect(await deployedUsdc()).toBe(5 * FALLBACK);
  });
});

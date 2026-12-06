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
  /** Resolved on chain (NO). */
  resolved?: boolean;
}
type LpRead = { seen: boolean; shares: bigint | null; deposited?: bigint | null };

const fake = vi.hoisted(() => ({
  pools: [] as FakePool[],
  lp: new Map<string, LpRead>(),
  lpFails: false,
  lpCalls: [] as string[][],
  usdc: 15_000,
  sends: 0,
  /** Keeper-signed touch memos in a pool's history (pool → memo text). */
  memos: new Map<string, string>(),
  /** Pools whose history cannot be read. */
  historyFails: new Set<string>(),
  historyReads: [] as string[],
  /** Pools the keeper read its LP position in one by one (a pull, or a pull being prepared). */
  lpPositionReads: [] as string[],
  marketReads: 0,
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
    fetchLpPosition: async (pda: InstanceType<typeof PK>) => {
      fake.lpPositionReads.push(pda.toBase58());
      throw new Error("only the batched adoption read reads LP positions in this test");
    },
  };
  const connection = {
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getSignaturesForAddress: async (addr: InstanceType<typeof PK>) => {
      const pda = addr.toBase58();
      fake.historyReads.push(pda);
      if (fake.historyFails.has(pda)) throw new Error("503 Service Unavailable");
      const memo = fake.memos.get(pda);
      return memo ? [{ signature: `memo-${pda.slice(0, 8)}`, memo: `[${memo.length}] ${memo}`, err: null }] : [];
    },
    // The memo transaction, signed by the keeper.
    getParsedTransaction: async () => ({
      transaction: { message: { accountKeys: [{ pubkey: keeperEnv().keypair!.publicKey, signer: true }] } },
    }),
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
    fetchKeeperMarkets: async () => {
      fake.marketReads += 1;
      return fake.pools.map((p) => ({
        publicKey: new PK(p.pda),
        account: {
          name: p.name,
          marketId: { toString: () => "1" },
          startTs: { toNumber: () => p.startTs },
          endTs: { toNumber: () => p.endTs },
          resolved: p.resolved === true,
          winningSide: 0,
        },
      }));
    },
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

const { findOrCreateMarket, getHealth, getMarket, getState, simulateWick, tick } = await import("../keeper/core");
const { archiveFile, isArchived, loadStore } = await import("../keeper/store");
const { keeperEnv } = await import("../keeper/env");
const { seedCapFracs, OPERATOR } = await import("../keeper/limits");
const { keeperLiquidityIn, pullKeeperLiquidity } = await import("../keeper/pull");
const { adoptedEmpty, LP_SETTLE_SECS, lpHeld, lpSeedUsdc, lpUnread, noteAdoptedTouch, noteKeeperLp, touchUnread } = await import("../keeper/adopt");
const { publishTouchProof, resolveIfDue } = await import("../keeper/resolver");
const { recycleSeed, sweepOne } = await import("../keeper/recycle");
const { forgetPoolScope, keepToOwnPools } = await import("../keeper/scope");
const { encodeMarketName } = await import("../src/lib/market-name");
const { encodeTouchMemo } = await import("../src/lib/engine/proof");
const { DEMO_PRESET, liqPriceIsolated } = await import("../src/lib/engine/liq");
type Stored = import("../keeper/store").StoredMarket;
type RecycleChain = import("../keeper/recycle-chain").RecycleChain;
type TouchProof = import("../src/lib/types").TouchProof;

afterAll(() => {
  forgetPoolScope();
  fs.rmSync(storeDir, { recursive: true, force: true });
});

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

/** A touch the hosted keeper recorded on `p` (and published) before this store existed. */
const receipt = (p: FakePool, price: number): TouchProof => ({
  price,
  source: "phoenix-mark",
  ts: p.startTs + 600,
  mark: price,
  oracle: price - 0.1,
  min: 99,
  max: price,
  simulated: false,
  rule: "mark",
  confirmTs: p.startTs + 605,
  confirmPx: price,
});

/**
 * BUILD_REVIEW_02671a5 §4.4: what a fresh store must learn about the hosted keeper's pools from chain
 * alone. Spot is SOL 100 (halt zone 1%), BTC 90,000, ETH 3,000.
 */
function hostedSet() {
  // Pulled by the hosted keeper (no shares left), two of them on BTC.
  const pulled = [pool("SOL", "UP", 140, 3 * H), pool("BTC", "UP", 120_000, 2 * H), pool("BTC", "DN", 60_000, 6 * H), pool("ETH", "DN", 2_000, 6 * H)];
  // Inside SOL's halt zone: pulled when spot got there.
  const halted = pool("SOL", "DN", 99.5, 4 * H);
  // Touched at 105.2 and pulled on the touch; the receipt is in its history.
  const touched = pool("SOL", "UP", 105, 5 * H);
  // Standing pools still seeded at 1,000 each, and one at 2,500. All far from spot, none on BTC.
  const standing = [pool("ETH", "UP", 4_000, H), pool("SOL", "UP", 150, 3 * H), pool("ETH", "UP", 4_100, 6 * H)];
  const big = pool("SOL", "DN", 60, 2 * H);
  const empty = [...pulled, halted, touched];
  // An emptied position reads as no account, or as an account with 0 shares that still records its deposit.
  const lp = new Map<string, LpRead>([
    ...empty.map((p, i): [string, LpRead] => [p.pda, i % 2 ? { seen: true, shares: 0n, deposited: 1_000_000_000n } : { seen: true, shares: null }]),
    ...standing.map((p): [string, LpRead] => [p.pda, { seen: true, shares: 7_000_000n, deposited: 1_000_000_000n }]),
    [big.pda, { seen: true, shares: 9_000_000n, deposited: 2_500_000_000n }],
  ]);
  return { pulled, halted, touched, standing, big, empty, held: [...standing, big], all: [...empty, ...standing, big], lp, proof: receipt(touched, 105.2) };
}

/** Put `proof` in `p`'s history as the hosted keeper's signed memo. */
const publishReceipt = (p: FakePool, proof: TouchProof) => fake.memos.set(p.pda, encodeTouchMemo({ name: p.name }, proof));
const memoSigOf = (p: FakePool) => `memo-${p.pda.slice(0, 8)}`;

/** A keeper process that starts with an empty store, as the smoke's in-process keeper does. */
function freshKeeper(pools: FakePool[], lp: Map<string, LpRead>, lpFails = false): void {
  fake.pools = pools;
  fake.lp = lp;
  fake.lpFails = lpFails;
  fake.lpCalls = [];
  fake.memos = new Map();
  fake.historyFails = new Set();
  fake.historyReads = [];
  fake.lpPositionReads = [];
  delete (globalThis as { __airbagStore?: unknown; __airbagArchive?: unknown }).__airbagStore;
  delete (globalThis as { __airbagArchive?: unknown }).__airbagArchive;
  fs.rmSync(storePath, { force: true });
  fs.rmSync(archiveFile(), { force: true });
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

describe("the adoption reads, one pool at a time", () => {
  const now = 1_800_000_000;
  const base = { resolved: null, seedUsdc: undefined, pull: undefined, keeperLp: undefined } as Pick<Stored, "resolved" | "seedUsdc" | "pull" | "keeperLp">;

  it("a position's own deposit is the seed, in mUSDC; no usable figure gives none", () => {
    expect(lpSeedUsdc({ seen: true, shares: 1n, deposited: 1_000_000_000n })).toBe(1_000);
    expect(lpSeedUsdc({ seen: true, shares: 1n, deposited: 2_500_500_000n })).toBe(2_500.5);
    expect(lpSeedUsdc(undefined)).toBeNull();
    expect(lpSeedUsdc({ seen: true, shares: 1n })).toBeNull();
    expect(lpSeedUsdc({ seen: true, shares: 1n, deposited: null })).toBeNull();
    expect(lpSeedUsdc({ seen: true, shares: 1n, deposited: 0n })).toBeNull();
    expect(lpSeedUsdc({ seen: true, shares: 1n, deposited: BigInt(Number.MAX_SAFE_INTEGER) + 1n })).toBeNull();
  });

  it("noteKeeperLp records the deposit as the seed only where the keeper holds shares", async () => {
    const m = (pda: string) => ({ ...base, pda, createdAt: now - H }) as Stored;
    const pools = [m("held"), m("held-no-figure"), m("emptied")];
    const reads: Record<string, LpRead> = {
      held: { seen: true, shares: 5n, deposited: 1_000_000_000n },
      "held-no-figure": { seen: true, shares: 5n, deposited: null },
      emptied: { seen: true, shares: 0n, deposited: 1_000_000_000n },
    };
    await noteKeeperLp(pools, now, async (pdas) => pdas.map((p) => reads[p]));
    expect(pools.map((p) => [p.keeperLp?.held, p.seedUsdc])).toEqual([
      [true, 1_000],
      [true, undefined], // counts at the configured seed: an over-count, never an under-count
      [false, undefined],
    ]);
  });

  it("adoptedEmpty: read without shares, with no seed and no pull of this store's own", () => {
    const empty = { ...base, keeperLp: { held: false, readAt: now } };
    expect(adoptedEmpty(empty)).toBe(true);
    expect(adoptedEmpty(base)).toBe(false); // unread
    expect(adoptedEmpty({ ...base, keeperLp: { held: true, readAt: now } })).toBe(false);
    expect(adoptedEmpty({ ...empty, seedUsdc: 1_000 })).toBe(false); // this store's seed: its own pull decides
    expect(adoptedEmpty({ ...empty, pull: { state: "pending", reason: "touch", requestedAt: 1, landedAt: null, withdrawSig: null, redeemSig: null, redeemedUsdc: null, attempts: 1 } })).toBe(false);
  });

  it("touchUnread: an open pool adopted from chain, with no touch and its history not read", () => {
    const t = { resolved: null, endTs: now + H, adoptedAt: now - 60, touch: null, touchReadAt: undefined } as Pick<Stored, "resolved" | "endTs" | "adoptedAt" | "touch" | "touchReadAt">;
    expect(touchUnread(t, now)).toBe(true);
    expect(touchUnread({ ...t, touchReadAt: now }, now)).toBe(false);
    expect(touchUnread({ ...t, adoptedAt: undefined }, now)).toBe(false); // opened by this store
    expect(touchUnread({ ...t, touch: { price: 1 } as TouchProof }, now)).toBe(false);
    expect(touchUnread({ ...t, resolved: { side: "no", sig: null, ts: now } }, now)).toBe(false);
    expect(touchUnread({ ...t, endTs: now }, now)).toBe(false);
  });

  it("noteAdoptedTouch: a receipt found becomes the touch, none found is read, a failed read stays unread", async () => {
    const m = (pda: string) => ({ pda, name: pda, resolved: null, endTs: now + H, adoptedAt: now - 60, touch: null }) as unknown as Stored;
    const pools = [m("found"), m("none"), m("down")];
    const found = { price: 105.2, source: "phoenix-mark", ts: now - 600, mark: 105.2, oracle: 105.1, min: 99, max: 105.2, simulated: false, memoSig: "memo-1" } as TouchProof;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const n = await noteAdoptedTouch(pools, now, async (x) => {
        if (x.pda === "down") throw new Error("503 from https://rpc.example/secret-key");
        return x.pda === "found" ? found : null;
      });
      expect(n).toBe(2);
      expect(warn.mock.calls.map((c) => String(c[0])).join("\n")).not.toContain("secret-key");
    } finally {
      warn.mockRestore();
      err.mockRestore();
    }
    expect(pools.map((p) => [p.touch?.memoSig ?? null, p.touchReadAt ?? null])).toEqual([
      ["memo-1", now],
      [null, now],
      [null, null],
    ]);
  });
});

describe("§4.4: a keeper on a fresh store adopts the hosted keeper's pools", () => {
  it("records each held pool's real seed from its LP position, counts nothing for the emptied ones, and recovers the touch", async () => {
    const s = hostedSet();
    freshKeeper(s.all, s.lp);
    publishReceipt(s.touched, s.proof);
    const sendsBefore = fake.sends;
    await tick();
    const markets = loadStore().markets;

    // One batched LP read for all eleven.
    expect(fake.lpCalls).toEqual([s.all.map((p) => p.pda)]);
    for (const p of s.standing) expect(markets[p.pda].seedUsdc, p.name).toBe(1_000);
    expect(markets[s.big.pda].seedUsdc).toBe(2_500);
    for (const p of s.empty) {
      expect(adoptedEmpty(markets[p.pda]), p.name).toBe(true);
      expect(markets[p.pda].seedUsdc, p.name).toBeUndefined();
    }
    // The chain's real LP value: 3 × 1,000 + 2,500. Not 4 × 5,000, and not 11 × 5,000.
    expect(await deployedUsdc()).toBe(5_500);
    expect((await getHealth()).utilization?.deployedUsdc).toBe(5_500);

    // The touch, recovered from the keeper-signed receipt in the pool's history, memo signature and all.
    const t = markets[s.touched.pda];
    expect(t.touch).toMatchObject({ price: 105.2, source: "phoenix-mark", ts: s.proof.ts, rule: "mark", memoSig: memoSigOf(s.touched) });
    // Every open adopted pool's history read once, and recorded as read.
    expect([...fake.historyReads].sort()).toEqual(s.all.map((p) => p.pda).sort());
    for (const p of s.all) expect(markets[p.pda].touchReadAt, p.name).toBeGreaterThan(0);

    // /state shows the touch (before any sale uses the pool) and none of the store-only markers.
    const state = await getState();
    const pub = state.markets.find((m) => m.pda === s.touched.pda)!;
    expect(pub.touch?.memoSig).toBe(memoSigOf(s.touched));
    for (const p of s.all) {
      const m = state.markets.find((x) => x.pda === p.pda)!;
      expect(m.pull, p.name).toBeUndefined();
      for (const k of ["keeperLp", "adoptedAt", "touchReadAt"]) expect(m, `${p.name} ${k}`).not.toHaveProperty(k);
    }
    expect(fake.sends).toBe(sendsBefore);
  });

  it("never tries to pull an emptied pool again: not for its halt zone, its touch, a crisis on its asset or the kill switch", async () => {
    const s = hostedSet();
    freshKeeper(s.all, s.lp);
    publishReceipt(s.touched, s.proof);
    // BTC in crisis: every BTC pool with keeper liquidity in it would be pulled.
    const now = nowSecs();
    loadStore().crisis = { BTC: { since: now - 30, lastBreach: now - 30, movePct: 2.4, feed: "phoenix-mark", windowMins: 5 } };
    const sendsBefore = fake.sends;
    await tick();
    for (let i = 0; i < 3; i++) {
      discoverDue();
      await tick();
    }
    expect(loadStore().crisis?.BTC).toBeDefined();
    const markets = loadStore().markets;
    for (const p of s.empty) {
      expect(markets[p.pda].pull, p.name).toBeUndefined();
      // Not even read for a pull being prepared.
      expect(fake.lpPositionReads, p.name).not.toContain(p.pda);
    }
    // The held pools are far from spot and none is on BTC: nothing was pulled, nothing sent.
    for (const p of s.held) expect(markets[p.pda].pull, p.name).toBeUndefined();
    expect(fake.sends).toBe(sendsBefore);
    // Each read made once: settled pools are not read again at later discover passes.
    expect(fake.lpCalls).toHaveLength(1);
    expect(fake.historyReads).toHaveLength(s.all.length);

    // The kill switch passes over them as already out: nothing of the keeper's to take.
    loadStore().kill = { switch: { source: "admin", reason: "test", sinceTs: nowSecs() }, book: [], pulled: [] };
    await tick();
    const k = loadStore().kill!;
    for (const p of s.empty) {
      expect(k.pulled, p.name).toContain(p.pda);
      expect(loadStore().markets[p.pda].pull, p.name).toBeUndefined();
      expect(fake.lpPositionReads, p.name).not.toContain(p.pda);
    }
    // The held pools it does try to pull (their withdraw fails here: no chain).
    for (const p of s.held) expect(loadStore().markets[p.pda].pull?.reason, p.name).toBe("kill-switch");
  });

  it("a history that cannot be read is read again at the next pass, and the touch is recovered then", async () => {
    const s = hostedSet();
    freshKeeper(s.all, s.lp);
    publishReceipt(s.touched, s.proof);
    fake.historyFails.add(s.touched.pda);
    await tick();
    let t = loadStore().markets[s.touched.pda];
    expect(t.touch).toBeFalsy();
    expect(t.touchReadAt).toBeUndefined();
    expect(touchUnread(t, nowSecs())).toBe(true);

    fake.historyFails.clear();
    discoverDue();
    await tick();
    t = loadStore().markets[s.touched.pda];
    expect(t.touch?.memoSig).toBe(memoSigOf(s.touched));
    expect(t.touchReadAt).toBeGreaterThan(0);
    // Only that pool was read again.
    expect(fake.historyReads.filter((p) => p === s.touched.pda)).toHaveLength(2);
    expect(fake.historyReads).toHaveLength(s.all.length + 1);
  });

  it("an adopted pool whose history is still unread sells no cover until it is read", async () => {
    freshKeeper([], new Map());
    const r = await demoPool();
    expect(r.ok && r.created).toBe(true);
    const m = loadStore().markets[r.ok ? r.market.pda : ""];
    // As a store that lost its own record would have it: adopted, its history not read yet.
    m.adoptedAt = nowSecs();
    delete m.touchReadAt;
    const refused = await demoPool();
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error).toContain("history is still being read");
    m.touchReadAt = nowSecs();
    const sold = await demoPool();
    expect(sold.ok && !sold.created && sold.market.pda).toBe(m.pda);
  });
});

describe("fix-list item 6: an archived pool is not adopted again, and its page keeps its touch", () => {
  it("discover leaves it alone, and getMarket reads it from the archive", async () => {
    // Ended two days ago and settled; on chain it is still a keeper-owned ABG: pool.
    const p = { ...pool("SOL", "UP", 104, 3 * DAY_LIFE), resolved: true };
    const proof = { ...receipt(p, 104.3), memoSig: "memo-archived" };
    freshKeeper([p], new Map());
    const archived = {
      pda: p.pda,
      marketId: 1,
      name: p.name,
      symbol: "SOL",
      dir: "UP",
      strike: 104,
      endTs: p.endTs,
      demo: false,
      createdAt: p.startTs,
      createSig: "create-sig",
      minPx: 99,
      maxPx: 104.3,
      samples: 1440,
      touch: proof,
      resolved: { side: "yes", sig: "resolve-sig", ts: p.endTs },
      residualsClaimed: true,
      seedUsdc: 1_000,
    } satisfies Stored;
    fs.writeFileSync(archiveFile(), JSON.stringify({ version: 1, markets: { [p.pda]: archived } }));
    await tick();
    expect(loadStore().markets[p.pda]).toBeUndefined();
    expect(isArchived(p.pda)).toBe(true);
    expect(fake.historyReads).toEqual([]);
    const page = getMarket(p.pda);
    expect(page?.market.touch?.memoSig).toBe("memo-archived");
    expect(page?.market.resolved).toEqual({ side: "yes", sig: "resolve-sig", ts: p.endTs });

    // A pool the archive does not hold is adopted as before.
    const other = { ...pool("SOL", "UP", 105, 3 * DAY_LIFE), resolved: true };
    fake.pools = [p, other];
    discoverDue();
    await tick();
    expect(loadStore().markets[other.pda]).toBeDefined();
    expect(loadStore().markets[p.pda]).toBeUndefined();
  });
});

describe("§4.3: a process kept to its own pools (the smoke) adopts nothing and acts on no pool it did not open", () => {
  afterAll(() => forgetPoolScope());

  it("discover reads nothing from chain; the pool it opens is its own and counts", async () => {
    const s = hostedSet();
    freshKeeper(s.all, s.lp);
    keepToOwnPools();
    const reads = fake.marketReads;
    await tick();
    expect(fake.marketReads).toBe(reads);
    expect(fake.lpCalls).toHaveLength(0);
    expect(fake.historyReads).toHaveLength(0);
    expect(Object.keys(loadStore().markets)).toHaveLength(0);
    expect(loadStore().lastDiscoverMs).toBeGreaterThan(0);

    const r = await demoPool();
    expect(r.ok && r.created).toBe(true);
    const mine = loadStore().markets[r.ok ? r.market.pda : ""];
    expect(mine.createSig).toBeTruthy();
    expect(await deployedUsdc()).toBe(mine.seedUsdc);
    // Offered again to the next buyer: it is its own.
    const again = await demoPool();
    expect(again.ok && !again.created && again.market.pda).toBe(mine.pda);
  });

  it("a pool it did not open is never pulled, resolved, recycled, swept, receipted or wicked", async () => {
    freshKeeper([], new Map());
    keepToOwnPools();
    const r = await demoPool();
    expect(r.ok && r.created).toBe(true);
    const mine = loadStore().markets[r.ok ? r.market.pda : ""];
    const now = nowSecs();
    // Records as the live keeper's store would hold them: no createSig in this store.
    const foreign = (over: Partial<Stored>): Stored => {
      const m: Stored = { ...structuredClone(mine), pda: Keypair.generate().publicKey.toBase58(), seedUsdc: 1_000, adoptedAt: now - 600, touchReadAt: now - 600, ...over };
      delete m.createSig;
      loadStore().markets[m.pda] = m;
      return m;
    };
    const touchProof = { ...receipt({ pda: "x", name: "x", startTs: now - H, endTs: now + H }, 99.4) };
    // Live, in SOL's halt zone, touched with its receipt not published: a pull and a memo would be due.
    const halted = foreign({ demo: false, dir: "DN", strike: 99.5, endTs: now + H, touch: touchProof });
    // Two hours past its end, unresolved: a resolution would be due.
    const due = foreign({ demo: false, endTs: now - 2 * H, createdAt: now - 3 * H });
    // Resolved an hour ago, seed still in it: a recycle (and later a sweep) would be due.
    const settled = foreign({ demo: false, endTs: now - H, resolved: { side: "no", sig: "r", ts: now - H }, residualsClaimed: false });
    // A sandbox pool: a simulated wick would be allowed.
    const sandbox = foreign({ demo: true, endTs: now + 240 });

    // A recycle chain that records any call made to it.
    const ioCalls: string[] = [];
    const io = new Proxy({} as RecycleChain, {
      get: (_t, k) => async () => {
        ioCalls.push(String(k));
        throw new Error("no chain here");
      },
    });
    const sendsBefore = fake.sends;
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      discoverDue();
      await tick();
      await tick();
      // The tick works on its own pool alone: nothing written to, or read from, the others.
      for (const m of [halted, due, settled, sandbox]) {
        const x = loadStore().markets[m.pda];
        expect(x.pull, m.pda).toBeUndefined();
        expect(x.recycle, m.pda).toBeUndefined();
        expect(x.resolveAttempts ?? 0, m.pda).toBe(0);
        expect(x.memoAttempts ?? 0, m.pda).toBe(0);
        expect(fake.lpPositionReads, m.pda).not.toContain(m.pda);
      }
      expect(loadStore().markets[due.pda].resolved).toBeNull();
      expect(fake.sends).toBe(sendsBefore);

      // And each write refuses on its own, should anything call it.
      expect(await pullKeeperLiquidity(halted, "halt-zone")).toBeNull();
      expect(halted.pull).toBeUndefined();
      expect(await resolveIfDue(due, now)).toBe("not-yet");
      expect(await recycleSeed(settled, io, { nowMs: Date.now() })).toBe("skip");
      expect(await sweepOne(settled, io, Date.now())).toBe("skip");
      expect(settled.recycle).toBeUndefined();
      expect(ioCalls).toEqual([]);
      expect(await publishTouchProof(halted, touchProof)).toBeNull();
      expect(halted.memoAttempts).toBeUndefined();
      const wick = await simulateWick(sandbox.pda, OPERATOR);
      expect(wick.ok).toBe(false);
      expect(!wick.ok && wick.status).toBe(409);
      expect(fake.sends).toBe(sendsBefore);
      const refusals = err.mock.calls.map((c) => String(c[0])).filter((t) => t.includes("refused:"));
      for (const what of ["liquidity pull", "resolution", "seed recycle", "sweep", "touch receipt", "simulated wick"]) {
        expect(refusals.some((t) => t.includes(`refused: ${what} on `)), what).toBe(true);
      }
    } finally {
      err.mockRestore();
    }
  });
});

/**
 * Dec 7, 2026: a sandbox pool nobody bought into gives its seed back early (keeper/unsold.ts).
 *
 * That morning a 1-hour sandbox pool was refused by its own buyer's model floor and then sat unsold for
 * its whole hour, holding 5,000 mUSDC against the SOL seed cap; the next request was refused at the cap.
 * Now the keeper withdraws its liquidity from a sandbox pool that is seven minutes old with nobody in it,
 * through the pull path every other pull uses, with the reason "unsold". What must hold:
 * - only a sandbox pool: never a live or a standing one;
 * - never a pool with a buy, by the indexed events or by the chain (the chain decides);
 * - never a pool a buyer may be in the middle of buying: seven minutes since it opened, since the newest
 *   sale the keeper admitted on it, and since this process started;
 * - a chain read that fails pulls nothing;
 * - a pulled pool counts 0 toward the seed caps and the lookup never hands it to the next buyer.
 *
 * The second half runs the keeper's own sale path and pull path; the chain and the price feed are fakes,
 * and nothing touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GUARDIAN } from "../src/config/guardian";
import type { ServerTick } from "../src/lib/adapters/price";
import { poolClosedText } from "../src/lib/engine/model-floor";
import { CREATE_PAD_SECS, DURATION_SECS, UNSOLD_SANDBOX_PULL_SECS } from "../src/lib/engine/strikes";
import { RISK } from "../src/lib/risk/config";
import { pulledSummary } from "../src/lib/safety/crisis-log";
import type { KeeperMarket, PoolPull, Sym } from "../src/lib/types";

const N = UNSOLD_SANDBOX_PULL_SECS;

const fake = vi.hoisted(() => ({
  sol: { mark: 61.1, oracle: 61.1 },
  /** Every transaction the keeper sent, by what it carried. */
  sends: [] as string[],
  /** Keeper LP shares per pool, and shares held by anyone else. */
  shares: new Map<string, number>(),
  otherLp: new Map<string, number>(),
  /** YES held outside the keeper's own account, per pool (raw). */
  yesOthers: new Map<string, bigint>(),
  /** How many times the chain was asked who is in a pool. */
  holderReads: 0,
  readFails: false,
  /** Runs while the chain is being read (something that happens meanwhile). */
  duringRead: null as null | ((pda: string) => void),
  mints: new Map<string, unknown>(),
}));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  type Key = InstanceType<typeof PK>;
  const mint = (kind: string, pda: Key): Key => {
    const k = `${kind}:${pda.toBase58()}`;
    if (!fake.mints.has(k)) fake.mints.set(k, KP.generate().publicKey);
    return fake.mints.get(k) as Key;
  };
  const bn = (n: number) => ({ isZero: () => n === 0, toString: () => String(n) });
  const client = {
    yesMint: (pda: Key) => mint("yes", pda),
    noMint: (pda: Key) => mint("no", pda),
    marketPda: () => KP.generate().publicKey,
    ix: {
      initializeMarket: async () => ({ tag: "init" }),
      depositLiquidity: async (a: { market: Key; amount: number }) => ({ tag: "deposit", pda: a.market.toBase58(), amount: a.amount }),
      withdrawLiquidity: async (a: { market: Key }) => ({ tag: "withdraw", pda: a.market.toBase58() }),
      redeemPair: async (a: { market: Key }) => ({ tag: "redeem", pda: a.market.toBase58() }),
    },
    sendIxs: async (ixs: { tag?: string; pda?: string; amount?: number }[]) => {
      for (const ix of ixs) {
        if (ix.tag === "deposit") fake.shares.set(ix.pda!, ix.amount!);
        if (ix.tag === "withdraw") fake.shares.set(ix.pda!, 0);
      }
      const kind = ixs.find((ix) => ix.tag === "withdraw" || ix.tag === "redeem")?.tag ?? ixs.find((ix) => ix.tag === "init")?.tag ?? "other";
      fake.sends.push(kind);
      return `sig-${kind}-${fake.sends.length}`;
    },
    fetchLpPosition: async (pda: Key) => ({ shares: bn(fake.shares.get(pda.toBase58()) ?? 0) }),
    fetchMarket: async (pda: Key) => {
      if (fake.readFails) throw new Error("429 Too Many Requests");
      return { totalLpShares: bn((fake.shares.get(pda.toBase58()) ?? 0) + (fake.otherLp.get(pda.toBase58()) ?? 0)) };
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
    keeperBalances: async () => ({ sol: 5, usdc: 100_000 }),
    fetchKeeperMarkets: async () => [],
    fetchMarketsBatch: async (pdas: string[]) => pdas.map(() => null),
    fetchKeeperLp: async (pdas: string[]) => pdas.map(() => ({ seen: false, shares: null })),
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

// The read of who holds YES has its own tests (tests/wick-guard.test.ts); here it answers from the fake.
vi.mock("../keeper/wick-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/wick-guard")>()),
  readYesHeldByOthers: async (pda: string) => {
    fake.holderReads += 1;
    if (fake.readFails) throw new Error("429 Too Many Requests");
    fake.duringRead?.(pda);
    return fake.yesOthers.get(pda) ?? 0n;
  },
}));

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const tickFor = (s: Sym): ServerTick =>
    s === "SOL" ? { symbol: s, mark: fake.sol.mark, oracle: fake.sol.oracle, ts: Date.now() } : { symbol: s, mark: s === "BTC" ? 90_000 : 3_000, oracle: s === "BTC" ? 90_000 : 3_000, ts: Date.now() };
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

vi.mock("../keeper/yield/epoch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/yield/epoch")>()),
  yieldStep: async () => undefined,
  houseCapacityUsdc: () => null,
}));

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-unsold-"));
const KEEPER_KP = Keypair.generate();
const KEEPER = KEEPER_KP.publicKey.toBase58();
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(KEEPER_KP.secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
delete process.env.HALT_PCT;
delete process.env.KEEPER_STANDING_POOLS;
delete process.env.RISK_MODES_V2;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket } = await import("../keeper/core");
const { CONFIRM_DEADLINE_MS } = await import("../keeper/confirm");
const { OPERATOR } = await import("../keeper/limits");
const { publicPull } = await import("../keeper/public");
const { alertIfLate, keeperLiquidityIn } = await import("../keeper/pull");
const { forgetSandboxSales, lastSandboxSaleAt, noteSandboxSale } = await import("../keeper/reuse");
const { loadStore } = await import("../keeper/store");
const { forgetUnsold, othersInPool, pullUnsoldSandbox, unsoldDue, UNSOLD_MIN_LEFT_SECS, UNSOLD_READ_RETRY_SECS } = await import("../keeper/unsold");

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

const T0 = 1_796_660_000;
type Pool = Parameters<typeof unsoldDue>[0];
const pool = (over: Partial<Pool> = {}): Pool => ({ pda: "P1", demo: true, createdAt: T0, endTs: T0 + 3625, touch: null, resolved: null, ...over });
const quiet = (over: Partial<Parameters<typeof unsoldDue>[1]> = {}) => ({ now: T0 + N, lastSaleAt: T0, upSince: T0 - 3600, events: [], keeper: KEEPER, ...over });
const ev = (wallet: string, kind: "buy" | "sell" | "lp-deposit" | "lp-withdraw", yes: number, market = "P1") => ({ market, wallet, kind, yes });

describe("the wait: seven minutes, longer than any way a buy can still be on its way", () => {
  it("is longer than one Activate can take, twice over: the quote's life, the pool's create transaction and the swap's blockhash", () => {
    const oneBuy = RISK.QUOTE_TTL_SECS + CONFIRM_DEADLINE_MS / 1000 + 90;
    expect(N).toBeGreaterThan(2 * oneBuy);
  });

  it("is longer than Guardian's retry of a position it could not cover, with a buy's time on top", () => {
    const retry = GUARDIAN.SKIP_RETRY_MS / 1000 + GUARDIAN.POLL_MS / 1000;
    expect(N).toBeGreaterThanOrEqual(retry + 90);
  });

  it("a 5-minute sandbox pool ends before it; the 15-minute, 1-hour and 24-hour ones are in reach", () => {
    expect(N).toBeGreaterThan(DURATION_SECS["5m"] + CREATE_PAD_SECS);
    expect(N + UNSOLD_MIN_LEFT_SECS).toBeLessThan(DURATION_SECS["15m"]);
  });
});

describe("which pools are due, by what the keeper knows without asking the chain", () => {
  it("a sandbox pool with nobody in it is due seven minutes after it opened, not a second before", () => {
    expect(unsoldDue(pool(), quiet({ now: T0 + N - 1 }))).toBe(false);
    expect(unsoldDue(pool(), quiet({ now: T0 + N }))).toBe(true);
    // No sale admitted at all (a pool adopted after a restart): its age alone counts.
    expect(unsoldDue(pool(), quiet({ lastSaleAt: null }))).toBe(true);
  });

  it("never a live pool, never a standing pool", () => {
    expect(unsoldDue(pool({ demo: false }), quiet({ now: T0 + 3000 }))).toBe(false);
    expect(unsoldDue(pool({ demo: false, standing: true }), quiet({ now: T0 + 3000 }))).toBe(false);
    expect(unsoldDue(pool({ standing: true }), quiet({ now: T0 + 3000 }))).toBe(false);
  });

  it("a sale admitted on the pool restarts the wait: a buyer may be between the keeper's answer and their swap", () => {
    const sale = T0 + 300;
    expect(unsoldDue(pool(), quiet({ now: T0 + N + 60, lastSaleAt: sale }))).toBe(false);
    expect(unsoldDue(pool(), quiet({ now: sale + N - 1, lastSaleAt: sale }))).toBe(false);
    expect(unsoldDue(pool(), quiet({ now: sale + N, lastSaleAt: sale }))).toBe(true);
  });

  it("a process that started less than seven minutes ago pulls nothing: it does not know who was mid-buy", () => {
    const now = T0 + 2000;
    expect(unsoldDue(pool(), quiet({ now, upSince: now - N + 1 }))).toBe(false);
    expect(unsoldDue(pool(), quiet({ now, upSince: now - N }))).toBe(true);
  });

  it("never a pool with a buy: someone's cover keeps it, cover bought and sold back does not, the keeper's own trades never count", () => {
    expect(unsoldDue(pool(), quiet({ events: [ev("A", "buy", 250)] }))).toBe(false);
    expect(unsoldDue(pool(), quiet({ events: [ev("A", "buy", 250.087212), ev("A", "sell", 250.087212)] }))).toBe(true);
    expect(unsoldDue(pool(), quiet({ events: [ev(KEEPER, "buy", 25), ev(KEEPER, "lp-deposit", 0)] }))).toBe(true);
    expect(unsoldDue(pool(), quiet({ events: [ev("A", "buy", 250, "P2")] }))).toBe(true);
  });

  it("another underwriter's deposit keeps the pool, withdrawn again or not", () => {
    expect(othersInPool([ev("L", "lp-deposit", 0)], "P1", KEEPER)).toBe(true);
    expect(unsoldDue(pool(), quiet({ events: [ev("L", "lp-deposit", 0)] }))).toBe(false);
    expect(unsoldDue(pool(), quiet({ events: [ev("L", "lp-deposit", 0), ev("L", "lp-withdraw", 0)] }))).toBe(false);
  });

  it("not a touched, resolved or already pulled pool, nor one in its last minute, nor one whose opening time is unknown", () => {
    const touch = { ts: T0 + 100 } as KeeperMarket["touch"];
    const pull = { state: "landed", reason: "halt-zone", attempts: 1 } as Pool["pull"];
    expect(unsoldDue(pool({ touch }), quiet())).toBe(false);
    expect(unsoldDue(pool({ resolved: { side: "no", sig: null, ts: T0 + 100 } }), quiet())).toBe(false);
    expect(unsoldDue(pool({ pull }), quiet())).toBe(false);
    const end = T0 + 925;
    expect(unsoldDue(pool({ endTs: end }), quiet({ now: end - UNSOLD_MIN_LEFT_SECS }))).toBe(false);
    expect(unsoldDue(pool({ endTs: end }), quiet({ now: end - UNSOLD_MIN_LEFT_SECS - 1 }))).toBe(true);
    expect(unsoldDue(pool({ createdAt: 0 }), quiet())).toBe(false);
    expect(unsoldDue(pool({ createdAt: Number.NaN }), quiet())).toBe(false);
  });
});

describe("what the site says of a pool pulled as unsold", () => {
  const unsold = { state: "landed", reason: "unsold", requestedAt: T0 + N, landedAt: T0 + N + 2, withdrawSig: "w", redeemSig: null, redeemedUsdc: 0 } as PoolPull;

  it("its own line: nobody bought, the keeper took its seed back, and a new request opens a fresh pool", () => {
    const text = poolClosedText({ symbol: "SOL", strike: 59.27, touch: null, pull: unsold });
    expect(text).toBe("Sandbox pool closed: nobody bought cover here in its first 7 minutes, so the keeper took its seed back. Ask for cover again and a fresh pool opens.");
    // Still landing: the same line, since nothing about it is held back (a touch's pull hides its reason).
    expect(poolClosedText({ symbol: "SOL", strike: 59.27, touch: null, pull: { ...unsold, state: "pending", landedAt: null } })).toBe(text);
  });

  it("/state shows the reason as it is, and /safety's summary of a ledger of pulled pools counts it by name", () => {
    expect(publicPull({ ...unsold, state: "pending" })).toMatchObject({ state: "pending", reason: "unsold", requestedAt: T0 + N });
    const line = pulledSummary([
      { pulled: true, owedUsd: 0, pullReason: "unsold", pulledAt: T0 },
      { pulled: true, owedUsd: 0, pullReason: "crisis", pulledAt: T0 },
    ]);
    expect(line).toContain("1 unsold in the sandbox");
    expect(line).toContain("1 by the crisis rule");
  });
});

describe("the keeper's own paths: a 1-hour sandbox pool nobody bought into", () => {
  const ASK = { symbol: "SOL" as const, side: "long" as const, duration: "1h" as const, demo: true, liqPrice: 60.0 };
  const markets = () => Object.values(loadStore().markets);
  /** A sale's request opens the pool, as Activate's does; the buy itself never comes. */
  const open = async () => {
    const r = await findOrCreateMarket(ASK, OPERATOR);
    if (!r.ok) throw new Error(`no pool: ${r.error}`);
    expect(r.created).toBe(true);
    return loadStore().markets[r.market.pda];
  };

  beforeEach(() => {
    const d = loadStore();
    for (const pda of Object.keys(d.markets)) delete d.markets[pda];
    d.events.length = 0;
    // Each test opens its pool as the first of the minute (the sandbox's own rate limit has its tests elsewhere).
    for (const key of Object.keys(d.rate)) delete d.rate[key];
    forgetSandboxSales();
    forgetUnsold(Math.floor(Date.now() / 1000) - 10_000);
    fake.sends.length = 0;
    fake.shares.clear();
    fake.otherLp.clear();
    fake.yesOthers.clear();
    fake.holderReads = 0;
    fake.readFails = false;
    fake.duringRead = null;
  });

  it("gives its seed back seven minutes after it opened: one withdraw, the reason on record, and the seed out of the caps' count", async () => {
    const m = await open();
    expect(m.seedUsdc).toBe(5000);
    expect(lastSandboxSaleAt(m.pda)).toBe(m.createdAt);
    expect(keeperLiquidityIn(m)).toBe(true);

    // A second before: nothing, and the chain is not even asked.
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N - 1)).toEqual([]);
    expect(fake.holderReads).toBe(0);
    expect(m.pull).toBeUndefined();

    expect(await pullUnsoldSandbox(markets(), m.createdAt + N)).toEqual([m.name]);
    expect(fake.holderReads).toBe(1);
    expect(m.pull).toMatchObject({ state: "landed", reason: "unsold" });
    expect(fake.sends.filter((k) => k === "withdraw")).toHaveLength(1);
    // What both seed-cap counts read (keeper/core.ts `deployedSeeds` and createPool's `open`): 0 from now.
    expect(keeperLiquidityIn(m)).toBe(false);
    // Once pulled it is never looked at again.
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N + 30)).toEqual([]);
    expect(fake.sends.filter((k) => k === "withdraw")).toHaveLength(1);
  });

  it("the lookup does not hand the pulled pool to the next buyer: it quotes a new pool, and the next sale opens one", async () => {
    const m = await open();
    // While it is open the lookup names it.
    const before = await findOrCreateMarket({ ...ASK, findOnly: true }, OPERATOR);
    expect(before).toMatchObject({ ok: true, market: { pda: m.pda } });

    await pullUnsoldSandbox(markets(), m.createdAt + N);
    expect(m.pull?.reason).toBe("unsold");
    const after = await findOrCreateMarket({ ...ASK, findOnly: true }, OPERATOR);
    expect(after).toMatchObject({ ok: false, code: "not-found" });
    expect((after as { seedBps?: number }).seedBps).toBeGreaterThan(0);
    const next = await findOrCreateMarket(ASK, OPERATOR);
    expect(next).toMatchObject({ ok: true, created: true });
    expect((next as { market: { pda: string } }).market.pda).not.toBe(m.pda);
  });

  it("not handed out from the moment the pull is recorded, before its withdraw has landed", async () => {
    const m = await open();
    m.pull = { state: "pending", reason: "unsold", requestedAt: m.createdAt + N, landedAt: null, withdrawSig: null, redeemSig: null, redeemedUsdc: null, attempts: 0 };
    expect(await findOrCreateMarket({ ...ASK, findOnly: true }, OPERATOR)).toMatchObject({ ok: false, code: "not-found" });
    // A slow withdraw on an unsold pool is retried, never an alert: no stale price is open to anyone.
    expect(alertIfLate(m, m.createdAt + N + 600)).toBe(false);
  });

  it("a second sale admitted on the pool restarts the wait", async () => {
    const m = await open();
    noteSandboxSale(m.pda, m.createdAt + 300);
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N + 60)).toEqual([]);
    expect(fake.holderReads).toBe(0);
    expect(await pullUnsoldSandbox(markets(), m.createdAt + 300 + N)).toEqual([m.name]);
  });

  it("a buy on chain the indexer has not read yet: never pulled, and the chain is not asked about that pool again", async () => {
    const m = await open();
    fake.yesOthers.set(m.pda, 250_000_000n);
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N)).toEqual([]);
    expect(m.pull).toBeUndefined();
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N + 300)).toEqual([]);
    expect(fake.holderReads).toBe(1);
    expect(fake.sends).not.toContain("withdraw");
  });

  it("a buy the indexer has read: left alone without asking the chain", async () => {
    const m = await open();
    loadStore().events.push({ market: m.pda, wallet: "BuyerWallet", kind: "buy", yes: 250 } as never);
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N)).toEqual([]);
    expect(fake.holderReads).toBe(0);
    expect(m.pull).toBeUndefined();
  });

  it("another underwriter's shares on chain keep the pool as it is", async () => {
    const m = await open();
    fake.otherLp.set(m.pda, 50);
    expect(await pullUnsoldSandbox(markets(), m.createdAt + N)).toEqual([]);
    expect(m.pull).toBeUndefined();
    expect(fake.sends).not.toContain("withdraw");
  });

  it("a chain read that fails pulls nothing, and is tried again a minute later", async () => {
    const m = await open();
    fake.readFails = true;
    const at = m.createdAt + N;
    expect(await pullUnsoldSandbox(markets(), at)).toEqual([]);
    expect(m.pull).toBeUndefined();
    fake.readFails = false;
    expect(await pullUnsoldSandbox(markets(), at + UNSOLD_READ_RETRY_SECS - 1)).toEqual([]);
    expect(fake.holderReads).toBe(1);
    expect(await pullUnsoldSandbox(markets(), at + UNSOLD_READ_RETRY_SECS)).toEqual([m.name]);
  });

  it("a sale admitted while the chain is being read stops the pull", async () => {
    const m = await open();
    const at = m.createdAt + N;
    fake.duringRead = (pda) => noteSandboxSale(pda, at);
    expect(await pullUnsoldSandbox(markets(), at)).toEqual([]);
    expect(m.pull).toBeUndefined();
    expect(fake.sends).not.toContain("withdraw");
  });

  it("after a restart nothing is pulled until the process has been up seven minutes", async () => {
    const m = await open();
    const at = m.createdAt + N + 5;
    forgetSandboxSales();
    forgetUnsold(at - 10);
    expect(await pullUnsoldSandbox(markets(), at)).toEqual([]);
    expect(fake.holderReads).toBe(0);
    forgetUnsold(at - N);
    expect(await pullUnsoldSandbox(markets(), at)).toEqual([m.name]);
  });

  it("one pool per pass, the oldest first", async () => {
    const a = await open();
    const b = await findOrCreateMarket({ ...ASK, side: "short", liqPrice: 62.2 }, OPERATOR);
    if (!b.ok) throw new Error(b.error);
    const second = loadStore().markets[b.market.pda];
    a.createdAt -= 10;
    const at = second.createdAt + N;
    expect(await pullUnsoldSandbox(markets(), at)).toEqual([a.name]);
    expect(second.pull).toBeUndefined();
    expect(await pullUnsoldSandbox(markets(), at)).toEqual([second.name]);
  });

  it("the tick runs it on the pools this process may write, after the touch, halt and kill pulls", () => {
    const core = fs.readFileSync(path.join(__dirname, "..", "keeper", "core.ts"), "utf8");
    expect(core).toMatch(/await pullUnsoldSandbox\(markets, now\)/);
    expect(core.indexOf("await killTick(markets, now)")).toBeLessThan(core.indexOf("await pullUnsoldSandbox(markets, now)"));
    // The sale's admission carries its time, so the wait starts at the newest one.
    expect(core).toMatch(/noteSandboxSale\(pda, now\)/);
  });
});

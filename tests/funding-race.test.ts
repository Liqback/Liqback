/**
 * SECURITY_REVIEW H1: fee grants (POST /gas, sponsorGas) and test funds (POST /faucet, sendTestFunds) looked at
 * their limits, awaited an RPC read, and only then reserved. A burst of parallel requests all passed on the same
 * stale look: one wallet got several grants, and many wallets from one network went past the per-wallet,
 * per-network, hourly and daily caps, draining the keeper's SOL and the test-funds wallet. Each request also put a
 * fresh copy of the log on the store, so a hand-back or a signature written to an older copy was lost.
 *
 * These drive the real keeper functions with parallel requests against a fake chain (every read and every send
 * takes a few milliseconds, so requests interleave as they do in production). Nothing here touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rateRefused = (a: { ok: boolean; error?: string }) => !a.ok && /^Too many (fee|test-fund) requests from here/.test(a.error ?? "");

const fake = vi.hoisted(() => ({
  sends: [] as string[],
  /** Every chain read (balances, accounts), to show a refused request cost none. */
  reads: 0,
  failNext: 0,
  fundOwner: "",
  fundAta: "",
  keeperOwner: "",
}));

const tick = () => new Promise((r) => setTimeout(r, 2));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("@solana/web3.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@solana/web3.js")>();
  return {
    ...real,
    sendAndConfirmTransaction: async (_c: unknown, tx: { instructions: { keys: { pubkey: { toBase58(): string } }[] }[] }) => {
      await tick();
      if (fake.failNext > 0) {
        fake.failNext -= 1;
        throw new Error("blockhash not found");
      }
      // The receiving wallet: the last account of the last instruction (SystemProgram.transfer's `to`,
      // or the token transfer's owner for a claim that sends no SOL).
      const last = tx.instructions[tx.instructions.length - 1];
      fake.sends.push(last.keys[1]?.pubkey.toBase58() ?? "?");
      return `sig-${fake.sends.length}`;
    },
  };
});

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const connection = {
    getBalance: async (pk: { toBase58(): string }) => {
      fake.reads += 1;
      await tick();
      const k = pk.toBase58();
      return k === fake.fundOwner ? 10 * 1e9 : k === fake.keeperOwner ? 5 * 1e9 : 0;
    },
    getAccountInfo: async (pk: { toBase58(): string }) => {
      fake.reads += 1;
      await tick();
      return pk.toBase58() === fake.fundAta ? { data: Buffer.alloc(165) } : null;
    },
    getTokenAccountBalance: async () => {
      fake.reads += 1;
      await tick();
      return { value: { amount: "10000000000", uiAmount: 10_000 } };
    },
  };
  const c = { client: {}, connection };
  return {
    MEMO_PROGRAM_ID: new PK("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    MARKET_ACCOUNT_SIZE: 443,
    chain: () => c,
    rotateRpc: () => undefined,
    keeperPubkey: () => keeperEnv().keypair?.publicKey ?? null,
    withRpc: async <T,>(fn: (x: typeof c) => Promise<T>) => fn(c),
    keeperBalances: async () => {
      fake.reads += 1;
      await tick();
      return { sol: 5, usdc: 40_000 };
    },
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

vi.mock("../keeper/indexer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/indexer")>();
  return { ...real, indexMarket: async () => undefined };
});

const keeper = Keypair.generate();
const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "liqback-funding-race-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(keeper.secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
delete process.env.GAS_DAILY_BUDGET_SOL;
delete process.env.PROFILE;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { sponsorGas, sendTestFunds } = await import("../keeper/core");
const { loadStore } = await import("../keeper/store");
const { keeperEnv } = await import("../keeper/env");
const { testFundsWallet } = await import("../keeper/test-funds-wallet");
const { GAS_DAILY_BUDGET_SOL, GAS_GRANT_SOL } = await import("../keeper/gas");
const { TEST_FUNDS_PER_IP_DAY } = await import("../src/lib/test-funds");
const { FUNDING_LIMITS, OPERATOR, netKeyOf, hashIp, fundingLimits, firstBreach, recordEvent, identifyCaller } = await import("../keeper/limits");
const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
const { PublicKey } = await import("@solana/web3.js");

const fund = testFundsWallet(keeper.secretKey).publicKey;
fake.fundOwner = fund.toBase58();
fake.keeperOwner = keeper.publicKey.toBase58();
fake.fundAta = getAssociatedTokenAddressSync(new PublicKey(keeperEnv().usdcMint), fund).toBase58();

const wallets = (n: number) => Array.from({ length: n }, () => Keypair.generate().publicKey.toBase58());
/** One visitor's network, not the operator. */
const visitor = { ipKey: "ip-attacker", operator: false, netKey: "net-attacker" };
const GAS_PER_DAY = Math.floor(GAS_DAILY_BUDGET_SOL / GAS_GRANT_SOL + 1e-9);

/**
 * The H1 tests below isolate the per-wallet, per-network-per-day and budget caps under a race, so they lift
 * the per-minute request limits (SECURITY_REVIEW M3) out of the way; those are tested on their own further down.
 */
const realFundingLimits = { ...FUNDING_LIMITS };
const liftFundingLimits = () => Object.assign(FUNDING_LIMITS, { perNetPerMinute: 1e6, perNetPerHour: 1e6, globalPerMinute: 1e6, globalPerHour: 1e6 });

beforeEach(() => {
  Object.assign(FUNDING_LIMITS, realFundingLimits);
  fake.sends = [];
  fake.reads = 0;
  fake.failNext = 0;
  const s = loadStore();
  s.rate = {};
  s.gas = {};
  s.gasLifetime = {};
  s.testFunds = { claims: [], nets: {} };
});

describe("fee grants under a parallel burst (sponsorGas)", () => {
  beforeEach(liftFundingLimits);

  it("burners are on in this profile (else every test below would pass vacuously)", () => {
    expect(keeperEnv().burnersEnabled).toBe(true);
    expect(GAS_PER_DAY).toBeGreaterThan(1);
  });

  it("one wallet asking many times at once gets one grant", async () => {
    const [w] = wallets(1);
    const answers = await Promise.all(Array.from({ length: 8 }, () => sponsorGas(w, visitor)));
    expect(answers.filter((a) => a.ok && a.sent)).toHaveLength(1);
    expect(fake.sends).toEqual([w]);
    expect(loadStore().gasLifetime?.[w]).toBe(1);
  });

  it("many wallets at once never go past the daily SOL budget", async () => {
    const many = wallets(GAS_PER_DAY + 15);
    const answers = await Promise.all(many.map((w) => sponsorGas(w, visitor)));
    const sent = answers.filter((a) => a.ok && a.sent).length;
    expect(sent).toBe(GAS_PER_DAY);
    expect(fake.sends).toHaveLength(GAS_PER_DAY);
    expect(Object.values(loadStore().gas ?? {}).flat()).toHaveLength(GAS_PER_DAY);
    expect(answers.filter((a) => !a.ok && a.status === 429)).toHaveLength(many.length - GAS_PER_DAY);
  });

  it("a grant that fails hands its slot back without losing a grant reserved meanwhile", async () => {
    const [a, b] = wallets(2);
    fake.failNext = 1;
    const [ra, rb] = await Promise.all([sponsorGas(a, visitor), sponsorGas(b, visitor)]);
    // Exactly one of the two sends failed; whichever it was, only the one that landed stays counted.
    const landed = [ra, rb].filter((r) => r.ok && r.sent);
    expect(landed).toHaveLength(1);
    const gas = loadStore().gas ?? {};
    expect(Object.keys(gas)).toEqual(fake.sends);
    expect(Object.values(gas).flat()).toHaveLength(1);
    // The wallet whose send failed may try again at once.
    const failed = fake.sends[0] === a ? b : a;
    const again = await sponsorGas(failed, visitor);
    expect(again.ok && again.sent).toBe(true);
  });
});

describe("test funds under a parallel burst (sendTestFunds)", () => {
  beforeEach(liftFundingLimits);

  it("one wallet asking many times at once gets one claim", async () => {
    const [w] = wallets(1);
    const answers = await Promise.all(Array.from({ length: 8 }, () => sendTestFunds(w, visitor)));
    expect(answers.filter((a) => a.ok && a.sent)).toHaveLength(1);
    expect(fake.sends).toHaveLength(1);
  });

  it("many wallets from one network at once never go past its per-network limit", async () => {
    const many = wallets(TEST_FUNDS_PER_IP_DAY + 10);
    const answers = await Promise.all(many.map((w) => sendTestFunds(w, visitor)));
    expect(answers.filter((a) => a.ok && a.sent)).toHaveLength(TEST_FUNDS_PER_IP_DAY);
    expect(fake.sends).toHaveLength(TEST_FUNDS_PER_IP_DAY);
    const log = loadStore().testFunds!;
    expect(log.claims).toHaveLength(TEST_FUNDS_PER_IP_DAY);
    // Every claim that landed keeps its signature in the store, even though later requests rebuilt the log.
    expect(log.claims.every((c) => typeof c.sig === "string" && c.sig.startsWith("sig-"))).toBe(true);
  });

  it("a claim that fails is handed back in the store's current log", async () => {
    const [a, b] = wallets(2);
    fake.failNext = 1;
    const answers = await Promise.all([sendTestFunds(a, visitor), sendTestFunds(b, visitor)]);
    expect(answers.filter((r) => r.ok && r.sent)).toHaveLength(1);
    const log = loadStore().testFunds!;
    expect(log.claims).toHaveLength(1);
    expect(log.claims[0].sig).toMatch(/^sig-/);
    expect(Object.values(log.nets).flat()).toHaveLength(1);
  });
});

describe("the per-network and global request limits (SECURITY_REVIEW M3)", () => {
  const net = (n: number) => ({ ipKey: `ip-${n}`, operator: false, netKey: `net-${n}` });

  it("a seventh fee request in a minute from one network is refused before any chain read", async () => {
    const ws = wallets(FUNDING_LIMITS.perNetPerMinute + 1);
    for (const w of ws.slice(0, -1)) expect((await sponsorGas(w, visitor)).ok).toBe(true);
    const readsBefore = fake.reads;
    const refused = await sponsorGas(ws[ws.length - 1], visitor);
    expect(refused).toMatchObject({ ok: false, status: 429 });
    expect(refused.ok ? "" : refused.error).toMatch(/Too many fee requests from here/);
    expect(fake.reads).toBe(readsBefore);
    // Another network is not held up, and nor is the operator.
    expect((await sponsorGas(ws[ws.length - 1], net(2))).ok).toBe(true);
    expect((await sponsorGas(wallets(1)[0], OPERATOR)).ok).toBe(true);
  });

  it("a parallel burst from one network gets the per-minute number through, no more", async () => {
    const answers = await Promise.all(wallets(20).map((w) => sponsorGas(w, visitor)));
    expect(answers.filter(rateRefused)).toHaveLength(20 - FUNDING_LIMITS.perNetPerMinute);
  });

  it("a seventh test-funds request in a minute from one network is refused before any chain read", async () => {
    const ws = wallets(FUNDING_LIMITS.perNetPerMinute + 1);
    for (const w of ws.slice(0, -1)) expect((await sendTestFunds(w, visitor)).ok).toBe(true);
    const readsBefore = fake.reads;
    const refused = await sendTestFunds(ws[ws.length - 1], visitor);
    expect(refused).toMatchObject({ ok: false, status: 429 });
    expect(refused.ok ? "" : refused.error).toMatch(/Too many test-fund requests from here/);
    expect(fake.reads).toBe(readsBefore);
  });

  it("fee and test-funds requests count separately", async () => {
    for (const w of wallets(FUNDING_LIMITS.perNetPerMinute)) await sponsorGas(w, visitor);
    expect((await sendTestFunds(wallets(1)[0], visitor)).ok).toBe(true);
  });

  it("the global bucket holds many networks to its per-minute number", async () => {
    const answers = await Promise.all(wallets(FUNDING_LIMITS.globalPerMinute + 5).map((w, i) => sponsorGas(w, net(100 + i))));
    // (Past the global bucket, the daily SOL budget refuses some of the rest too; only the bucket's refusals count here.)
    expect(answers.filter(rateRefused)).toHaveLength(5);
  });

  it("two addresses in one IPv6 /64 share a limit", async () => {
    const a = { ipKey: hashIp("2001:db8:1:2::a"), operator: false, netKey: netKeyOf("2001:db8:1:2::a") };
    const b = { ipKey: hashIp("2001:db8:1:2:ffff::b"), operator: false, netKey: netKeyOf("2001:db8:1:2:ffff::b") };
    for (const w of wallets(FUNDING_LIMITS.perNetPerMinute)) await sponsorGas(w, a);
    expect(await sponsorGas(wallets(1)[0], b)).toMatchObject({ ok: false, status: 429 });
  });
});

describe("fundingLimits on its own", () => {
  const T = 1_796_320_000;
  const caller = { ipKey: "ip-x", operator: false, netKey: "net-x" };
  const take = (log: Record<string, number[]>, route: "gas" | "faucet", c: typeof caller, now: number) => {
    const limits = fundingLimits(route, c);
    const breach = firstBreach(log, limits, now);
    if (!breach) recordEvent(log, limits, now);
    return breach;
  };

  it("holds one network to 6 a minute and 20 an hour", () => {
    expect(FUNDING_LIMITS).toMatchObject({ perNetPerMinute: 6, perNetPerHour: 20 });
    const log: Record<string, number[]> = {};
    for (let i = 0; i < 6; i++) expect(take(log, "gas", caller, T)).toBeNull();
    expect(take(log, "gas", caller, T)).toMatchObject({ limit: { key: "gas:net:net-x:m" }, retryAfter: 60 });
    // Spread over the hour: 20 go through, the 21st waits for the first to age out.
    for (let m = 1; m < 4; m++) for (let i = 0; i < (m < 3 ? 6 : 2); i++) expect(take(log, "gas", caller, T + m * 60)).toBeNull();
    expect(take(log, "gas", caller, T + 10 * 60)).toMatchObject({ limit: { key: "gas:net:net-x:h" }, retryAfter: 50 * 60 });
  });

  it("holds every network together to 30 a minute and 300 an hour", () => {
    expect(FUNDING_LIMITS).toMatchObject({ globalPerMinute: 30, globalPerHour: 300 });
    const log: Record<string, number[]> = {};
    for (let i = 0; i < 30; i++) expect(take(log, "faucet", { ipKey: `i${i}`, operator: false, netKey: `n${i}` }, T)).toBeNull();
    expect(take(log, "faucet", { ipKey: "i99", operator: false, netKey: "n99" }, T)).toMatchObject({ limit: { key: "faucet:all:m" } });
  });

  it("exempts the operator, and keeps gas and faucet apart", () => {
    expect(fundingLimits("gas", OPERATOR)).toEqual([]);
    expect(fundingLimits("gas", caller).map((l) => l.key)).toEqual(["gas:net:net-x:m", "gas:net:net-x:h", "gas:all:m", "gas:all:h"]);
    expect(fundingLimits("faucet", caller).every((l) => l.key.startsWith("faucet:"))).toBe(true);
  });

  it("keys IPv6 by its /64 and leaves IPv4 keys as they were", () => {
    const who = (ip: string) => identifyCaller({ proxySecret: "", presentedSecret: null, forwardedIp: null, directIp: ip });
    expect(who("2001:db8:1:2::a").netKey).toBe(who("2001:db8:1:2:ffff:ffff:ffff:b").netKey);
    expect(who("2001:db8:1:2::a").netKey).not.toBe(who("2001:db8:1:3::a").netKey);
    expect(who("203.0.113.7").netKey).toBe(hashIp("203.0.113.7"));
    expect(fundingLimits("gas", { ipKey: "only-ip", operator: false })[0].key).toBe("gas:net:only-ip:m");
  });
});

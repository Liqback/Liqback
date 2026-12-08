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

const fake = vi.hoisted(() => ({
  sends: [] as string[],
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
      await tick();
      const k = pk.toBase58();
      return k === fake.fundOwner ? 10 * 1e9 : k === fake.keeperOwner ? 5 * 1e9 : 0;
    },
    getAccountInfo: async (pk: { toBase58(): string }) => {
      await tick();
      return pk.toBase58() === fake.fundAta ? { data: Buffer.alloc(165) } : null;
    },
    getTokenAccountBalance: async () => {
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

beforeEach(() => {
  fake.sends = [];
  fake.failNext = 0;
  const s = loadStore();
  s.gas = {};
  s.gasLifetime = {};
  s.testFunds = { claims: [], nets: {} };
});

describe("fee grants under a parallel burst (sponsorGas)", () => {
  it("burners are on in this profile (else every test below would pass vacuously)", () => {
    expect(keeperEnv().burnersEnabled).toBe(true);
    expect(GAS_PER_DAY).toBeGreaterThan(1);
  });

  it("one wallet asking many times at once gets one grant", async () => {
    const [w] = wallets(1);
    const answers = await Promise.all(Array.from({ length: 8 }, () => sponsorGas(w)));
    expect(answers.filter((a) => a.ok && a.sent)).toHaveLength(1);
    expect(fake.sends).toEqual([w]);
    expect(loadStore().gasLifetime?.[w]).toBe(1);
  });

  it("many wallets at once never go past the daily SOL budget", async () => {
    const many = wallets(GAS_PER_DAY + 15);
    const answers = await Promise.all(many.map((w) => sponsorGas(w)));
    const sent = answers.filter((a) => a.ok && a.sent).length;
    expect(sent).toBe(GAS_PER_DAY);
    expect(fake.sends).toHaveLength(GAS_PER_DAY);
    expect(Object.values(loadStore().gas ?? {}).flat()).toHaveLength(GAS_PER_DAY);
    expect(answers.filter((a) => !a.ok && a.status === 429)).toHaveLength(many.length - GAS_PER_DAY);
  });

  it("a grant that fails hands its slot back without losing a grant reserved meanwhile", async () => {
    const [a, b] = wallets(2);
    fake.failNext = 1;
    const [ra, rb] = await Promise.all([sponsorGas(a), sponsorGas(b)]);
    // Exactly one of the two sends failed; whichever it was, only the one that landed stays counted.
    const landed = [ra, rb].filter((r) => r.ok && r.sent);
    expect(landed).toHaveLength(1);
    const gas = loadStore().gas ?? {};
    expect(Object.keys(gas)).toEqual(fake.sends);
    expect(Object.values(gas).flat()).toHaveLength(1);
    // The wallet whose send failed may try again at once.
    const failed = fake.sends[0] === a ? b : a;
    const again = await sponsorGas(failed);
    expect(again.ok && again.sent).toBe(true);
  });
});

describe("test funds under a parallel burst (sendTestFunds)", () => {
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

/**
 * Dec 7, 2026, 05:47 CST: the live keeper sent 8 transactions in 25 seconds, all of which landed, and
 * then completed no pass for more than 12 minutes. The public devnet RPC allows 10 getSignatureStatuses
 * calls per window and counts the calls it refuses; the keeper's own confirmation polls, each retried by
 * web3.js (4 retries) and again by `withRpc`, kept that window full by themselves.
 *
 * Here the real pull (`pullKeeperLiquidity`, prepared send and all) and the real web3.js `Connection`
 * run against a fake RPC at the `fetch` level that rate-limits the same way (tests/support/fake-rpc.ts).
 * Time is fake. Nothing touches the network.
 *
 * What must hold while the RPC refuses status reads:
 * - the keeper's status reads stay under the RPC's limit, counting the refused ones;
 * - a pull returns within a bounded time, so the pass moves on;
 * - a withdraw that landed is recognised once the window clears, with its signature.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_RPC_URL, fakeRpc, type FakeRpc } from "./support/fake-rpc";

const h = vi.hoisted(() => ({
  rpc: null as unknown as FakeRpc,
  /** The keeper's chain connection: a real web3.js Connection on the fake RPC, without a websocket. */
  connection: null as unknown,
  /** Keeper LP shares per pool; a withdraw that reaches the RPC takes them all. */
  shares: new Map<string, number>(),
  lpReads: 0,
}));

const AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const YES = Keypair.generate().publicKey;
const NO = Keypair.generate().publicKey;
const tag = (kind: string, pda: PublicKey) =>
  new TransactionInstruction({ programId: AMM, keys: [{ pubkey: pda, isSigner: false, isWritable: true }], data: Buffer.from(kind) });

const fakeClient = {
  yesMint: () => YES,
  noMint: () => NO,
  fetchLpPosition: async (pda: PublicKey) => {
    h.lpReads += 1;
    const n = h.shares.get(pda.toBase58()) ?? 0;
    return { shares: { isZero: () => n === 0, toString: () => String(n) } };
  },
  ix: {
    withdrawLiquidity: async ({ market }: { market: PublicKey }) => tag("withdraw", market),
    redeemPair: async ({ market }: { market: PublicKey }) => tag("redeem", market),
  },
  sendIxs: async () => {
    throw new Error("no second send is expected: the first withdraw landed");
  },
};

// The SDK's ESM build cannot load under vitest (see tests/pull-halt.test.ts): the chain module is
// replaced whole. `withRpc` is keeper/chain.ts's own rule: on a rate-limit error, wait 400 ms and try once more.
vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, CU: { HEAVY: 400_000 }, mapAnchorError: () => null }));
vi.mock("../keeper/chain", async () => {
  const { ComputeBudgetProgram } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const { FAKE_RPC_URL: rpcUrl } = await import("./support/fake-rpc");
  const c = {
    client: fakeClient,
    get connection() {
      return h.connection;
    },
    rpcUrl,
    rpcIndex: 0,
  };
  const isRateLimit = (e: unknown) => /429|Too Many Requests|rate limit|fetch failed|ECONNRESET|ETIMEDOUT|timed out/i.test(e instanceof Error ? e.message : String(e));
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  return {
    chain: () => c,
    rotateRpc: () => undefined,
    keeperPubkey: () => keeperEnv().keypair?.publicKey ?? null,
    withRpc: async <T,>(fn: (x: typeof c) => Promise<T>): Promise<T> => {
      try {
        return await fn(c);
      } catch (e) {
        if (!isRateLimit(e)) throw e;
        await sleep(400);
        return fn(c);
      }
    },
    cuIx: (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units }),
    sleep,
  };
});

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-confirm-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { preparePulls, pullKeeperLiquidity, pullPrepared } = await import("../keeper/pull");
const { upsertMarket } = await import("../keeper/store");
const { resetConfirmForTests } = await import("../keeper/confirm");

/** The public devnet RPC's limit for getSignatureStatuses, as its headers gave it on Dec 7. */
const RPC_LIMIT = 10;
/** A pull's confirmation gives up after 30 s (keeper/pull.ts); one pass may not be held much longer than that. */
const PASS_BOUND_MS = 35_000;

let poolN = 0;
function openPool() {
  const pda = Keypair.generate().publicKey.toBase58();
  const now = Math.floor(Date.now() / 1000);
  h.shares.set(pda, 5_000_000_000);
  poolN += 1;
  return upsertMarket({
    pda,
    marketId: 7000 + poolN,
    name: `ABG:SOL:DN:10000:5m:${poolN}`,
    symbol: "SOL",
    dir: "DN",
    strike: 100,
    endTs: now + 3_600,
    demo: false,
    createdAt: now - 10,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    seedUsdc: 5000,
    openDistPct: 5,
  });
}

/** The keeper's connection as chain.ts builds it (web3.js's own 429 retries on), on the fake RPC. A withdraw that reaches the RPC burns the keeper's shares. */
function keeperConnection(rpc: FakeRpc) {
  const real = new Connection(FAKE_RPC_URL, { commitment: "confirmed", fetch: rpc.fetch });
  return {
    getLatestBlockhash: real.getLatestBlockhash.bind(real),
    getSignatureStatuses: real.getSignatureStatuses.bind(real),
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    sendRawTransaction: async (raw: Buffer | Uint8Array, o?: Parameters<Connection["sendRawTransaction"]>[1]) => {
      const sig = await real.sendRawTransaction(raw, o);
      for (const pda of h.shares.keys()) if (Buffer.from(raw).includes(new PublicKey(pda).toBuffer())) h.shares.set(pda, 0);
      return sig;
    },
  };
}

beforeEach(() => {
  // The keeper's status reader paces itself on performance.now(): fake it with the timers.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  resetConfirmForTests(); // the fake clock starts again with each test
  h.rpc = fakeRpc({ limit: RPC_LIMIT });
  h.connection = keeperConnection(h.rpc);
  h.lpReads = 0;
  // Any connection the keeper builds for itself reaches the same fake RPC.
  vi.stubGlobal("fetch", h.rpc.fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

/** Two pools pulled at once, each with its prepared withdraw (one signed send, no reads before it). */
async function twoPreparedPulls() {
  const a = openPool();
  const b = openPool();
  await preparePulls([a, b]);
  expect(pullPrepared(a.pda) && pullPrepared(b.pda)).toBe(true);
  let returned = false;
  const pulls = Promise.all([pullKeeperLiquidity(a, "crisis"), pullKeeperLiquidity(b, "crisis")]).then(() => {
    returned = true;
  });
  return { a, b, pulls, returned: () => returned };
}

describe("a pull's confirmation while the RPC rate-limits getSignatureStatuses (Dec 7, 05:47 CST)", () => {
  it("two pulls at once: the status reads stay under the RPC's limit, and both withdraws are recognised with their signatures once the window clears", async () => {
    // The window is already full when the withdraws go out, and stays refused for 8 s whatever the keeper does.
    h.rpc.state.refuseUntilMs = Date.now() + 8_000;
    const { a, b, returned } = await twoPreparedPulls();
    await vi.advanceTimersByTimeAsync(PASS_BOUND_MS);

    expect(h.rpc.calls.filter((c) => c.method === "sendTransaction")).toHaveLength(2);
    // Counting refused calls, as the RPC does: never at the limit, so the window clears by itself.
    expect(h.rpc.maxStatusCallsPerWindow()).toBeLessThan(RPC_LIMIT);
    // One refused read told the keeper to wait; it did not ask again inside the retry-after time.
    expect(h.rpc.refusedStatusCalls()).toBeLessThanOrEqual(2);
    expect(returned()).toBe(true);
    for (const m of [a, b]) {
      expect(m.pull?.state).toBe("landed");
      expect(m.pull?.withdrawSig).toMatch(/^sig\d+$/);
      expect(m.pull?.attempts).toBe(1);
    }
    // Recognised by the status read, not by reading the keeper's shares again.
    expect(h.lpReads).toBe(2);
  });

  it("the two confirmations share their status reads: one call asks about both signatures", async () => {
    const { returned } = await twoPreparedPulls();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(returned()).toBe(true);
    const reads = h.rpc.statusCalls();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((c) => c.sigs === 2)).toBe(true);
    expect(h.rpc.refusedStatusCalls()).toBe(0);
  });

  it("an RPC that refuses every status read for five minutes holds a pull for its deadline and no longer; the pass moves on and the landed withdraw is found by the share read", async () => {
    h.rpc.state.refuseUntilMs = Date.now() + 300_000;
    const { a, b, returned } = await twoPreparedPulls();
    await vi.advanceTimersByTimeAsync(PASS_BOUND_MS);

    expect(returned()).toBe(true);
    // While refused the keeper asks once per retry-after (10 s), not in a retry ladder.
    expect(h.rpc.maxStatusCallsPerWindow()).toBeLessThanOrEqual(2);
    expect(h.rpc.statusCalls().length).toBeLessThanOrEqual(4);
    for (const m of [a, b]) {
      // The second attempt read the keeper's shares, found them gone and recorded the pull as landed.
      expect(m.pull?.state).toBe("landed");
      expect(m.pull?.attempts).toBe(2);
    }
    expect(h.rpc.calls.filter((c) => c.method === "sendTransaction")).toHaveLength(2);
    // No pull is left running behind the pass: no status read after it returned.
    const after = h.rpc.statusCalls().length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.rpc.statusCalls().length).toBe(after);
  });
});

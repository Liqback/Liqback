/**
 * U8 (REAL_MONEY_TEST_PLAN §1.1): on a touch the keeper's liquidity is withdrawn, with a priority
 * fee, before the touch receipt goes out; a pull that does not land holds the receipt back, is
 * retried every tick, and is logged as an ALERT once it is more than 10 s late.
 * U9 (§1.2): a pool whose spot comes inside its halt zone is pulled and closed to new cover; a
 * tight pool (the 5m Fast 0.25% bucket) is not halted at open. Crisis: a 1.5% move in 5 minutes
 * (REGIME_BACKTEST §5 item 3) pulls every pool on the asset and pauses new ones. After a pull, recycleSeed has nothing left
 * to claim but winnings.
 *
 * The real `tick()` runs against a fake chain client that records every transaction it is asked
 * to send. Prices come from a fixed tick. Nothing here touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import type { Sym } from "../src/lib/types";

/** Everything the fake chain sees and answers, shared with the mocked modules below. */
const fake = vi.hoisted(() => ({
  /** Every send, in order: what kind of transaction, whether it carried a priority fee, and how it was sent. */
  sends: [] as { kind: string; pda: string | null; priority: boolean; via: "raw" | "ixs"; amount?: string }[],
  /** Token balances per account address (raw amount, "missing" or "error"); others answer `balance`. */
  balances: new Map<string, string>(),
  /** Token supply per mint address (raw). */
  supply: new Map<string, string>(),
  /** What getSignatureStatuses answers per raw-sent signature: null while it has not landed. */
  statuses: new Map<string, { err: unknown; confirmationStatus: string } | null>(),
  /** Raw withdraws land with this error: a custom program code, or an instruction error by name; null = none. */
  withdrawErr: null as number | string | null,
  /** LP-position reads, per pool. */
  lpReads: new Map<string, number>(),
  /** The pool's pull as the store file on disk had it when a raw withdraw was sent. */
  diskAtSend: new Map<string, unknown>(),
  /** Keeper LP shares per pool. */
  shares: new Map<string, number>(),
  /** The next withdraw sends throw (an RPC that drops the transaction). */
  withdrawFails: false,
  /** The next withdraw sends throw after the withdraw landed (confirmation lost). */
  withdrawLandsButThrows: false,
  /** SOL mark, and oracle unless `solOracle` is set. */
  solPx: 101.2,
  solOracle: null as number | null,
  /** The keeper's token balance answer: raw amount, "missing" (no account) or "error" (RPC down). */
  balance: "2500000" as string,
  sigN: 0,
  /** Phoenix's own clock on its last snapshot (ms). */
  phoenixMs: Date.now(),
}));

const AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const YES = Keypair.generate().publicKey;
const NO = Keypair.generate().publicKey;
const VAULT = Keypair.generate().publicKey;

const tag = (kind: string, pda: PublicKey) =>
  new TransactionInstruction({ programId: AMM, keys: [{ pubkey: pda, isSigner: false, isWritable: true }], data: Buffer.from(kind) });

function classify(ixs: TransactionInstruction[]): { kind: string; pda: string | null; priority: boolean; amount?: string } {
  const priority = ixs.some((ix) => ix.programId.equals(ComputeBudgetProgram.programId) && ix.data[0] === 3);
  // SPL Token Burn (instruction 8): account, mint, owner; u64 amount after the tag.
  const burn = ixs.find((ix) => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 8);
  if (burn) return { kind: "burn", pda: null, priority, amount: burn.data.readBigUInt64LE(1).toString() };
  if (ixs.some((ix) => ix.programId.equals(MEMO))) {
    // The reference instruction carries the market as its last key.
    const ref = ixs.find((ix) => !ix.programId.equals(MEMO) && !ix.programId.equals(ComputeBudgetProgram.programId));
    return { kind: "memo", pda: ref?.keys[ref.keys.length - 1]?.pubkey.toBase58() ?? null, priority };
  }
  const own = ixs.find((ix) => ix.programId.equals(AMM));
  return { kind: own ? own.data.toString() : "other", pda: own?.keys[0]?.pubkey.toBase58() ?? null, priority };
}

const fakeClient = {
  yesMint: () => YES,
  noMint: () => NO,
  marketVault: () => VAULT,
  /** The SDK's one-call sends recycleSeed uses. */
  send: {
    claimWinnings: async (pda: PublicKey) => {
      fake.sends.push({ kind: "claimWinnings", pda: pda.toBase58(), priority: false, via: "ixs" });
      return `sig-claimWinnings-${++fake.sigN}`;
    },
    claimLpResiduals: async (pda: PublicKey) => {
      fake.sends.push({ kind: "claimLpResiduals", pda: pda.toBase58(), priority: false, via: "ixs" });
      return `sig-claimLpResiduals-${++fake.sigN}`;
    },
  },
  fetchLpPosition: async (pda: PublicKey) => {
    const key = pda.toBase58();
    fake.lpReads.set(key, (fake.lpReads.get(key) ?? 0) + 1);
    const n = fake.shares.get(key) ?? 0;
    return { shares: { isZero: () => n === 0, toString: () => String(n) } };
  },
  ix: {
    withdrawLiquidity: async ({ market }: { market: PublicKey }) => tag("withdraw", market),
    redeemPair: async ({ market }: { market: PublicKey }) => tag("redeem", market),
    // The claims block E's recycle (keeper/recycle-chain.ts) builds and sends itself.
    claimWinnings: async ({ market }: { market: PublicKey }) => tag("claimWinnings", market),
    claimLpResiduals: async ({ market }: { market: PublicKey }) => tag("claimLpResiduals", market),
  },
  /** The SDK's send: preflight, then a confirmed signature or a throw. */
  sendIxs: async (ixs: TransactionInstruction[]) => {
    const c = { ...classify(ixs), via: "ixs" as const };
    if (c.kind === "withdraw") {
      if (fake.withdrawFails) {
        fake.sends.push({ ...c, kind: "withdraw-dropped" });
        throw new Error("block height exceeded");
      }
      fake.shares.set(c.pda!, 0);
      if (fake.withdrawLandsButThrows) {
        fake.sends.push({ ...c, kind: "withdraw-unconfirmed" });
        throw new Error("confirmation timed out");
      }
    }
    // Token effects block E's recycle verifies on chain (I10): a burn takes from the burned account; a
    // claim of winnings burns the keeper's YES and NO (the token accounts its transaction creates).
    if (c.kind === "burn") {
      const ix = ixs.find((i) => i.programId.equals(TOKEN_PROGRAM_ID))!;
      const acct = ix.keys[0].pubkey.toBase58();
      fake.balances.set(acct, String(BigInt(fake.balances.get(acct) ?? fake.balance) - BigInt(c.amount!)));
    }
    if (c.kind === "claimWinnings") {
      for (const ix of ixs) {
        if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) && (ix.keys[3].pubkey.equals(YES) || ix.keys[3].pubkey.equals(NO))) {
          fake.balances.set(ix.keys[1].pubkey.toBase58(), "0");
        }
      }
    }
    fake.sends.push(c);
    fake.sigN += 1;
    return `sig-${c.kind}-${fake.sigN}`;
  },
};
const BLOCKHASH = Keypair.generate().publicKey.toBase58();
const fakeConnection = {
  getTokenAccountBalance: async (account: PublicKey) => {
    const b = fake.balances.get(account.toBase58()) ?? fake.balance;
    if (b === "missing") throw new Error("failed to get token account balance: Invalid param: could not find account");
    if (b === "error") throw new Error("503 Service Unavailable");
    return { value: { amount: b } };
  },
  getTokenSupply: async (mint: PublicKey) => ({ value: { amount: fake.supply.get(mint.toBase58()) ?? "0" } }),
  /** Block E's recycle simulates each claim before it sends it. */
  simulateTransaction: async () => ({ value: { err: null, logs: [] } }),
  getSignaturesForAddress: async () => [],
  getParsedTransaction: async () => null,
  getLatestBlockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 1_000 }),
  /** A raw send (preflight off): the signature comes back at once; getSignatureStatuses says whether it landed. */
  sendRawTransaction: async (raw: Buffer | Uint8Array) => {
    const c = { ...classify(Transaction.from(raw).instructions), via: "raw" as const };
    if (c.kind === "withdraw" && c.pda) {
      const disk = JSON.parse(fs.readFileSync(process.env.KEEPER_STORE_PATH!, "utf8")) as { markets: Record<string, { pull?: unknown }> };
      fake.diskAtSend.set(c.pda, disk.markets[c.pda]?.pull ?? null);
    }
    fake.sigN += 1;
    let status: { err: unknown; confirmationStatus: string } | null = { err: null, confirmationStatus: "confirmed" };
    if (c.kind === "withdraw") {
      if (fake.withdrawFails) {
        fake.sends.push({ ...c, kind: "withdraw-dropped" });
        status = null; // dropped: never lands
      } else if (fake.withdrawErr != null) {
        fake.sends.push({ ...c, kind: "withdraw-refused" });
        const detail = typeof fake.withdrawErr === "number" ? { Custom: fake.withdrawErr } : fake.withdrawErr;
        status = { err: { InstructionError: [4, detail] }, confirmationStatus: "confirmed" };
      } else {
        fake.shares.set(c.pda!, 0);
        if (fake.withdrawLandsButThrows) {
          fake.sends.push({ ...c, kind: "withdraw-unconfirmed" });
          status = null; // landed, but the RPC never shows it
        } else fake.sends.push(c);
      }
    } else fake.sends.push(c);
    const sig = `sig-${c.kind}-${fake.sigN}`;
    fake.statuses.set(sig, status);
    return sig;
  },
  getSignatureStatuses: async (sigs: string[]) => ({ value: sigs.map((s) => fake.statuses.get(s) ?? null) }),
};

// The SDK's ESM build cannot load under vitest (it takes a named BN export from a CommonJS
// module), so the chain module is replaced whole: same exports, fake client. mapAnchorError keeps
// the SDK's rule (custom program error code → name) for the codes the keeper acts on.
vi.mock("@pm-amm/sdk", () => {
  const table = new Map([
    [6000, "MarketAlreadyResolved"],
    [6002, "MarketExpired"],
    [6004, "InsufficientLiquidity"],
    [6011, "NoResidualsToClaim"],
  ]);
  return {
    PmAmmClient: class {},
    CU: { HEAVY: 400_000 },
    mapAnchorError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      const hex = msg.match(/custom program error: 0x([0-9a-fA-F]+)/);
      const code = hex ? parseInt(hex[1], 16) : null;
      const name = code != null ? table.get(code) : [...table.values()].find((n) => msg.includes(n));
      return name ? { code: code ?? 0, name, msg: name } : null;
    },
  };
});

vi.mock("../keeper/chain", async () => {
  const { ComputeBudgetProgram: CB, PublicKey: PK, SystemProgram, TransactionInstruction: TI } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const MEMO_PROGRAM_ID = new PK("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
  const c = { client: fakeClient, connection: fakeConnection };
  return {
    MEMO_PROGRAM_ID,
    MARKET_ACCOUNT_SIZE: 443,
    chain: () => c,
    rotateRpc: () => undefined,
    keeperPubkey: () => keeperEnv().keypair?.publicKey ?? null,
    withRpc: async <T,>(fn: (x: typeof c) => Promise<T>) => fn(c),
    keeperBalances: async () => ({ sol: 5, usdc: 40_000 }),
    fetchKeeperMarkets: async () => [],
    fetchMarketsBatch: async (pdas: string[]) => pdas.map(() => null),
    memoIx: (text: string, signer: PublicKey) =>
      new TI({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(text, "utf8") }),
    referenceIx: (signer: PublicKey, account: PublicKey) => {
      const ix = SystemProgram.transfer({ fromPubkey: signer, toPubkey: signer, lamports: 0 });
      ix.keys.push({ pubkey: account, isSigner: false, isWritable: false });
      return ix;
    },
    cuIx: (units: number) => CB.setComputeUnitLimit({ units }),
    sleep: async () => undefined,
  };
});

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const px: Record<Sym, () => number> = { SOL: () => fake.solPx, BTC: () => 90_000, ETH: () => 3_000 };
  const oracle = (s: Sym) => (s === "SOL" ? (fake.solOracle ?? fake.solPx) : px[s]());
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: px[s](), oracle: oracle(s), ts: Date.now(), sourceMs: fake.phoenixMs });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  // One Phoenix snapshot per keeper tick, two seconds after the last (the keeper polls every 2 s):
  // the tick's first read takes a new one, and the touch watcher reads the same one (the one-second cache).
  const next = async (syms: Sym[]) => {
    fake.phoenixMs += 2_000;
    return many(syms);
  };
  return { ...real, getTicksTogether: next, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../keeper/indexer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/indexer")>();
  return { ...real, indexMarket: async () => undefined };
});

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-u8-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
// FINAL_SWEEP J3, as fly.toml sets it on devnet: sandbox pools keep selling through a circuit breaker.
process.env.DEMO_IN_CRISIS = "true";
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { tick } = await import("../keeper/core");
const { loadStore, upsertMarket } = await import("../keeper/store");
const { toPublic } = await import("../keeper/public");
const { crisisBlock, guardOpenPools, keeperLiquidityIn, pullPrepared, recycleSteps, riskView, PULL_ALERT_SECS } = await import("../keeper/pull");
const { RISK_MODES } = await import("../src/lib/risk/config");
const { unpulledTouchedPools } = await import("../keeper/health");
const { recycleSeed } = await import("../keeper/resolver");
const { claimableWinnings, unbackedWinnings } = await import("../keeper/claim-guard");
const { keeperPubkey } = await import("../keeper/chain");
const { poolClosedText } = await import("../src/lib/engine/model-floor");

const nowSecs = () => Math.floor(Date.now() / 1000);

/** A fresh open SOL DN pool (strike 100 unless given) with keeper shares in it. */
function openPool(i: number, over: { strike?: number; openDistPct?: number; demo?: boolean; symbol?: Sym } = {}) {
  const pda = Keypair.generate().publicKey.toBase58();
  fake.shares.set(pda, 5_000_000_000);
  return upsertMarket({
    pda,
    marketId: 9000 + i,
    name: `ABG:${over.symbol ?? "SOL"}:DN:10000:5m:${i}${over.demo ? ":D" : ""}`,
    symbol: over.symbol ?? "SOL",
    dir: "DN",
    strike: over.strike ?? 100,
    endTs: nowSecs() + 300,
    demo: over.demo ?? false,
    createdAt: nowSecs() - 10,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    seedUsdc: 5000,
    openDistPct: over.openDistPct ?? 5,
  });
}

const kinds = (pda: string) => fake.sends.filter((s) => s.pda === pda).map((s) => s.kind);

beforeAll(() => {
  const d = loadStore();
  d.lastDiscoverMs = Date.now() + 3_600_000;
});

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

/**
 * The mark wicks through the strike while the oracle stays 1.2% above it, outside the halt zone (which
 * needs both feeds inside). The file's prices stay within a 1.3% range (101.2 to 99.9), under the
 * 1.5%-in-5-minutes CRISIS line (REGIME_BACKTEST §5 item 3), until the crisis test below.
 */
function markWick() {
  fake.solOracle = 101.2;
  fake.solPx = 99.9;
}

describe("U8: pull on touch", () => {
  afterEach(() => {
    fake.solOracle = null;
  });

  it("withdraws the keeper's liquidity, with a priority fee, before the touch receipt", async () => {
    fake.solPx = 101.2; // 1.2% above the strike: outside its 1% halt zone
    const m = openPool(1);
    await tick();
    expect(m.touch).toBeNull();
    expect(kinds(m.pda)).toEqual([]);

    // The tick before the touch prepared the withdraw: one LP read, none after.
    expect(pullPrepared(m.pda)).toBe(true);
    const reads = fake.lpReads.get(m.pda);
    expect(reads).toBe(1);

    markWick();
    // The first sample through the strike is not a touch yet, and the halt zone stays quiet.
    expect((await tick()).touched).toEqual([]);
    expect(m.touch).toBeNull();
    expect(kinds(m.pda)).toEqual([]);
    // Two seconds on, the mark is still through: touched.
    const r = await tick();
    expect(r.touched).toContain(m.name);
    expect(m.touch).toMatchObject({ price: 99.9, oracle: 101.2, rule: "mark" });
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem", "memo"]);
    const withdraw = fake.sends.find((s) => s.pda === m.pda && s.kind === "withdraw")!;
    expect(withdraw.priority).toBe(true);
    // Sent raw from the prepared transaction: no read between the touch and the send.
    expect(withdraw.via).toBe("raw");
    expect(fake.lpReads.get(m.pda)).toBe(reads);
    // The pending pull and its attempt were on disk before the send (a keeper that dies after the
    // withdraw lands restarts knowing it tried, and records the pull as landed).
    expect(fake.diskAtSend.get(m.pda)).toMatchObject({ state: "pending", reason: "touch", attempts: 1 });
    expect(m.pull).toMatchObject({ state: "landed", reason: "touch", withdrawSig: expect.stringMatching(/^sig-withdraw-/) });
    expect(m.pull!.redeemedUsdc).toBe(2.5);
    expect(m.touch?.memoSig).toMatch(/^sig-memo-/);
    expect(fake.shares.get(m.pda)).toBe(0);

    // Settled: later ticks send nothing more for this pool.
    await tick();
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem", "memo"]);
    // And `/state` now says why it closed.
    expect(toPublic(m).touch).not.toBeNull();
    expect(toPublic(m).pull).toMatchObject({ state: "landed", reason: "touch" });
  });

  it("when both feeds go through the strike, the halt zone pulls on the first sample and the receipt follows the touch", async () => {
    fake.solPx = 101.2;
    const m = openPool(9);
    await tick();
    fake.solPx = 99.9; // mark and oracle through the strike
    expect((await tick()).touched).toEqual([]);
    expect(m.touch).toBeNull();
    expect(m.pull).toMatchObject({ state: "landed", reason: "halt-zone" });
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem"]);
    const r = await tick();
    expect(r.touched).toContain(m.name);
    expect(m.touch).toMatchObject({ price: 99.9, rule: "mark" });
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem", "memo"]);
    expect(m.pull?.reason).toBe("halt-zone");
  });

  it("holds the receipt while the pull has not landed, retries it every tick, and alerts after 10 s", async () => {
    fake.solPx = 101.2; // 1.2% above the strike: outside its 1% halt zone
    const m = openPool(2);
    await tick();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      fake.withdrawFails = true;
      markWick();
      await tick(); // the first sample through the strike
      expect(m.touch).toBeNull();
      await tick(); // still through two seconds on: touched
      expect(m.touch).not.toBeNull();
      expect(m.pull?.state).toBe("pending");
      expect(kinds(m.pda)).not.toContain("memo");
      expect(kinds(m.pda)[0]).toBe("withdraw-dropped");
      // `/state` does not announce the touch, nor why the pool is closing, until the pull is out.
      const pub = toPublic(m);
      expect(pub.touch).toBeNull();
      expect(pub.pull).toMatchObject({ state: "pending", reason: null, requestedAt: null });
      expect(unpulledTouchedPools([m], nowSecs())).toBe(0); // /api/health pages only after 10 s
      expect(errors.mock.calls.some((c) => String(c[0]).includes("ALERT"))).toBe(false);

      // Still failing, now more than 10 s after the touch: one ALERT line, and still no receipt.
      m.touch!.ts = nowSecs() - (PULL_ALERT_SECS + 5);
      expect(unpulledTouchedPools([m], nowSecs())).toBe(1);
      const before = kinds(m.pda).length;
      await tick();
      expect(kinds(m.pda).length).toBeGreaterThan(before);
      expect(kinds(m.pda)).not.toContain("memo");
      const alerts = errors.mock.calls.filter((c) => String(c[0]).includes(`ALERT pull not landed on ${m.name}`));
      expect(alerts).toHaveLength(1);
      await tick();
      expect(errors.mock.calls.filter((c) => String(c[0]).includes(`ALERT pull not landed on ${m.name}`))).toHaveLength(1);

      // The RPC recovers: the withdraw lands, and only then does the receipt go out.
      fake.withdrawFails = false;
      await tick();
      const k = kinds(m.pda).filter((x) => x !== "withdraw-dropped");
      expect(k).toEqual(["withdraw", "redeem", "memo"]);
      expect(m.pull?.state).toBe("landed");
      expect(m.touch?.memoSig).toMatch(/^sig-memo-/);
      expect(toPublic(m).touch).not.toBeNull();
      expect(unpulledTouchedPools([m], nowSecs())).toBe(0);
    } finally {
      fake.withdrawFails = false;
      errors.mockRestore();
    }
  });

  it("does not send a second withdraw when the first landed but its confirmation was lost", async () => {
    fake.solPx = 101.2; // 1.2% above the strike: outside its 1% halt zone
    const m = openPool(3);
    await tick();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      fake.withdrawLandsButThrows = true;
      markWick();
      await tick(); // the first sample through the strike
      await tick(); // still through: touched, and the withdraw lands but its confirmation is lost
      fake.withdrawLandsButThrows = false;
      await tick();
      expect(kinds(m.pda).filter((k) => k.startsWith("withdraw"))).toEqual(["withdraw-unconfirmed"]);
      expect(m.pull?.state).toBe("landed");
      expect(kinds(m.pda)).toContain("memo");
      expect(kinds(m.pda).indexOf("memo")).toBeGreaterThan(kinds(m.pda).indexOf("withdraw-unconfirmed"));
    } finally {
      fake.withdrawLandsButThrows = false;
      errors.mockRestore();
    }
  });

  it("reads a program error off a raw-sent withdraw (MarketExpired: the window closed, recycleSeed takes over)", async () => {
    fake.solPx = 101.2;
    const m = openPool(13);
    await tick();
    expect(pullPrepared(m.pda)).toBe(true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      fake.withdrawErr = 6002;
      fake.solPx = 99.9;
      await tick();
      expect(kinds(m.pda)[0]).toBe("withdraw-refused");
      expect(m.pull).toMatchObject({ state: "expired", lastError: "MarketExpired" });
      // A settled pull is not retried.
      fake.withdrawErr = null;
      await tick();
      expect(kinds(m.pda).filter((k) => k.startsWith("withdraw"))).toEqual(["withdraw-refused"]);
    } finally {
      fake.withdrawErr = null;
      errors.mockRestore();
    }
  });

  it("retries a prepared withdraw that failed on chain the slow way at once, in the same tick (D3 run 2: out of compute)", async () => {
    fake.solPx = 101.2;
    const m = openPool(14);
    await tick();
    expect(pullPrepared(m.pda)).toBe(true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      fake.withdrawErr = "ProgramFailedToComplete";
      markWick();
      await tick(); // the first sample through the strike
      await tick(); // still through: touched
      expect(kinds(m.pda)).toEqual(["withdraw-refused", "withdraw", "redeem", "memo"]);
      const sent = fake.sends.filter((s) => s.pda === m.pda && s.kind.startsWith("withdraw")).map((s) => s.via);
      expect(sent).toEqual(["raw", "ixs"]);
      expect(m.pull).toMatchObject({ state: "landed", attempts: 2, withdrawSig: expect.stringMatching(/^sig-withdraw-/) });
      expect(m.touch?.memoSig).toMatch(/^sig-memo-/);
    } finally {
      fake.withdrawErr = null;
      errors.mockRestore();
    }
  });
});

describe("U9: halt zone", () => {
  it("pulls a pool once spot is 0.9% from its DN strike, publishes nothing, and closes it to new cover", async () => {
    fake.solPx = 101.2;
    const m = openPool(4);
    await tick();
    expect(m.pull).toBeUndefined();

    fake.solPx = 100.9; // 0.9% above the strike, inside the 1% halt zone
    await tick();
    expect(m.touch).toBeNull();
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem"]);
    expect(fake.sends.find((s) => s.pda === m.pda && s.kind === "withdraw")!.priority).toBe(true);
    expect(m.pull).toMatchObject({ state: "landed", reason: "halt-zone", distPct: 0.9, haltPct: 1 });
    expect(keeperLiquidityIn(m)).toBe(false);
    const pub = toPublic(m);
    expect(pub.pull).toMatchObject({ state: "landed", reason: "halt-zone", haltPct: 1 });
    expect(poolClosedText(pub)).toContain("came within 1.00% of the $100.00 trigger");

    // Spot moving away again does not reopen it, and nothing more is sent.
    fake.solPx = 101.2;
    await tick();
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem"]);
  });

  it("does not halt the demo 5m Fast 0.25% pool at open; halts it at half its opening distance", async () => {
    fake.solPx = 100.25; // the Fast bucket (demo-grade only, REGIME_BACKTEST §5 item 2): strike 0.25% under spot
    const m = openPool(5, { openDistPct: 0.25, demo: true });
    await tick();
    expect(m.pull).toBeUndefined();
    fake.solPx = 100.15; // 0.15% away: outside its 0.125% halt distance
    await tick();
    expect(m.pull).toBeUndefined();
    fake.solPx = 100.1; // 0.10% away: inside
    await tick();
    expect(m.pull).toMatchObject({ state: "landed", reason: "halt-zone", haltPct: 0.13 });
    expect(kinds(m.pda)).toEqual(["withdraw", "redeem"]);
  });
});

describe("crisis", () => {
  it("a 1.5% move within 5 minutes (REGIME_BACKTEST §5 item 3; was 2.5%) pulls every pool on the asset and pauses new ones there", async () => {
    // The test makes its own SOL history instead of relying on what earlier tests left in the
    // keeper's price log: the log starts empty and three ticks record 101.5, 100.1 and 97.4. The
    // clock stands still during each tick and moves one second between them, so each sample has its
    // own known time (none is dropped as no newer than the last) and the newest is inside the window
    // its tick judges. The times are in the past, so the log stays older than the real clock after.
    (globalThis as { __airbagPriceLog?: Partial<Record<Sym, unknown[]>> }).__airbagPriceLog!.SOL = [];
    const t0 = Date.now() - 3_000;
    vi.useFakeTimers({ now: t0, toFake: ["Date"] });
    try {
      fake.solPx = 101.5;
      const far = openPool(6, { strike: 90, openDistPct: 10 });
      // A sandbox pool on the same asset (FINAL_SWEEP J3): the sandbox runs during the circuit breaker.
      const sandbox = openPool(17, { strike: 90, openDistPct: 10, demo: true });
      await tick();
      vi.setSystemTime(t0 + 1_000);
      fake.solPx = 100.1; // 1.4% from 101.5: under the 1.5% line
      await tick();
      expect(far.pull).toBeUndefined();
      expect(crisisBlock("SOL")).toBeNull();

      vi.setSystemTime(t0 + 2_000);
      fake.solPx = 97.4; // 101.5 two seconds ago: a 4.2% range within 5 minutes
      await tick();
      expect(far.touch).toBeNull();
      expect(far.pull).toMatchObject({ state: "landed", reason: "crisis", windowMins: 5 });
      expect(far.pull!.movePct).toBeCloseTo(4.21, 1);
      expect(kinds(far.pda)).toEqual(["withdraw", "redeem"]);
      expect(sandbox.pull).toBeUndefined();
      expect(kinds(sandbox.pda)).toEqual([]);
      expect(poolClosedText(toPublic(far))).toMatch(/^Pool closed to new cover: SOL moved 4\.2% within 5 minutes/);
      // 20 calm minutes: the 5-minute hysteresis plus the 15-minute cooldown (§5 item 3; was 15).
      expect(crisisBlock("SOL")).toMatch(/^Cover on SOL is paused: a price feed moved 4\.2% within 5 minutes\. New pools open after 20 calm minutes \(about 20 min from now\)\.$/);
      expect(riskView().SOL?.crisis).toMatchObject({ feed: "mark" });
      expect(crisisBlock("BTC")).toBeNull();
      expect(riskView().BTC?.crisis).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("RISK_MODES_V2 HARD while the sandbox runs during a circuit breaker (FINAL_SWEEP J3)", () => {
  it("a HARD move pulls the live pool and leaves the sandbox pool alone", async () => {
    const g = globalThis as { __airbagPriceLog?: Partial<Record<Sym, unknown[]>> };
    const store = loadStore();
    const now = nowSecs();
    const hit = { trigger: "move5", feed: "mark", movePct: 2.6, windowMins: 5 } as const;
    const savedLog = g.__airbagPriceLog?.BTC;
    process.env.RISK_MODES_V2 = "true";
    g.__airbagPriceLog!.BTC = [];
    (store.modes ??= {}).BTC = {
      hardAt: now,
      hard: hit,
      hardSince: now,
      hardClearSecs: RISK_MODES.HARD_CLEAR_MIN * 60,
      surgeAt: now,
      surge: hit,
      surgeSince: now,
      guard: false,
      dayRangePct: 3,
      mode: "HARD",
      since: now,
      sigmaRatio: 1,
    };
    const live = openPool(18, { symbol: "BTC", strike: 40_000, openDistPct: 10 });
    const sandbox = openPool(19, { symbol: "BTC", strike: 40_000, openDistPct: 10, demo: true });
    try {
      await guardOpenPools([live, sandbox], { BTC: { symbol: "BTC", mark: 44_000, oracle: 44_000, ts: Date.now() } }, now);
      expect(live.pull).toMatchObject({ reason: "crisis", movePct: 2.6, windowMins: 5 });
      expect(sandbox.pull ?? null).toBeNull();
      expect(kinds(sandbox.pda)).toEqual([]);
    } finally {
      delete process.env.RISK_MODES_V2;
      delete store.modes!.BTC;
      g.__airbagPriceLog!.BTC = savedLog ?? [];
    }
  });
});

describe("volatility CRISIS (REGIME_BACKTEST §5 item 3)", () => {
  it("pulls the keeper's liquidity from the asset's open live pools, and leaves its demo pools alone", async () => {
    // The keeper's volatility mark is on disk (store `volMarks`), like the crisis mark.
    const d = loadStore();
    const live = openPool(15, { symbol: "ETH", strike: 2_700, openDistPct: 10 });
    const demo = openPool(16, { symbol: "ETH", strike: 2_700, openDistPct: 10, demo: true });
    try {
      await tick();
      expect(live.pull).toBeUndefined();
      // 15-minute realized σ over 2.0× base: the regime is CRISIS (a flat ETH price keeps it there
      // for the 20 calm minutes it takes to clear).
      (d.volMarks ??= {}).ETH = { level: "CRISIS", since: nowSecs(), calmSince: null };
      await tick();
      expect(live.pull).toMatchObject({ state: "landed", reason: "crisis" });
      expect(kinds(live.pda)).toEqual(["withdraw", "redeem"]);
      expect(demo.pull).toBeUndefined();
      expect(kinds(demo.pda)).toEqual([]);
      expect(riskView().ETH?.regime).toBe("CRISIS");
      expect(poolClosedText(toPublic(live))).toMatch(/^Pool closed to new cover: ETH volatility/);
    } finally {
      // The mark and its open crisis-log record: an open record alone would be read as the mark again.
      delete d.volMarks?.ETH;
      d.crisisHistory = d.crisisHistory?.filter((r) => !(r.symbol === "ETH" && r.kind === "volatility"));
    }
  });
});

describe("recycleSeed after a pull", () => {
  const resolvedPulled = (side: "yes" | "no") => {
    const m = openPool(7);
    m.pull = { state: "landed", reason: "touch", requestedAt: nowSecs() - 300, landedAt: nowSecs() - 299, withdrawSig: "w", redeemSig: "r", redeemedUsdc: 4000, attempts: 1 };
    m.resolved = { side, sig: null, ts: nowSecs() };
    return m;
  };

  it("claims only winnings the keeper still holds, and treats none left as done", async () => {
    const m = resolvedPulled("yes");
    try {
      fake.balance = "1500000";
      expect(await recycleSteps(m)).toEqual(["claimWinnings"]);
      fake.balance = "0";
      expect(await recycleSteps(m)).toEqual([]);
      fake.balance = "missing";
      expect(await recycleSteps(m)).toEqual([]);
      // A balance that cannot be read is not 0: the recycle is tried again later.
      fake.balance = "error";
      await expect(recycleSteps(m)).rejects.toThrow(/503/);
    } finally {
      fake.balance = "2500000";
    }
  });

  it("a pool the keeper never pulled still claims residuals and winnings", async () => {
    const m = openPool(8);
    m.resolved = { side: "no", sig: null, ts: nowSecs() };
    expect(await recycleSteps(m)).toEqual(["claimLpResiduals", "claimWinnings"]);
    m.pull = { state: "expired", reason: "touch", requestedAt: nowSecs(), landedAt: null, withdrawSig: null, redeemSig: null, redeemedUsdc: null, attempts: 3 };
    expect(await recycleSteps(m)).toEqual(["claimLpResiduals", "claimWinnings"]);
  });
});

/**
 * Pool 2kH6QH… (ABG:SOL:DN:55.4000:1796509040:D) on devnet, 5 Dec 16:13 CST, touched and pulled:
 * vault 500.285176 mUSDC, YES supply 500.285295 (the buyer 500.285174 and 121 µ elsewhere), NO
 * supply 500.285174. Whoever holds the 121 µYES can be paid only 2 µ of it once the buyer is paid.
 * The keeper must never be the one that takes it from the buyer.
 */
describe("claim guard: the keeper never claims winnings ahead of a buyer", () => {
  const VAULT_RAW = 500_285_176n;
  const YES_SUPPLY = 500_285_295n;
  const BUYER_YES = 500_285_174n;
  const NO_SUPPLY = 500_285_174n;

  it("with the measured numbers: of 121 µYES the keeper may claim 2 µ; the buyer stays covered", () => {
    const side = { vaultRaw: VAULT_RAW, supplyRaw: YES_SUPPLY, keeperRaw: 121n };
    expect(unbackedWinnings(side)).toBe(119n);
    expect(claimableWinnings(side)).toBe(2n);
    // After the keeper burns 119 µ and claims 2 µ, the vault still pays the buyer in full.
    expect(VAULT_RAW - claimableWinnings(side)).toBe(BUYER_YES);
    expect(VAULT_RAW - claimableWinnings(side) >= YES_SUPPLY - 121n).toBe(true);
    // What the chain showed for the keeper after its pull: no YES (its redeem took every pair).
    expect(unbackedWinnings({ ...side, keeperRaw: 0n })).toBe(0n);
    // The NO side of the same pool is backed (2 µ to spare): a keeper holding NO there burns nothing.
    expect(unbackedWinnings({ vaultRaw: VAULT_RAW, supplyRaw: NO_SUPPLY, keeperRaw: NO_SUPPLY })).toBe(0n);
    // A shortfall larger than what the keeper holds: it gives up all of it and claims nothing.
    expect(claimableWinnings({ vaultRaw: 100n, supplyRaw: 500n, keeperRaw: 50n })).toBe(0n);
  });

  const resolvedYes = (i: number) => {
    const m = openPool(i);
    m.pull = { state: "landed", reason: "touch", requestedAt: nowSecs() - 400, landedAt: nowSecs() - 399, withdrawSig: "w", redeemSig: "r", redeemedUsdc: 4518.365839, attempts: 1 };
    // The landed withdraw burnt every keeper share, as the chain shows it to block E's recycle (I10).
    fake.shares.set(m.pda, 0);
    m.resolved = { side: "yes", sig: null, ts: nowSecs() };
    return m;
  };
  const keeperYesAta = () => getAssociatedTokenAddressSync(YES, keeperPubkey()!).toBase58();

  it("recycleSeed burns the 119 µ the vault cannot back, then claims: the buyer can still be paid in full", async () => {
    const m = resolvedYes(21);
    fake.balances.set(keeperYesAta(), "121");
    fake.balances.set(VAULT.toBase58(), String(VAULT_RAW));
    fake.supply.set(YES.toBase58(), String(YES_SUPPLY));
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const before = fake.sends.length;
      await recycleSeed(m);
      const sent = fake.sends.slice(before);
      expect(sent.map((s) => s.kind)).toEqual(["burn", "claimWinnings"]);
      expect(sent[0].amount).toBe("119");
      expect(m.residualsClaimed).toBe(true);
    } finally {
      logs.mockRestore();
      fake.balances.clear();
      fake.supply.clear();
    }
  });

  it("burns nothing when the vault covers every holder, and claims", async () => {
    const m = resolvedYes(22);
    fake.balances.set(keeperYesAta(), "121");
    fake.balances.set(VAULT.toBase58(), String(YES_SUPPLY));
    fake.supply.set(YES.toBase58(), String(YES_SUPPLY));
    try {
      const before = fake.sends.length;
      await recycleSeed(m);
      expect(fake.sends.slice(before).map((s) => s.kind)).toEqual(["claimWinnings"]);
    } finally {
      fake.balances.clear();
      fake.supply.clear();
    }
  });

  it("claims nothing when the vault cannot be read, and tries again later", async () => {
    const m = resolvedYes(23);
    fake.balances.set(keeperYesAta(), "121");
    fake.balances.set(VAULT.toBase58(), "error");
    fake.supply.set(YES.toBase58(), String(YES_SUPPLY));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const before = fake.sends.length;
      await recycleSeed(m);
      expect(fake.sends.slice(before)).toEqual([]);
      expect(m.residualsClaimed).toBeFalsy();
      expect(errors.mock.calls.some((c) => String(c[0]).includes("the vault could not be checked"))).toBe(true);
    } finally {
      errors.mockRestore();
      fake.balances.clear();
      fake.supply.clear();
    }
  });
});

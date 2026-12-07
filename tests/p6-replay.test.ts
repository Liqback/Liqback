/**
 * P6 (REAL_MONEY_TEST_PLAN.md §4): kill the keeper at random points of a tick, restart it, replay.
 * No double resolve, no lost touch, and invariants I9 and I10 hold.
 *
 * The real `tick()` (keeper/core.ts) runs against a simulated chain and a simulated Phoenix:
 *  - every chain read, every send, every Phoenix read and every store write is a point where the process
 *    can die (SIGKILL). A send can die before it is sent or after it landed but before its answer came
 *    back. From the moment it dies nothing more reaches the chain or the disk: the rest of that pass runs
 *    on in memory only and is thrown away.
 *  - a restart forgets everything in memory (the store is re-read from disk, the recycler's pacing is
 *    reset) after some downtime, and the keeper goes on ticking.
 *  - the store write itself is atomic (temp file + rename), so dying during a write is dying before it.
 * The price path is one price per minute, so "the path went through the strike inside the window" is the
 * ground truth a pool must resolve by. It walks ~0.4% a minute with an occasional 1.5-3% one-minute wick:
 * since REGIME_BACKTEST §5 a live pool opens only past a flat 1% halt zone (1.5% for 5m), and the keeper
 * pulls it there or on the wick's crisis, so a touch with the keeper's liquidity still in takes a wick or an
 * outage. Simulated Phoenix serves a `startTime`/`endTime` window exactly; a
 * `limit`-only read gets the whole history, not just the newest rows: the sliding-window problem is §1.3,
 * tested by U1-U4, and this test is about crashes.
 *
 * I9, found by this test and fixed in block B: resolveIfDue used to decide a side from candles in memory
 * and send the resolve before writing the store, so a keeper that died after the program took the resolve
 * but before that write adopted the chain's side on restart ("already") without the evidence (a YES lost
 * its candle touch and never published a memo, a NO lost its coverage). It now writes the evidence to disk
 * before it sends. Such adopted resolutions are counted (`adopted`) and must carry their evidence too.
 *
 * Block C's pull runs in the loop too: the simulated program withdraws (the prepared raw send and the read
 * path) and redeems. A touch receipt never lands while the keeper's liquidity is still in a pool that
 * trades, and a withdraw that landed is on disk as "landed" ("expired" when the restart came after expiry).
 * This test found that a death between a withdraw and the store write lost a halt-zone or kill-switch
 * pull, or recorded it as "none"; block C now writes the pending pull and its attempt before it sends.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ClaimResult, RecycleChain } from "../keeper/recycle-chain";
import type { StoreData, StoredMarket } from "../keeper/store";

const sim = vi.hoisted(() => ({ w: null as unknown as World }));

vi.mock("../keeper/chain", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/chain")>();
  const handle = () => sim.w.handle();
  return {
    ...real,
    chain: handle,
    rotateRpc: () => undefined,
    // Simulated time is the system clock (fake Date): a real wait (a confirm poll) only slows the test.
    sleep: async () => undefined,
    withRpc: (fn: (c: unknown) => Promise<unknown>) => fn(handle()),
    keeperBalances: () => sim.w.balances(),
    fetchKeeperMarkets: () => sim.w.keeperMarkets(),
    fetchKeeperLp: (pdas: string[]) => sim.w.keeperLp(pdas),
  };
});
vi.mock("../keeper/recycle-chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/recycle-chain")>()),
  liveRecycleChain: () => sim.w.recycle,
}));
vi.mock("../src/lib/adapters/price", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/adapters/price")>()),
  getTicks: async (symbols: string[]) => sim.w.ticks(symbols),
  getTicksTogether: async (symbols: string[]) => sim.w.ticks(symbols),
  getTick: async (s: string) => sim.w.ticks([s])[s] ?? null,
}));
vi.mock("../keeper/indexer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/indexer")>()),
  indexMarket: async () => {
    sim.w.point();
    return 0;
  },
}));
vi.mock("../keeper/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/store")>();
  return {
    ...real,
    flushStore: (force?: boolean) => {
      if (sim.w.dies()) return; // killed before (or during: the rename is atomic) the write
      real.flushStore(force);
    },
  };
});

import { MEMO_PROGRAM_ID } from "../keeper/chain";
import { openDistancePct } from "../keeper/halt";
import { tick } from "../keeper/core";
import { regimeFor } from "../keeper/pull";
import { STANDING_EVERY_MS } from "../keeper/standing";
import { keeperEnv } from "../keeper/env";
import { killActive } from "../keeper/kill";
import { resetSweepPacing } from "../keeper/recycle";
import { encodeMarketName } from "../src/lib/market-name";

// ---- the simulated world ----------------------------------------------------------------------------

class Crash extends Error {
  constructor() {
    super("simulated SIGKILL");
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Tx {
  signature: string;
  memo: string | null;
  blockTime: number;
  logs: string[];
  signer: PublicKey;
}

interface SimPool {
  pda: string;
  name: string;
  id: number;
  dir: "DN" | "UP";
  strike: number;
  createdAt: number;
  endTs: number;
  // the program's view
  resolved: boolean;
  winningSide: 0 | 1 | 2;
  resolveSig: string | null;
  resolvesLanded: number;
  /** Resolve sends that reached the program after the pool was already resolved: a double resolve. */
  resolveSendsAfterResolved: number;
  /** The program took the resolve before the keeper's own record of it reached disk (it is adopted from chain). */
  adopted: boolean;
  memosLanded: string[];
  history: Tx[];
  // the keeper's position in the pool
  reserveYes: bigint;
  reserveNo: bigint;
  lp: { shares: bigint; excessYes: bigint; excessNo: bigint } | null;
  tokens: { yes: bigint; no: bigint };
  vault: bigint;
  yesMint: PublicKey;
  noMint: PublicKey;
  /** Withdraws of the keeper's liquidity that landed before expiry (block C's pull). */
  pullsLanded: number;
  /** Touch receipts that landed before expiry while keeper shares were still in the pool (C: pull, only then the receipt). */
  receiptBeforePull: number;
}

const SEED_RAW = 100_000_000n;
const PHOENIX = "https://phoenix.sim.invalid";

class World {
  crashed = false;
  stats = { crashes: 0, landedThenDied: 0, preparedPulls: 0, createAttempts: 0 };
  pools = new Map<string, SimPool>();
  /** The keeper's associated token accounts: address → its pool and side. */
  private atas = new Map<string, { pda: string; side: "yes" | "no" }>();
  private txs = new Map<string, Tx>();
  /** Signature statuses for raw sends (no preflight: a refused transaction still has a signature). */
  private statuses = new Map<string, { err: unknown }>();
  private readonly blockhash = Keypair.generate().publicKey.toBase58();
  private nextSig = 0;
  readonly connection: Record<string, (...a: never[]) => unknown>;
  readonly client: Record<string, unknown>;
  readonly recycle: RecycleChain;

  constructor(
    readonly rng: () => number,
    /** Chance to die at a read, a Phoenix call or a store write. */
    readonly pointP: number,
    /** Chance to die at a send (half of those after the send landed). */
    readonly sendP: number,
    readonly keeper: PublicKey,
    readonly programId: string,
    readonly firstMinute: number,
    readonly prices: number[],
  ) {
    this.connection = {
      getSignaturesForAddress: async (addr: PublicKey, opts?: { limit?: number }) => {
        this.point();
        return this.pool(addr.toBase58())
          .history.slice(0, opts?.limit ?? 1000)
          .map((t) => ({ signature: t.signature, err: null, memo: t.memo, blockTime: t.blockTime, slot: 0, confirmationStatus: "finalized" }));
      },
      getParsedTransaction: async (sig: string) => {
        this.point();
        const t = this.txs.get(sig);
        if (!t) return null;
        return {
          blockTime: t.blockTime,
          slot: 0,
          meta: { err: null, logMessages: t.logs },
          transaction: { signatures: [sig], message: { accountKeys: [{ pubkey: t.signer, signer: true, writable: true, source: "transaction" }] } },
        };
      },
      // Block C's prepared pull: a cached blockhash, a locally signed withdraw sent raw, confirmed by polling.
      getLatestBlockhash: async () => {
        this.point();
        return { blockhash: this.blockhash, lastValidBlockHeight: 1_000_000 };
      },
      sendRawTransaction: async (raw: Uint8Array) => {
        const own = Transaction.from(raw).instructions.find((ix) => ix.programId.toBase58() === this.programId);
        if (!own || !Buffer.from(own.data).toString("utf8").startsWith("withdraw:")) throw new Error("not a withdraw");
        return this.send(() => this.rawWithdraw(own.keys[0].pubkey.toBase58()));
      },
      getSignatureStatuses: async (sigs: string[]) => {
        this.point();
        return { value: sigs.map((sig) => { const st = this.statuses.get(sig); return st ? { err: st.err, confirmationStatus: "confirmed", slot: 0, confirmations: 1 } : null; }) };
      },
      // The keeper's YES/NO token accounts (block C's pull reads them to redeem pairs and to recycle).
      getTokenAccountBalance: async (account: PublicKey) => {
        this.point();
        const at = this.atas.get(account.toBase58());
        if (!at) throw new Error(`failed to get token account balance: Invalid param: could not find account`);
        return { value: { amount: String(this.pool(at.pda).tokens[at.side]) } };
      },
    };
    const progIx = (kind: string, market: PublicKey, amount = 0n) =>
      new TransactionInstruction({ programId: new PublicKey(this.programId), keys: [{ pubkey: market, isSigner: false, isWritable: true }], data: Buffer.from(`${kind}:${amount}`) });
    this.client = {
      fetchMarket: async (pda: PublicKey) => {
        this.point();
        const p = this.pools.get(pda.toBase58());
        return p ? { resolved: p.resolved, winningSide: p.winningSide } : null;
      },
      // The replay opens no pools: an attempt (the standing job, ./standing) is counted and refused.
      marketPda: () => {
        this.stats.createAttempts++;
        throw new Error("the replay opens no pools");
      },
      yesMint: (pda: PublicKey) => this.pool(pda.toBase58()).yesMint,
      noMint: (pda: PublicKey) => this.pool(pda.toBase58()).noMint,
      fetchLpPosition: async (pda: PublicKey) => {
        this.point();
        const lp = this.pool(pda.toBase58()).lp;
        return lp ? { shares: { isZero: () => lp.shares === 0n, toString: () => String(lp.shares) } } : null;
      },
      ix: {
        withdrawLiquidity: async (a: { market: PublicKey }) => progIx("withdraw", a.market),
        redeemPair: async (a: { market: PublicKey; amount: bigint }) => progIx("redeem", a.market, BigInt(a.amount)),
      },
      sendIxs: async (ixs: TransactionInstruction[]) => {
        const own = ixs.find((ix) => ix.programId.toBase58() === this.programId);
        if (!own) return this.send(() => this.landMemo(ixs));
        const [kind, amount] = Buffer.from(own.data).toString("utf8").split(":");
        const pda = own.keys[0].pubkey.toBase58();
        return this.send(() => (kind === "withdraw" ? this.pullWithdraw(pda) : this.redeem(pda, BigInt(amount))));
      },
      send: {
        resolveMarket: async (pda: PublicKey, side: "yes" | "no") => this.send(() => this.landResolve(pda.toBase58(), side)),
      },
    };
    const read = <T>(f: () => T) => async (): Promise<T> => {
      this.point();
      return f();
    };
    this.recycle = {
      pool: (pda) => read(() => ({ reserveYes: this.pool(pda).reserveYes, reserveNo: this.pool(pda).reserveNo }))(),
      lp: (pda) => read(() => {
        const p = this.pool(pda);
        return p.lp ? { ...p.lp, sharesRaw: p.lp.shares } : null;
      })(),
      tokens: (pda) => read(() => ({ ...this.pool(pda).tokens }))(),
      vault: (pda) => read(() => this.pool(pda).vault)(),
      // Only the keeper holds pool tokens here, so the claim guard never finds anything unbacked.
      winningSupply: (pda, side) => read(() => this.pool(pda).tokens[side])(),
      burn: async (pda, side, amount) =>
        this.send(() => {
          const p = this.pool(pda);
          if (p.tokens[side] < amount) return { ok: false as const, code: 1, message: "insufficient funds" };
          p.tokens[side] -= amount;
          return { ok: true as const, sig: this.sig("burn") };
        }),
      withdrawAll: async (pda, _lp, simulate) => this.claim(simulate, () => this.withdraw(pda, simulate)),
      claimResiduals: async (pda, simulate) => this.claim(simulate, () => this.residuals(pda, simulate)),
      claimWinnings: async (pda, simulate) => this.claim(simulate, () => this.winnings(pda, simulate)),
    };
  }

  now(): number {
    return Math.floor(Date.now() / 1000);
  }

  // -- dying
  dies(): boolean {
    if (this.crashed) return true;
    if (this.rng() < this.pointP) {
      this.crashed = true;
      this.stats.crashes++;
      return true;
    }
    return false;
  }
  point(): void {
    if (this.dies()) throw new Crash();
  }
  send<T>(apply: () => T): T {
    if (this.crashed) throw new Crash();
    if (this.rng() < this.sendP) {
      this.crashed = true;
      this.stats.crashes++;
      if (this.rng() < 0.5) {
        this.stats.landedThenDied++;
        try {
          apply();
        } catch {
          // the program refused it; the process is gone either way
        }
      }
      throw new Crash();
    }
    return apply();
  }
  private claim(simulate: boolean, f: () => ClaimResult): ClaimResult {
    if (simulate) {
      this.point();
      return f();
    }
    return this.send(f);
  }

  // -- the chain
  handle() {
    return { connection: this.connection, client: this.client, rpcUrl: "sim", rpcIndex: 0 };
  }
  pool(pda: string): SimPool {
    const p = this.pools.get(pda);
    if (!p) throw new Error(`unknown pool ${pda}`);
    return p;
  }
  addPool(p: SimPool): void {
    this.pools.set(p.pda, p);
    this.atas.set(getAssociatedTokenAddressSync(p.yesMint, this.keeper).toBase58(), { pda: p.pda, side: "yes" });
    this.atas.set(getAssociatedTokenAddressSync(p.noMint, this.keeper).toBase58(), { pda: p.pda, side: "no" });
  }
  private record(p: SimPool, t: Tx): void {
    p.history.unshift(t);
    this.txs.set(t.signature, t);
  }
  /** A raw withdraw: lands, or lands as a failed transaction the program refused (preflight is off). */
  private rawWithdraw(pda: string): string {
    try {
      const sig = this.pullWithdraw(pda);
      this.stats.preparedPulls++;
      this.statuses.set(sig, { err: null });
      return sig;
    } catch {
      const sig = this.sig("failed");
      this.statuses.set(sig, { err: { InstructionError: [4, { Custom: 6999 }] } });
      return sig;
    }
  }
  private sig(kind: string): string {
    return `${kind}-${++this.nextSig}`;
  }
  private landMemo(ixs: TransactionInstruction[]): string {
    const memo = ixs.find((ix) => ix.programId.equals(MEMO_PROGRAM_ID));
    const ref = ixs.find((ix) => ix.programId.equals(SystemProgram.programId));
    if (!memo || !ref) throw new Error("not a touch receipt");
    const text = Buffer.from(memo.data).toString("utf8");
    const p = this.pool(ref.keys[ref.keys.length - 1].pubkey.toBase58());
    // Block C: while the pool still trades, its receipt goes out only once the keeper's liquidity is out.
    if (this.now() < p.endTs && p.lp && p.lp.shares > 0n) p.receiptBeforePull++;
    const sig = this.sig("memo");
    this.record(p, {
      signature: sig,
      memo: `[${Buffer.byteLength(text)}] ${text}`,
      blockTime: this.now(),
      logs: [`Program ${MEMO_PROGRAM_ID.toBase58()} invoke [1]`, `Program log: Memo (len ${Buffer.byteLength(text)}): ${JSON.stringify(text)}`, `Program ${MEMO_PROGRAM_ID.toBase58()} success`],
      signer: memo.keys[0].pubkey,
    });
    p.memosLanded.push(sig);
    return sig;
  }
  private landResolve(pda: string, side: "yes" | "no"): string {
    const p = this.pool(pda);
    if (p.resolved) {
      p.resolveSendsAfterResolved++;
      throw new Error("AnchorError occurred. Error Code: MarketAlreadyResolved.");
    }
    if (this.now() < p.endTs) throw new Error("AnchorError occurred. Error Code: MarketNotExpired.");
    p.resolved = true;
    p.winningSide = side === "yes" ? 1 : 2;
    p.resolvesLanded++;
    const sig = this.sig("resolve");
    p.resolveSig = sig;
    this.record(p, {
      signature: sig,
      memo: null,
      blockTime: this.now(),
      logs: [
        `Program ${this.programId} invoke [1]`,
        "Program log: Instruction: ResolveMarket",
        `Program log: Market ${p.id} resolved: winning_side=${side === "yes" ? "Yes" : "No"}`,
        `Program ${this.programId} success`,
      ],
      signer: this.keeper,
    });
    return sig;
  }
  private withdraw(pda: string, simulate: boolean): ClaimResult {
    const p = this.pool(pda);
    if (!p.lp || p.lp.shares === 0n) return { ok: false, code: 6004, message: "InsufficientLiquidity" };
    if (simulate) return { ok: true };
    p.tokens.yes += p.reserveYes + p.lp.excessYes;
    p.tokens.no += p.reserveNo + p.lp.excessNo;
    p.reserveYes = p.reserveNo = 0n;
    p.lp = { shares: 0n, excessYes: 0n, excessNo: 0n };
    return { ok: true, sig: this.sig("withdraw") };
  }
  /** Block C's pull: withdraw every keeper share while the pool still trades. */
  private pullWithdraw(pda: string): string {
    const p = this.pool(pda);
    if (p.resolved) throw new Error("AnchorError occurred. Error Code: MarketAlreadyResolved.");
    if (this.now() >= p.endTs) throw new Error("AnchorError occurred. Error Code: MarketExpired.");
    const r = this.withdraw(pda, false);
    if (!r.ok) throw new Error(`AnchorError occurred. Error Code: ${r.message}.`);
    p.pullsLanded++;
    this.record(p, { signature: r.sig!, memo: null, blockTime: this.now(), logs: [`Program ${this.programId} invoke [1]`, "Program log: Instruction: WithdrawLiquidity", `Program ${this.programId} success`], signer: this.keeper });
    return r.sig!;
  }
  /** Redeem YES+NO pairs for mUSDC out of the vault. */
  private redeem(pda: string, amount: bigint): string {
    const p = this.pool(pda);
    if (amount <= 0n || p.tokens.yes < amount || p.tokens.no < amount) throw new Error("AnchorError occurred. Error Code: InsufficientBalance.");
    p.tokens = { yes: p.tokens.yes - amount, no: p.tokens.no - amount };
    p.vault -= amount;
    const sig = this.sig("redeem");
    this.record(p, { signature: sig, memo: null, blockTime: this.now(), logs: [`Program ${this.programId} invoke [1]`, "Program log: Instruction: RedeemPair", `Program ${this.programId} success`], signer: this.keeper });
    return sig;
  }
  private residuals(pda: string, simulate: boolean): ClaimResult {
    const p = this.pool(pda);
    const yes = p.lp?.excessYes ?? 0n;
    const no = p.lp?.excessNo ?? 0n;
    if (yes === 0n && no === 0n) return { ok: false, code: 6011, message: "NoResidualsToClaim" };
    if (simulate) return { ok: true };
    p.tokens.yes += yes;
    p.tokens.no += no;
    p.lp = { ...p.lp!, excessYes: 0n, excessNo: 0n };
    return { ok: true, sig: this.sig("residuals") };
  }
  private winnings(pda: string, simulate: boolean): ClaimResult {
    const p = this.pool(pda);
    if (!p.resolved) return { ok: false, code: 6007, message: "MarketNotResolved" };
    if (simulate) return { ok: true };
    p.vault -= p.winningSide === 1 ? p.tokens.yes : p.tokens.no;
    p.tokens = { yes: 0n, no: 0n };
    return { ok: true, sig: this.sig("winnings") };
  }
  /** I10, from the chain: the keeper has no shares, no residuals and no tokens left in the pool. */
  keeperOut(pda: string): boolean {
    const p = this.pool(pda);
    const lpEmpty = !p.lp || (p.lp.shares === 0n && p.lp.excessYes === 0n && p.lp.excessNo === 0n);
    return lpEmpty && p.tokens.yes === 0n && p.tokens.no === 0n;
  }

  async balances(): Promise<{ sol: number; usdc: number }> {
    this.point();
    return { sol: 5, usdc: 50_000 };
  }
  async keeperMarkets() {
    this.point();
    return [...this.pools.values()].map((p) => ({
      publicKey: new PublicKey(p.pda),
      account: {
        name: [...Buffer.from(p.name, "utf8")],
        marketId: { toString: () => String(p.id) },
        endTs: { toNumber: () => p.endTs },
        startTs: { toNumber: () => p.createdAt },
        resolved: p.resolved,
        winningSide: p.winningSide,
      },
    }));
  }

  /** The adoption read (keeper/adopt.ts): each pool's market and the keeper's LP shares, from one slot. */
  async keeperLp(pdas: string[]) {
    this.point();
    return pdas.map((pda) => {
      const p = this.pools.get(pda);
      return p ? { seen: true, shares: p.lp ? p.lp.shares : null } : { seen: false, shares: null };
    });
  }

  // -- prices
  priceAt(ms: number): number {
    const i = Math.floor(ms / 60_000) - this.firstMinute;
    return this.prices[Math.max(0, Math.min(this.prices.length - 1, i))];
  }
  ticks(symbols: string[]): Record<string, unknown> {
    this.point();
    const now = Date.now();
    const px = this.priceAt(now);
    return Object.fromEntries(symbols.filter((s) => s === "SOL").map((s) => [s, { symbol: s, mark: px, oracle: px, ts: now, sourceMs: now }]));
  }
  /** The ground truth: a whole minute inside [createdAt, endTs] at or through the strike. */
  touched(p: SimPool): boolean {
    for (let t = p.createdAt; t + 60 <= p.endTs; t += 60) {
      const px = this.priceAt(t * 1000);
      if (p.dir === "DN" ? px <= p.strike : px >= p.strike) return true;
    }
    return false;
  }
  async phoenix(input: string | URL | Request): Promise<Response> {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== PHOENIX) throw new Error(`no network in this test (${url.origin})`);
    this.point();
    if (!/^\/v1\/candles\/SOL$/.test(url.pathname)) return new Response("[]", { status: 404 });
    const nowMs = Date.now();
    const rows = [];
    for (let i = 0; i < this.prices.length; i++) {
      const time = (this.firstMinute + i) * 60_000;
      if (time > nowMs) break;
      const px = this.prices[i];
      rows.push({ time, open: px, high: px, low: px, close: px, markOpen: px, markHigh: px, markLow: px, markClose: px });
    }
    const start = Number(url.searchParams.get("startTime"));
    const end = Number(url.searchParams.get("endTime"));
    const limit = Number(url.searchParams.get("limit")) || 1500;
    const body = url.searchParams.has("startTime") ? rows.filter((r) => r.time <= end && r.time + 60_000 > start).slice(0, limit) : rows;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }
}

// ---- one run: crash, restart, replay -------------------------------------------------------------------

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-p6-"));
const storePath = path.join(dir, "keeper-store.json");
const keeper = Keypair.generate();
const programId = Keypair.generate().publicKey.toBase58();
const saved = { ...process.env };
const quiet = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];

beforeAll(() => {
  for (const s of quiet) s.mockImplementation(() => undefined);
  Object.assign(process.env, {
    KEEPER_SECRET_KEY: JSON.stringify(Array.from(keeper.secretKey)),
    KEEPER_STORE_PATH: storePath,
    NEXT_PUBLIC_PM_AMM_PROGRAM_ID: programId,
    NEXT_PUBLIC_PHOENIX_API_URL: PHOENIX,
    NEXT_PUBLIC_SOLANA_CLUSTER: "devnet",
    KEEPER_AUTO_FAUCET: "0",
    KEEPER_STANDING_POOLS: "0",
    PROFILE: "devnet",
  });
  for (const k of ["PYTH_HERMES_API_KEY", "ADMIN_KILL", "DAILY_LOSS_STOP_PCT", "NEXT_PUBLIC_USDC_MINT"]) delete process.env[k];
  vi.stubGlobal("fetch", (input: string | URL | Request) => sim.w.phoenix(input));
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const s of quiet) s.mockRestore();
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  fs.rmSync(dir, { recursive: true, force: true });
});

const readDisk = (): StoreData => JSON.parse(fs.readFileSync(storePath, "utf8")) as StoreData;

function restart(w: World): void {
  const g = globalThis as Record<string, unknown>;
  delete g.__airbagStore;
  // Block C keeps these in memory only: prepared withdraws, the cached blockhash, pulls in flight, the price log.
  for (const k of ["__airbagPrepared", "__airbagPulls"]) (g[k] as Map<unknown, unknown> | undefined)?.clear();
  delete g.__airbagBlockhash;
  const log = g.__airbagPriceLog as Record<string, unknown> | undefined;
  for (const k of Object.keys(log ?? {})) delete log![k];
  resetSweepPacing();
  w.crashed = false;
}

interface RunReport {
  crashes: number;
  landedThenDied: number;
  /** Withdraws that landed from a prepared, raw send (block C's fast path). */
  preparedPulls: number;
  /** Pools the keeper tried to open (the standing job). */
  createAttempts: number;
  yes: number;
  no: number;
  /** Resolutions the keeper recorded by adopting the chain's side (it died before its own record was written). */
  adopted: number;
  /** Pools whose keeper liquidity was pulled before expiry (block C), and of those, pulled for their touch. */
  pulled: number;
  touchPulls: number;
  /** ... and of those, pulled for a crisis (REGIME_BACKTEST §5 item 3: the wick's 1.5% in 5 minutes). */
  crisisPulls: number;
  /** How those pulls read on disk (a landed withdraw whose answer was lost can read "none" or "expired"). */
  pullStates: Record<string, number>;
  /** The run ended with every asset's volatility measured again since the last restart (the standing job may open pools). */
  measured: boolean;
}

/**
 * `measured`: after the crashes stop, run on until every asset's volatility has been measured again (a restart
 * empties the price log, and no live pool opens until σ is back, about VOL_WARMUP_SECS) and the standing job has
 * had two of its turns since, so a standing pool that does not open was held by something else.
 * `calm`: the same seeded path at a twentieth of the minute-to-minute moves and with no wicks, a market the
 * keeper measures as NORMAL (the default path runs at about 3× SOL's base σ, a volatility CRISIS once measured).
 */
async function run(seed: number, opts: { kill?: boolean; measured?: boolean; calm?: boolean } = {}): Promise<RunReport> {
  const rng = mulberry32(seed);
  const t0 = 1_796_320_020 - (1_796_320_020 % 60) + 60 * Math.floor(rng() * 1000);
  const firstMinute = t0 / 60 - 10;
  const prices: number[] = [100];
  for (let i = 1; i < 240; i++) {
    const shock = (rng() + rng() + rng() - 1.5) * 0.008 * (opts.calm ? 0.05 : 1); // ~0.4% a minute (calm: ~0.02%)
    const [wick, down, size] = [rng(), rng(), rng()];
    const jump = wick < 0.06 && !opts.calm ? (down < 0.5 ? -1 : 1) * (0.015 + size * 0.015) : 0; // a 1.5-3% wick, ~6% of minutes
    prices.push(Number((prices[i - 1] * (1 + shock + jump)).toFixed(4)));
  }
  const w = new World(mulberry32(seed ^ 0x9e3779b9), 0.03, 0.25, keeper.publicKey, programId, firstMinute, prices);
  sim.w = w;

  // Four pools, all created at t0 (so none is sampled before it exists), expiring 5-11 minutes later.
  const spot0 = w.priceAt(t0 * 1000);
  const markets: Record<string, StoredMarket> = {};
  for (let i = 0; i < 4; i++) {
    const dirn: "DN" | "UP" = rng() < 0.5 ? "DN" : "UP";
    // Where createPool opens a live pool (REGIME_BACKTEST §5 item 2): past the 1% halt zone, 1.5% for 5m.
    const gap = 0.0155 + rng() * 0.006;
    const strike = Number((dirn === "DN" ? spot0 * (1 - gap) : spot0 * (1 + gap)).toFixed(2));
    const endTs = t0 + 300 + 120 * i;
    const name = encodeMarketName({ symbol: "SOL", dir: dirn, strike, endTs, demo: false });
    const pda = Keypair.generate().publicKey.toBase58();
    w.addPool({
      pda, name, id: i + 1, dir: dirn, strike, createdAt: t0, endTs,
      resolved: false, winningSide: 0, resolveSig: null, resolvesLanded: 0, resolveSendsAfterResolved: 0, adopted: false, memosLanded: [], history: [],
      reserveYes: SEED_RAW, reserveNo: SEED_RAW, lp: { shares: 1000n, excessYes: 0n, excessNo: 0n }, tokens: { yes: 0n, no: 0n }, vault: SEED_RAW,
      yesMint: Keypair.generate().publicKey, noMint: Keypair.generate().publicKey, pullsLanded: 0, receiptBeforePull: 0,
    });
    markets[pda] = {
      pda, marketId: i + 1, name, symbol: "SOL", dir: dirn, strike, endTs, demo: false, createdAt: t0,
      minPx: null, maxPx: null, samples: 0, touch: null, resolved: null, seedUsdc: 100,
      // as createPool records it (a live pool's halt zone is a flat 1% since §5, so pools are not pulled at once)
      openDistPct: openDistancePct(spot0, strike) ?? undefined,
    };
  }
  // With `kill`, the switch is on (as POST /admin/kill leaves it) from before the first tick.
  const kill = opts.kill ? { kill: { switch: { source: "admin", reason: "P6 drill", sinceTs: t0 }, book: [], pulled: [] } } : {};
  fs.writeFileSync(storePath, JSON.stringify({ version: 1, markets, events: [], lastTickTs: null, lastDiscoverMs: 0, lastFaucetMs: 0, gas: {}, gasLifetime: {}, rate: {}, ...kill }));
  fs.rmSync(`${storePath}.lease`, { force: true });
  restart(w);
  vi.setSystemTime((t0 + 1) * 1000);

  const lastEnd = Math.max(...[...w.pools.values()].map((p) => p.endTs));
  const seen = new Map<string, { touch: StoredMarket["touch"]; side: "yes" | "no" | null }>();
  const settled = (d: StoreData) =>
    [...w.pools.values()].every((p) => {
      const m = d.markets[p.pda];
      return m?.resolved?.sig && (m.resolved.side === "no" || m.touch?.memoSig) && m.residualsClaimed;
    });

  let measuredSince: number | null = null;
  for (let step = 0; step < 1500; step++) {
    // Crashes for the first 15 minutes after the last expiry; then the process stays up and catches up.
    const crashing = Date.now() / 1000 < lastEnd + 900;
    Object.assign(w, { pointP: crashing ? 0.03 : 0, sendP: crashing ? 0.25 : 0 });
    await tick();
    const measuring = (["SOL", "BTC", "ETH"] as const).some((s) => regimeFor(s).measuringUntil != null);
    measuredSince = crashing || measuring || w.crashed ? null : (measuredSince ?? Date.now());
    if (opts.kill) expect(killActive(), "the switch stays on across restarts").toBe(true);

    // What a restart would find on disk.
    const disk = readDisk();
    for (const p of w.pools.values()) {
      const m = disk.markets[p.pda];
      expect(m, "a pool never disappears from the store").toBeDefined();
      const before = seen.get(p.pda) ?? { touch: null, side: null };
      // No lost touch: a touch that reached the disk stays, with the same receipt.
      if (before.touch) expect(m.touch, `touch kept (seed ${seed})`).toMatchObject({ ts: before.touch.ts, price: before.touch.price });
      // A recorded resolution never changes side, and agrees with the program.
      if (before.side) expect(m.resolved?.side).toBe(before.side);
      // Resolved on chain, and not on disk: when the keeper records it, it adopts it from chain.
      if (p.resolved && !m.resolved) p.adopted = true;
      if (m.resolved) {
        expect(p.resolved, `resolved on chain (seed ${seed})`).toBe(true);
        expect(m.resolved.side).toBe(p.winningSide === 1 ? "yes" : "no");
      }
      // I10 holds in every state a restart could find, not just at the end.
      if (m.residualsClaimed) expect(w.keeperOut(p.pda), `I10 (seed ${seed})`).toBe(true);
      // No double resolve.
      expect(p.resolvesLanded).toBeLessThanOrEqual(1);
      expect(p.resolveSendsAfterResolved, `no resolve sent to a resolved pool (seed ${seed})`).toBe(0);
      seen.set(p.pda, { touch: m.touch ?? before.touch, side: m.resolved?.side ?? null });
    }

    if (w.crashed) {
      restart(w);
      vi.setSystemTime(Date.now() + Math.floor(w.rng() * 240_000)); // down for up to four minutes
    } else {
      const warm = !opts.measured || (measuredSince != null && Date.now() - measuredSince >= 2 * STANDING_EVERY_MS);
      if (!crashing && settled(disk) && warm) break;
      vi.setSystemTime(Date.now() + 3_000 + Math.floor(w.rng() * 22_000));
    }
  }

  // The end state, as a restart would find it.
  const disk = readDisk();
  const report: RunReport = {
    ...w.stats,
    yes: 0,
    no: 0,
    adopted: 0,
    pulled: 0,
    touchPulls: 0,
    crisisPulls: 0,
    pullStates: {},
    measured: measuredSince != null && Date.now() - measuredSince >= 2 * STANDING_EVERY_MS,
  };
  for (const p of w.pools.values()) {
    const m = disk.markets[p.pda];
    const truth = w.touched(p) ? "yes" : "no";
    // No lost touch, and no touch that never happened: the pool resolved the way its price path went.
    expect(m.resolved?.side, `seed ${seed} ${p.name}`).toBe(truth);
    expect(p.resolvesLanded).toBe(1);
    // I9: a resolve signature (recovered from chain when the confirmation was lost) ...
    expect(m.resolved?.sig, `resolve signature (seed ${seed})`).toBe(p.resolveSig);
    // ... and the evidence the side was decided on: for YES the keeper-signed touch memo (exactly one),
    // for NO candle coverage of the whole window that never reaches the strike, kept in the store.
    const cov = (m as { coverage?: { from: number; to: number; low: number; high: number } }).coverage;
    const covered = cov != null && cov.from <= p.createdAt && cov.to >= p.endTs && (p.dir === "DN" ? cov.low > p.strike : cov.high < p.strike);
    const evidence = truth === "yes" ? m.touch != null && p.memosLanded.length === 1 && m.touch.memoSig === p.memosLanded[0] : covered;
    if (truth === "yes") report.yes++;
    else report.no++;
    expect(p.memosLanded.length, `at most one receipt (seed ${seed})`).toBeLessThanOrEqual(truth === "yes" ? 1 : 0);
    // I9 with no exception, including a resolution the keeper adopted from chain after dying.
    if (p.adopted) report.adopted++;
    const state = JSON.stringify({ endTs: p.endTs, createdAt: p.createdAt, adopted: p.adopted, resolved: m.resolved, coverage: cov, touch: m.touch });
    expect(evidence, `I9 evidence (seed ${seed} ${p.name}, ${truth}) ${state}`).toBe(true);
    // Block C under crashes: the receipt never went out while the keeper's liquidity was still in the pool,
    // and a withdraw that landed (once at most) is on disk as landed (or expired, restarted after expiry).
    expect(p.receiptBeforePull, `receipt before pull (seed ${seed} ${p.name})`).toBe(0);
    expect(p.pullsLanded).toBeLessThanOrEqual(1);
    if (p.pullsLanded) {
      report.pulled++;
      if (m.pull?.reason === "touch") report.touchPulls++;
      if (m.pull?.reason === "crisis") report.crisisPulls++;
      const state = m.pull?.state ?? "unrecorded";
      report.pullStates[state] = (report.pullStates[state] ?? 0) + 1;
      expect(["landed", "expired"], `pull recorded (seed ${seed} ${p.name}) ${JSON.stringify(m.pull)}`).toContain(state);
    }
    // I10, and the keeper's seed is back.
    expect(m.residualsClaimed, `recycled (seed ${seed})`).toBe(true);
    expect(w.keeperOut(p.pda)).toBe(true);
  }
  return report;
}

describe("P6: SIGKILL at random points of a tick, restart, replay", () => {
  it("no double resolve, no lost touch, I10 in every state on disk, I9 once replayed (40 seeded runs)", async () => {
    const totals = { crashes: 0, landedThenDied: 0, preparedPulls: 0, yes: 0, no: 0, adopted: 0, pulled: 0, touchPulls: 0, crisisPulls: 0 };
    const pullStates: Record<string, number> = {};
    for (let seed = 1; seed <= 40; seed++) {
      const r = await run(seed);
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r[k];
      for (const [k, n] of Object.entries(r.pullStates)) pullStates[k] = (pullStates[k] ?? 0) + n;
    }
    // The runs exercised what they are meant to: many deaths, including sends that landed unanswered.
    expect(totals.crashes).toBeGreaterThan(100);
    expect(totals.landedThenDied).toBeGreaterThan(10);
    expect(totals.yes).toBeGreaterThan(10);
    expect(totals.no).toBeGreaterThan(10);
    // ... and resolutions adopted from chain after a death, the case I9 used to fail on.
    expect(totals.adopted).toBeGreaterThan(10);
    // ... and block C's pull in the loop: halt-zone, crisis and touch pulls landing between deaths. Since §5
    // the halt zone or the crisis pull usually comes first, so fewer pools are pulled for their touch.
    expect(totals.pulled).toBeGreaterThan(20);
    expect(totals.touchPulls).toBeGreaterThan(5);
    expect(totals.crisisPulls).toBeGreaterThan(5);
    expect(totals.preparedPulls).toBeGreaterThan(5);
    process.stdout.write(`[p6] ${JSON.stringify({ ...totals, pullStates })}\n`);
  }, 300_000);

  it("U14 / I14 at the tick: with the kill switch on, every pool still resolves and the seed is still recycled, and no standing pool opens", async () => {
    let crashes = 0;
    let pulled = 0;
    let creates = 0;
    let measured = 0;
    // As the live keeper runs (fly.toml KEEPER_STANDING_POOLS): the standing job is on.
    const env = keeperEnv();
    const standing = env.standingPools;
    Object.assign(env, { standingPools: true });
    let control: RunReport;
    let source: string | undefined;
    try {
      for (let seed = 101; seed <= 110; seed++) {
        // A calm market, run on until volatility is measured again after the last restart: nothing but the
        // switch holds the standing job then (before σ is measured, or in a volatility CRISIS, no live pool
        // opens anyway, so "no create" would not show the switch at work).
        const r = await run(seed, { kill: true, measured: true, calm: true });
        crashes += r.crashes;
        if (r.measured) measured++;
        pulled += r.pulled;
        creates += r.createAttempts;
      }
      source = readDisk().kill?.switch?.source;
      control = await run(111, { measured: true, calm: true });
    } finally {
      Object.assign(env, { standingPools: standing });
    }
    process.stdout.write(`[p6 kill] ${JSON.stringify({ crashes, pulled, creates, measured, controlCreates: control.createAttempts })}\n`);
    expect(source).toBe("admin");
    expect(crashes).toBeGreaterThan(20);
    // The switch's own pulls (./kill, through block C's pull): nearly every pool's keeper liquidity is
    // out before it expires, deaths and four-minute outages notwithstanding.
    expect(pulled).toBeGreaterThanOrEqual(30);
    // The switch stops the standing job too; the same job with the switch off does try to open a pool.
    expect(measured).toBe(10);
    expect(creates).toBe(0);
    expect(control.measured).toBe(true);
    expect(control.createAttempts).toBeGreaterThan(0);
  }, 300_000);
});

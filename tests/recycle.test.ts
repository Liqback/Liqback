/**
 * Block E §1.9: seed recycling (keeper/recycle.ts) against a simulated chain.
 * U11: AccountNotInitialized is not done: the pool is not marked claimed, every claim creates the
 *      keeper's token accounts idempotently first, and the pool is retried.
 * U12: 6011 NoResidualsToClaim ("nothing to claim") is done.
 * Plus: a pool whose keeper LP was already pulled is done (no error loop), only a chain that shows the
 * keeper holds nothing counts as done (I10), and the daily sweeper.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import { DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT } from "../src/lib/config";
import type { ClaimResult, LpView, RecycleChain } from "../keeper/recycle-chain";
import { claimIxs, customCode } from "../keeper/recycle-chain";
import {
  DAY_MS,
  nothingToClaim,
  pickRecycle,
  pickSweep,
  recycleSeed,
  recycleTick,
  resetSweepPacing,
  retryPauseMs,
  sweepOne,
} from "../keeper/recycle";
import type { StoredMarket } from "../keeper/store";

const NOW_MS = 1_796_320_000_000;
const NOW = NOW_MS / 1000;

beforeAll(() => {
  process.env.KEEPER_STORE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "airbag-recycle-")), "store.json");
});
beforeEach(() => {
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  resetSweepPacing();
});

function market(pda: string, over: Partial<StoredMarket> = {}): StoredMarket {
  return {
    pda,
    marketId: 1,
    name: `ABG:SOL:DN:100:${pda}`,
    symbol: "SOL",
    dir: "DN",
    strike: 100,
    endTs: NOW - 600,
    demo: true,
    createdAt: NOW - 900,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: { side: "no", sig: "sig", ts: NOW - 500 },
    ...over,
  };
}

/** One pool as the program would see it, from the keeper's side. */
interface SimPool {
  reserveYes: bigint;
  reserveNo: bigint;
  lp: { shares: bigint; excessYes: bigint; excessNo: bigint } | null;
  pendingYes: bigint;
  pendingNo: bigint;
  tokens: { yes: bigint; no: bigint };
  vault: bigint;
  side: "yes" | "no";
  /** Tokens other wallets (buyers, other LPs) hold, per side: with the keeper's, the supply. */
  others: { yes: bigint; no: bigint };
}

type Method = "withdrawAll" | "claimResiduals" | "claimWinnings" | "burn";

/** A simulated chain: claims move tokens the way pm-AMM does; failures can be queued per method. */
class FakeChain implements RecycleChain {
  pools = new Map<string, SimPool>();
  sent: { method: Method; pda: string }[] = [];
  failures: Partial<Record<Method, ClaimResult[]>> = {};
  readsFail = false;

  add(pda: string, p: Partial<SimPool> = {}): SimPool {
    const pool: SimPool = { reserveYes: 0n, reserveNo: 0n, lp: { shares: 1000n, excessYes: 0n, excessNo: 0n }, pendingYes: 0n, pendingNo: 0n, tokens: { yes: 0n, no: 0n }, vault: 10_000_000n, side: "no", others: { yes: 0n, no: 0n }, ...p };
    this.pools.set(pda, pool);
    return pool;
  }
  private p(pda: string): SimPool {
    if (this.readsFail) throw new Error("429 Too Many Requests");
    const p = this.pools.get(pda);
    if (!p) throw new Error("unknown pool");
    return p;
  }
  private forced(method: Method): ClaimResult | null {
    const q = this.failures[method];
    return q && q.length ? q.shift()! : null;
  }
  async pool(pda: string) {
    const p = this.p(pda);
    return { reserveYes: p.reserveYes, reserveNo: p.reserveNo };
  }
  async lp(pda: string): Promise<LpView | null> {
    const p = this.p(pda);
    return p.lp ? { ...p.lp, sharesRaw: p.lp.shares } : null;
  }
  async tokens(pda: string) {
    return { ...this.p(pda).tokens };
  }
  async vault(pda: string) {
    return this.p(pda).vault;
  }
  supplyFails = false;
  async winningSupply(pda: string, side: "yes" | "no") {
    if (this.supplyFails) throw new Error("503 Service Unavailable");
    const p = this.p(pda);
    return p.tokens[side] + p.others[side];
  }
  async burn(pda: string, side: "yes" | "no", amount: bigint): Promise<ClaimResult> {
    const forced = this.forced("burn");
    if (forced) return forced;
    const p = this.p(pda);
    if (amount <= 0n || p.tokens[side] < amount) return { ok: false, code: 1, message: "insufficient funds" };
    this.sent.push({ method: "burn", pda });
    this.burned.push(amount);
    p.tokens[side] -= amount;
    return { ok: true, sig: "burn-sig" };
  }
  burned: bigint[] = [];
  async withdrawAll(pda: string, _lp: LpView, simulate: boolean): Promise<ClaimResult> {
    const forced = this.forced("withdrawAll");
    if (forced) return forced;
    const p = this.p(pda);
    if (!p.lp || p.lp.shares === 0n) return { ok: false, code: 6004, message: "InsufficientLiquidity" };
    if (simulate) return { ok: true };
    this.sent.push({ method: "withdrawAll", pda });
    p.tokens.yes += p.reserveYes + p.pendingYes + p.lp.excessYes;
    p.tokens.no += p.reserveNo + p.pendingNo + p.lp.excessNo;
    p.reserveYes = p.reserveNo = p.pendingYes = p.pendingNo = 0n;
    p.lp = { shares: 0n, excessYes: 0n, excessNo: 0n };
    return { ok: true, sig: "withdraw-sig" };
  }
  async claimResiduals(pda: string, simulate: boolean): Promise<ClaimResult> {
    const forced = this.forced("claimResiduals");
    if (forced) return forced;
    const p = this.p(pda);
    const yes = p.pendingYes + (p.lp?.excessYes ?? 0n);
    const no = p.pendingNo + (p.lp?.excessNo ?? 0n);
    if (yes === 0n && no === 0n) return { ok: false, code: 6011, message: "NoResidualsToClaim" };
    if (simulate) return { ok: true };
    this.sent.push({ method: "claimResiduals", pda });
    p.tokens.yes += yes;
    p.tokens.no += no;
    p.pendingYes = p.pendingNo = 0n;
    if (p.lp) p.lp = { ...p.lp, excessYes: 0n, excessNo: 0n };
    return { ok: true, sig: "residuals-sig" };
  }
  async claimWinnings(pda: string, simulate: boolean): Promise<ClaimResult> {
    const forced = this.forced("claimWinnings");
    if (forced) return forced;
    const p = this.p(pda);
    if (simulate) return { ok: true };
    this.sent.push({ method: "claimWinnings", pda });
    p.vault -= p.side === "yes" ? p.tokens.yes : p.tokens.no;
    p.tokens = { yes: 0n, no: 0n };
    return { ok: true, sig: "winnings-sig" };
  }
}

const ACCOUNT_NOT_INITIALIZED: ClaimResult = {
  ok: false,
  code: 3012,
  message: '{"InstructionError":[3,{"Custom":3012}]} Program log: AnchorError caused by account: user_yes. Error Code: AccountNotInitialized.',
};

describe("U11: AccountNotInitialized is retried, never recorded as claimed", () => {
  it("is not done, is retried after a pause, and then completes", async () => {
    const io = new FakeChain();
    io.add("p1", { pendingYes: 0n, pendingNo: 4_000_000n });
    io.failures.claimResiduals = [ACCOUNT_NOT_INITIALIZED];
    const m = market("p1");

    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("retry");
    expect(m.residualsClaimed).toBeUndefined();
    expect(m.recycle?.lastError).toMatch(/AccountNotInitialized/);
    // It waits out its pause instead of taking every tick.
    expect(pickRecycle([m], NOW_MS + 1000)).toBeNull();
    expect(pickRecycle([m], NOW_MS + retryPauseMs(1))).toBe(m);

    expect(await recycleSeed(m, io, { nowMs: NOW_MS + retryPauseMs(1) })).toBe("done");
    expect(m.residualsClaimed).toBe(true);
    expect(io.sent.map((s) => s.method)).toEqual(["claimResiduals", "claimWinnings"]);
    expect(io.pools.get("p1")!.tokens).toEqual({ yes: 0n, no: 0n });
  });

  it("every claim transaction creates the keeper's token accounts idempotently before the claim", async () => {
    const programId = new PublicKey(PM_AMM_PROGRAM_ID_DEFAULT);
    const usdcMint = new PublicKey(DEVNET_USDC_MINT);
    // A read-only client builds instructions without any network call.
    const client = PmAmmClient.readOnly(new Connection("http://127.0.0.1:9"), programId, usdcMint);
    const signer = Keypair.generate().publicKey;
    const marketKey = Keypair.generate().publicKey;
    const yes = client.yesMint(marketKey);
    const no = client.noMint(marketKey);
    for (const kind of ["residuals", "withdraw", "winnings"] as const) {
      const ixs = await claimIxs(client, kind, { signer, market: marketKey, usdcMint, shares: 1000 });
      const claim = ixs[ixs.length - 1];
      expect(claim.programId.equals(programId), kind).toBe(true);
      const creates = ixs.filter((ix) => ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
      // CreateIdempotent is instruction 1 of the associated-token program (Create, 0, fails if it exists).
      expect(creates.every((ix) => ix.data.length === 1 && ix.data[0] === 1), kind).toBe(true);
      const created = creates.map((ix) => ix.keys[1].pubkey.toBase58());
      const want = [yes, no, ...(kind === "winnings" ? [usdcMint] : [])].map((mint) => getAssociatedTokenAddressSync(mint, signer).toBase58());
      expect(created, kind).toEqual(want);
      expect(ixs.indexOf(claim), kind).toBeGreaterThan(Math.max(...creates.map((c) => ixs.indexOf(c))));
    }
  });

  it("any failure other than 'nothing to claim' is retried, where the old keeper marked the pool claimed", async () => {
    for (const failure of [
      { ok: false as const, code: 6008, message: "Unauthorized" },
      { ok: false as const, code: null, message: "Transaction simulation failed: Blockhash not found" },
      { ok: false as const, code: 6015, message: "InsufficientVault" },
    ]) {
      const io = new FakeChain();
      io.add("p", { tokens: { yes: 0n, no: 5n } });
      io.failures.claimWinnings = [failure];
      const m = market("p");
      expect(await recycleSeed(m, io, { nowMs: NOW_MS }), failure.message).toBe("retry");
      expect(m.residualsClaimed, failure.message).toBeUndefined();
    }
  });

  it("an unreadable chain is unavailable, not zero: retried, not done", async () => {
    const io = new FakeChain();
    io.add("p");
    io.readsFail = true;
    const m = market("p");
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("retry");
    expect(m.recycle?.lastError).toMatch(/unavailable: 429/);
    expect(m.residualsClaimed).toBeUndefined();
  });
});

describe("U12: 6011 NoResidualsToClaim counts as done", () => {
  it("nothing pending and no tokens: done without sending a transaction", async () => {
    const io = new FakeChain();
    io.add("p");
    const m = market("p");
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("done");
    expect(m.residualsClaimed).toBe(true);
    expect(io.sent).toEqual([]);
  });

  it("a 6011 on the send itself (claimed by a racing process) is done too", async () => {
    const io = new FakeChain();
    io.add("p", { pendingNo: 3n });
    // The simulation saw something to claim; by the time the send lands another keeper process took it.
    const real = io.claimResiduals.bind(io);
    let raced = false;
    io.claimResiduals = async (pda, simulate) => {
      if (simulate || raced) return real(pda, simulate);
      raced = true;
      io.pools.get(pda)!.pendingNo = 0n;
      return real(pda, false);
    };
    const m = market("p");
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("done");
  });

  it("recognises 6011 by code or by name, and nothing else", () => {
    expect(nothingToClaim({ ok: false, code: 6011, message: "" })).toBe(true);
    expect(nothingToClaim({ ok: false, code: null, message: "Error Code: NoResidualsToClaim" })).toBe(true);
    expect(nothingToClaim({ ok: false, code: 3012, message: "AccountNotInitialized" })).toBe(false);
    expect(nothingToClaim({ ok: true })).toBe(false);
    expect(customCode({ InstructionError: [2, { Custom: 6011 }] })).toBe(6011);
    expect(customCode(new Error("failed: custom program error: 0x177b"))).toBe(6011);
    expect(customCode(new Error("fetch failed"))).toBeNull();
  });
});

describe("recycle outcomes against the chain (I10)", () => {
  it("a pool whose keeper liquidity was already pulled is done once its leftover tokens are claimed", async () => {
    const io = new FakeChain();
    // After a pull: no shares, and the side redeemPair could not pair off.
    io.add("pulled", { lp: { shares: 0n, excessYes: 0n, excessNo: 0n }, tokens: { yes: 0n, no: 101n }, side: "no" });
    const m = market("pulled");
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("done");
    expect(io.sent.map((s) => s.method)).toEqual(["claimWinnings"]);
    // A pull that closed the position: still done, still no error loop.
    const io2 = new FakeChain();
    io2.add("closed", { lp: null });
    const m2 = market("closed");
    expect(await recycleSeed(m2, io2, { nowMs: NOW_MS })).toBe("done");
    expect(io2.sent).toEqual([]);
  });

  it("reserves still in the pool are withdrawn with the shares, then claimed", async () => {
    const io = new FakeChain();
    io.add("p", { reserveYes: 7n, reserveNo: 9n, pendingNo: 1n, side: "yes" });
    const m = market("p");
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("done");
    expect(io.sent.map((s) => s.method)).toEqual(["withdrawAll", "claimWinnings"]);
    const p = io.pools.get("p")!;
    expect([p.lp?.shares, p.reserveYes, p.reserveNo, p.tokens.yes, p.tokens.no]).toEqual([0n, 0n, 0n, 0n, 0n]);
  });

  it("a refused withdraw falls back to claiming the residuals; tokens left behind keep it from done", async () => {
    const io = new FakeChain();
    io.add("p", { reserveYes: 7n, pendingYes: 2n });
    io.failures.withdrawAll = [{ ok: false, code: 6002, message: "MarketExpired" }];
    const m = market("p");
    // The residuals come back, but the reserves are still there for the keeper's shares: not done.
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("retry");
    expect(m.recycle?.lastError).toMatch(/reserves to release/);
    expect(io.sent.map((s) => s.method)).toEqual(["claimResiduals", "claimWinnings"]);
    // Next time the withdraw goes through.
    expect(await recycleSeed(m, io, { nowMs: NOW_MS + retryPauseMs(1) })).toBe("done");
  });

  it("is never recorded done while the chain still shows keeper tokens", async () => {
    const io = new FakeChain();
    io.add("p", { tokens: { yes: 3n, no: 0n } });
    io.claimWinnings = async () => ({ ok: true, sig: "landed-but-burned-nothing" });
    const m = market("p");
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("retry");
    expect(m.recycle?.lastError).toMatch(/still holds pool tokens/);
  });

  it("unresolved or already recycled pools are skipped", async () => {
    const io = new FakeChain();
    io.add("p");
    expect(await recycleSeed(market("p", { resolved: null }), io)).toBe("skip");
    expect(await recycleSeed(market("p", { residualsClaimed: true }), io)).toBe("skip");
  });
});

describe("picking and pacing", () => {
  it("pickRecycle takes pools resolved in the last 24 h, oldest attempt first, and skips those pausing", () => {
    const fresh = market("a");
    const tried = market("b", { recycle: { attempts: 3, lastAttemptMs: NOW_MS - 1000 } });
    const old = market("c", { endTs: NOW - 86_400 - 1 });
    const done = market("d", { residualsClaimed: true });
    const open = market("e", { resolved: null });
    expect(pickRecycle([tried, old, done, open, fresh], NOW_MS)?.pda).toBe("a");
    expect(pickRecycle([tried, old, done, open], NOW_MS)).toBeNull();
    expect(pickRecycle([tried], NOW_MS - 1000 + retryPauseMs(3))?.pda).toBe("b");
  });

  it("the pool that just resolved goes first, ahead of a backlog of older ones not tried yet (the smoke's 8r, 5 Dec 17:51 CST)", () => {
    // About 45 older resolutions adopted from chain, one per tick, while the smoke waited 45 ticks for its own.
    const backlog = Array.from({ length: 45 }, (_, i) => market(`old${i}`, { endTs: NOW - 80_000 + i * 60 }));
    const justResolved = market("new", { endTs: NOW - 2 });
    expect(pickRecycle([...backlog, justResolved], NOW_MS)?.pda).toBe("new");
    // A retry never jumps a pool not tried yet, however new it is.
    const retried = market("retried", { endTs: NOW - 1, recycle: { attempts: 1, lastAttemptMs: NOW_MS - retryPauseMs(1) } });
    expect(pickRecycle([retried, ...backlog], NOW_MS)?.pda).toBe("old44");
  });

  it("the pause grows from a minute to at most 30 minutes", () => {
    expect([1, 2, 3, 6, 50].map(retryPauseMs)).toEqual([60_000, 120_000, 240_000, 1_800_000, 1_800_000]);
  });

  it("recycleTick recycles one pool per tick and does not starve the others behind a failing one", async () => {
    const io = new FakeChain();
    io.add("bad", { pendingNo: 1n });
    io.add("good", { pendingNo: 1n });
    io.failures.claimResiduals = [ACCOUNT_NOT_INITIALIZED];
    // The failing pool resolved last, so it is picked first.
    const bad = market("bad");
    const good = market("good", { endTs: NOW - 700 });
    await recycleTick([bad, good], NOW_MS, io);
    expect(bad.residualsClaimed).toBeUndefined();
    await recycleTick([bad, good], NOW_MS + 2000, io);
    expect(good.residualsClaimed).toBe(true);
  });
});

describe("the daily sweeper", () => {
  const old = (pda: string, over: Partial<StoredMarket> = {}) => market(pda, { endTs: NOW - 2 * 86_400, ...over });

  it("visits resolved pools older than 24 h, each at most once a day", () => {
    const a = old("a");
    const b = old("b", { recycle: { attempts: 0, lastAttemptMs: 0, sweptMs: NOW_MS - 3600_000 } });
    const recent = market("r");
    expect(pickSweep([b, recent, a], NOW_MS)?.pda).toBe("a");
    expect(pickSweep([b, recent], NOW_MS)).toBeNull();
    expect(pickSweep([b], NOW_MS - 3600_000 + DAY_MS)?.pda).toBe("b");
  });

  it("an empty vault means nothing is owed: done", async () => {
    const io = new FakeChain();
    io.add("a", { vault: 0n });
    const a = old("a");
    expect(await sweepOne(a, io, NOW_MS)).toBe("done");
    expect(a.residualsClaimed).toBe(true);
    expect(a.recycle?.sweptMs).toBe(NOW_MS);
  });

  it("finds a pool an older keeper recorded as recycled after a failed claim, and recovers it", async () => {
    const io = new FakeChain();
    io.add("legacy", { tokens: { yes: 0n, no: 2_500_000n }, side: "no" });
    const legacy = old("legacy", { residualsClaimed: true });
    expect(await sweepOne(legacy, io, NOW_MS)).toBe("done");
    expect(io.sent.map((s) => s.method)).toEqual(["claimWinnings"]);
    expect(legacy.residualsClaimed).toBe(true);
    expect(io.pools.get("legacy")!.tokens.no).toBe(0n);
  });

  it("a recycled pool the chain confirms is left alone, with no transaction", async () => {
    const io = new FakeChain();
    io.add("ok");
    const ok = old("ok", { residualsClaimed: true });
    expect(await sweepOne(ok, io, NOW_MS)).toBe("done");
    expect(io.sent).toEqual([]);
  });

  it("an unavailable read is looked at again in about an hour, and changes nothing", async () => {
    const io = new FakeChain();
    io.add("x");
    io.readsFail = true;
    const x = old("x", { residualsClaimed: true });
    expect(await sweepOne(x, io, NOW_MS)).toBe("retry");
    expect(x.residualsClaimed).toBe(true);
    expect(pickSweep([x], NOW_MS + 59 * 60_000)).toBeNull();
    expect(pickSweep([x], NOW_MS + 60 * 60_000)?.pda).toBe("x");
  });

  it("recycleTick sweeps at most one old pool per SWEEP_EVERY_MS", async () => {
    const io = new FakeChain();
    io.add("a", { vault: 0n });
    io.add("b", { vault: 0n });
    const a = old("a");
    const b = old("b");
    await recycleTick([a, b], NOW_MS, io);
    await recycleTick([a, b], NOW_MS + 2000, io);
    expect([a.recycle?.sweptMs, b.recycle?.sweptMs]).toEqual([NOW_MS, undefined]);
    await recycleTick([a, b], NOW_MS + 10_000, io);
    expect(b.recycle?.sweptMs).toBe(NOW_MS + 10_000);
  });
});

/**
 * Block C's claim guard inside the recycle (keeper/claim-guard.ts), with the pool C measured on devnet:
 * 2kH6QH… held 500.285176 mUSDC against 500.285295 YES, the buyer's 500.285174 and 121 µ elsewhere.
 */
describe("the recycle never claims winnings ahead of a buyer", () => {
  const VAULT_RAW = 500_285_176n;
  const BUYER_YES = 500_285_174n;

  it("burns the 119 µYES the vault cannot back, claims the rest, and the buyer is still covered (I10 holds)", async () => {
    const io = new FakeChain();
    const p = io.add("short", { lp: null, tokens: { yes: 121n, no: 0n }, vault: VAULT_RAW, side: "yes", others: { yes: BUYER_YES, no: 0n } });
    const m = market("short", { resolved: { side: "yes", sig: "sig", ts: NOW - 500 } });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("done");
    } finally {
      log.mockRestore();
    }
    expect(io.sent.map((s) => s.method)).toEqual(["burn", "claimWinnings"]);
    expect(io.burned).toEqual([119n]);
    expect(p.vault).toBe(BUYER_YES);
    expect(m.residualsClaimed).toBe(true);
  });

  it("burns nothing when the vault covers every holder, or when the keeper holds only the losing side", async () => {
    const io = new FakeChain();
    io.add("covered", { lp: null, tokens: { yes: 121n, no: 0n }, vault: BUYER_YES + 121n, side: "yes", others: { yes: BUYER_YES, no: 0n } });
    io.add("losing", { lp: null, tokens: { yes: 0n, no: 4_518_365_839n }, vault: VAULT_RAW, side: "yes", others: { yes: BUYER_YES + 121n, no: 0n } });
    const yes = { resolved: { side: "yes" as const, sig: "sig", ts: NOW - 500 } };
    expect(await recycleSeed(market("covered", yes), io, { nowMs: NOW_MS })).toBe("done");
    expect(await recycleSeed(market("losing", yes), io, { nowMs: NOW_MS })).toBe("done");
    expect(io.sent.map((s) => s.method)).toEqual(["claimWinnings", "claimWinnings"]);
  });

  it("claims nothing when the supply cannot be read, and tries again later", async () => {
    const io = new FakeChain();
    io.add("unread", { lp: null, tokens: { yes: 121n, no: 0n }, vault: VAULT_RAW, side: "yes", others: { yes: BUYER_YES, no: 0n } });
    io.supplyFails = true;
    const m = market("unread", { resolved: { side: "yes", sig: "sig", ts: NOW - 500 } });
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("retry");
    expect(io.sent).toEqual([]);
    expect(m.residualsClaimed).toBeFalsy();
    expect(m.recycle?.lastError).toMatch(/the vault could not be checked/);
  });

  it("a burn that fails is retried later, and nothing is claimed past it", async () => {
    const io = new FakeChain();
    io.add("burnfail", { lp: null, tokens: { yes: 121n, no: 0n }, vault: VAULT_RAW, side: "yes", others: { yes: BUYER_YES, no: 0n } });
    io.failures.burn = [{ ok: false, code: null, message: "blockhash not found" }];
    const m = market("burnfail", { resolved: { side: "yes", sig: "sig", ts: NOW - 500 } });
    expect(await recycleSeed(m, io, { nowMs: NOW_MS })).toBe("retry");
    expect(io.sent).toEqual([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await recycleSeed(m, io, { nowMs: NOW_MS + 120_000 })).toBe("done");
    } finally {
      log.mockRestore();
    }
    expect(io.burned).toEqual([119n]);
  });
});

/**
 * YIELD_SPEC Y2: the house-book ledger (keeper/yield/ledger.ts) over Y1's waterfall.
 *
 *   filing     every book-wallet transaction lands in exactly one place (pool flow, house top-up, memo)
 *   settlement §2.6's numbers: inc = net premium + 0.8 × fee, pnl measured, owe = inc − pnl
 *   closes     idempotent, caught up once each after downtime, persisted round-trip, replayable
 *   T-I3       Σ NAV + reserve (+ what is in flight) = book wallet + seed at cost, within $0.01
 *   §2.4       seedCapAllows and seedCapBreach (global + per-asset) on the house book's capacity:
 *              unchanged at Boost ⅓, refuse at Boost 0 (T-U6)
 *   route      GET /api/yield/state: the book, or 503 with the reason (never zeros)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PolicyEvent } from "../src/lib/types";
import { BOOST_TARGET, EPOCH_SECS, LP_FEE_SHARE } from "../src/lib/yield/params";
import { serializeState } from "../src/lib/yield/waterfall";
import { GLOBAL_SEED_CAP_FRAC, seedCapAllows, seedCapBreach } from "../keeper/limits";
import type { YieldState } from "../src/lib/yield/state-types";
import {
  closeAtOrBefore,
  closeEpoch,
  deployedUsdc,
  dueCloses,
  epochMemo,
  fileTx,
  hashRecord,
  houseCapacity,
  lastClose,
  LedgerUnreadable,
  memoHash,
  readLedgerFile,
  reconcile,
  recordMatches,
  replayBook,
  settlePool,
  startLedger,
  writeLedgerFile,
  yieldStateOf,
  type LedgerData,
  type MarketView,
  type TxFacts,
} from "../keeper/yield/ledger";

const KEEPER = "KeeperWa11et1111111111111111111111111111111";
const MINT = "Mint111111111111111111111111111111111111111";
const BUYER = "Buyer11111111111111111111111111111111111111";
/** Fri Dec 4 2026, 15:00 UTC. */
const T0 = 1_796_396_400;
const D = EPOCH_SECS;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-yield-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const sig = (tag = "s") => `${tag}${(++n).toString().padStart(6, "0")}`;

function facts(p: Partial<TxFacts> & { usdcDelta: number; ts: number }): TxFacts {
  return { sig: sig(), keeperSigned: false, pmAmm: false, create: false, accountKeys: [], rentLamports: 0, memo: null, ...p };
}
const NO_SOL = { usd: null, ts: null };

function genesis(wallet = 1000, open: Array<{ pda: string; cost: number }> = []): LedgerData {
  return startLedger({ ts: T0, keeper: KEEPER, mint: MINT, walletUsdc: wallet, cursor: null, open });
}

/** A keeper pool created through the scan: seed out of the wallet, rent priced at $200/SOL. */
function create(d: LedgerData, pda: string, seed: number, ts: number) {
  return fileTx(
    d,
    facts({ ts, usdcDelta: -seed, keeperSigned: true, pmAmm: true, create: true, accountKeys: [KEEPER, pda], rentLamports: 27_800_000 }),
    { [pda]: pda },
    { usd: 200, ts },
  );
}

/** A buyer's swap on `pda`: the creator fee lands in the book wallet; the indexer saw the buy. */
function buy(d: LedgerData, events: PolicyEvent[], pda: string, gross: number, ts: number, yes = 0) {
  const fee = Math.round(gross * 0.01 * 1e6) / 1e6;
  const f = facts({ ts, usdcDelta: fee, pmAmm: true, accountKeys: [BUYER, pda, KEEPER] });
  fileTx(d, f, { [pda]: pda }, NO_SOL);
  events.push({ sig: f.sig, market: pda, wallet: BUYER, ts, kind: "buy", yes, usdc: gross });
  return fee;
}

function recover(d: LedgerData, pda: string, usdc: number, ts: number) {
  return fileTx(d, facts({ ts, usdcDelta: usdc, keeperSigned: true, pmAmm: true, accountKeys: [KEEPER, pda] }), { [pda]: pda }, NO_SOL);
}

const view = (pda: string, side: "yes" | "no", ts: number): MarketView => ({ pda, resolved: { side, sig: `resolve-${pda}`, ts } });

function settleNow(d: LedgerData, pda: string, side: "yes" | "no", events: PolicyEvent[], ts: number) {
  const p = d.pools[pda];
  p.claimedSeenTs = ts;
  p.settled = settlePool(p, view(pda, side, ts), events, KEEPER, ts);
  return p.settled;
}

const nav = (d: LedgerData) => d.book.safe.nav + d.book.boost.nav;

describe("genesis: the keeper's capital, labelled ⅔ Safe / ⅓ Boost", () => {
  it("wallet plus seed at cost in open pools, Boost = ⅓, share price 1, closes on the 00:00 UTC grid", () => {
    const d = genesis(900, [{ pda: "PoolA", cost: 100 }]);
    expect(nav(d)).toBeCloseTo(1000, 9);
    expect(d.book.boost.nav / nav(d)).toBeCloseTo(BOOST_TARGET, 6);
    expect(d.book.safe.shares).toBe(d.book.safe.nav);
    expect(lastClose(d)).toBe(closeAtOrBefore(T0));
    expect(d.pools.PoolA).toMatchObject({ basis: "genesis", cost: 100, close: null });
    expect(d.bookId).toMatch(/^[0-9a-f]{16}$/);
    expect(genesis(900, [{ pda: "PoolA", cost: 100 }]).bookId).toBe(d.bookId);
    expect(genesis(901, [{ pda: "PoolA", cost: 100 }]).bookId).not.toBe(d.bookId);
  });
});

describe("filing book-wallet transactions", () => {
  it("a create is a seed at cost with its rent; a stranger's swap is a creator fee; a keeper claim is recovered", () => {
    const d = genesis();
    create(d, "PoolB", 50, T0 + 10);
    expect(d.pools.PoolB).toMatchObject({ basis: "scanned", cost: 50, costSource: "create-tx" });
    expect(d.pools.PoolB.rent).toMatchObject({ sol: 0.0278, solUsd: 200, usdc: 5.56 });
    const events: PolicyEvent[] = [];
    buy(d, events, "PoolB", 10, T0 + 20);
    recover(d, "PoolB", 59.7, T0 + 400);
    expect(d.pools.PoolB.flows.map((f) => f.kind)).toEqual(["seed", "fee", "recovered"]);
    expect(d.outside).toEqual([]);
  });

  it("no pm-AMM call is a house top-up; a pm-AMM call on a pool nobody knows is deferred, not guessed", () => {
    const d = genesis();
    expect(fileTx(d, facts({ ts: T0 + 5, usdcDelta: 1000 }), {}, NO_SOL)).toBe("filed");
    expect(d.outside).toMatchObject([{ usdc: 1000, why: "outside", close: null }]);
    expect(fileTx(d, facts({ ts: T0 + 6, usdcDelta: 0.1, pmAmm: true, accountKeys: [BUYER, "Unknown"] }), {}, NO_SOL)).toBe("defer");
    expect(d.outside).toHaveLength(1);
  });

  it("money from a pool the book never carried (closed before genesis) is a stray top-up, not a pool", () => {
    const d = genesis();
    fileTx(d, facts({ ts: T0 + 5, usdcDelta: 80, keeperSigned: true, pmAmm: true, accountKeys: [KEEPER, "Old"] }), { Old: "Old" }, NO_SOL);
    expect(d.pools.Old).toBeUndefined();
    expect(d.outside).toMatchObject([{ usdc: 80, why: "stray", pda: "Old" }]);
  });

  it("a keeper-signed memo for this book's epoch is adopted as its memo signature", () => {
    const d = genesis();
    const e = closeEpoch(d, closeAtOrBefore(T0) + D);
    const m = facts({ ts: T0 + D + 10, usdcDelta: 0, keeperSigned: true, memo: `[110] ${epochMemo(d.bookId, e.record.closeTs, e.hash)}` });
    fileTx(d, m, {}, NO_SOL);
    expect(e.memoSig).toBe(m.sig);
  });

  it("the memo text carries book, close and hash, and is read back exactly", () => {
    const h = "ab".repeat(32);
    expect(memoHash(epochMemo("0123456789abcdef", 1_796_428_800, h))).toEqual({ book: "0123456789abcdef", closeTs: 1_796_428_800, hash: h });
    expect(memoHash(epochMemo("0123456789abcdef", 1_796_428_800, h, true))?.hash).toBe(h);
    expect(memoHash("ABG-TOUCH something else")).toBeNull();
  });
});

describe("settlement (§2.2 inputs from §2.6's sources)", () => {
  it("T-I1 shape: an untouched pool's inc is net premium + 0.8 × fee and owe is 0", () => {
    const d = genesis();
    const events: PolicyEvent[] = [];
    create(d, "PoolU", 100, T0 + 10);
    const fee = buy(d, events, "PoolU", 10, T0 + 20, 40);
    // NO wins: the keeper gets its seed back plus the premium the pool kept (10 less the 2% fee).
    recover(d, "PoolU", 100 + 10 - 2 * fee, T0 + 400);
    const s = settleNow(d, "PoolU", "no", events, T0 + 420);
    expect(s.fee).toBeCloseTo(0.1, 9);
    expect(s.premium).toBeCloseTo(9.8, 9);
    expect(s.input.inc).toBeCloseTo(9.8 + LP_FEE_SHARE * 0.1, 9);
    expect(s.input.inc - s.input.pnl).toBeCloseTo(0, 9);
    expect(s.input.proj).toBeCloseTo(0.02, 9);
    expect(s.sigs.premium).toHaveLength(1);
    expect(s.input.sigs).toContain(s.sigs.premium[0]);
  });

  it("T-I2 shape: a touched pool's owe is the YES claims paid", () => {
    const d = genesis();
    const events: PolicyEvent[] = [];
    create(d, "PoolT", 100, T0 + 10);
    const fee = buy(d, events, "PoolT", 10, T0 + 20, 50);
    // YES wins: the buyer's 50 YES pay $50 out of the pool.
    recover(d, "PoolT", 100 + 10 - 2 * fee - 50, T0 + 400);
    const s = settleNow(d, "PoolT", "yes", events, T0 + 420);
    expect(s.input.inc - s.input.pnl).toBeCloseTo(50, 9);
  });

  it("other LPs' liquidity scales the premium credited to the book; an under-indexed premium is lifted to the measured P&L", () => {
    const d = genesis();
    const events: PolicyEvent[] = [];
    create(d, "PoolL", 100, T0 + 10);
    events.push({ sig: sig(), market: "PoolL", wallet: BUYER, ts: T0 + 11, kind: "lp-deposit", yes: 0, usdc: 100 });
    buy(d, events, "PoolL", 10, T0 + 20);
    recover(d, "PoolL", 104.9, T0 + 400);
    const s = settleNow(d, "PoolL", "no", events, T0 + 420);
    expect(s.lpShare).toBeCloseTo(0.5, 9);
    expect(s.netPremium).toBeCloseTo(4.9, 9);
    expect(s.input.inc - s.input.pnl).toBeCloseTo(0, 9);

    const d2 = genesis();
    create(d2, "PoolM", 100, T0 + 10);
    recover(d2, "PoolM", 103, T0 + 400); // a buy the indexer never saw
    const s2 = settleNow(d2, "PoolM", "no", [], T0 + 420);
    expect(s2.incRaised).toBe(true);
    expect(s2.input.inc - s2.input.pnl).toBeCloseTo(0, 9);
    expect(s2.input.inc).toBeGreaterThanOrEqual(0);
  });

  it("a flow that arrives after a pool settled (but before its close) settles it again with the flow in", () => {
    const d = genesis();
    create(d, "PoolR", 100, T0 + 10);
    recover(d, "PoolR", 60, T0 + 400);
    settleNow(d, "PoolR", "no", [], T0 + 420);
    recover(d, "PoolR", 40, T0 + 430);
    expect(d.pools.PoolR.settled).toBeNull();
    expect(settleNow(d, "PoolR", "no", [], T0 + 450).recovered).toBe(100);
  });
});

describe("epoch closes", () => {
  it("each close runs once: a second run of the same close is refused, and booked pools never book again", () => {
    const d = genesis();
    const events: PolicyEvent[] = [];
    create(d, "P1", 100, T0 + 10);
    buy(d, events, "P1", 10, T0 + 20);
    recover(d, "P1", 109.8, T0 + 400);
    settleNow(d, "P1", "no", events, T0 + 420);
    const c1 = closeAtOrBefore(T0) + D;
    expect(dueCloses(lastClose(d), c1 + 5)).toEqual([c1]);
    const e1 = closeEpoch(d, c1);
    expect(e1.record.settled.map((p) => p.pool)).toEqual(["P1"]);
    expect(e1.record.created.map((p) => p.pool)).toEqual(["P1"]);
    expect(e1.record.totals.coupon).toBeGreaterThan(0);
    expect(dueCloses(lastClose(d), c1 + 5)).toEqual([]);
    expect(() => closeEpoch(d, c1)).toThrow();
    const e2 = closeEpoch(d, c1 + D);
    expect(e2.record.settled).toEqual([]);
    expect(e2.record.created).toEqual([]);
    expect(d.pools.P1.close).toBe(c1);
  });

  it("catch-up: a worker down over three closes runs each once, oldest first, and books late settlements after them", () => {
    const d = genesis();
    const events: PolicyEvent[] = [];
    create(d, "P2", 100, T0 + 10);
    buy(d, events, "P2", 20, T0 + 20);
    recover(d, "P2", 119.6, T0 + 400);
    // The worker went down before it saw the pool recycled, and came back three days later.
    const back = closeAtOrBefore(T0) + 3 * D + 5 * 3600;
    settleNow(d, "P2", "no", events, back);
    const due = dueCloses(lastClose(d), back);
    expect(due).toEqual([1, 2, 3].map((k) => closeAtOrBefore(T0) + k * D));
    for (const c of due) closeEpoch(d, c);
    expect(d.epochs.map((e) => e.record.epoch)).toEqual([1, 2, 3]);
    expect(d.epochs.every((e) => e.record.settled.length === 0)).toBe(true);
    // The pool's rent is booked by creation time: the first missed close.
    expect(d.epochs[0].record.created.map((c) => c.pool)).toEqual(["P2"]);
    expect(dueCloses(lastClose(d), back)).toEqual([]);
    const next = closeEpoch(d, closeAtOrBefore(back) + D);
    expect(next.record.settled.map((p) => p.pool)).toEqual(["P2"]);
  });

  it("persistence round-trip: write, read back identical, closes stay idempotent after a restart", () => {
    const d = genesis(1000, [{ pda: "G1", cost: 250 }]);
    const events: PolicyEvent[] = [];
    create(d, "P3", 100, T0 + 10);
    buy(d, events, "P3", 10, T0 + 20);
    fileTx(d, facts({ ts: T0 + 30, usdcDelta: 500 }), {}, NO_SOL);
    const c1 = closeAtOrBefore(T0) + D;
    closeEpoch(d, c1);
    const file = path.join(tmp, "round-trip", "keeper-store.yield-ledger.json");
    writeLedgerFile(file, d);
    expect(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    const back = readLedgerFile(file)!;
    expect(back).toEqual(JSON.parse(JSON.stringify(d)));
    expect(dueCloses(lastClose(back), c1 + 60)).toEqual([]);
    expect(() => closeEpoch(back, c1)).toThrow();
    expect(serializeState(replayBook(back))).toBe(serializeState(back.book));
  });

  it("a missing ledger reads as none; a damaged one is refused, never treated as empty", () => {
    expect(readLedgerFile(path.join(tmp, "nope.json"))).toBeNull();
    const bad = path.join(tmp, "bad.json");
    fs.writeFileSync(bad, "{ not json");
    expect(() => readLedgerFile(bad)).toThrow(LedgerUnreadable);
    fs.writeFileSync(bad, JSON.stringify({ version: 1 }));
    expect(() => readLedgerFile(bad)).toThrow(LedgerUnreadable);
  });

  it("T-I4 locally: every logged record hashes to its stored hash and the log replays to the book", () => {
    const d = genesis(2000);
    const events: PolicyEvent[] = [];
    create(d, "P4", 100, T0 + 10);
    buy(d, events, "P4", 10, T0 + 20, 40);
    recover(d, "P4", 69.8, T0 + 400);
    settleNow(d, "P4", "yes", events, T0 + 420);
    closeEpoch(d, closeAtOrBefore(T0) + D);
    closeEpoch(d, closeAtOrBefore(T0) + D + 3600, { forced: true });
    for (const e of d.epochs) {
      expect(recordMatches(e.record, e.hash)).toBe(true);
      expect(hashRecord(JSON.parse(JSON.stringify(e.record)))).toBe(e.hash);
    }
    expect(serializeState(replayBook(d))).toBe(serializeState(d.book));
    // Change one input by a micro-dollar and the hash changes.
    const tampered = JSON.parse(JSON.stringify(d.epochs[0].record));
    tampered.settled[0].inc += 1e-6;
    expect(hashRecord(tampered)).not.toBe(d.epochs[0].hash);
  });

  it("a touched pool's claims hit Boost, not Safe; the Safe coupon is still paid", () => {
    const d = genesis(3000);
    const events: PolicyEvent[] = [];
    create(d, "P5", 100, T0 + 10);
    buy(d, events, "P5", 10, T0 + 20, 60);
    recover(d, "P5", 49.8, T0 + 400);
    settleNow(d, "P5", "yes", events, T0 + 420);
    const s0 = d.book.safe.nav;
    const j0 = d.book.boost.nav;
    const e = closeEpoch(d, closeAtOrBefore(T0) + D);
    expect(e.record.totals.owe).toBeCloseTo(60, 6);
    expect(e.record.totals.boostNet).toBeLessThan(0);
    expect(d.book.boost.nav).toBeLessThan(j0);
    expect(d.book.safe.nav).toBeCloseTo(s0 + e.record.totals.coupon, 9);
  });

  it("house top-ups activate at the close; Safe takes only what the Safe-deposit gate allows, the rest is Boost", () => {
    const d = genesis(900);
    fileTx(d, facts({ ts: T0 + 30, usdcDelta: 300 }), {}, NO_SOL);
    const before = nav(d);
    const e = closeEpoch(d, closeAtOrBefore(T0) + D);
    expect(nav(d)).toBeCloseTo(before + 300, 6);
    expect(e.record.activated.reduce((a, x) => a + x.amount, 0)).toBeCloseTo(300, 6);
    expect(d.book.boost.nav).toBeGreaterThanOrEqual(0.5 * d.book.safe.nav - 1e-9);
    expect(d.outside[0].close).toBe(e.record.closeTs);
    // With Boost above its target now, the next top-up puts its ⅔ into Safe.
    fileTx(d, facts({ ts: e.record.closeTs + 30, usdcDelta: 30 }), {}, NO_SOL);
    const safe0 = d.book.safe.nav;
    closeEpoch(d, e.record.closeTs + D);
    expect(d.book.safe.nav - safe0).toBeCloseTo(20, 6);
  });

  it("deployed: the open seed when the keeper's store says which pools it still holds (/api/health's figure), else at cost until settled", () => {
    // Three pools of $1,000: one open, one the keeper pulled its liquidity from, one resolved (not yet settled).
    const d = genesis(5000, [
      { pda: "Open", cost: 1000 },
      { pda: "Pulled", cost: 1000 },
      { pda: "Resolved", cost: 1000 },
    ]);
    recover(d, "Pulled", 1003.2, T0 + 30);
    const holds = (pda: string) => pda === "Open";
    expect(deployedUsdc(d)).toBe(3000);
    expect(deployedUsdc(d, holds)).toBe(1000);
    const open = yieldStateOf(d, T0 + 60, holds).capacity;
    expect(open).toMatchObject({ deployedUsdc: 1000, basis: "open-seed" });
    expect(open.usedFrac).toBeCloseTo(1000 / open.capacityUsdc, 12);
    expect(yieldStateOf(d, T0 + 60).capacity).toMatchObject({ deployedUsdc: 3000, basis: "at-cost" });
    // Only the public figure changes: the book's own accounting (reconciliation) still carries every unsettled pool at cost.
    expect(reconcile(d, 5000 + 1003.2, T0 + 60).inPoolsUsdc).toBe(3000);
  });

  it("the keeper's own top-ups waiting for the next close are labelled as such, not as deposits (which are off)", () => {
    const d = genesis();
    fileTx(d, facts({ ts: T0 + 5, usdcDelta: 1000 }), {}, NO_SOL);
    fileTx(d, facts({ ts: T0 + 6, usdcDelta: -24.84 }), {}, NO_SOL);
    const s = yieldStateOf(d, T0 + 60) as YieldState & Record<string, unknown>;
    expect(s.pendingTopUpsUsdc).toBe(975.16);
    expect(s).not.toHaveProperty("pendingDepositsUsdc");
  });

  it("the public view is the YieldState contract, with no zeros made up", () => {
    const d = genesis(1200);
    const s = yieldStateOf(d, T0 + 60);
    expect(s.mode).toBe("house-book");
    expect(s.safe.nav + s.boost.nav).toBeCloseTo(1200, 6);
    expect(s.capacity.capacityUsdc).toBeCloseTo(1200, 6);
    expect(s.nextCloseTs).toBe(closeAtOrBefore(T0) + D);
    expect(s.epochs).toEqual([]);
    expect(s.safeDepositsOpen).toBe(true);
    expect(Object.values(s.params).every((v) => v !== undefined)).toBe(true);
  });
});

// ---- T-I3 ----------------------------------------------------------------------------

/** Deterministic PRNG for the random runs. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const cents = (x: number) => Math.round(x * 1e6) / 1e6;

describe("T-I3: Σ NAV + reserve (+ what is in flight) = book wallet + seed at cost, within $0.01, at every close", () => {
  it("holds over 300 random weeks of pools, fees, top-ups, payouts, settlements and closes", () => {
    let worst = 0;
    let closes = 0;
    for (let run = 0; run < 300; run++) {
      const r = rng(run + 1);
      let wallet = cents(500 + r() * 5000);
      const genesisPools = r() < 0.5 ? [{ pda: `G${run}`, cost: cents(50 + r() * 200) }] : [];
      const d = genesis(wallet, genesisPools);
      const events: PolicyEvent[] = [];
      const open: Record<string, { cost: number; yes: number; prem: number; t: number }> = {};
      for (const g of genesisPools) open[g.pda] = { cost: g.cost, yes: 0, prem: 0, t: T0 };
      let t = T0;
      let k = 0;
      const check = () => {
        const rec = reconcile(d, wallet, t);
        worst = Math.max(worst, Math.abs(rec.diff));
        expect(Math.abs(rec.diff)).toBeLessThanOrEqual(0.01);
      };
      check();
      while (t < T0 + 7 * D) {
        t += Math.floor(60 + r() * 9 * 3600);
        for (const c of dueCloses(lastClose(d), t)) {
          closeEpoch(d, c);
          closes++;
          // Every top-up and withdrawal before the close is booked by it: none is left pending.
          expect(d.outside.filter((o) => o.ts < c && o.close == null)).toEqual([]);
          check();
        }
        const x = r();
        const pools = Object.keys(open);
        if (x < 0.25 && wallet > 20) {
          const pda = `P${run}-${k++}`;
          const seed = cents(Math.min(wallet * 0.4, 10 + r() * 200));
          wallet = cents(wallet - seed);
          create(d, pda, seed, t);
          open[pda] = { cost: seed, yes: 0, prem: 0, t };
        } else if (x < 0.55 && pools.length) {
          const pda = pools[Math.floor(r() * pools.length)];
          const gross = cents(1 + r() * 40);
          const fee = buy(d, events, pda, gross, t, cents(gross * (1 + r() * 9)));
          wallet = cents(wallet + fee);
          open[pda].prem += gross - 2 * fee;
          open[pda].yes += events[events.length - 1].yes;
        } else if (x < 0.75 && pools.length) {
          const pda = pools[Math.floor(r() * pools.length)];
          const o = open[pda];
          const yes = r() < 0.3;
          const back = cents(Math.max(0, o.cost + o.prem - (yes ? Math.min(o.yes, o.cost + o.prem) : 0)));
          if (back > 0) recover(d, pda, back, t);
          wallet = cents(wallet + back);
          settleNow(d, pda, yes ? "yes" : "no", events, t + 30);
          delete open[pda];
        } else if (x < 0.85) {
          const top = cents(r() * 800);
          fileTx(d, facts({ ts: t, usdcDelta: top }), {}, NO_SOL);
          wallet = cents(wallet + top);
        } else if (x < 0.9 && wallet > 50) {
          const out = cents(Math.min(wallet * 0.2, nav(d) * 0.2, r() * 300));
          fileTx(d, facts({ ts: t, usdcDelta: -out }), {}, NO_SOL);
          wallet = cents(wallet - out);
        }
        check();
      }
      expect(serializeState(replayBook(d))).toBe(serializeState(d.book));
    }
    expect(closes).toBeGreaterThan(1000);
    expect(worst).toBeLessThanOrEqual(0.01);
  });
});

// ---- §2.4 capacity in seedCapAllows ------------------------------------------------------

describe("seedCapAllows on the house book's capacity (§2.4)", () => {
  it("at Boost ⅓ of the book, capacity equals the book, so every decision is today's", () => {
    for (const free of [0, 5, 37.5, 100, 999.99, 5000]) {
      for (const seeded of [0, 10, 250, 3999]) {
        const d = genesis(free, seeded > 0 ? [{ pda: "Open", cost: seeded }] : []);
        const cap = houseCapacity(d);
        expect(cap).toBeCloseTo(free + seeded, 6);
        for (const seed of [0, 1, 5, 50, 250, 1000, 4000]) {
          const today = seedCapAllows({ freeUsdc: free, seededOpenUsdc: seeded, newSeedUsdc: seed });
          expect(seedCapAllows({ freeUsdc: free, seededOpenUsdc: seeded, newSeedUsdc: seed, capacityUsdc: cap })).toBe(today);
        }
      }
    }
  });

  it("no house book yet (capacity null) keeps the wallet rule; capacity never lifts the cap above the wallet", () => {
    expect(seedCapAllows({ freeUsdc: 100, seededOpenUsdc: 0, newSeedUsdc: 80, capacityUsdc: null })).toBe(true);
    expect(seedCapAllows({ freeUsdc: 100, seededOpenUsdc: 0, newSeedUsdc: 81, capacityUsdc: 10_000 })).toBe(false);
    expect(GLOBAL_SEED_CAP_FRAC).toBe(0.8);
  });

  it("T-U6: Boost wiped (J = 0) ⇒ capacity 0 ⇒ seedCapAllows refuses every new pool", () => {
    const d = genesis(3000);
    const events: PolicyEvent[] = [];
    create(d, "Wipe", 1000, T0 + 10);
    buy(d, events, "Wipe", 10, T0 + 20, 1500);
    recover(d, "Wipe", 0, T0 + 400);
    settleNow(d, "Wipe", "yes", events, T0 + 420);
    closeEpoch(d, closeAtOrBefore(T0) + D);
    expect(d.book.boost.nav).toBe(0);
    expect(houseCapacity(d)).toBe(0);
    expect(yieldStateOf(d, T0 + D).capacity.capacityUsdc).toBe(0);
    for (const seed of [1, 5, 50]) {
      expect(seedCapAllows({ freeUsdc: 2000, seededOpenUsdc: 0, newSeedUsdc: seed, capacityUsdc: houseCapacity(d) })).toBe(false);
    }
  });

  it("Boost below its floor: capacity is Boost / 0.25, under the book", () => {
    const d = genesis(3000);
    const events: PolicyEvent[] = [];
    create(d, "Hit", 600, T0 + 10);
    buy(d, events, "Hit", 10, T0 + 20, 700);
    recover(d, "Hit", 0, T0 + 400);
    settleNow(d, "Hit", "yes", events, T0 + 420);
    closeEpoch(d, closeAtOrBefore(T0) + D);
    const b = d.book;
    expect(b.boost.nav).toBeGreaterThan(0);
    expect(b.boost.nav / (b.safe.nav + b.boost.nav)).toBeLessThan(0.25);
    expect(houseCapacity(d)).toBeCloseTo(b.boost.nav / 0.25, 6);
    expect(houseCapacity(d)).toBeLessThan(b.safe.nav + b.boost.nav);
  });
});

describe("seedCapBreach on the house book's capacity (§2.4, with Block C's per-asset cap)", () => {
  const SETS: Array<Array<{ symbol: string; seedUsdc: number }>> = [
    [],
    [{ symbol: "SOL", seedUsdc: 250 }],
    [
      { symbol: "SOL", seedUsdc: 1200 },
      { symbol: "BTC", seedUsdc: 800 },
    ],
    [
      { symbol: "SOL", seedUsdc: 999.99 },
      { symbol: "SOL", seedUsdc: 5 },
      { symbol: "ETH", seedUsdc: 37.5 },
    ],
  ];
  it("at Boost ⅓ of the book, every global and per-asset decision is today's", () => {
    let refusals = 0;
    for (const free of [0, 5, 37.5, 100, 999.99, 5000]) {
      for (const deployed of SETS) {
        const d = genesis(free, deployed.map((x, i) => ({ pda: `Open${i}`, cost: x.seedUsdc })));
        const cap = houseCapacity(d);
        for (const symbol of ["SOL", "BTC", "ETH"]) {
          for (const seedUsdc of [0, 1, 5, 50, 250, 1000, 4000]) {
            const today = seedCapBreach({ freeUsdc: free, deployed, next: { symbol, seedUsdc } });
            if (today) refusals += 1;
            expect(seedCapBreach({ freeUsdc: free, deployed, next: { symbol, seedUsdc }, capacityUsdc: cap })).toBe(today);
          }
        }
      }
    }
    expect(refusals).toBeGreaterThan(0); // the grid reaches both caps, not only easy yeses
  });
  it("null capacity (before genesis) keeps the wallet rule", () => {
    const deployed = [{ symbol: "SOL", seedUsdc: 300 }];
    for (const seedUsdc of [1, 100, 500, 900]) {
      expect(seedCapBreach({ freeUsdc: 700, deployed, next: { symbol: "BTC", seedUsdc }, capacityUsdc: null })).toBe(
        seedCapBreach({ freeUsdc: 700, deployed, next: { symbol: "BTC", seedUsdc } }),
      );
    }
  });
  it("T-U6: Boost at 0 gives capacity 0, and every new seed is refused", () => {
    const d = genesis(3000);
    const events: PolicyEvent[] = [];
    create(d, "Wipe", 1000, T0 + 10);
    buy(d, events, "Wipe", 10, T0 + 20, 1500);
    recover(d, "Wipe", 0, T0 + 400);
    settleNow(d, "Wipe", "yes", events, T0 + 420);
    closeEpoch(d, closeAtOrBefore(T0) + D);
    expect(houseCapacity(d)).toBe(0);
    for (const seedUsdc of [1, 5, 50]) {
      expect(seedCapBreach({ freeUsdc: 2000, deployed: [], next: { symbol: "SOL", seedUsdc }, capacityUsdc: houseCapacity(d) })).toBe("global");
      // the wallet alone would have allowed it
      expect(seedCapBreach({ freeUsdc: 2000, deployed: [], next: { symbol: "SOL", seedUsdc } })).toBeNull();
    }
  });
});

// ---- GET /api/yield/state (in-process fallback: no keeper worker) ---------------------------

describe("GET /api/yield/state without a keeper worker", () => {
  let GET: () => Promise<Response>;
  // The route module (and next/server) is imported once, cold, with no worker configured: that is
  // setup, so it gets its own time allowance; each test then only points the ledger path elsewhere.
  beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_KEEPER_URL", "");
    vi.resetModules();
    ({ GET } = await import("../src/app/api/yield/state/route"));
  }, 60_000);
  afterAll(() => {
    vi.unstubAllEnvs();
  });
  const call = async (file: string) => {
    vi.stubEnv("YIELD_LEDGER_PATH", file);
    const res = await GET();
    return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as Record<string, unknown> };
  };

  it("before genesis: 503 with the reason, not a book of zeros", async () => {
    const r = await call(path.join(tmp, "route-missing.json"));
    expect(r.status).toBe(503);
    expect(r.cache).toBe("no-store");
    expect(r.body).toEqual({ ok: false, error: expect.stringMatching(/not started/) });
  });

  it("a damaged ledger: 503 with the reason, and the file is left alone", async () => {
    const file = path.join(tmp, "route-damaged.json");
    fs.writeFileSync(file, "{ not json");
    const r = await call(file);
    expect(r.status).toBe(503);
    expect(r.body.ok).toBe(false);
    expect(r.body).not.toHaveProperty("safe");
    expect(fs.readFileSync(file, "utf8")).toBe("{ not json");
  });

  it("a readable ledger: the YieldState, cached by shared caches for 15 s", async () => {
    const file = path.join(tmp, "route-ok.json");
    writeLedgerFile(file, genesis(1500));
    const r = await call(file);
    expect(r.status).toBe(200);
    expect(r.cache).toBe("public, s-maxage=15, stale-while-revalidate=15");
    expect(r.body.mode).toBe("house-book");
    const safe = r.body.safe as { nav: number };
    const boost = r.body.boost as { nav: number };
    expect(safe.nav + boost.nav).toBeCloseTo(1500, 6);
  });
});

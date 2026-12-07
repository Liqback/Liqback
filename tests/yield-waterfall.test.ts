/**
 * YIELD_SPEC §5 for the Safe/Boost waterfall (Y1): T-U1..T-U7 with the spec's numbers,
 * P-W1..P-W9 as fast-check properties, and T-GOLD parity with the reference backtest's golden file
 * (tests/fixtures/yield, copied verbatim from the docs).
 *
 * Property runs: YIELD_PROP_RUNS, default 10,000 per property (the spec's minimum). To replay a
 * failure from a gate log, set YIELD_PROP_SEED to the seed fast-check printed.
 */
import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { seedCapAllows } from "../keeper/limits";
import { BOOST_FLOOR, EPOCH_SECS, KAPPA } from "../src/lib/yield/params";
import type { YieldEpochRecord } from "../src/lib/yield/state-types";
import {
  activeNav,
  canonicalJson,
  capacity,
  capacityAllows,
  DEFAULT_PARAMS,
  epochClose,
  initialBook,
  replayLedger,
  requestDeposit,
  requestWithdrawal,
  safeDepositAllowed,
  safeDepositRoom,
  seedRoom,
  serializeRecord,
  serializeState,
  settledPoolFromChain,
  sharePrice,
  toYieldEpochRecord,
  WaterfallInputError,
  type BookState,
  type CreatedPoolRent,
  type EpochRecord,
  type RentPayer,
  type SettledPool,
  type Tranche,
  type WaterfallParams,
} from "../src/lib/yield/waterfall";
import pw3Regressions from "./fixtures/yield/pw3-seed-215176509.json";
import golden from "./fixtures/yield/waterfall-golden.json";

const RUNS = Number(process.env.YIELD_PROP_RUNS ?? 10_000);
const SEED = process.env.YIELD_PROP_SEED ? Number(process.env.YIELD_PROP_SEED) : undefined;
const RUN_OPTS = SEED === undefined ? { numRuns: RUNS } : { numRuns: RUNS, seed: SEED };
const PROP_TIMEOUT = 600_000;
const TRANCHES: Tranche[] = ["safe", "boost"];

const house = (S: number, J: number): BookState => initialBook({ safeUsdc: S, boostUsdc: J, owner: "house" });
const pool = (id: string, inc: number, owe: number, proj = 0): SettledPool => ({ pool: id, inc, pnl: inc - owe, proj, sigs: [`sig-${id}`] });
const rent = (id: string, usdc: number): CreatedPoolRent => ({ pool: id, rent: usdc, sigs: [`sig-create-${id}`] });
const close = (s: BookState, pools: SettledPool[], rents: CreatedPoolRent[] = [], params: WaterfallParams = DEFAULT_PARAMS) =>
  epochClose(s, pools, rents, params, (s.epoch + 1) * EPOCH_SECS);
const LP: WaterfallParams = { ...DEFAULT_PARAMS, rentPayer: "lp" };
const PROJECT: WaterfallParams = { ...DEFAULT_PARAMS, rentPayer: "project" };
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A plain assertion for the property loops: `expect` costs too much at 10,000 runs × every state. */
function ok(cond: boolean, msg: () => string): asserts cond {
  if (!cond) throw new Error(msg());
}

describe("unit (YIELD_SPEC §5.1)", () => {
  it("uses the shared settings", () => {
    expect(DEFAULT_PARAMS.kappa).toBe(KAPPA);
    expect(DEFAULT_PARAMS.boostFloor).toBe(BOOST_FLOOR);
    expect(KAPPA).toBe(0.4);
    expect(BOOST_FLOOR).toBe(0.25);
  });

  it("T-U1: no claims: Safe gets the 40% coupon of its pro-rata share, Boost the rest", () => {
    const { state, record } = close(house(600, 300), [pool("a", 60, 0), pool("b", 40, 0)]);
    expect(record.totals.inc).toBe(100);
    expect(record.totals.coupon).toBeCloseTo(80 / 3, 9); // 0.4 × 100 × 600/900 = 26.667
    expect(state.safe.nav - 600).toBeCloseTo(80 / 3, 9);
    expect(state.boost.nav - 300).toBeCloseTo(220 / 3, 9); // 73.333
    expect(state.reserve).toBe(0);
    expect(state.safeDebt).toBe(0);
  });

  it("T-U2: claims below Boost: Boost −176.667, Safe +26.667", () => {
    const { state, record } = close(house(600, 300), [pool("a", 100, 250)]);
    expect(record.totals.owe).toBe(250);
    expect(state.safe.nav - 600).toBeCloseTo(80 / 3, 9);
    expect(state.boost.nav - 300).toBeCloseTo(-530 / 3, 9); // −176.667
    expect(record.totals.lossToSafe).toBe(0);
    expect(state.safeDebt).toBe(0);
  });

  it("T-U3: claims beyond Boost + reserve: Safe takes exactly the remainder and Sdebt records it", () => {
    // INC 100, OWE 500, project share 10 into the reserve the same epoch: 426.667 to cover.
    const { state, record } = close(house(600, 300), [pool("a", 100, 500, 10)]);
    expect(record.totals.reserveIn).toBe(10);
    expect(record.totals.lossToReserve).toBe(10);
    expect(record.totals.lossToBoost).toBe(300);
    expect(record.totals.lossToSafe).toBeCloseTo(350 / 3, 9); // 116.667
    expect(state.reserve).toBe(0);
    expect(state.boost.nav).toBe(0);
    expect(state.safe.nav).toBeCloseTo(510, 9); // 600 + 26.667 − 116.667
    expect(state.safeDebt).toBeCloseTo(350 / 3, 9);
  });

  it("T-U4: repayment: Boost's surplus goes to Safe until Sdebt = 0, then Boost earns again", () => {
    const hit = close(house(600, 300), [pool("a", 100, 500, 10)]).state;
    // Epoch 2: Boost at 0 has no weight, so the whole 40% coupon is Safe's; the 60 left repays Safe.
    const e2 = close(hit, [pool("b", 100, 0)]);
    expect(e2.record.totals.coupon).toBeCloseTo(40, 9);
    expect(e2.record.totals.repaid).toBeCloseTo(60, 9);
    expect(e2.state.boost.nav).toBe(0);
    expect(e2.state.safeDebt).toBeCloseTo(170 / 3, 9); // 56.667 still owed
    expect(e2.state.safe.nav).toBeCloseTo(610, 9);
    // Epoch 3: 120 of residual repays the last 56.667; Boost keeps 63.333.
    const e3 = close(e2.state, [pool("c", 200, 0)]);
    expect(e3.record.totals.repaid).toBeCloseTo(170 / 3, 9);
    expect(e3.state.safeDebt).toBe(0);
    expect(e3.state.safe.nav).toBeCloseTo(610 + 80 + 170 / 3, 9);
    expect(e3.state.boost.nav).toBeCloseTo(120 - 170 / 3, 9);
  });

  it("T-U5: RENT_PAYER=lp charges rent net of the project share to Boost; =project leaves LP NAVs alone", () => {
    const lp = close(house(600, 300), [pool("a", 0, 0, 1)], [rent("x", 5)], LP);
    expect(lp.record.totals.fromProj).toBe(1);
    expect(lp.record.totals.rentBook).toBe(4);
    expect(lp.state.boost.nav).toBe(296);
    expect(lp.state.safe.nav).toBe(600);
    expect(lp.state.reserve).toBe(0);

    const proj = close(house(600, 300), [pool("a", 0, 0, 1)], [rent("x", 5)], PROJECT);
    expect(proj.record.totals.rentBook).toBe(0);
    expect(proj.record.totals.rentProject).toBe(4);
    expect(proj.state.boost.nav).toBe(300);
    expect(proj.state.safe.nav).toBe(600);

    // A project share larger than the rent: the surplus goes to the first-loss reserve, either way.
    for (const params of [LP, PROJECT]) {
      const s = close(house(600, 300), [pool("a", 0, 0, 3)], [rent("x", 2)], params).state;
      expect(s.reserve).toBe(1);
      expect(s.boost.nav).toBe(300);
    }
    expect(DEFAULT_PARAMS.rentPayer).toBe("project"); // devnet
  });

  it("T-U6: capacity: J = 0 ⇒ capacity 0 ⇒ the seed cap refuses", () => {
    const noBoost = house(600, 0);
    expect(capacity(noBoost)).toBe(0);
    expect(seedRoom(noBoost, 0)).toBe(0);
    expect(capacityAllows(noBoost, 0, 1)).toBe(false);
    // The keeper's seed cap, fed capacity in place of its wallet balance (what Y2 wires in), refuses too.
    expect(seedCapAllows({ freeUsdc: capacity(noBoost) - 0, seededOpenUsdc: 0, newSeedUsdc: 1 })).toBe(false);

    const wiped = close(house(600, 300), [pool("a", 100, 500)]).state;
    expect(wiped.boost.nav).toBe(0);
    expect(capacity(wiped)).toBe(0);

    expect(capacity(house(600, 100))).toBe(400); // floor binds: 100 / 0.25
    expect(capacity(house(600, 300))).toBe(900); // the book binds
    expect(capacityAllows(house(600, 300), 800, 100)).toBe(true);
    expect(capacityAllows(house(600, 300), 800, 100.01)).toBe(false);

    // A Boost withdrawal request takes its shares out of capacity at once.
    const leaving = requestWithdrawal(house(600, 300), { id: "w", tranche: "boost", owner: "house", shares: 200, ts: 1, openPools: [] });
    expect(activeNav(leaving, "boost")).toBe(100);
    expect(capacity(leaving)).toBe(400);
  });

  it("T-U7: the Safe deposit gate refuses when J_active < 0.5 × S_active", () => {
    const thin = house(600, 299);
    expect(safeDepositAllowed(thin)).toBe(false);
    expect(() => requestDeposit(thin, { id: "d", tranche: "safe", owner: "ana", amount: 10, ts: 1, sig: null })).toThrow(/Safe is full/);
    // Boost deposits are always taken.
    expect(requestDeposit(thin, { id: "d", tranche: "boost", owner: "ana", amount: 10, ts: 1, sig: null }).pending).toHaveLength(1);

    const atRatio = house(600, 300);
    expect(safeDepositAllowed(atRatio)).toBe(true);
    expect(safeDepositAllowed(atRatio, 10)).toBe(false); // 300 < 0.5 × 610: Safe would pass the ratio

    const roomy = house(600, 310);
    expect(safeDepositRoom(roomy)).toBe(20);
    const one = requestDeposit(roomy, { id: "d1", tranche: "safe", owner: "ana", amount: 20, ts: 1, sig: null });
    expect(safeDepositRoom(one)).toBe(0); // pending Safe deposits count
    expect(() => requestDeposit(one, { id: "d2", tranche: "safe", owner: "bo", amount: 10, ts: 2, sig: null })).toThrow(/Safe is full/);
    expect(safeDepositAllowed(house(0, 0))).toBe(false); // no Boost, no Safe
  });
});

describe("share accounting (§2.2, §2.5)", () => {
  it("activates a pending deposit at the post-waterfall price, earning nothing from the epoch it waited in", () => {
    const s = requestDeposit(house(600, 300), { id: "d", tranche: "boost", owner: "ana", amount: 100, ts: 5, sig: "transfer" });
    expect(capacity(s)).toBe(900); // pending money is not deployed
    const { state, record } = close(s, [pool("a", 100, 0)]);
    const price = (300 + 220 / 3) / 300;
    expect(record.afterWaterfall.boost.sharePrice).toBeCloseTo(price, 12);
    expect(record.activated).toEqual([{ id: "d", tranche: "boost", owner: "ana", amount: 100, shares: 100 / price, price, sig: "transfer" }]);
    expect(sharePrice(state.boost)).toBeCloseTo(price, 12);
    expect(state.holders.find((h) => h.owner === "ana")?.boost).toBeCloseTo(100 / price, 9);
    expect(state.boost.principal).toBe(400);
  });

  it("keeps a withdrawal liable for the pools open at request and pays it after they settle", () => {
    const req = requestWithdrawal(house(600, 300), { id: "w", tranche: "boost", owner: "house", shares: 60, ts: 10, openPools: ["p", "q"] });
    const e1 = close(req, [pool("p", 10, 0)]);
    expect(e1.record.paid).toEqual([]);
    expect(e1.state.withdrawals[0].liableFor).toEqual(["q"]);
    // q settles badly: the queued shares eat their share of the loss, then are paid at that price.
    const e2 = close(e1.state, [pool("q", 10, 200)]);
    const price = e2.record.afterWaterfall.boost.sharePrice;
    expect(price).toBeLessThan(1);
    expect(e2.record.paid).toEqual([{ id: "w", tranche: "boost", owner: "house", shares: 60, amount: 60 * price, price, remainingShares: 0 }]);
    expect(e2.state.withdrawals).toEqual([]);
    expect(e2.state.boost.shares).toBeCloseTo(240, 9);
    expect(e2.state.boost.principal).toBeCloseTo(240, 9); // J0 falls pro rata
  });

  it("pays at most 50% of a tranche's NAV per close; the rest rolls at the next close's price", () => {
    const req = requestWithdrawal(house(600, 300), { id: "w", tranche: "safe", owner: "house", shares: 600, ts: 1, openPools: [] });
    const e1 = close(req, []);
    expect(e1.record.paid[0]).toMatchObject({ shares: 300, amount: 300, price: 1, remainingShares: 300 });
    expect(e1.state.safe.nav).toBe(300);
    const e2 = close(e1.state, [pool("a", 90, 0)]); // Safe earns a coupon first
    const p2 = e2.record.afterWaterfall.safe.sharePrice;
    expect(p2).toBeGreaterThan(1);
    expect(e2.record.paid[0].amount).toBeCloseTo(0.5 * e2.record.afterWaterfall.safe.nav, 9);
    expect(e2.record.paid[0].price).toBe(p2);
    expect(e2.state.withdrawals[0].shares).toBeCloseTo(150, 9);
  });

  it("never pays out a negative amount, even when claims run past the whole book", () => {
    // Inputs that break the capacity rule: 2,000 of claims against a 900 book.
    const req = requestWithdrawal(house(600, 300), { id: "w", tranche: "safe", owner: "house", shares: 100, ts: 1, openPools: [] });
    const { state, record } = close(req, [pool("a", 0, 2000)]);
    expect(record.afterWaterfall.safe.nav).toBe(-1100);
    expect(record.paid).toEqual([{ id: "w", tranche: "safe", owner: "house", shares: 100, amount: 0, price: 0, remainingShares: 0 }]);
    expect(state.safe.nav).toBe(-1100); // the shortfall is recorded, not hidden
  });

  it("sets a Safe NAV a float ulp below 0 to exactly 0, and keeps a real shortfall", () => {
    const dust = close(house(0.3, 0), [pool("a", 0, 0.1 + 0.2)]); // 0.3 − 0.30000000000000004
    expect(dust.record.totals.lossToSafe).toBe(0.1 + 0.2);
    expect(Object.is(dust.state.safe.nav, 0)).toBe(true);
    expect(close(house(0.3, 0), [pool("a", 0, 0.31)]).state.safe.nav).toBeCloseTo(-0.01, 12);
  });

  it("with deployedUsdc, pays withdrawals only from tranche money outside the pools", () => {
    // 600 + 300 with 850 out in pools: 50 is free. Safe queued 100 at price 1; the 50% gate allows 300.
    const req = requestWithdrawal(house(600, 300), { id: "w", tranche: "safe", owner: "house", shares: 100, ts: 1, openPools: [] });
    const e1 = epochClose(req, [], [], DEFAULT_PARAMS, EPOCH_SECS, 850);
    expect(e1.record.paid).toEqual([{ id: "w", tranche: "safe", owner: "house", shares: 50, amount: 50, price: 1, remainingShares: 50 }]);
    expect(e1.record.deployedUsdc).toBe(850);
    expect(e1.state.safe.nav + e1.state.boost.nav).toBe(850); // the pools can lose every cent and no NAV goes below 0
    // Without it (the house ledger, whose withdrawals have already left the wallet) the close pays in full, as before.
    const e0 = epochClose(req, [], [], DEFAULT_PARAMS, EPOCH_SECS);
    expect(e0.record.paid[0]).toMatchObject({ shares: 100, amount: 100, remainingShares: 0 });
    expect("deployedUsdc" in e0.record).toBe(false);
    // Deposits activating now are free money too.
    const dep = requestDeposit(req, { id: "d", tranche: "boost", owner: "ana", amount: 30, ts: 2, sig: null });
    expect(epochClose(dep, [], [], DEFAULT_PARAMS, EPOCH_SECS, 850).record.paid[0].amount).toBe(80);
    expect(() => epochClose(req, [], [], DEFAULT_PARAMS, EPOCH_SECS, -1)).toThrow(/deployedUsdc/);
  });

  it("recapitalises a wiped Boost: old shares are cancelled, the new money starts at price 1", () => {
    const q = requestWithdrawal(house(600, 300), { id: "w", tranche: "boost", owner: "house", shares: 100, ts: 1, openPools: ["p"] });
    const wiped = close(q, [pool("a", 100, 500)]).state;
    expect(wiped.boost.nav).toBe(0);
    const d = requestDeposit(wiped, { id: "d", tranche: "boost", owner: "ana", amount: 50, ts: EPOCH_SECS + 1, sig: null });
    const { state, record } = close(d, []);
    expect(record.cancelledShares.boost).toBe(300);
    expect(record.paid).toEqual([{ id: "w", tranche: "boost", owner: "house", shares: 100, amount: 0, price: 0, remainingShares: 0 }]);
    expect(record.activated[0]).toMatchObject({ owner: "ana", shares: 50, price: 1 });
    expect(state.boost).toEqual({ nav: 50, principal: 50, shares: 50 });
    expect(state.holders).toEqual([
      { owner: "ana", safe: 0, boost: 50 },
      { owner: "house", safe: 600, boost: 0 },
    ]);
  });

  it("refuses bad requests and closes", () => {
    const s = house(600, 300);
    expect(() => requestDeposit(s, { id: "d", tranche: "boost", owner: "ana", amount: 9.99, ts: 1, sig: null })).toThrow(WaterfallInputError);
    expect(() => requestWithdrawal(s, { id: "w", tranche: "boost", owner: "ana", shares: 1, ts: 1, openPools: [] })).toThrow(/holds 0/);
    expect(() => requestWithdrawal(s, { id: "w", tranche: "boost", owner: "house", shares: 301, ts: 1, openPools: [] })).toThrow(/holds 300/);
    const w = requestWithdrawal(s, { id: "w", tranche: "boost", owner: "house", shares: 1, ts: 1, openPools: [] });
    expect(() => requestWithdrawal(w, { id: "w2", tranche: "boost", owner: "house", shares: 1, ts: 2, openPools: [] })).toThrow(/one open withdrawal/);
    expect(() => close(s, [pool("a", Number.NaN, 0)])).toThrow(/finite/);
    expect(() => close(s, [pool("a", -1, 0)])).toThrow(/≥ 0/);
    expect(() => close(s, [pool("a", 1, 0), pool("a", 1, 0)])).toThrow(/twice/);
    const after = close(s, []).state;
    expect(() => epochClose(after, [], [], DEFAULT_PARAMS, after.lastCloseTs ?? 0)).toThrow(/time order/);
    expect(() => close(s, [], [], { ...DEFAULT_PARAMS, kappa: 1.5 })).toThrow(/kappa/);
  });

  it("never mutates its inputs", () => {
    const s = requestDeposit(house(600, 300), { id: "d", tranche: "boost", owner: "ana", amount: 50, ts: 1, sig: null });
    const frozen = serializeState(s);
    const pools = [pool("a", 100, 500, 10)];
    const poolsBefore = canonicalJson(pools);
    close(s, pools);
    expect(serializeState(s)).toBe(frozen);
    expect(canonicalJson(pools)).toBe(poolsBefore);
  });
});

describe("chain inputs, contract and proof", () => {
  it("derives inc, pnl and proj from what the keeper measures (LP_FEE_SHARE 0.8)", () => {
    const p = settledPoolFromChain({ pool: "m", netPremiumUsdc: 3, seedUsdc: 250, recoveredUsdc: 241, creatorFeeUsdc: 0.5, sigs: ["r"] });
    expect(p.inc).toBeCloseTo(3.4, 12);
    expect(p.pnl).toBeCloseTo(-8.6, 12);
    expect(p.proj).toBeCloseTo(0.1, 12);
    const { record } = close(house(600, 300), [p]);
    expect(record.settled[0].owe).toBeCloseTo(12, 12); // claims = inc − pnl
  });

  it("fills the /api/yield/state epoch record", () => {
    const { record } = close(house(600, 300), [pool("a", 100, 250, 2)], [rent("b", 1.5)]);
    const hash = sha256(serializeRecord(record));
    const entry: YieldEpochRecord = toYieldEpochRecord(record, hash);
    expect(entry).toEqual({
      closeTs: EPOCH_SECS,
      pools: 1,
      inc: 100,
      owe: 250,
      coupon: record.totals.coupon,
      boostNet: record.totals.boostNet,
      rent: 1.5,
      reserveIn: 0.5,
      hash,
      memoSig: null,
    });
    expect(record.totals.boostNet).toBeCloseTo(100 - 80 / 3 - 250, 9);
  });

  it("serialises canonically: key order doesn't matter, junk is refused", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: null, c: "x" }], u: undefined })).toBe('{"a":[2,{"c":"x","d":null}],"b":1}');
    expect(canonicalJson({ a: -0 })).toBe('{"a":0}');
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(/non-finite/);
    expect(() => canonicalJson({ a: Infinity })).toThrow(/non-finite/);
    expect(() => canonicalJson({ a: new Map() })).toThrow(/plain object/);
    expect(() => canonicalJson([undefined])).toThrow(/undefined/);
  });

  it("replay refuses a doctored record", () => {
    const genesis = house(600, 300);
    const { record } = close(genesis, [pool("a", 100, 0)]);
    expect(serializeState(replayLedger(genesis, [record]))).toBe(serializeState(close(genesis, [pool("a", 100, 0)]).state));
    const doctored: EpochRecord = JSON.parse(serializeRecord(record));
    doctored.totals.coupon += 0.01;
    expect(() => replayLedger(genesis, [doctored])).toThrow(/diverges/);
  });
});

// ---------------------------------------------------------------------------------------------
// Properties (§5.2): random epochs, 0–20 pools each, inc_p ≥ 0, 0 ≤ owe_p ≤ seed_p + inc_p,
// random deposits and withdrawals. Pools only open within capacity, as the keeper's seed cap will.
// ---------------------------------------------------------------------------------------------

const OWNERS = ["house", "ana", "bo", "cy"] as const;

interface PoolPlan {
  seedFrac: number;
  incRate: number;
  oweFrac: number;
  projRate: number;
  rent: number;
  life: number;
}
interface FlowPlan {
  who: number;
  tranche: Tranche;
  x: number;
}
interface EpochPlan {
  pools: PoolPlan[];
  deposits: FlowPlan[];
  withdrawals: FlowPlan[];
}
interface Scenario {
  safe0: number;
  boost0: number;
  rentPayer: RentPayer;
  epochs: EpochPlan[];
}

// Amounts in micro-USDC and rates in parts per million, like on-chain values; integers generate
// about twice as fast as doubles and still hit the bounds (0, the maximum) first.
const usdc = (max: number) => fc.integer({ min: 0, max: Math.round(max * 1e6) }).map((m) => m / 1e6);
const ppm = (max: number) => fc.integer({ min: 0, max: Math.round(max * 1e6) }).map((m) => m / 1e6);
const unit = ppm(1);
const flow = (x: fc.Arbitrary<number>) =>
  fc.record({ who: fc.integer({ min: 0, max: OWNERS.length - 1 }), tranche: fc.constantFrom<Tranche>("safe", "boost"), x });
const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  safe0: usdc(100_000),
  boost0: usdc(50_000),
  rentPayer: fc.constantFrom<RentPayer>("project", "lp"),
  epochs: fc.array(
    fc.record({
      pools: fc.array(
        fc.record({
          seedFrac: ppm(1.25), // above 1 asks for more than capacity
          incRate: ppm(0.5),
          oweFrac: fc.oneof(fc.constant(0), fc.constant(1), unit),
          projRate: ppm(0.05),
          rent: usdc(5),
          life: fc.integer({ min: 0, max: 2 }),
        }),
        { maxLength: 20 },
      ),
      deposits: fc.array(flow(usdc(20_000)), { maxLength: 3 }),
      withdrawals: fc.array(flow(fc.oneof(fc.constant(1), unit)), { maxLength: 3 }),
    }),
    { minLength: 1, maxLength: 6 },
  ),
});

interface Close {
  input: BookState;
  settled: SettledPool[];
  created: CreatedPoolRent[];
  closeTs: number;
  /** Seed in every pool open as the close began, plus this epoch's held rent: what it may not pay out. */
  deployed: number;
  record: EpochRecord;
  output: BookState;
}
interface SeedCheck {
  state: BookState;
  deployed: number;
  seed: number;
  allowed: boolean;
}
interface Trace {
  params: WaterfallParams;
  genesis: BookState;
  closes: Close[];
  /** Every state the book passed through, requests included. */
  states: BookState[];
  /** Pool id → index of the close it settled at. */
  settledAt: Map<string, number>;
  /** Withdrawal id → pools open when it was requested. */
  liable: Map<string, string[]>;
  seedChecks: SeedCheck[];
  sumOwe: number;
  sumSeed: number;
  sumInc: number;
  /** Total money that ever came into the book: a scale for float tolerances. */
  scale: number;
}

interface OpenPool {
  seed: number;
  inc: number;
  owe: number;
  proj: number;
  settleAt: number;
}

/** `guard: false` runs the closes without `deployedUsdc`, as before the payout guard, to show what it stops. */
function simulate(sc: Scenario, guard = true): Trace {
  const params: WaterfallParams = { ...DEFAULT_PARAMS, rentPayer: sc.rentPayer };
  const genesis = house(sc.safe0, sc.boost0);
  const t: Trace = {
    params,
    genesis,
    closes: [],
    states: [genesis],
    settledAt: new Map(),
    liable: new Map(),
    seedChecks: [],
    sumOwe: 0,
    sumSeed: 0,
    sumInc: 0,
    scale: sc.safe0 + sc.boost0,
  };
  let state = genesis;
  const open = new Map<string, OpenPool>();
  sc.epochs.forEach((plan, e) => {
    const t0 = e * EPOCH_SECS + 1;
    plan.withdrawals.forEach((w, i) => {
      const owner = OWNERS[w.who];
      const free = state.holders.find((h) => h.owner === owner)?.[w.tranche] ?? 0;
      if (!(free > 0) || state.withdrawals.some((q) => q.owner === owner && q.tranche === w.tranche)) return;
      const shares = w.x >= 1 ? free : free * w.x;
      if (!(shares > 0)) return;
      const id = `w${e}-${i}`;
      const openPools = [...open.keys()];
      state = requestWithdrawal(state, { id, tranche: w.tranche, owner, shares, ts: t0 + i, openPools }, params);
      t.liable.set(id, openPools);
      t.states.push(state);
    });
    plan.deposits.forEach((d, i) => {
      const amount = Math.max(params.minDepositUsdc, d.x);
      const req = { id: `d${e}-${i}`, tranche: d.tranche, owner: OWNERS[d.who], amount, ts: t0 + 10 + i, sig: `sig-d${e}-${i}` };
      if (d.tranche === "safe" && !safeDepositAllowed(state, amount, params)) {
        let refused = false;
        try {
          requestDeposit(state, req, params);
        } catch (err) {
          refused = err instanceof WaterfallInputError && /Safe is full/.test(err.message);
        }
        ok(refused, () => "a Safe deposit past the gate was accepted");
        return;
      }
      state = requestDeposit(state, req, params);
      t.scale += amount;
      t.states.push(state);
    });
    const created: CreatedPoolRent[] = [];
    let rentHeld = 0; // book-paid rent of this epoch's pools: held back from capacity until charged
    plan.pools.forEach((p, i) => {
      const id = `p${e}-${i}`;
      const bookRent = params.rentPayer === "lp" ? p.rent : 0;
      let deployed = rentHeld + bookRent;
      for (const o of open.values()) deployed += o.seed;
      const seed = p.seedFrac * seedRoom(state, deployed, params);
      const allowed = capacityAllows(state, deployed, seed, params);
      t.seedChecks.push({ state, deployed, seed, allowed });
      if (!allowed) return;
      const inc = seed * p.incRate;
      const owe = (seed + inc) * p.oweFrac;
      open.set(id, { seed, inc, owe, proj: inc * p.projRate, settleAt: e + p.life });
      created.push(rent(id, p.rent));
      rentHeld += bookRent;
      t.sumSeed += seed;
    });
    let deployed = rentHeld; // the seed cap's own measure, as the close begins
    for (const o of open.values()) deployed += o.seed;
    const settled: SettledPool[] = [];
    for (const [id, o] of open) {
      if (o.settleAt > e) continue;
      settled.push({ pool: id, inc: o.inc, pnl: o.inc - o.owe, proj: o.proj, sigs: [`sig-settle-${id}`] });
      t.settledAt.set(id, e);
      t.sumOwe += o.owe;
      t.sumInc += o.inc;
      open.delete(id);
    }
    const closeTs = (e + 1) * EPOCH_SECS;
    const out = epochClose(state, settled, created, params, closeTs, guard ? deployed : undefined);
    t.closes.push({ input: state, settled, created, closeTs, deployed, record: out.record, output: out.state });
    state = out.state;
    t.states.push(state);
  });
  return t;
}

const tol = (scale: number) => 1e-9 * Math.max(1, scale);
const prop = (check: (t: Trace, sc: Scenario) => void) =>
  fc.assert(
    fc.property(scenarioArb, (sc) => check(simulate(sc), sc)),
    RUN_OPTS,
  );

/** P-W3: claims ≤ capital deployed + income, and S, J, R, Sdebt never below 0. */
function checkBoundedPayouts(t: Trace): void {
  const eps = tol(t.scale + t.sumSeed + t.sumInc);
  ok(t.sumOwe <= t.sumSeed + t.sumInc + eps, () => `claims ${t.sumOwe} > seed ${t.sumSeed} + income ${t.sumInc}`);
  for (const s of t.states) {
    // Exactly 0 or more: a NAV a float ulp below 0 would show on a page as "-0.00".
    ok(s.safe.nav >= 0 && s.boost.nav >= 0 && s.reserve >= 0 && s.safeDebt >= 0, () => `below 0: ${serializeState(s)}`);
    for (const tr of TRANCHES) {
      // Every share is someone's: free balances + queued = outstanding.
      let held = 0;
      for (const h of s.holders) held += h[tr];
      for (const q of s.withdrawals) if (q.tranche === tr) held += q.shares;
      ok(Math.abs(held - s[tr].shares) <= 1e-9 * Math.max(1, s[tr].shares), () => `${tr}: held ${held} vs outstanding ${s[tr].shares}`);
    }
  }
}

describe(`properties (YIELD_SPEC §5.2), ${RUNS} runs each`, () => {
  it(
    "P-W1 conservation: ΔS + ΔJ + ΔR = INC − OWE − rentBook + reserveIn",
    () =>
      prop((t) => {
        for (const { record: r } of t.closes) {
          const d =
            r.afterWaterfall.safe.nav - r.before.safe.nav + (r.afterWaterfall.boost.nav - r.before.boost.nav) + (r.afterWaterfall.reserve - r.before.reserve);
          const want = r.totals.inc - r.totals.owe - r.totals.rentBook + r.totals.reserveIn;
          ok(Math.abs(d - want) <= tol(t.scale + r.totals.inc + Math.abs(r.totals.owe)), () => `epoch ${r.epoch}: Δ ${d} vs ${want}`);
        }
      }),
    PROP_TIMEOUT,
  );

  it(
    "P-W2 seniority: Safe only falls in a close that leaves Boost and the reserve at exactly 0",
    () =>
      prop((t) => {
        for (const { record: r } of t.closes) {
          if (r.afterWaterfall.safe.nav < r.before.safe.nav) {
            ok(r.afterWaterfall.boost.nav === 0 && r.afterWaterfall.reserve === 0, () => `epoch ${r.epoch}: Safe fell with J ${r.afterWaterfall.boost.nav}, R ${r.afterWaterfall.reserve}`);
          }
          if (r.totals.lossToSafe > 0) ok(r.totals.lossToBoost === r.before.boost.nav, () => `epoch ${r.epoch}: Safe hit before all of Boost`);
        }
      }),
    PROP_TIMEOUT,
  );

  it("P-W3 bounded payouts: claims ≤ capital deployed + income, and S, J, R, Sdebt never below 0", () => prop(checkBoundedPayouts), PROP_TIMEOUT);

  it("P-W3 regression, fast-check seed 215176509: a queued Safe withdrawal never takes seed still in an open pool", () => {
    // `gate` is the run the nightly gate hit, `shrunk` fast-check's smallest form of it. In `gate`
    // the house queues all its Safe at epoch 1, and the 50% payout gate pays half at close 2.
    // Close 3 settles pools at a heavy loss to Boost and still pays Safe its coupon, so the queued
    // half is worth 25,305 against 24,860 of tranche money outside the pools. Close 4's pools then
    // lose their whole seed. Paid in full at close 3, Safe ends at −316.45; with the guard, close 3
    // pays the 24,860 and rolls the rest, and close 4 leaves Safe above 0.
    const cases = pw3Regressions as unknown as { seed: number; gate: Scenario; shrunk: Scenario };
    expect(cases.seed).toBe(215176509);
    for (const sc of [cases.gate, cases.shrunk]) {
      checkBoundedPayouts(simulate(sc));
      const unguarded = simulate(sc, false);
      expect(Math.min(...unguarded.states.map((s) => s.safe.nav))).toBeLessThan(0);
    }
    const t = simulate(cases.gate);
    const c3 = t.closes[2];
    const free = c3.input.safe.nav + c3.input.boost.nav - c3.deployed;
    expect(c3.record.paid).toHaveLength(1);
    expect(c3.record.paid[0].tranche).toBe("safe");
    expect(c3.record.paid[0].amount).toBeCloseTo(free, 6);
    expect(c3.record.paid[0].amount).toBeLessThan(0.5 * c3.record.afterWaterfall.safe.nav); // the guard held it back, not the gate
    expect(c3.record.paid[0].remainingShares).toBeGreaterThan(0);
    expect(c3.record.deployedUsdc).toBe(c3.deployed);
    const c4 = t.closes[3].record;
    expect(c4.totals.lossToSafe).toBeGreaterThan(0);
    expect(c4.after.safe.nav).toBeGreaterThan(0);
    expect(Math.min(...simulate(cases.gate, false).states.map((s) => s.safe.nav))).toBeCloseTo(-316.447512580482, 6);
  });

  it(
    "P-W4 monotonic: raising an owe_p never raises S or J; raising an inc_p never lowers them",
    () =>
      fc.assert(
        fc.property(
          scenarioArb,
          fc.nat(),
          fc.nat(),
          fc.double({ min: 0, max: 10_000, noNaN: true }),
          fc.boolean(),
          (sc, ei, pi, delta, raiseOwe) => {
            const t = simulate(sc);
            const withPools = t.closes.filter((c) => c.settled.length > 0);
            if (withPools.length === 0) return;
            const c = withPools[ei % withPools.length];
            const j = pi % c.settled.length;
            const bumped = c.settled.map((p, k) =>
              k !== j ? p : raiseOwe ? { ...p, pnl: p.pnl - delta } : { ...p, inc: p.inc + delta, pnl: p.pnl + delta },
            );
            const base = c.record;
            const b = epochClose(c.input, bumped, c.created, t.params, c.closeTs, c.deployed).record;
            const eps = tol(t.scale + delta + base.totals.inc);
            for (const tr of TRANCHES) {
              for (const at of ["afterWaterfall", "after"] as const) {
                const moved = b[at][tr].nav - base[at][tr].nav;
                ok(raiseOwe ? moved <= eps : moved >= -eps, () => `${raiseOwe ? "owe" : "inc"} +${delta} moved ${tr} ${at} by ${moved}`);
              }
            }
          },
        ),
        RUN_OPTS,
      ),
    PROP_TIMEOUT,
  );

  it(
    "P-W5 coupon: 0 ≤ coupon ≤ KAPPA × INC, and 0 when INC is 0",
    () =>
      prop((t) => {
        for (const { record: r } of t.closes) {
          const c = r.totals.coupon;
          ok(c >= 0 && c <= r.params.kappa * r.totals.inc, () => `coupon ${c} outside [0, ${r.params.kappa * r.totals.inc}]`);
          if (r.totals.inc === 0) ok(c === 0, () => `coupon ${c} with no income`);
        }
      }),
    PROP_TIMEOUT,
  );

  it(
    "P-W6 capacity: new seed is never > min(S_active + J_active, J_active / 0.25) − deployed",
    () =>
      prop((t) => {
        for (const { state: s, deployed, seed, allowed } of t.seedChecks) {
          // Active capital, worked out here from the raw book rather than with the module's helpers.
          const active = (tr: Tranche) => {
            const b = s[tr];
            const queued = s.withdrawals.filter((q) => q.tranche === tr).reduce((a, q) => a + q.shares, 0);
            if (!(b.nav > 0)) return 0;
            return queued > 0 ? (b.shares > queued ? b.nav * ((b.shares - queued) / b.shares) : 0) : b.nav;
          };
          const sa = active("safe");
          const ja = active("boost");
          if (allowed) ok(ja > 0 && seed <= Math.min(sa + ja, ja / 0.25) - deployed, () => `seed ${seed} past capacity (S ${sa}, J ${ja}, deployed ${deployed})`);
          if (ja === 0) ok(!allowed, () => "a pool opened with no active Boost");
        }
      }),
    PROP_TIMEOUT,
  );

  it(
    "P-W7 no dilution: deposits and withdrawals at the epoch price leave other holders' price and shares unchanged",
    () =>
      prop((t) => {
        for (const { input, record: r, output } of t.closes) {
          for (const tr of TRANCHES) {
            const p0 = r.afterWaterfall[tr].sharePrice;
            if (r.cancelledShares[tr] === 0 && r.afterWaterfall[tr].shares > 0 && r.after[tr].shares > 0) {
              const p1 = r.after[tr].sharePrice;
              ok(Math.abs(p1 - p0) <= 1e-9 * Math.max(1, p0), () => `epoch ${r.epoch} ${tr}: price ${p0} → ${p1}`);
            }
            const fresh = r.cancelledShares[tr] > 0 || r.afterWaterfall[tr].shares === 0;
            for (const a of r.activated) if (a.tranche === tr) ok(a.price === (fresh ? 1 : p0), () => `deposit ${a.id} at ${a.price}, not ${p0}`);
            for (const p of r.paid) if (p.tranche === tr && p.price !== 0) ok(p.price === p0, () => `withdrawal ${p.id} at ${p.price}, not ${p0}`);
          }
          // Holders who didn't deposit keep exactly their free shares.
          const depositors = new Set(r.activated.map((a) => a.owner));
          for (const h of input.holders) {
            if (depositors.has(h.owner)) continue;
            const o = output.holders.find((x) => x.owner === h.owner) ?? { safe: 0, boost: 0 };
            for (const tr of TRANCHES) if (r.cancelledShares[tr] === 0) ok(o[tr] === h[tr], () => `${h.owner}'s ${tr} shares moved`);
          }
        }
      }),
    PROP_TIMEOUT,
  );

  it(
    "P-W8 no free option: pending money gets nothing from the epoch it waits in; withdrawals pay only after their pools settle",
    () =>
      prop((t) => {
        t.closes.forEach(({ input, settled, created, closeTs, record: r }, k) => {
          if (input.pending.length > 0) {
            // The same close without the pending deposits: the waterfall is identical to the byte.
            const without: BookState = { ...input, pending: [], journal: input.journal.filter((q) => q.kind !== "deposit") };
            const alt = epochClose(without, settled, created, t.params, closeTs).record;
            ok(canonicalJson(alt.totals) === canonicalJson(r.totals), () => `epoch ${r.epoch}: pending money moved the waterfall`);
            ok(canonicalJson(alt.afterWaterfall) === canonicalJson(r.afterWaterfall), () => `epoch ${r.epoch}: pending money moved a NAV`);
            for (const a of r.activated) ok(Math.abs(a.shares * a.price - a.amount) <= 1e-12 * a.amount, () => `deposit ${a.id} activated off its amount`);
          }
          for (const p of r.paid) {
            if (p.price === 0 && p.amount === 0 && r.cancelledShares[p.tranche] > 0) continue; // closed by a recapitalisation
            for (const id of t.liable.get(p.id) ?? []) {
              const at = t.settledAt.get(id);
              ok(at !== undefined && at <= k, () => `withdrawal ${p.id} paid at close ${k} before pool ${id} settled`);
            }
            ok(p.price === Math.max(0, r.afterWaterfall[p.tranche].sharePrice), () => `withdrawal ${p.id} not at the post-waterfall price`);
          }
        });
      }),
    PROP_TIMEOUT,
  );

  it(
    "P-W8 no free option: deposit then immediate withdraw returns ≤ the deposit",
    () =>
      fc.assert(
        fc.property(scenarioArb, fc.constantFrom<Tranche>("safe", "boost"), usdc(20_000), (sc, tr, x) => {
          const t = simulate(sc);
          const params = t.params;
          const end = t.closes[t.closes.length - 1].output;
          const amount = Math.max(params.minDepositUsdc, x);
          if (tr === "safe" && !safeDepositAllowed(end, amount, params)) return;
          let s = requestDeposit(end, { id: "flash-d", tranche: tr, owner: "flash", amount, ts: end.epoch * EPOCH_SECS + 1, sig: null }, params);
          // Pending: there are no shares to withdraw yet.
          let early = false;
          try {
            requestWithdrawal(s, { id: "flash-w", tranche: tr, owner: "flash", shares: 1e-9, ts: end.epoch * EPOCH_SECS + 2, openPools: [] }, params);
          } catch (err) {
            early = err instanceof WaterfallInputError;
          }
          ok(early, () => "withdrew a pending deposit");
          let ts = (end.epoch + 1) * EPOCH_SECS;
          s = epochClose(s, [], [], params, ts).state;
          const shares = s.holders.find((h) => h.owner === "flash")?.[tr] ?? 0;
          ok(shares > 0, () => "the deposit didn't activate");
          s = requestWithdrawal(s, { id: "flash-w", tranche: tr, owner: "flash", shares, ts: ts + 1, openPools: [] }, params);
          let got = 0;
          for (let i = 0; i < 80 && s.withdrawals.some((q) => q.id === "flash-w"); i++) {
            ts += EPOCH_SECS;
            const out = epochClose(s, [], [], params, ts);
            got += out.record.paid.filter((p) => p.id === "flash-w").reduce((a, p) => a + p.amount, 0);
            s = out.state;
          }
          ok(got <= amount + 1e-9 * Math.max(1, amount), () => `deposited ${amount}, got back ${got}`);
        }),
        RUN_OPTS,
      ),
    PROP_TIMEOUT,
  );

  it(
    "P-W9 replay: rebuilding the ledger from the epoch log gives an identical state hash",
    () =>
      prop((t) => {
        // Publish and read back, as anyone replaying from the memo'd records would.
        const genesis: BookState = JSON.parse(serializeState(t.genesis));
        const records: EpochRecord[] = JSON.parse(JSON.stringify(t.closes.map((c) => c.record)));
        const rebuilt = serializeState(replayLedger(genesis, records));
        const live = serializeState(t.closes[t.closes.length - 1].output);
        ok(sha256(rebuilt) === sha256(live), () => `replayed state differs:\n${rebuilt}\n${live}`);
      }),
    PROP_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------
// T-GOLD (§5.3): the reference backtest's 4 runs × 2 views, driven the way tranche_waterfall.cjs
// drives waterfall(): events grouped by UTC day, scaled by book/1000 and by the capacity rule,
// $2.20 rent per pool created, one close per day with activity.
// ---------------------------------------------------------------------------------------------

interface GoldenCase {
  id: string;
  flow: string;
  seed: number;
  params: { b: number; bMin: number; kappa: number; reserve: boolean; book: number; rent: string };
  ev: number[][];
  cr: number[];
  expect: { safe: number; boost: number; book: number; sDD: number; jDD: number; sLossDays: number; subsidyPct: number; rentPct: number; reserve: number; minK: number };
}

const DAY_MIN = 1440;
const POOL_RENT = 2.2;

function driveGolden(c: GoldenCase) {
  const P = c.params;
  if (!P.reserve) throw new Error("§2.2 always funds the reserve; the golden cases all do");
  const C0 = P.book;
  const X = C0 / 1000; // engine results scale with the book; pool rent doesn't
  const params: WaterfallParams = { ...DEFAULT_PARAMS, kappa: P.kappa, boostFloor: P.bMin, rentPayer: P.rent === "lp" ? "lp" : "project" };
  let state = initialBook({ safeUsdc: C0 * (1 - P.b), boostUsdc: C0 * P.b, owner: "house" });
  const S0 = state.safe.nav;
  const J0 = state.boost.nav;
  const days = new Map<number, { ev: number[][]; cr: number[] }>();
  const day = (d: number) => days.get(d) ?? days.set(d, { ev: [], cr: [] }).get(d)!;
  for (const e of c.ev) day(Math.floor(e[0] / DAY_MIN)).ev.push(e);
  for (const m of c.cr) day(Math.floor(m / DAY_MIN)).cr.push(m);
  let sPeak = S0;
  let jPeak = J0;
  let sDD = 0;
  let jDD = 0;
  let minK = 1;
  let sLossDays = 0;
  let rentPaid = 0;
  let subsidy = 0;
  for (const d of [...days.keys()].sort((a, b) => a - b)) {
    const x = days.get(d)!;
    // The capacity rule: the keeper deploys only up to capacity, so the day's flow scales by it.
    const k = Math.max(0, Math.min(1, capacity(state, params) / C0));
    minK = Math.min(minK, k);
    const settled = x.ev.map(([m, inc, owe, proj], i) => ({ pool: `ev-${m}-${i}`, inc: inc * X * k, pnl: (inc - owe) * X * k, proj: proj * X * k, sigs: [] }));
    // 'none' is the reference's gross-of-rent view: no rent step, the whole project share to the reserve.
    const created = P.rent === "none" ? [] : x.cr.map((m, i) => ({ pool: `cr-${m}-${i}`, rent: POOL_RENT * k, sigs: [] }));
    rentPaid += x.cr.length * POOL_RENT * k;
    const out = epochClose(state, settled, created, params, (d + 1) * EPOCH_SECS);
    state = out.state;
    if (out.record.totals.lossToSafe > 0) sLossDays++;
    subsidy += out.record.totals.rentProject;
    const S = state.safe.nav;
    const J = state.boost.nav;
    sPeak = Math.max(sPeak, S);
    jPeak = Math.max(jPeak, J);
    sDD = Math.max(sDD, sPeak > 0 ? (sPeak - S) / sPeak : 0);
    jDD = Math.max(jDD, jPeak > 0 ? (jPeak - J) / jPeak : 0);
  }
  const S = state.safe.nav;
  const J = state.boost.nav;
  return {
    safe: S0 > 0 ? (S / S0 - 1) * 100 : 0,
    boost: (J / J0 - 1) * 100,
    book: ((S + J) / C0 - 1) * 100,
    sDD: sDD * 100,
    jDD: jDD * 100,
    sLossDays,
    subsidyPct: (subsidy / C0) * 100,
    rentPct: (rentPaid / C0) * 100,
    reserve: state.reserve,
    minK,
  };
}

describe("T-GOLD: parity with the reference waterfall (§5.3)", () => {
  const cases = (golden as unknown as { cases: GoldenCase[] }).cases;

  it("has 4 runs × 2 views", () => {
    expect(cases).toHaveLength(8);
    expect([...new Set(cases.map((c) => c.id))].sort()).toEqual(["aug5", "ftx", "jun25", "oct23"]);
    for (const id of ["ftx", "aug5", "jun25", "oct23"]) {
      expect(cases.filter((c) => c.id === id).map((c) => `${c.params.book}|${c.params.rent}`)).toEqual(["1000|none", "5000|lp"]);
    }
  });

  it.each(cases.map((c) => [`${c.id} $${c.params.book} rent=${c.params.rent}`, c] as const))("%s", (_name, c) => {
    const got = driveGolden(c);
    for (const key of ["safe", "boost", "book", "sDD", "jDD", "reserve", "minK", "rentPct", "subsidyPct"] as const) {
      expect(Math.abs(got[key] - c.expect[key]), `${key}: ${got[key]} vs ${c.expect[key]}`).toBeLessThanOrEqual(1e-6);
    }
    expect(got.sLossDays).toBe(c.expect.sLossDays);
  });
});

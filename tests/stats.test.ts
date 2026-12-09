import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  PM_AMM_DAO,
  computeStats,
  countedEvents,
  countedTraction,
  exclusions,
  isPublicStats,
  markExcluded,
  overInsuredPairs,
  pickProofPool,
  PM_AMM_FEE_BPS,
  STAT_LIST_CAP,
  statsFromState,
  swapFeeUsd,
  type StatsInput,
  type TractionRules,
} from "../keeper/stats";
import { testWalletAddresses } from "../keeper/test-wallets";
import type { KeeperMarket, PolicyEvent } from "../src/lib/types";

const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const TEST_WALLET = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const TRADER_A = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const TRADER_B = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const LIVE = "CZfatAuEmzvw4WChHZvQVyBhNcrcbToVw15bPLTiK9AX";
const LIVE_2 = "5GTZ3YfBkFgUZJMxjTXJ9CBaQ4pdtUkCnGqwR656gR3g";
const DEMO = "3fZofxPhUMFoM5sLB9EvjnNVgSoFkbaFP7fsuSVrbzec";
const GONE = "4QJb5zGkppQVJ4dLbLJwAWzXu1fY7csvmSR335tR3BRY";
const T0 = 1_796_400_000;

const sig = (n: number) => `${n}`.padStart(4, "1") + "S".repeat(84);

const market = (pda: string, over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda,
  marketId: 1,
  name: `ABG:SOL:DN:50.0000:${T0}`,
  symbol: "SOL",
  dir: "DN",
  strike: 50,
  endTs: T0 + 300,
  demo: false,
  createdAt: T0,
  createSig: sig(900),
  minPx: 51,
  maxPx: 52,
  samples: 10,
  touch: null,
  resolved: null,
  ...over,
});

let n = 0;
const ev = (kind: PolicyEvent["kind"], wallet: string, marketPda: string, yes: number, usdc: number, ts = T0 + 10 + n): PolicyEvent => ({
  sig: sig(++n),
  market: marketPda,
  wallet,
  ts,
  kind,
  yes,
  usdc,
});

const markets: Record<string, KeeperMarket> = {
  [LIVE]: market(LIVE),
  [LIVE_2]: market(LIVE_2, { symbol: "BTC", strike: 41_000 }),
  [DEMO]: market(DEMO, { demo: true, name: `ABG:SOL:DN:50.0000:${T0}:D` }),
};
const rules = (over: Partial<TractionRules> = {}): TractionRules => ({ exclude: [KEEPER, TEST_WALLET], markets, maxPayoutUsdc: 500, ...over });

describe("R-TRACT-1: what traction leaves out", () => {
  it("is zero when nothing has happened, and zero when only excluded activity happened", () => {
    expect(countedTraction([], 0, rules())).toEqual({ wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, premiumsUsd: 0, pools: 0 });
    const only = [ev("lp-deposit", KEEPER, LIVE, 0, 5000), ev("buy", TEST_WALLET, LIVE, 100, 4), ev("buy", TRADER_A, DEMO, 250, 9)];
    expect(countedTraction(only, 3, rules())).toEqual({ wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, premiumsUsd: 0, pools: 3 });
  });

  it("gives each left-out trade one reason, the wallet first", () => {
    const events = [
      ev("buy", KEEPER, LIVE, 10, 1),
      ev("buy", TEST_WALLET, DEMO, 10, 1), // a test wallet in a demo pool: not a user
      ev("buy", TRADER_A, DEMO, 10, 1),
      ev("buy", TRADER_A, GONE, 10, 1),
      ev("buy", TRADER_B, LIVE, 600, 30),
      ev("buy", TRADER_A, LIVE, 100, 4),
    ];
    expect(exclusions(events, rules())).toEqual(["not-user", "not-user", "demo", "unknown-pool", "over-insured", null]);
  });

  it("a demo-only purchase does not count; a live one from a fresh burner does", () => {
    const burner = Keypair.generate().publicKey.toBase58();
    const demoOnly = [ev("buy", burner, DEMO, 500.29, 18.9)];
    expect(countedTraction(demoOnly, 3, rules()).wallets).toBe(0);
    const live = [...demoOnly, ev("buy", burner, LIVE, 120, 4.4)];
    const t = countedTraction(live, 3, rules());
    expect(t).toEqual({ wallets: 1, policies: 1, coverUsd: 120, volumeUsd: 4.4, premiumsUsd: 4.4, pools: 3 });
  });

  it("a purchase by the keeper-derived test family (the smoke and e2e wallets) is never traction", () => {
    const keeper = Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => i + 7));
    const family = testWalletAddresses(keeper.secretKey);
    const stranger = Keypair.fromSeed(Uint8Array.from({ length: 32 }, () => 3)).publicKey.toBase58();
    const events = [ev("buy", family[0], LIVE, 100, 4), ev("buy", family[511], LIVE_2, 80, 3), ev("buy", stranger, LIVE, 50, 2)];
    const exclude = [keeper.publicKey.toBase58(), ...family];
    const t = countedTraction(events, 3, rules({ exclude }));
    expect(t).toEqual({ wallets: 1, policies: 1, coverUsd: 50, volumeUsd: 2, premiumsUsd: 2, pools: 3 });
    const s = computeStats({ ...input([], events), exclude });
    expect(s.traction.wallets).toBe(1);
    expect(s.excluded.byReason["not-user"]).toBe(2);
  });

  it("over-insured: a position past the cap plus the 1% fill allowance, judged over time per pool", () => {
    // 300 + 300 = 600 > 505: over. Each half alone would have been fine.
    const twoBuys = [ev("buy", TRADER_A, LIVE, 300, 10), ev("buy", TRADER_A, LIVE, 300, 10)];
    expect([...overInsuredPairs(twoBuys, 500)]).toEqual([`${TRADER_A}:${LIVE}`]);
    // Sold down in between: the peak never passes 505.
    const traded = [ev("buy", TRADER_A, LIVE, 400, 14), ev("sell", TRADER_A, LIVE, 200, 6), ev("buy", TRADER_A, LIVE, 305, 11)];
    expect(overInsuredPairs(traded, 500).size).toBe(0);
    // An honest $500 fill lands a hair over: $500.29 is not over-insured.
    expect(overInsuredPairs([ev("buy", TRADER_A, LIVE, 500.29, 18)], 500).size).toBe(0);
    // Pools are separate: 400 in each of two pools is two honest covers.
    expect(overInsuredPairs([ev("buy", TRADER_A, LIVE, 400, 14), ev("buy", TRADER_A, LIVE_2, 400, 14)], 500).size).toBe(0);
    // Out-of-order input is taken in time order.
    const late = ev("sell", TRADER_A, LIVE, 300, 9, T0 + 999);
    const early = ev("buy", TRADER_A, LIVE, 300, 10, T0 + 1);
    const mid = ev("buy", TRADER_A, LIVE, 300, 10, T0 + 500);
    expect(overInsuredPairs([late, mid, early], 500).size).toBe(1);
    // No cap known: no over-insured verdict at all.
    expect(overInsuredPairs(twoBuys, 0).size).toBe(0);
  });

  it("an over-insured wallet's trades in that pool are all left out, its others still count", () => {
    const events = [ev("buy", TRADER_A, LIVE, 5000, 150), ev("sell", TRADER_A, LIVE, 1000, 30), ev("buy", TRADER_A, LIVE_2, 100, 4)];
    const t = countedTraction(events, 2, rules());
    expect(t).toEqual({ wallets: 1, policies: 1, coverUsd: 100, volumeUsd: 4, premiumsUsd: 4, pools: 2 });
  });

  it("flags in the feed exactly the events it leaves out of the counts", () => {
    const events = [
      ev("lp-deposit", KEEPER, LIVE, 0, 5000),
      ev("buy", TRADER_A, LIVE, 100, 4.2),
      ev("buy", TEST_WALLET, LIVE, 125, 4.45),
      ev("buy", TRADER_B, DEMO, 250, 9),
      ev("buy", TRADER_B, GONE, 10, 1),
      ev("buy", TRADER_B, LIVE_2, 700, 25),
      ev("claim", KEEPER, LIVE, 3970, 4220),
    ];
    const marked = markExcluded(events, rules());
    expect(marked.map((e) => (e.test ? "test" : (e.excluded ?? null)))).toEqual([
      "test",
      null,
      "test",
      "demo",
      "unknown-pool",
      "over-insured",
      "test",
    ]);
    const counted = marked.filter((e) => !e.test && !e.excluded);
    expect(counted).toEqual(countedEvents(events, rules()));
    expect(countedTraction(counted, 3, rules({ exclude: [] }))).toEqual(countedTraction(events, 3, rules()));
    // The stored events are left as they were, and a counted row carries no flag at all.
    expect(events.some((e) => "test" in e || "excluded" in e)).toBe(false);
    expect("test" in marked[1] || "excluded" in marked[1]).toBe(false);
  });
});

function input(extraMarkets: KeeperMarket[], events: PolicyEvent[], over: Partial<StatsInput> = {}): StatsInput {
  const all = { ...markets };
  for (const m of extraMarkets) all[m.pda] = m;
  return { markets: all, events, now: T0 + 3600, keeper: KEEPER, keeperSol: 8.3, exclude: [KEEPER, TEST_WALLET], maxPayoutUsdc: 500, ...over };
}

describe("pm-AMM fees", () => {
  it("uses the installed SDK's fee rate and DAO address", () => {
    const sdk = fs.readFileSync(path.resolve(__dirname, "../node_modules/@pm-amm/sdk/dist/index.js"), "utf8");
    expect(sdk).toMatch(new RegExp(`\\bSWAP_FEE_BPS = ${PM_AMM_FEE_BPS}\\b`));
    expect(sdk).toContain(`PROTOCOL_DAO = new PublicKey("${PM_AMM_DAO}")`);
  });

  it("is 2% of a buy's input and 2% of a sale's gross, from the on-chain USDC leg", () => {
    expect(PM_AMM_FEE_BPS).toBe(200);
    expect(swapFeeUsd({ kind: "buy", usdc: 10 })).toBeCloseTo(0.2, 9);
    // A sale paid 9.80 net of the fee: the gross was 10.00, the fee 0.20.
    expect(swapFeeUsd({ kind: "sell", usdc: 9.8 })).toBeCloseTo(0.2, 9);
    for (const kind of ["claim", "lp-deposit", "lp-withdraw"] as const) expect(swapFeeUsd({ kind, usdc: 100 })).toBe(0);
  });
});

describe("the public numbers", () => {
  it("say zero, not a gap, when nothing has happened", () => {
    const s = computeStats({ markets: {}, events: [], now: T0, keeper: null, keeperSol: null, exclude: [], maxPayoutUsdc: 500 });
    expect(s.pools).toEqual({ created: 0, demo: 0, open: 0, counted: 0, settled: 0, settledYes: 0, settledNo: 0, avgSettleLagSecs: null, lagSamples: 0 });
    expect(s.traction).toMatchObject({ wallets: 0, policies: 0, coverUsd: 0, premiumsUsd: 0, feesUsd: 0, payoutsLockedUsd: 0, payoutsClaimedUsd: 0, underwriters: 0 });
    expect(s.pmAmm).toMatchObject({ markets: 0, swaps: 0, feesUsd: 0, allSwaps: 0 });
    expect(s.proof).toBeNull();
    expect(s.since).toBeNull();
    expect(s.keeperSol).toBeNull();
    expect(s.scope).toBe("all-time");
    for (const l of Object.values(s.lists)) expect(l).toEqual({ total: 0, items: [] });
    expect(isPublicStats(s)).toBe(true);
  });

  it("count every pool, demo pools included, and average the settle lag over resolve transactions on record", () => {
    const settledYes = market("Yes1111111111111111111111111111111111111111", {
      demo: true,
      endTs: T0 + 300,
      touch: { price: 49.9, source: "demo-sim", ts: T0 + 100, mark: 51, oracle: 51, min: 49.9, max: 51, simulated: true, memoSig: sig(700) },
      resolved: { side: "yes", sig: sig(701), ts: T0 + 303 },
    });
    const settledNo = market("No11111111111111111111111111111111111111111", { endTs: T0 + 600, resolved: { side: "no", sig: sig(702), ts: T0 + 605 } });
    // Settled, but adopted from chain without its signature: settled, not a lag sample.
    const noSig = market("NoSig111111111111111111111111111111111111111", { endTs: T0 + 900, resolved: { side: "no", sig: null, ts: T0 + 900 } });
    const s = computeStats(input([settledYes, settledNo, noSig], []));
    expect(s.pools.created).toBe(6);
    expect(s.pools.demo).toBe(2);
    expect(s.pools.settled).toBe(3);
    expect(s.pools.settledYes).toBe(1);
    expect(s.pools.settledNo).toBe(2);
    expect(s.pools.open).toBe(3);
    expect(s.pools.lagSamples).toBe(2);
    expect(s.pools.avgSettleLagSecs).toBe(4); // (3 + 5) / 2
    expect(s.pmAmm.markets).toBe(6);
    expect(s.since).toBe(T0);
    // The settled list links each resolve transaction, or the pool when there is none.
    expect(s.lists.settled.total).toBe(3);
    expect(s.lists.settled.items.find((i) => i.account === noSig.pda)).toBeTruthy();
    expect(s.lists.settled.items.filter((i) => i.sig).map((i) => i.sig).sort()).toEqual([sig(701), sig(702)].sort());
  });

  it("add up covers, premiums, fees, payouts locked and claimed from counted trades only", () => {
    const touched = market("Touch11111111111111111111111111111111111111", {
      touch: { price: 49.9, source: "phoenix-mark", ts: T0 + 100, mark: 49.9, oracle: 50, min: 49.9, max: 51, simulated: false, memoSig: sig(800) },
      resolved: { side: "yes", sig: sig(801), ts: T0 + 302 },
    });
    const events = [
      ev("lp-deposit", KEEPER, touched.pda, 0, 5000),
      ev("buy", TRADER_A, touched.pda, 200, 10),
      ev("buy", TRADER_A, touched.pda, 100, 5),
      ev("sell", TRADER_A, touched.pda, 50, 4.9),
      ev("buy", TRADER_B, LIVE, 120, 5),
      ev("lp-deposit", TRADER_B, LIVE, 0, 50),
      ev("claim", TRADER_A, touched.pda, 250, 250, T0 + 400),
      ev("buy", TEST_WALLET, touched.pda, 125, 5), // left out
      ev("buy", TRADER_B, DEMO, 400, 20), // left out
      ev("claim", KEEPER, touched.pda, 3000, 3000, T0 + 401), // left out
    ];
    const s = computeStats(input([touched], events));
    expect(s.traction.wallets).toBe(2);
    expect(s.traction.policies).toBe(3);
    expect(s.traction.coverUsd).toBeCloseTo(420, 9);
    expect(s.traction.premiumsUsd).toBe(20);
    // Fees: 2% of 10 + 5 + 5 in, plus 2/98 of the 4.90 sale.
    expect(s.traction.feesUsd).toBe(0.5);
    expect(s.pmAmm.feesUsd).toBe(0.5);
    expect(s.pmAmm.feesToDaoUsd).toBe(0.25);
    expect(s.pmAmm.dao).toBe("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
    expect(s.pmAmm.swaps).toBe(4);
    expect(s.pmAmm.volumeUsd).toBe(24.9);
    // Everything, test and demo trades included: two more swaps.
    expect(s.pmAmm.allSwaps).toBe(6);
    expect(s.pmAmm.allVolumeUsd).toBe(49.9);
    // Locked: what TRADER_A held (300 − 50) when the price touched; TRADER_B's pool never touched.
    expect(s.traction.payoutsLockedUsd).toBe(250);
    expect(s.lists.locked.items.map((i) => i.note)).toEqual(["$250.00 locked"]);
    expect(s.traction.payoutsClaimedUsd).toBe(250);
    expect(s.traction.underwriters).toBe(1);
    expect(s.excluded.trades).toBe(2);
    expect(s.excluded.byReason).toEqual({ "not-user": 1, demo: 1, "over-insured": 0, "unknown-pool": 0 });
    expect(s.lists.wallets.items.map((i) => i.account).sort()).toEqual([TRADER_A, TRADER_B].sort());
    expect(s.lists.covers.total).toBe(3);
    expect(s.lists.claims.items.map((i) => i.sig)).toEqual([events[6].sig]);
    expect(s.rules).toEqual({ maxPayoutUsdc: 500, overInsuredAboveUsdc: 505, feeBps: 200 });
  });

  it("list at most STAT_LIST_CAP links, newest first, with the full total", () => {
    const many = Array.from({ length: STAT_LIST_CAP + 7 }, (_, i) => ev("buy", TRADER_A, LIVE, 1, 0.05, T0 + i));
    const s = computeStats(input([], many));
    expect(s.lists.covers.total).toBe(STAT_LIST_CAP + 7);
    expect(s.lists.covers.items).toHaveLength(STAT_LIST_CAP);
    expect(s.lists.covers.items[0].ts).toBe(T0 + STAT_LIST_CAP + 6);
    expect(s.lists.covers.items.every((it, i, a) => i === 0 || a[i - 1].ts >= it.ts)).toBe(true);
  });
});

describe("the proof pool", () => {
  const full = (pda: string, over: Partial<KeeperMarket> = {}) =>
    market(pda, {
      createSig: sig(1),
      touch: { price: 49.9, source: "demo-sim", ts: T0 + 100, mark: 51, oracle: 51, min: 49.9, max: 51, simulated: true, memoSig: sig(2) },
      resolved: { side: "yes", sig: sig(3), ts: T0 + 303 },
      ...over,
    });

  it("takes the pool with all four signatures, live before demo, then the newest", () => {
    const demoFull = full("DemoFull1111111111111111111111111111111111111", { demo: true, endTs: T0 + 900 });
    const liveFull = full("LiveFull1111111111111111111111111111111111111", { endTs: T0 + 300 });
    const liveNoTouch = market("LiveNo11111111111111111111111111111111111111", { endTs: T0 + 2000, resolved: { side: "no", sig: sig(9), ts: T0 + 2003 } });
    const claims = [ev("claim", KEEPER, demoFull.pda, 10, 10), ev("claim", KEEPER, liveFull.pda, 10, 10)];
    const p = pickProofPool([liveNoTouch, demoFull, liveFull], claims, KEEPER)!;
    expect(p.pda).toBe(liveFull.pda);
    expect([p.create, p.touch, p.resolve, p.claim]).toEqual([sig(1), sig(2), sig(3), claims[1].sig]);
    // Without a live one, the demo pool says it is demo and that its touch was simulated.
    const d = pickProofPool([liveNoTouch, demoFull], claims, KEEPER)!;
    expect(d.pda).toBe(demoFull.pda);
    expect(d.demo).toBe(true);
    expect(d.touchSimulated).toBe(true);
    // With no claim anywhere, the newest pool with the most links wins and the missing step stays null.
    const partial = pickProofPool([liveNoTouch, demoFull], [], KEEPER)!;
    expect(partial.pda).toBe(demoFull.pda);
    expect(partial.claim).toBeNull();
  });

  it("links a visitor's claim before the keeper's own seed claim on the same pool", () => {
    const pool = full("Claimed11111111111111111111111111111111111111");
    const user = ev("claim", TRADER_A, pool.pda, 100, 100, T0 + 400);
    const keeperLater = ev("claim", KEEPER, pool.pda, 900, 900, T0 + 500);
    expect(pickProofPool([pool], [user, keeperLater], KEEPER)!.claim).toBe(user.sig);
    expect(pickProofPool([pool], [keeperLater, user], KEEPER)!.claim).toBe(user.sig);
  });

  it("is null when no pool has a signature on record", () => {
    expect(pickProofPool([market(LIVE, { createSig: undefined })], [], KEEPER)).toBeNull();
  });
});

describe("an older keeper's /state", () => {
  it("becomes a 'recent' answer: all-time pools created, the rest over its window, its flagged wallets left out", () => {
    const window = [markets[LIVE], markets[DEMO], market(LIVE_2, { resolved: { side: "no", sig: sig(5), ts: T0 + 304 } })];
    const events: PolicyEvent[] = [
      { ...ev("buy", TEST_WALLET, LIVE, 100, 4), test: true },
      { ...ev("buy", TRADER_A, DEMO, 500.29, 19) },
      { ...ev("buy", TRADER_B, LIVE, 80, 3) },
    ];
    const s = statsFromState({
      now: T0,
      keeper: KEEPER,
      keeperSol: 8.2,
      markets: window,
      events,
      traction: { wallets: 2, policies: 2, coverUsd: 580.29, volumeUsd: 22, pools: 197 },
      maxPayoutUsdc: 500,
    });
    expect(s.scope).toBe("recent");
    expect(s.pools.created).toBe(197);
    expect(s.pools.counted).toBe(3);
    expect(s.pools.settled).toBe(1);
    expect(s.pools.avgSettleLagSecs).toBe(4);
    expect(s.traction.wallets).toBe(1);
    expect(s.traction.policies).toBe(1);
    expect(s.excluded.byReason).toMatchObject({ "not-user": 1, demo: 1 });
    expect(s.keeperSol).toBe(8.2);
    expect(isPublicStats(s)).toBe(true);
  });
});

describe("isPublicStats", () => {
  it("refuses anything that is not a stats answer", () => {
    for (const bad of [null, undefined, "", 502, [], {}, { ok: false, error: "x" }, { ok: true, scope: "all-time", now: 1 }, { ok: true, scope: "later", now: 1, pools: {}, traction: {}, lists: {} }]) {
      expect(isPublicStats(bad)).toBe(false);
    }
  });
});

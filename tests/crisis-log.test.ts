/**
 * FINAL_SWEEP J2 / J5 (MASTER_DEV_HANDOFF Session A step 2): `/state` `crisis` per asset and the
 * /safety crisis log, from the keeper's own pull records. Pure: keeper/crisis.ts.
 *
 * The fixture is the keeper's real pull records around Dec 6 2026 (read from the live `/state`):
 * the 6:31:59 AM CST event pulled ETH's and SOL's standing pools and a SOL sandbox pool by the crisis
 * rule, and a SOL standing pool by its halt zone in the same second.
 */
import { describe, expect, it } from "vitest";
import {
  assetCrisisOf,
  CRISIS_HISTORY_MAX,
  CRISIS_LOG_LIMIT,
  crisisLog,
  noteCrisisHistory,
  type CrisisPool,
  type CrisisRecord,
} from "../keeper/crisis";
import type { CrisisMark } from "../keeper/halt";
import { CRISIS_CLEAR_SECS } from "../src/lib/risk/config";
import type { PoolPull, Sym } from "../src/lib/types";

const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const T0631 = 1796560319; // Sun Dec 6 2026, 6:31:59 AM CST

let n = 0;
const pulled = (symbol: Sym, reason: "crisis" | "halt-zone", requestedAt: number, landedAt: number | null, over: Partial<PoolPull> = {}, pool: Partial<CrisisPool> = {}): CrisisPool => ({
  pda: `P${++n}`,
  name: `ABG:${symbol}:DN:${n}`,
  symbol,
  demo: false,
  standing: true,
  pull: { state: landedAt == null ? "pending" : "landed", reason, requestedAt, landedAt, withdrawSig: `sig${n}`, redeemSig: null, redeemedUsdc: 999.999999, ...over },
  ...pool,
});

/** The real pulls, Dec 5 7:11 PM to Dec 6 6:32 AM CST. */
const dec6 = (): CrisisPool[] => [
  pulled("BTC", "crisis", 1796532901 - 13_411, 1796532901 - 13_409), // Dec 5 19:11:30
  pulled("BTC", "crisis", 1796532901 - 13_410, 1796532901 - 13_410), // 19:11:31
  pulled("BTC", "crisis", 1796532901 - 6_289, 1796532901 - 6_288), // 21:10:12
  pulled("BTC", "crisis", 1796532901 - 6_289, 1796532901 - 6_288), // 21:10:12
  pulled("ETH", "crisis", 1796532901 - 6_269, 1796532901 - 6_268), // 21:10:32
  pulled("BTC", "crisis", 1796532901, 1796532902), // 22:55:01
  pulled("BTC", "crisis", 1796532901, 1796532902), // 22:55:01
  pulled("ETH", "crisis", T0631, T0631 + 2, { movePct: 1.66 }), // 06:31:59
  pulled("SOL", "halt-zone", T0631, T0631 + 1, { distPct: 0.94 }), // 06:31:59
  pulled("SOL", "crisis", T0631 + 3, T0631 + 20, { movePct: 1.84 }), // 06:32:02 → 06:32:19
  pulled("SOL", "crisis", T0631 + 3, T0631 + 36, { movePct: 1.84, redeemedUsdc: 4999.999999 }, { demo: true, standing: false }), // sandbox, → 06:32:35
];

describe("crisis log (FINAL_SWEEP J5)", () => {
  it("today's 6:31:59 AM CST pull is entry 1, with its real pools, triggers and latency", () => {
    const log = crisisLog({ pools: dec6(), events: [], history: [], keeper: KEEPER, ours: new Set() });
    expect(log).toHaveLength(4);
    const e = log[0];
    expect(e.at).toBe(T0631);
    expect(e.assets).toEqual([
      { symbol: "SOL", triggers: [{ kind: "move", movePct: 1.84, windowMins: 5 }] },
      { symbol: "ETH", triggers: [{ kind: "move", movePct: 1.66, windowMins: 5 }] },
    ]);
    expect(e.pools).toHaveLength(4);
    expect(e.pools.filter((p) => p.reason === "crisis")).toHaveLength(3);
    expect(e.pools.filter((p) => p.reason === "halt-zone")).toHaveLength(1);
    expect(e.pools.filter((p) => p.demo)).toHaveLength(1);
    expect(e.firstWithdrawSecs).toBe(1);
    expect(e.allWithdrawnSecs).toBe(36);
    expect(e.withdrawnUsdc).toBe(8000);
    expect(e.buysAfterPull).toBe(0);
    // No crisis start or end was recorded before this build: not estimated.
    expect(e).toMatchObject({ endedAt: null, ongoing: false });
    expect(e.pools.every((p) => p.withdrawSig)).toBe(true);
  });

  it("older events: one per run of pulls, triggers not recorded before Dec 6 left empty", () => {
    const log = crisisLog({ pools: dec6(), events: [], history: [], keeper: KEEPER, ours: new Set() });
    expect(log.map((e) => e.pools.length)).toEqual([4, 2, 3, 2]);
    expect(log[1].assets).toEqual([{ symbol: "BTC", triggers: [] }]);
    expect(log[2].assets.map((a) => a.symbol)).toEqual(["BTC", "ETH"]);
    expect(log[2].allWithdrawnSecs).toBe(21);
  });

  it("keeps the latest five, newest first", () => {
    const pools = Array.from({ length: 8 }, (_, i) => pulled("BTC", "crisis", T0631 + i * 3600, T0631 + i * 3600 + 2));
    const log = crisisLog({ pools, events: [], history: [], keeper: KEEPER, ours: new Set() });
    expect(log).toHaveLength(CRISIS_LOG_LIMIT);
    expect(log[0].at).toBe(T0631 + 7 * 3600);
  });

  it("a recorded crisis start with nothing to pull is its own event, ongoing until it ends", () => {
    const btc: CrisisRecord = { symbol: "BTC", kind: "move", since: T0631 + 2400, endedAt: null, movePct: 5.44, windowMins: 60, feed: "oracle" };
    const log = crisisLog({ pools: dec6(), events: [], history: [btc], keeper: KEEPER, ours: new Set() });
    expect(log[0]).toMatchObject({ at: T0631 + 2400, pools: [], ongoing: true, endedAt: null, firstWithdrawSecs: null, withdrawnUsdc: null });
    expect(log[0].assets).toEqual([{ symbol: "BTC", triggers: [{ kind: "move", movePct: 5.44, windowMins: 60, feed: "oracle" }] }]);
    const ended = crisisLog({ pools: [], events: [], history: [{ ...btc, endedAt: T0631 + 6000 }], keeper: KEEPER, ours: new Set() });
    expect(ended[0]).toMatchObject({ ongoing: false, endedAt: T0631 + 6000 });
  });

  it("recorded starts give the triggers and the detection time of their pulls", () => {
    const sol: CrisisRecord = { symbol: "SOL", kind: "volatility", since: T0631 - 1, endedAt: T0631 + 1800, sigmaRatio: 2.31 };
    const log = crisisLog({ pools: dec6(), events: [], history: [sol], keeper: KEEPER, ours: new Set() });
    expect(log[0].at).toBe(T0631 - 1);
    expect(log[0].assets[0]).toEqual({ symbol: "SOL", triggers: [{ kind: "volatility", sigmaRatio: 2.31 }] });
    expect(log[0].allWithdrawnSecs).toBe(37);
    expect(log[0]).toMatchObject({ endedAt: T0631 + 1800, ongoing: false });
  });

  it("counts outside wallets' buys after a pull on live pools only (not the keeper, our wallets, the sandbox, or before the pull)", () => {
    const pools = dec6();
    const live = pools[7]; // ETH standing, landed T0631 + 2
    const sandbox = pools[10];
    const events = [
      { market: live.pda, kind: "buy" as const, ts: T0631 + 60, wallet: "Outside1" },
      { market: live.pda, kind: "buy" as const, ts: T0631 - 60, wallet: "Outside2" },
      { market: live.pda, kind: "buy" as const, ts: T0631 + 60, wallet: KEEPER },
      { market: live.pda, kind: "buy" as const, ts: T0631 + 60, wallet: "OurTest" },
      { market: live.pda, kind: "sell" as const, ts: T0631 + 60, wallet: "Outside3" },
      { market: sandbox.pda, kind: "buy" as const, ts: T0631 + 600, wallet: "Outside4" },
    ];
    const log = crisisLog({ pools, events, history: [], keeper: KEEPER, ours: new Set(["OurTest"]) });
    expect(log[0].buysAfterPull).toBe(1);
  });

  it("a halt-zone pull joins only an event with crisis pulls, within a minute of them", () => {
    const lone = crisisLog({ pools: [pulled("SOL", "halt-zone", T0631, T0631 + 1)], events: [], history: [], keeper: KEEPER, ours: new Set() });
    expect(lone).toEqual([]);
    const far = crisisLog({
      pools: [pulled("SOL", "crisis", T0631, T0631 + 1), pulled("SOL", "halt-zone", T0631 + 120, T0631 + 121)],
      events: [],
      history: [],
      keeper: KEEPER,
      ours: new Set(),
    });
    expect(far[0].pools).toHaveLength(1);
  });

  it("an unlanded or empty pull is listed but not timed, and an unknown amount is not summed as zero", () => {
    const log = crisisLog({
      pools: [pulled("ETH", "crisis", T0631, null, { redeemedUsdc: null }), pulled("ETH", "crisis", T0631, T0631 + 3, { state: "none", redeemedUsdc: 0 })],
      events: [],
      history: [],
      keeper: KEEPER,
      ours: new Set(),
    });
    expect(log[0]).toMatchObject({ firstWithdrawSecs: null, allWithdrawnSecs: null, withdrawnUsdc: 0 });
    expect(log[0].pools.map((p) => p.state).sort()).toEqual(["none", "pending"]);
  });
});

describe("crisis records (noteCrisisHistory)", () => {
  const mark = (over: Partial<CrisisMark> = {}): CrisisMark => ({ since: T0631, lastBreach: T0631, movePct: 1.84, feed: "mark", windowMins: 5, ...over });

  it("opens a move record at the mark's start, keeps the largest move, closes when the pause ends", () => {
    const h: CrisisRecord[] = [];
    expect(noteCrisisHistory(h, "SOL", { move: mark(), volCrisis: false, sigmaRatio: 1 }, T0631)).toBe(true);
    expect(h).toEqual([{ symbol: "SOL", kind: "move", since: T0631, endedAt: null, movePct: 1.84, windowMins: 5, feed: "mark" }]);
    expect(noteCrisisHistory(h, "SOL", { move: mark({ movePct: 1.5 }), volCrisis: false, sigmaRatio: 1 }, T0631 + 5)).toBe(false);
    expect(noteCrisisHistory(h, "SOL", { move: mark({ movePct: 4.2, windowMins: 60, feed: "oracle" }), volCrisis: false, sigmaRatio: 1 }, T0631 + 10)).toBe(true);
    expect(h[0]).toMatchObject({ movePct: 4.2, windowMins: 60, feed: "oracle", endedAt: null });
    expect(noteCrisisHistory(h, "SOL", { move: null, volCrisis: false, sigmaRatio: 1 }, T0631 + 1300)).toBe(true);
    expect(h[0].endedAt).toBe(T0631 + 1300);
    // Another asset is its own record.
    noteCrisisHistory(h, "BTC", { move: mark(), volCrisis: false, sigmaRatio: null }, T0631 + 1400);
    expect(h).toHaveLength(2);
  });

  it("opens a volatility record, keeps the peak σ ratio, and closes it when the CRISIS level ends", () => {
    const h: CrisisRecord[] = [];
    noteCrisisHistory(h, "ETH", { move: null, volCrisis: true, sigmaRatio: 2.104 }, T0631);
    noteCrisisHistory(h, "ETH", { move: null, volCrisis: true, sigmaRatio: 2.6 }, T0631 + 60);
    noteCrisisHistory(h, "ETH", { move: null, volCrisis: true, sigmaRatio: 1.4 }, T0631 + 120);
    expect(h).toEqual([{ symbol: "ETH", kind: "volatility", since: T0631, endedAt: null, sigmaRatio: 2.6 }]);
    noteCrisisHistory(h, "ETH", { move: null, volCrisis: false, sigmaRatio: 1.1 }, T0631 + 1500);
    expect(h[0].endedAt).toBe(T0631 + 1500);
  });

  it("keeps at most CRISIS_HISTORY_MAX records, oldest dropped", () => {
    const h: CrisisRecord[] = Array.from({ length: CRISIS_HISTORY_MAX }, (_, i) => ({ symbol: "SOL" as Sym, kind: "move" as const, since: i, endedAt: i + 1 }));
    noteCrisisHistory(h, "BTC", { move: mark(), volCrisis: false, sigmaRatio: null }, T0631);
    expect(h).toHaveLength(CRISIS_HISTORY_MAX);
    expect(h[0].since).toBe(1);
    expect(h[h.length - 1].symbol).toBe("BTC");
  });
});

describe("one asset's crisis now (`/state` crisis, FINAL_SWEEP J2)", () => {
  const regime = (over = {}) => ({ regime: "CRISIS" as const, feedAgeSecs: 2, sigmaRatio: 1.4, ...over });
  const now = T0631 + 600;

  it("null unless the asset is in the CRISIS regime", () => {
    expect(assetCrisisOf({ symbol: "SOL", regime: regime({ regime: "ELEVATED" }), move: null, vol: null, pools: [], now })).toBeNull();
  });

  it("a move: since its start, resume 20 calm minutes after its last breach, its pulls and how fast they landed", () => {
    const move: CrisisMark = { since: T0631, lastBreach: T0631 + 120, movePct: 1.8412, feed: "mark", windowMins: 5 };
    const c = assetCrisisOf({ symbol: "SOL", regime: regime(), move, vol: null, pools: dec6(), now })!;
    expect(c).toEqual({
      since: T0631,
      trigger: { kind: "move", movePct: 1.84, windowMins: 5, feed: "mark" },
      poolsPulled: 2,
      pullLatencySecs: 36,
      earliestResumeTs: T0631 + 120 + CRISIS_CLEAR_SECS,
    });
  });

  it("volatility: no resume time while σ is still high; 20 minutes after it calmed once it has", () => {
    const hot = assetCrisisOf({ symbol: "ETH", regime: regime({ sigmaRatio: 2.3 }), move: null, vol: { level: "CRISIS", since: T0631, calmSince: null }, pools: [], now })!;
    expect(hot).toMatchObject({ trigger: { kind: "volatility", sigmaRatio: 2.3 }, earliestResumeTs: null, poolsPulled: 0, pullLatencySecs: null });
    const cooling = assetCrisisOf({ symbol: "ETH", regime: regime(), move: null, vol: { level: "CRISIS", since: T0631, calmSince: T0631 + 300 }, pools: [], now })!;
    expect(cooling.earliestResumeTs).toBe(T0631 + 300 + CRISIS_CLEAR_SECS);
  });

  it("both: the move leads, since is the earlier start, resume the later of the two (or none)", () => {
    const move: CrisisMark = { since: T0631 + 60, lastBreach: T0631 + 60, movePct: 5.44, feed: "oracle", windowMins: 60 };
    const both = assetCrisisOf({ symbol: "BTC", regime: regime(), move, vol: { level: "CRISIS", since: T0631, calmSince: T0631 + 500 }, pools: [], now })!;
    expect(both.since).toBe(T0631);
    expect(both.trigger).toMatchObject({ kind: "move", movePct: 5.44, windowMins: 60 });
    expect(both.earliestResumeTs).toBe(T0631 + 500 + CRISIS_CLEAR_SECS);
    const still = assetCrisisOf({ symbol: "BTC", regime: regime(), move, vol: { level: "CRISIS", since: T0631, calmSince: null }, pools: [], now })!;
    expect(still.earliestResumeTs).toBeNull();
  });

  it("a stale price leads and has no resume time", () => {
    const c = assetCrisisOf({ symbol: "SOL", regime: regime({ feedAgeSecs: 45 }), move: null, vol: null, pools: [], now })!;
    expect(c).toMatchObject({ trigger: { kind: "stale-feed", feedAgeSecs: 45 }, since: now - 45, earliestResumeTs: null });
  });
});

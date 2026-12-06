/**
 * P0-2 and REAL_MONEY_TEST_PLAN Block F: the standing-pool budget, the health colours and alerts,
 * the program-upgrade pin and the trimmed `/state` pool list. All pure: no RPC, no Phoenix.
 */
import { describe, expect, it } from "vitest";
import {
  buildVersion,
  classifySwapsAfterTouch,
  healthHttpStatus,
  healthOf,
  liveness,
  LIVE_TICK_SECS,
  overdueResolves,
  PAGE_TICK_SECS,
  swapsAfterTouch,
  unpulledTouchedPools,
  type HealthInput,
} from "../keeper/health";
import { deploySlotOf, judgeProgram, PM_AMM_PIN } from "../keeper/program-watch";
import { STATE_MIN_MARKETS, STATE_RECENT_SECS, stateMarkets } from "../keeper/public";
import {
  affordableSlots,
  crisisHoldUntil,
  dailyStandingSol,
  STANDING_CRISIS_HOLD_SECS,
  type PulledPool,
  POOL_SOL_COST,
  slotPool,
  STANDING_MIN_LEFT_SECS,
  STANDING_SLOTS,
  STANDING_UNTIL_TS,
  standingStatus,
  standingStrike,
} from "../keeper/standing";
import { strikeInBand, type PoolCandidate } from "../src/lib/engine/strikes";
import type { KeeperMarket, TouchProof } from "../src/lib/types";

const NOW = Date.UTC(2026, 11, 5, 19, 30) / 1000; // Sat Dec 5, 13:30 CST
const SPOTS = { SOL: 55, BTC: 90_000, ETH: 3000 };
const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";

const pool = (over: Partial<PoolCandidate> = {}): PoolCandidate => ({
  pda: `P${Math.random().toString(36).slice(2)}`,
  symbol: "SOL",
  dir: "DN",
  strike: 52.25,
  endTs: NOW + 86_000,
  demo: false,
  touched: false,
  resolved: false,
  ...over,
});

describe("standing pools: sized to the SOL budget", () => {
  it("keeps all six slots open at today's balance, and the set lasts to Dec 15", () => {
    expect(affordableSlots(8.56, NOW)).toBe(6);
    const days = (STANDING_UNTIL_TS - NOW) / 86_400;
    expect(days).toBeGreaterThan(10);
    // six 24h pools a day, with the touch allowance, through the end of judging
    expect(dailyStandingSol(6) * days).toBeLessThan(8.56 - 1 - 2);
  });

  it("shrinks the set as SOL runs down, SOL slots last, and keeps nothing under the reserve plus headroom", () => {
    expect(affordableSlots(3, NOW)).toBe(0);
    expect(affordableSlots(4, NOW)).toBeGreaterThan(0);
    expect(affordableSlots(4, NOW)).toBeLessThan(6);
    expect(affordableSlots(Number.NaN, NOW)).toBe(0);
    expect(STANDING_SLOTS.slice(0, 2).every((s) => s.symbol === "SOL")).toBe(true);
  });

  it("budgets at least one day after the end date instead of dividing by zero", () => {
    expect(affordableSlots(3.2, STANDING_UNTIL_TS + 86_400)).toBe(Math.floor(0.2 / (POOL_SOL_COST * 1.5)));
  });

  it("a slot is filled by an open, untouched, non-demo pool on its side with time left", () => {
    const slot = STANDING_SLOTS[0]; // SOL long → DN
    expect(slotPool(slot, [pool()], SPOTS.SOL, NOW)).not.toBeNull();
    expect(slotPool(slot, [pool({ touched: true })], SPOTS.SOL, NOW)).toBeNull();
    expect(slotPool(slot, [pool({ resolved: { side: "no" } as never })], SPOTS.SOL, NOW)).toBeNull();
    expect(slotPool(slot, [pool({ demo: true })], SPOTS.SOL, NOW)).toBeNull();
    expect(slotPool(slot, [pool({ dir: "UP", strike: 57 })], SPOTS.SOL, NOW)).toBeNull();
    expect(slotPool(slot, [pool({ endTs: NOW + STANDING_MIN_LEFT_SECS - 1 })], SPOTS.SOL, NOW)).toBeNull();
    // a DN strike above spot is already behind the price
    expect(slotPool(slot, [pool({ strike: 56 })], SPOTS.SOL, NOW)).toBeNull();
  });

  it("reports what is filled, what is next, and what the budget dropped", () => {
    const sol = standingStatus(8.56, [pool()], SPOTS, NOW);
    expect(sol).toMatchObject({ wanted: 6, filled: 1, dropped: 0 });
    expect(sol.next).toMatchObject({ symbol: "SOL", side: "short" });
    const poor = standingStatus(4, [], SPOTS, NOW);
    expect(poor.dropped).toBe(6 - poor.wanted);
    expect(standingStatus(2, [], SPOTS, NOW)).toMatchObject({ wanted: 0, filled: 0, next: null });
  });

  it("never picks a slot on a blocked asset (CRISIS, crisis pause, hold) next, and moves on to the next asset's", () => {
    const blockSol = (s: string) => s === "SOL";
    const st = standingStatus(8.56, [], SPOTS, NOW, blockSol);
    expect(st).toMatchObject({ wanted: 6, filled: 0, dropped: 0 });
    expect(st.next).toMatchObject({ symbol: "BTC", side: "long" });
    // Blocked slots still count as empty: health reads filled/wanted as before.
    expect(standingStatus(8.56, [], SPOTS, NOW, () => true)).toMatchObject({ wanted: 6, filled: 0, next: null });
    // No block: the first empty slot, as before.
    expect(standingStatus(8.56, [], SPOTS, NOW).next).toMatchObject({ symbol: "SOL", side: "long" });
  });

  it("holds an asset's standing slots for 2 h after a standing pool there is pulled in a crisis", () => {
    const pulled = (symbol: string, at: number | null, over: Partial<PulledPool> = {}): PulledPool => ({
      symbol,
      standing: true,
      pull: { reason: "crisis", requestedAt: at, landedAt: at == null ? null : at + 1 },
      ...over,
    });
    expect(STANDING_CRISIS_HOLD_SECS).toBe(2 * 3600);
    // A crisis pull ten minutes ago holds the asset until two hours after the pull, not after the CRISIS ends.
    const at = NOW - 600;
    expect(crisisHoldUntil("BTC", [pulled("BTC", at)], NOW)).toBe(at + STANDING_CRISIS_HOLD_SECS);
    expect(crisisHoldUntil("BTC", [pulled("BTC", at)], at + STANDING_CRISIS_HOLD_SECS)).toBeNull();
    // The latest crisis pull counts; the landed time stands in when the request time is missing.
    expect(crisisHoldUntil("BTC", [pulled("BTC", NOW - 7000), pulled("BTC", NOW - 60)], NOW)).toBe(NOW - 60 + STANDING_CRISIS_HOLD_SECS);
    expect(crisisHoldUntil("BTC", [{ symbol: "BTC", standing: true, pull: { reason: "crisis", requestedAt: null, landedAt: NOW - 60 } }], NOW)).toBe(NOW - 60 + STANDING_CRISIS_HOLD_SECS);
    // Only a crisis pull of a standing pool on that asset holds it.
    expect(crisisHoldUntil("SOL", [pulled("BTC", at)], NOW)).toBeNull();
    expect(crisisHoldUntil("BTC", [pulled("BTC", at, { standing: false })], NOW)).toBeNull();
    expect(crisisHoldUntil("BTC", [pulled("BTC", at, { pull: { reason: "halt-zone", requestedAt: at, landedAt: at } })], NOW)).toBeNull();
    expect(crisisHoldUntil("BTC", [pulled("BTC", at, { pull: { reason: "touch", requestedAt: at, landedAt: at } })], NOW)).toBeNull();
    expect(crisisHoldUntil("BTC", [pulled("BTC", null), { symbol: "BTC", standing: true, pull: null }, { symbol: "BTC" }], NOW)).toBeNull();
  });

  it("opens each slot at a 5% price-move strike on the grid and inside the band", () => {
    for (const slot of STANDING_SLOTS) {
      const spot = SPOTS[slot.symbol];
      const strike = standingStrike(slot, spot, NOW)!;
      expect(strike).not.toBeNull();
      expect(strikeInBand(slot.symbol, slot.side, spot, strike)).toBe(true);
      expect(Math.abs(strike - spot) / spot).toBeCloseTo(0.05, 2);
    }
  });
});

const base = (over: Partial<HealthInput> = {}): HealthInput => ({
  configured: true,
  keeperPubkey: KEEPER,
  lastTickTs: NOW - 2,
  now: NOW,
  sol: 8.5,
  usdc: 50_000,
  seedUsdc: 5000,
  openPools: 6,
  standingEnabled: true,
  standing: { wanted: 6, filled: 6, dropped: 0, next: null },
  ...over,
});

describe("/api/health colours (P0-2) and alerts (plan §6)", () => {
  it("is green when everything holds, and carries the P0-2 fields with no keys", () => {
    const h = healthOf(base(), "0.1.0+abc1234");
    expect(h.status).toBe("green");
    expect(h).toMatchObject({ keeperPubkey: KEEPER, lastTickAgeSecs: 2, keeperSol: 8.5, keeperUsdc: 50_000, openPools: 6, standingPoolsOk: true, regime: null, version: "0.1.0+abc1234" });
    expect(h.haltReason).toBeUndefined();
    expect(healthHttpStatus(h)).toBe(200);
    expect(JSON.stringify(h)).not.toMatch(/secret|rpc|https?:\/\//i);
  });

  it("goes red past 30 s without a pass, and pages past 120 s", () => {
    const late = healthOf(base({ lastTickTs: NOW - 31 }));
    expect(late.status).toBe("red");
    expect(late.haltReason).toMatch(/31 s/);
    expect(late.alerts.find((a) => a.signal === "heartbeat")?.level).toBe("warn");
    expect(healthHttpStatus(late)).toBe(503);
    const dead = healthOf(base({ lastTickTs: NOW - PAGE_TICK_SECS - 1 }));
    expect(dead.alerts.find((a) => a.signal === "heartbeat")?.level).toBe("page");
    expect(healthOf(base({ lastTickTs: null })).status).toBe("red");
  });

  it("uses this process's millisecond clock when it ran the pass", () => {
    const h = healthOf(base({ lastTickMs: NOW * 1000 - 1500, nowMs: NOW * 1000 }));
    expect(h.lastTickAgeMs).toBe(1500);
    expect(h.lastTickAgeSecs).toBe(1);
  });

  it("is red under the 1 SOL reserve, amber under 2 SOL, and warns on a thin mUSDC float", () => {
    expect(healthOf(base({ sol: 0.9 })).status).toBe("red");
    const low = healthOf(base({ sol: 1.5 }));
    expect(low.status).toBe("amber");
    expect(low.alerts[0]).toMatchObject({ signal: "keeper-sol", level: "warn" });
    expect(healthOf(base({ usdc: 9000 })).alerts.map((a) => a.signal)).toContain("keeper-usdc");
  });

  it("is red with no standing pool open, amber while one is reopened or the budget pauses some", () => {
    expect(healthOf(base({ standing: { wanted: 6, filled: 0, dropped: 0, next: STANDING_SLOTS[0] } })).status).toBe("red");
    expect(healthOf(base({ standing: { wanted: 0, filled: 0, dropped: 6, next: null } })).haltReason).toMatch(/no longer covers/);
    const reopening = healthOf(base({ standing: { wanted: 6, filled: 5, dropped: 0, next: STANDING_SLOTS[5] } }));
    expect(reopening.status).toBe("amber");
    expect(reopening.standingPoolsOk).toBe(false);
    expect(healthOf(base({ standing: { wanted: 4, filled: 4, dropped: 2, next: null } })).status).toBe("amber");
  });

  it("without the standing job, is red only when no pool at all is open", () => {
    expect(healthOf(base({ standingEnabled: false, standing: null, openPools: 0 })).status).toBe("red");
    const h = healthOf(base({ standingEnabled: false, standing: null, openPools: 2 }));
    expect(h.status).toBe("green");
    expect(h.standingPoolsOk).toBeNull();
  });

  it("pages on an overdue resolve, an unpulled touch, a swap after a touch, a verifier mismatch, an upgrade and the kill switch", () => {
    const cases: [Partial<HealthInput>, string][] = [
      [{ overdueResolves: 1 }, "resolve-overdue"],
      [{ unpulledTouchedPools: 2 }, "touch-pull"],
      [{ swapsAfterTouch: 1 }, "swap-after-touch"],
      [{ verifier: { lastRunTs: NOW, checked: 4, mismatches: 1, unknown: 0 } }, "verifier"],
      [{ program: { ok: false, checkedAt: NOW, deploySlot: 1, detail: "redeployed" } }, "program-upgrade"],
      [{ killSwitch: true }, "kill-switch"],
    ];
    for (const [over, signal] of cases) {
      const h = healthOf(base(over));
      expect(h.status, signal).toBe("red");
      expect(h.alerts.find((a) => a.signal === signal)?.level, signal).toBe("page");
    }
  });

  it("warns (never green-by-default) when the program could not be read, caps are near full, or feeds diverge", () => {
    expect(healthOf(base({ program: { ok: null, checkedAt: NOW, deploySlot: null } })).status).toBe("amber");
    const h = healthOf(base({ deployed: { seededOpenUsdc: 37_000, capUsdc: 40_000 } }));
    expect(h.deployedPctByCap.global).toBe(92.5);
    expect(h.status).toBe("amber");
    expect(healthOf(base({ feedDivergence: { SOL: 0.006 } })).alerts[0]).toMatchObject({ signal: "feeds", level: "warn" });
    expect(healthOf(base()).programHashOk).toBeNull();
    expect(healthOf(base()).verifier).toBeNull();
  });

  it("names its build", () => {
    expect(buildVersion({ GIT_SHA: "0123456789" })).toMatch(/^\d+\.\d+\.\d+\+0123456$/);
    expect(buildVersion({})).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

const touch = (ts: number): TouchProof => ({ price: 50, source: "phoenix-mark", ts, mark: 50, oracle: 50, min: 50, max: 55, simulated: false });

describe("health signals from the store", () => {
  const m = (over: Partial<KeeperMarket> & { pull?: unknown }) => ({ pda: "A", endTs: NOW + 300, resolved: null, touch: null, ...over });

  it("counts pools unresolved 10 minutes after their end", () => {
    expect(overdueResolves([m({ endTs: NOW - 601 }), m({ endTs: NOW - 599 }), m({ endTs: NOW - 9999, resolved: { side: "no", sig: null, ts: 0 } })], NOW)).toBe(1);
  });

  it("counts touched open pools whose keeper liquidity was not pulled within 10 s", () => {
    const pull = (state: "pending" | "landed" | "none" | "expired") =>
      ({ state, reason: "touch", requestedAt: NOW - 60, landedAt: state === "landed" ? NOW - 58 : null, withdrawSig: null, redeemSig: null, redeemedUsdc: null }) as const;
    expect(unpulledTouchedPools([m({ touch: touch(NOW - 11) }), m({ touch: touch(NOW - 5) }), m({ touch: touch(NOW - 60), pull: pull("landed") })], NOW)).toBe(1);
    // A pull still in flight, or one that never landed, leaves the keeper's liquidity in the pool.
    expect(unpulledTouchedPools([m({ touch: touch(NOW - 60), pull: pull("pending") }), m({ touch: touch(NOW - 60), pull: pull("expired") }), m({ touch: touch(NOW - 60), pull: pull("none") })], NOW)).toBe(2);
  });

  it("counts buys after a touch, but not the keeper's own and not before the touch", () => {
    const markets = [m({ pda: "A", touch: touch(NOW - 100) }), m({ pda: "B" })];
    const ev = (market: string, ts: number, wallet = "W", kind: "buy" | "sell" = "buy") => ({ market, ts, wallet, kind });
    expect(swapsAfterTouch(markets, [ev("A", NOW - 50), ev("A", NOW - 150), ev("A", NOW - 40, KEEPER), ev("A", NOW - 30, "W", "sell"), ev("B", NOW - 10)], KEEPER, NOW)).toBe(1);
  });
});

describe("buys after a touch: an outside wallet on a live pool pages, sandbox pools and our test wallets are information", () => {
  const OUTSIDE = "Outs1de1111111111111111111111111111111111111";
  const FAMILY = "4XASCd2sMfyptisv74yQs3ZT9oKpBiXWaWmbrzGbmNdd"; // a keeper-derived test wallet (the D3 sniper drill's)
  const LISTED = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1"; // TRACTION_EXCLUDE_WALLETS (the saved e2e burner)
  const OURS = new Set([KEEPER, FAMILY, LISTED]);
  const LIVE = "LivePoo1111111111111111111111111111111111111";
  const DEMO = "DemoPoo1111111111111111111111111111111111111";
  const markets = [
    { pda: LIVE, endTs: NOW + 300, resolved: null, touch: touch(NOW - 100), demo: false },
    { pda: DEMO, endTs: NOW + 300, resolved: null, touch: touch(NOW - 100), demo: true },
  ];
  const buy = (market: string, wallet: string, ts = NOW - 50) => ({ market, wallet, ts, kind: "buy" as const });

  it("splits each late buy by pool and wallet, and the two counts add up to the old total", () => {
    const events = [
      buy(LIVE, OUTSIDE), // the I4 failure: pages
      buy(DEMO, OUTSIDE), // a stranger on a sandbox pool after its simulated wick: information
      buy(LIVE, FAMILY), // our sniper drill on a live pool: information
      buy(DEMO, FAMILY),
      buy(LIVE, LISTED),
    ];
    expect(classifySwapsAfterTouch(markets, events, KEEPER, OURS, NOW)).toEqual({ live: 1, demoOrTest: 4 });
    expect(swapsAfterTouch(markets, events, KEEPER, NOW)).toBe(5);
  });

  it("still leaves out the keeper's own buys, sells, buys before the touch and touches older than a day", () => {
    const old = [{ pda: LIVE, endTs: NOW + 300, resolved: null, touch: touch(NOW - 86_400), demo: false }];
    const events = [buy(LIVE, KEEPER), { ...buy(LIVE, OUTSIDE), kind: "sell" as const }, buy(LIVE, OUTSIDE, NOW - 150), buy(LIVE, OUTSIDE, NOW - 100)];
    expect(classifySwapsAfterTouch(markets, events, KEEPER, OURS, NOW)).toEqual({ live: 0, demoOrTest: 0 });
    expect(classifySwapsAfterTouch(old, [buy(LIVE, OUTSIDE)], KEEPER, OURS, NOW)).toEqual({ live: 0, demoOrTest: 0 });
    // With the keeper unknown, its buy is an outside wallet's like any other (nothing is assumed ours).
    expect(classifySwapsAfterTouch(markets, [buy(LIVE, KEEPER)], null, new Set(), NOW)).toEqual({ live: 1, demoOrTest: 0 });
  });

  it("the buy that turned live health red on Dec 5 (D3's +1 s snipe on a sandbox pool, 2 s after the wick) is information", () => {
    // Pool ABG:SOL:DN:54.4800:1796503879:D, touched (simulated) at 1796503574; the snipe's block time 1796503576.
    const pool = { pda: "8sSr1ogzYoqnKotaV7nbfRehD6ZppU46jByRAGsA8887", endTs: 1796503879, resolved: null, touch: touch(1796503574), demo: true };
    const snipe = { market: pool.pda, wallet: FAMILY, ts: 1796503576, kind: "buy" as const };
    const at = 1796537378; // Dec 6, 00:09 CST
    expect(classifySwapsAfterTouch([pool], [snipe], KEEPER, OURS, at)).toEqual({ live: 0, demoOrTest: 1 });
    // Even from a wallet we did not recognise, a sandbox pool's late buy does not page.
    expect(classifySwapsAfterTouch([pool], [snipe], KEEPER, new Set([KEEPER]), at)).toEqual({ live: 0, demoOrTest: 1 });
  });

  it("health: a live late buy pages red; demo/test late buys alone stay green, with the count on show and no halt reason", () => {
    const red = healthOf(base({ swapsAfterTouch: 1, swapsAfterTouchDemoOrTest: 3 }));
    expect(red.status).toBe("red");
    expect(red.alerts.find((a) => a.signal === "swap-after-touch")).toMatchObject({ level: "page" });
    expect(red.haltReason).toMatch(/1 buy\(s\) by an outside wallet landed on a live pool after its touch/);
    expect(red).toMatchObject({ swapsAfterTouch: 1, swapsAfterTouchDemoOrTest: 3 });

    const info = healthOf(base({ swapsAfterTouch: 0, swapsAfterTouchDemoOrTest: 1 }));
    expect(info.status).toBe("green");
    expect(info.alerts).toEqual([]);
    expect(info.haltReason).toBeUndefined();
    expect(info).toMatchObject({ swapsAfterTouch: 0, swapsAfterTouchDemoOrTest: 1 });
    expect(healthHttpStatus(info)).toBe(200);
    // Not reported: zeros, as the store's other counts are.
    expect(healthOf(base())).toMatchObject({ swapsAfterTouch: 0, swapsAfterTouchDemoOrTest: 0 });
  });
});

describe("pm-AMM program pin (I11)", () => {
  const header = (tag: number, slot: number) => {
    const b = new Uint8Array(45);
    const v = new DataView(b.buffer);
    v.setUint32(0, tag, true);
    v.setBigUint64(4, BigInt(slot), true);
    return b;
  };

  it("reads the deploy slot from a programdata header", () => {
    expect(deploySlotOf(header(3, PM_AMM_PIN.deploySlot))).toBe(PM_AMM_PIN.deploySlot);
    expect(deploySlotOf(header(2, 5))).toBeNull();
    expect(deploySlotOf(new Uint8Array(4))).toBeNull();
  });

  it("is ok only for the pinned programdata, slot and hash; unknown when unreadable", () => {
    const pinned = { programData: PM_AMM_PIN.programData, deploySlot: PM_AMM_PIN.deploySlot };
    expect(judgeProgram(pinned).ok).toBe(true);
    expect(judgeProgram({ ...pinned, sha256: PM_AMM_PIN.sha256 }).ok).toBe(true);
    expect(judgeProgram({ ...pinned, deploySlot: PM_AMM_PIN.deploySlot + 1 }).ok).toBe(false);
    expect(judgeProgram({ ...pinned, programData: "x" }).ok).toBe(false);
    expect(judgeProgram({ ...pinned, sha256: "00" }).ok).toBe(false);
    expect(judgeProgram(null).ok).toBeNull();
    expect(judgeProgram({ programData: null, deploySlot: null }).ok).toBeNull();
  });
});

describe("/state carries open and recent pools only", () => {
  const km = (i: number, over: Partial<KeeperMarket> = {}): KeeperMarket => ({
    pda: `Pool${String(i).padStart(4, "0")}`.padEnd(44, "x"),
    marketId: i,
    name: `ABG:SOL:DN:${i}`,
    symbol: "SOL",
    dir: "DN",
    strike: 50,
    endTs: NOW - i * 600,
    demo: false,
    createdAt: NOW - i * 600 - 300,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: i > 0 ? { side: "no", sig: null, ts: NOW - i * 600 } : null,
    ...over,
  });

  it("keeps every open pool, the last two hours, the pools the feed names, and a floor of the newest", () => {
    const all = Object.fromEntries(Array.from({ length: 200 }, (_, i) => km(i)).map((m) => [m.pda, m]));
    const named = km(150).pda;
    const list = stateMarkets(all, [{ market: named }], NOW);
    // pools 0..11 ended less than two hours ago (pool 12 ended exactly two hours ago: not recent)
    const recent = Math.floor(STATE_RECENT_SECS / 600);
    expect(list.length).toBe(Math.max(STATE_MIN_MARKETS, recent) + 1);
    expect(list.some((m) => m.pda === named)).toBe(true);
    expect(list.some((m) => m.pda === km(100).pda)).toBe(false);
    expect(list[0].resolved).toBeNull();
  });

  it("is capped, and carries the standing flag but no keeper bookkeeping", () => {
    const open = Object.fromEntries(Array.from({ length: 120 }, (_, i) => km(i, { endTs: NOW + i, resolved: null, standing: i === 0 })).map((m) => [m.pda, m]));
    const list = stateMarkets(open, [], NOW, 80);
    expect(list).toHaveLength(80);
    expect(list.find((m) => m.pda === km(0).pda)?.standing).toBeUndefined(); // the newest 80 by expiry
    const one = stateMarkets({ a: { ...km(0, { standing: true }), lastIndexMs: 5 } as KeeperMarket }, [], NOW);
    expect(one[0].standing).toBe(true);
    expect(one[0]).not.toHaveProperty("lastIndexMs");
  });
});

describe("liveness (Fly's machine check and GET /api/keeper/tick)", () => {
  const now = 1_796_500_000;
  it("is ok only for a pass inside the last minute", () => {
    expect(liveness(now - 5, now)).toEqual({ status: 200, body: { ok: true, lastTickAgeSecs: 5 } });
    expect(liveness(now - (LIVE_TICK_SECS - 1), now).status).toBe(200);
    expect(liveness(now - LIVE_TICK_SECS, now)).toEqual({ status: 503, body: { ok: false, lastTickAgeSecs: LIVE_TICK_SECS } });
  });
  it("is down, not zero, before the first pass or on a bad timestamp", () => {
    expect(liveness(null, now)).toEqual({ status: 503, body: { ok: false, lastTickAgeSecs: null } });
    expect(liveness(undefined, now).body.lastTickAgeSecs).toBeNull();
    expect(liveness(Number.NaN, now).status).toBe(503);
  });
  it("stays up while health is red for a reason a restart cannot fix", () => {
    // A buy after a touch makes /health red (503) — liveness only asks whether the loop runs.
    expect(liveness(now - 2, now).status).toBe(200);
  });
});

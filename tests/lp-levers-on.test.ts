/**
 * The LP levers switched ON (mocked here; every one is off in the build): each does what src/config/lp-levers.ts
 * says, and only that. No network: the Binance read and the pool reads are given fakes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/lp-levers", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/config/lp-levers")>();
  const on = <T extends object>(x: T): T => Object.freeze({ ...x, ENABLED: true });
  return {
    ...real,
    LP_LEVERS: Object.freeze({
      LEAD_FLOOR: on(real.LP_LEVERS.LEAD_FLOOR),
      CEX_LEAD: on(real.LP_LEVERS.CEX_LEAD),
      FEWER_POOLS: on(real.LP_LEVERS.FEWER_POOLS),
      EXIT_FEE: on(real.LP_LEVERS.EXIT_FEE),
      CORRELATED_CAPS: on(real.LP_LEVERS.CORRELATED_CAPS),
    }),
  };
});

const { LP_LEVERS } = await import("../src/config/lp-levers");
const { touchProbability } = await import("../src/lib/engine/barrier");
const { leadFrom, modelFloorRefusal } = await import("../src/lib/engine/model-floor");
const { floorMult } = await import("../src/lib/risk/pricing");
const { leadFloor } = await import("../src/lib/risk/lead-floor");
const { floorInputs } = await import("../src/lib/venues/hl-sale");
const { syntheticMarket } = await import("../src/lib/engine/quote");
const { leadFloorBreaches, resetLeadFloorClock } = await import("../keeper/lead-floor");
const { leadCheckFor, leadRing, pollLead, resetLead } = await import("../keeper/cex-lead");
const { chooseStrike, joinRule } = await import("../src/lib/engine/strikes");
const { affordableSlots, STANDING_UNTIL_TS, standingSlotCap, standingStatus } = await import("../keeper/standing");
const { sellBackGate } = await import("../src/lib/engine/cover-value");

const H1 = 3600;

describe("LP lever 1 on: the lead floor", () => {
  const keeper = { risk: { SOL: { sigmaEff: 0.85, realizedSigma: null, crisis: null, leadFloor: { long: 1.15, short: 1 } } } };
  const live = { symbol: "SOL" as const, dir: "DN" as const, demo: false };

  it("reads the side's surcharge from /state; a demo pool stays exempt", () => {
    expect(leadFrom(keeper, live)).toEqual({ surcharge: 1.15 });
    expect(leadFrom(keeper, { ...live, dir: "UP" })).toEqual({ surcharge: 1 });
    expect(leadFrom(keeper, { ...live, demo: true })).toBeNull();
    expect(leadFrom(null, live)).toEqual({ surcharge: 1 });
    expect(floorInputs({ ...live, venue: undefined }, keeper, { SOL: { mark: 100, oracle: 100 } }).lead).toEqual({ surcharge: 1.15 });
  });

  it("the page refuses a near-trigger pool at its opening price that today's floor sells", () => {
    const K = 98.8;
    const seed = 1.3 * touchProbability(100, K, 0.85, H1);
    const a = { poolPrice: seed, spot: 100, strike: K, sigma: 0.85, secsLeft: H1, mult: floorMult(false) };
    expect(modelFloorRefusal(a)).toBeNull();
    expect(modelFloorRefusal({ ...a, lead: { surcharge: 1 } })).not.toBeNull();
  });

  it("the keeper pulls a pool under the lead floor, reads at most once per CHECK_SECS, and pulls nothing on a failed read", async () => {
    resetLeadFloorClock();
    const now = 1_800_000_000;
    const pools = [
      { pda: "near", symbol: "SOL" as const, dir: "DN" as const, strike: 98.8, endTs: now + H1 },
      { pda: "far", symbol: "SOL" as const, dir: "DN" as const, strike: 97, endTs: now + H1 },
    ];
    const at = () => ({ tick: { mark: 100, oracle: 100 }, sigma: 0.85, mult: () => floorMult(false), surcharge: () => 1 });
    const bpsAt = (K: number) => Math.round(1.3 * touchProbability(100, K, 0.85, H1) * 10_000);
    const reads: string[][] = [];
    const read = async (pdas: string[]) => {
      reads.push(pdas);
      return [syntheticMarket({ seedUsdc: 1000, priceBps: bpsAt(98.8), durationSecs: H1, now }), syntheticMarket({ seedUsdc: 1000, priceBps: Math.max(300, bpsAt(97)), durationSecs: H1, now })];
    };
    const out = await leadFloorBreaches(pools, at, read, now * 1000);
    expect(out.map((b) => b.pda)).toEqual(["near"]);
    expect(out[0].floor).toBeCloseTo(leadFloor({ spot: 100, strike: 98.8, sigma: 0.85, secsLeft: H1, mult: floorMult(false) }), 10);
    expect(await leadFloorBreaches(pools, at, read, now * 1000 + 1000)).toEqual([]);
    expect(reads).toHaveLength(1);
    resetLeadFloorClock();
    expect(
      await leadFloorBreaches(pools, at, async () => {
        throw new Error("rpc down");
      }, now * 1000),
    ).toEqual([]);
  });
});

describe("LP lever 2 on: the CEX lead", () => {
  afterEach(() => resetLead());

  it("polls Binance (a fake here) and pulls when Binance is in the halt zone ahead of Phoenix", async () => {
    const t = 1_800_000_000_000;
    let calls = 0;
    await pollLead(t, async () => {
      calls++;
      return { ok: true, json: async () => [{ symbol: "SOLUSDT", price: "98.9" }] };
    });
    // A second pass inside POLL_MS reads nothing more.
    await pollLead(t + 100, async () => {
      calls++;
      return { ok: true, json: async () => [] };
    });
    expect(calls).toBe(1);
    expect(leadRing("SOL")).toHaveLength(1);
    const at = leadRing("SOL")[0].t;
    const feed = [{ t: at - 30_000, mark: 100, oracle: 100 }, { t: at, mark: 99.7, oracle: 99.7 }];
    expect(leadCheckFor({ symbol: "SOL", dir: "DN", strike: 98 }, 1, feed, at)).toMatchObject({ pull: true, why: "zone" });
    expect(leadCheckFor({ symbol: "SOL", dir: "UP", strike: 102 }, 1, feed, at).pull).toBe(false);
  });
});

describe("LP lever 3 on: fewer pools", () => {
  it("keeps two standing slots, SOL long and short", () => {
    expect(standingSlotCap()).toBe(LP_LEVERS.FEWER_POOLS.STANDING_SLOTS);
    expect(affordableSlots(1_000, STANDING_UNTIL_TS - 86_400)).toBe(2);
    const s = standingStatus(1_000, [], {}, STANDING_UNTIL_TS - 86_400);
    expect(s).toMatchObject({ wanted: 2, filled: 0, dropped: 0, next: { symbol: "SOL", side: "long" } });
  });

  it("a live request joins a pool the old rule would not; a sandbox request keeps the old rule", () => {
    expect(joinRule(false)).toEqual({ minRemainingFraction: 0.4, moveJoinTolerance: 0.3, maxStrikeGap: 0.025 });
    expect(joinRule(true)).toEqual({ minRemainingFraction: 0.5, moveJoinTolerance: 0.15, maxStrikeGap: 0.015 });
    const now = 1_800_000_000;
    // A 3% move pool when 2.4% is asked: 25% off, outside 0.15, inside 0.30. 45% of the hour left: under 0.5, over 0.4.
    const pool = { pda: "P", symbol: "SOL" as const, dir: "DN" as const, strike: 97, endTs: now + 0.45 * H1 + 10, demo: false, touched: false, resolved: false };
    const req = { symbol: "SOL" as const, side: "long" as const, liqPrice: null, movePct: 2.4, spot: 100, duration: "1h" as const, demo: false, now, pools: [pool] };
    expect(chooseStrike(req)).toMatchObject({ kind: "existing", pool: { pda: "P" } });
    expect(chooseStrike({ ...req, demo: true, pools: [{ ...pool, demo: true }] }).kind).not.toBe("existing");
  });
});

describe("LP lever 4 on: the sell-back hold", () => {
  const base = { status: "active" as const, ownsWallet: true, secondsLeft: 900, pool: { closed: null } };
  it("no sale back in the first MIN_HOLD_SECS; open after", () => {
    const g = sellBackGate({ ...base, heldSecs: 30 });
    expect(g).toMatchObject({ ok: false, code: "hold" });
    expect(!g.ok && g.reason).toContain("90 s to go");
    expect(sellBackGate({ ...base, heldSecs: LP_LEVERS.EXIT_FEE.MIN_HOLD_SECS })).toEqual({ ok: true });
    // Unknown purchase time: no hold is invented.
    expect(sellBackGate({ ...base, heldSecs: null })).toEqual({ ok: true });
  });
});

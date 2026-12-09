/**
 * FLOOR_FIX (Dec 8 2026): every live 5-minute and 15-minute cover opened at the 3% seed floor, while the
 * keeper's own model put its touch odds at well under 0.1%. Behind MODEL_SEED_FLOOR (off by default) the
 * 3% floor on those two windows becomes a tail floor read off real history (src/lib/risk/seed-floor.ts).
 * What must hold:
 * - flag off: every price is exactly today's;
 * - flag on: never above today's price, never under the model's (mult × p_model), never under 0.10%;
 *   1-hour and 24-hour pools exactly as today; only with σ measured, a fresh price and both regime views
 *   NORMAL (so not in a keeper's first minutes after a restart with RISK_MODES_V2, review M1);
 * - the paused-cover estimate and the embed card price through the same rule (review L5);
 * - a tail-floored pool is never refused by the buy page's model floor when it opens;
 * - the price the keeper names before a pool opens is the price the pool opens at (the page's estimate and
 *   the on-chain pool agree).
 *
 * The keeper half runs the keeper's own sale path (findOrCreateMarket) on fakes; nothing touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import { DEFAULT_VOL, SEED_BPS_MAX, SEED_BPS_MIN, seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import { EMBED } from "../src/config/embed";
import { embedQuote, type EmbedConfig } from "../src/lib/embed/card";
import { indicativeWhilePaused, type IndicativeInput } from "../src/lib/engine/indicative";
import { RISK } from "../src/lib/risk/config";
import { floorMult, seedMult } from "../src/lib/risk/pricing";
import { modelFloorRefusal, openingPriceBps } from "../src/lib/engine/model-floor";
import { chooseStrike, CREATE_PAD_SECS, DURATION_SECS } from "../src/lib/engine/strikes";
import {
  seedFloorNow,
  seedFloorRuleFrom,
  seedPriceBpsWith,
  sigmaDistance,
  TAIL_FLOOR_MARGIN,
  TAIL_FLOOR_MIN_BPS,
  TAIL_FLOOR_WINDOWS,
  TAIL_TOUCH_RATES,
  tailFloorBps,
  windowOfLife,
} from "../src/lib/risk/seed-floor";
import type { DurationPreset, PerpPosition, Sym } from "../src/lib/types";

const fake = vi.hoisted(() => ({
  opened: [] as { name: string; initialPriceBps: number }[],
  sends: 0,
}));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const client = {
    yesMint: () => KP.generate().publicKey,
    noMint: () => KP.generate().publicKey,
    marketPda: () => KP.generate().publicKey,
    ix: {
      initializeMarket: async (a: { name: string; initialPriceBps: number }) => {
        fake.opened.push({ name: a.name, initialPriceBps: a.initialPriceBps });
        return {};
      },
      depositLiquidity: async () => ({}),
    },
    sendIxs: async () => {
      fake.sends += 1;
      return `sig-${fake.sends}`;
    },
    fetchLpPosition: async () => {
      throw new Error("no LP read in this test");
    },
  };
  const connection = {
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getSignaturesForAddress: async () => [],
    getParsedTransaction: async () => null,
  };
  const c = { client, connection };
  return {
    MEMO_PROGRAM_ID: new PK("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    MARKET_ACCOUNT_SIZE: 443,
    chain: () => c,
    rotateRpc: () => undefined,
    keeperPubkey: () => keeperEnv().keypair?.publicKey ?? null,
    withRpc: async <T,>(fn: (x: typeof c) => Promise<T>) => fn(c),
    keeperBalances: async () => ({ sol: 5, usdc: 100_000 }),
    fetchKeeperMarkets: async () => [],
    fetchMarketsBatch: async (pdas: string[]) => pdas.map(() => null),
    fetchKeeperLp: async (pdas: string[]) => pdas.map(() => ({ seen: false, shares: null })),
    memoIx: () => {
      throw new Error("no memo in this test");
    },
    referenceIx: () => {
      throw new Error("no reference in this test");
    },
    cuIx: () => ({}),
    sleep: async () => undefined,
  };
});

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const px: Record<Sym, number> = { SOL: 100, BTC: 90_000, ETH: 3_000 };
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: px[s], oracle: px[s], ts: Date.now() });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../src/lib/adapters/phoenix", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/adapters/phoenix")>()),
  fetchCandleWindow: async () => [],
}));

vi.mock("../keeper/indexer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/indexer")>()),
  indexMarket: async () => 0,
}));

vi.mock("../keeper/yield/epoch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/yield/epoch")>()),
  yieldStep: async () => undefined,
  houseCapacityUsdc: () => null,
}));

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-tailfloor-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
delete process.env.HALT_PCT;
delete process.env.KEEPER_STANDING_POOLS;
delete process.env.RISK_MODES_V2;
delete process.env.MODEL_SEED_FLOOR;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getState, seedFloorRule } = await import("../keeper/core");
const { measuredRegimeFor, regimeFor } = await import("../keeper/pull");
const { OPERATOR } = await import("../keeper/limits");

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
  delete process.env.MODEL_SEED_FLOOR;
});

const LIVE = 1.3;
const WINDOWS: DurationPreset[] = ["5m", "15m", "1h", "24h"];
const life = (w: DurationPreset) => DURATION_SECS[w] + CREATE_PAD_SECS;
/** A grid of opening prices: spots, triggers 0.25–15% away either side, σ from calm to a crash, every window, every multiplier. */
function* grid(): Generator<{ spot: number; strike: number; sigma: number; secs: number; mult: number; w: DurationPreset }> {
  for (const spot of [61.1, 100, 3_000, 90_000]) {
    for (const move of [0.0025, 0.01, 0.015, 0.02, 0.03, 0.05, 0.08, 0.12, 0.15]) {
      for (const strike of [spot * (1 - move), spot * (1 + move)]) {
        for (const sigma of [0.6, 0.85, 1.25, 2, 4]) {
          for (const w of WINDOWS) {
            for (const secs of [DURATION_SECS[w], life(w)]) {
              for (const mult of [1, 1.05, LIVE, LIVE * 1.25, LIVE * 3, LIVE * 1.15]) yield { spot, strike, sigma, secs, mult, w };
            }
          }
        }
      }
    }
  }
}

describe("MODEL_SEED_FLOOR: the switch", () => {
  it("on for \"1\" or \"true\" (any case, trimmed), off for anything else and by default", () => {
    for (const on of ["1", "true", "TRUE", " true ", "True"]) expect(seedFloorRuleFrom(on), on).toBe("tail");
    for (const off of [undefined, null, "", "0", "false", "yes", "on", "tail", "2"]) expect(seedFloorRuleFrom(off as string | undefined), String(off)).toBe("fixed");
  });

  it("off: every price is today's to the basis point (`seedPriceBps`), and with no rule at all", () => {
    for (const g of grid()) {
      const today = seedPriceBps(g.spot, g.strike, g.sigma, g.secs, g.mult);
      expect(seedPriceBpsWith("fixed", g.spot, g.strike, g.sigma, g.secs, g.mult)).toBe(today);
      expect(seedPriceBpsWith(undefined, g.spot, g.strike, g.sigma, g.secs, g.mult)).toBe(today);
      const tick = { mark: g.spot, oracle: g.spot };
      expect(openingPriceBps({ dir: g.strike < g.spot ? "DN" : "UP", tick, strike: g.strike, sigma: g.sigma, secs: g.secs, mult: g.mult })).toBe(today);
    }
  });
});

describe("MODEL_SEED_FLOOR on: the tail floor", () => {
  it("only the 5m and 15m windows have one; a pool's life (window plus the create pad) maps to its window", () => {
    expect(TAIL_FLOOR_WINDOWS.sort()).toEqual(["15m", "5m"]);
    for (const w of WINDOWS) {
      expect(windowOfLife(DURATION_SECS[w])).toBe(w);
      expect(windowOfLife(life(w))).toBe(w);
    }
    expect(windowOfLife(299)).toBeNull();
    expect(tailFloorBps("1h", 9)).toBeNull();
    expect(tailFloorBps("24h", 9)).toBeNull();
  });

  it("is 2× the measured rate, never rises with distance, never over 3% and never under 0.10%", () => {
    expect(TAIL_FLOOR_MARGIN).toBe(2);
    expect(TAIL_FLOOR_MIN_BPS).toBe(10);
    for (const w of TAIL_FLOOR_WINDOWS) {
      const table = TAIL_TOUCH_RATES[w]!;
      expect(table.length).toBeGreaterThan(3);
      for (let k = 1; k < table.length; k++) {
        expect(table[k][0], `${w} row ${k}`).toBeGreaterThan(table[k - 1][0]);
        expect(table[k][1], `${w} row ${k}`).toBeLessThanOrEqual(table[k - 1][1]);
      }
      for (const [d, rate] of table) {
        const at = tailFloorBps(w, d)!;
        expect(at).toBe(Math.max(TAIL_FLOOR_MIN_BPS, Math.min(SEED_BPS_MIN, Math.round(rate * 2 * 10_000))));
      }
      let prev = Infinity;
      for (let d = 0; d <= 40; d += 0.05) {
        const bps = tailFloorBps(w, d)!;
        expect(bps, `${w} d=${d}`).toBeLessThanOrEqual(prev);
        expect(bps).toBeLessThanOrEqual(SEED_BPS_MIN);
        expect(bps).toBeGreaterThanOrEqual(TAIL_FLOOR_MIN_BPS);
        prev = bps;
      }
      expect(tailFloorBps(w, Infinity)).toBeGreaterThanOrEqual(TAIL_FLOOR_MIN_BPS);
      expect(tailFloorBps(w, Number.NaN)).toBe(tailFloorBps(w, 0));
    }
  });

  it("never above today's price, never under the model's, never under 0.10% nor over 95%; 1h and 24h exactly as today", () => {
    let lower = 0;
    for (const g of grid()) {
      const today = seedPriceBps(g.spot, g.strike, g.sigma, g.secs, g.mult);
      const tail = seedPriceBpsWith("tail", g.spot, g.strike, g.sigma, g.secs, g.mult);
      const model = Math.round(touchProbability(g.spot, g.strike, g.sigma, g.secs) * g.mult * 10_000);
      const at = JSON.stringify(g);
      expect(tail, at).toBeLessThanOrEqual(today);
      expect(tail, at).toBeGreaterThanOrEqual(Math.min(model, SEED_BPS_MAX));
      expect(tail, at).toBeGreaterThanOrEqual(TAIL_FLOOR_MIN_BPS);
      expect(tail, at).toBeLessThanOrEqual(SEED_BPS_MAX);
      if (g.w === "1h" || g.w === "24h") expect(tail, at).toBe(today);
      // Where the model is over 3% the price is the model's either way.
      if (model >= SEED_BPS_MIN) expect(tail, at).toBe(today);
      if (tail < today) lower++;
    }
    expect(lower).toBeGreaterThan(100);
  });

  it("a tail-floored pool is not refused by the buy page's model floor when it opens, wherever today's pool is not (live and sandbox, any busy side)", () => {
    let checked = 0;
    for (const g of grid()) {
      if (g.w !== "5m" && g.w !== "15m") continue;
      for (const [demo, busy] of [[true, 1], [false, 1], [false, 1.25], [false, 3]] as [boolean, number][]) {
        const refusalAt = (bps: number) => modelFloorRefusal({ poolPrice: bps / 10_000, spot: g.spot, strike: g.strike, sigma: g.sigma, secsLeft: g.secs, mult: floorMult(demo, busy) });
        // Today's 95% cap can sit under a floor of 0.85 × 3 × p_model on a trigger a hair away: refused either way.
        if (refusalAt(seedPriceBps(g.spot, g.strike, g.sigma, g.secs, seedMult(demo, busy))) != null) continue;
        const bps = seedPriceBpsWith("tail", g.spot, g.strike, g.sigma, g.secs, seedMult(demo, busy));
        expect(refusalAt(bps), `${JSON.stringify(g)} demo=${demo} busy=${busy} at ${bps}`).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("the finding's own example: a live SOL 5-minute cover 2% away at base σ opens at 3% today, and at the tail floor with the switch on", () => {
    const secs = life("5m");
    const strike = 98;
    const p = touchProbability(100, strike, DEFAULT_VOL.SOL, secs);
    expect(p).toBeLessThan(1e-6);
    expect(seedPriceBps(100, strike, DEFAULT_VOL.SOL, secs, LIVE)).toBe(300);
    const d = sigmaDistance(100, strike, DEFAULT_VOL.SOL, secs);
    expect(d).toBeCloseTo(7.4, 1);
    const tail = seedPriceBpsWith("tail", 100, strike, DEFAULT_VOL.SOL, secs, LIVE);
    expect(tail).toBe(tailFloorBps("5m", d));
    expect(tail).toBeLessThanOrEqual(30);
  });

  it("openingPriceBps passes the rule through, and still prices at the feed nearest the trigger", () => {
    const secs = life("15m");
    const a = { dir: "DN" as const, tick: { mark: 100, oracle: 99.6 }, strike: 97, sigma: 0.85, secs, mult: LIVE };
    const tail = openingPriceBps({ ...a, floor: "tail" });
    expect(tail).toBe(Math.max(seedPriceBpsWith("tail", 100, 97, 0.85, secs, LIVE), seedPriceBpsWith("tail", 99.6, 97, 0.85, secs, LIVE)));
    expect(tail).toBe(seedPriceBpsWith("tail", 99.6, 97, 0.85, secs, LIVE));
    expect(tail).toBeLessThan(openingPriceBps(a));
    expect(openingPriceBps({ ...a, floor: "fixed" })).toBe(openingPriceBps(a));
  });
});

describe("the tail floor applies only with σ measured, a fresh price and every regime view NORMAL (M1)", () => {
  const normal = { regime: "NORMAL" as const, sigmaRatio: 1.1, feedAgeSecs: 2 };
  it("flag on: tail only when every reading is NORMAL, measured and fresh", () => {
    expect(seedFloorNow("tail", normal)).toBe("tail");
    expect(seedFloorNow("tail", normal, normal)).toBe("tail");
    for (const r of ["ELEVATED", "CRISIS", null] as const) expect(seedFloorNow("tail", { ...normal, regime: r })).toBe("fixed");
    // RISK_MODES_V2 after a restart: the mode reads NORMAL while σ is not measured yet.
    expect(seedFloorNow("tail", { ...normal, sigmaRatio: null })).toBe("fixed");
    expect(seedFloorNow("tail", { ...normal, sigmaRatio: Number.NaN })).toBe("fixed");
    expect(seedFloorNow("tail", { ...normal, feedAgeSecs: null })).toBe("fixed");
    expect(seedFloorNow("tail", { ...normal, feedAgeSecs: RISK.STALE_CRISIS_SECS })).toBe("tail");
    expect(seedFloorNow("tail", { ...normal, feedAgeSecs: RISK.STALE_CRISIS_SECS + 1 })).toBe("fixed");
    // Both views must agree: the mode's NORMAL is not enough when the measured view is not.
    expect(seedFloorNow("tail", normal, { regime: null, sigmaRatio: null, feedAgeSecs: 2 })).toBe("fixed");
    expect(seedFloorNow("tail", normal, null)).toBe("fixed");
    expect(seedFloorNow("tail")).toBe("fixed");
  });
  it("flag off: today's floor whatever the readings", () => {
    expect(seedFloorNow("fixed", normal, normal)).toBe("fixed");
    expect(seedFloorNow(undefined, normal)).toBe("fixed");
  });
});

describe("the paused-cover estimate and the embed card price through the same rule (L5)", () => {
  const NOW = 1796560319;
  const base: IndicativeInput = {
    symbol: "SOL",
    side: "long",
    duration: "5m",
    liqPrice: null,
    movePct: 2,
    spot: 100,
    spotAgeSecs: 2,
    sigmaEff: 0.85,
    sigmaAgeSecs: 3,
    payoutUsd: 200,
    now: NOW,
  };
  it("the estimate: no rule or \"fixed\" is today's price; \"tail\" is the tail floor's, at the same strike", () => {
    const choice = chooseStrike({ symbol: "SOL", side: "long", liqPrice: null, movePct: 2, spot: 100, duration: "5m", demo: false, now: NOW, pools: [] });
    const strike = choice.kind === "uninsurable" ? NaN : choice.strike;
    const today = indicativeWhilePaused(base);
    expect(indicativeWhilePaused({ ...base, seedFloor: "fixed" })).toEqual(today);
    expect(today.priceUsd).toBeCloseTo((200 * 300) / 10_000, 6);
    const tail = indicativeWhilePaused({ ...base, seedFloor: "tail" });
    expect(tail.strike).toBe(strike);
    expect(tail.priceUsd).toBeCloseTo((200 * seedPriceBpsWith("tail", 100, strike, 0.85, DURATION_SECS["5m"], LIVE)) / 10_000, 6);
    expect(tail.priceUsd!).toBeLessThan(today.priceUsd!);
    expect(indicativeWhilePaused({ ...base, duration: "1h", movePct: 3, seedFloor: "tail" })).toEqual(indicativeWhilePaused({ ...base, duration: "1h", movePct: 3 }));
  });
  it("the embed card: its 1-hour window is priced as today under either rule; a 5-minute window would follow the rule", () => {
    // A live SOL short 2.5% from liquidation (tests/embed.test.ts's own position).
    const p: PerpPosition = {
      id: "p1",
      source: "phoenix-live",
      authority: "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU",
      symbol: "SOL",
      side: "short",
      sizeBase: 4.8,
      notionalUsd: 271,
      entryPrice: 56.73,
      markPrice: 56.53,
      oraclePrice: 56.52,
      leverage: 22,
      collateralUsd: 12.08,
      liqPrice: 57.97,
      distanceToLiqPct: 2.5,
      unrealizedPnlUsd: 0.9,
    };
    const q = embedQuote(p, EMBED, undefined, "fixed")!;
    expect(q).not.toBeNull();
    expect(embedQuote(p, EMBED, undefined, "tail")).toEqual(q);
    const fiveMin = { ...EMBED, windowSecs: 300 } as unknown as EmbedConfig;
    const q5 = embedQuote(p, fiveMin, undefined, "tail")!;
    // The estimate is the keeper's opening price (tests/estimate-opening-price.test.ts): over the window plus the
    // create pad, from the feed nearest the trigger, at seedMult(false), here under the tail rule.
    const keeperOpening = openingPriceBps({
      dir: "UP",
      tick: { mark: 56.53, oracle: 56.52 },
      strike: q5.strike,
      sigma: DEFAULT_VOL.SOL,
      secs: 300 + CREATE_PAD_SECS,
      mult: seedMult(false),
      floor: "tail",
    });
    expect(q5.pricePerDollar).toBe(keeperOpening / 10_000);
    expect(q5.pricePerDollar).toBeLessThan(embedQuote(p, fiveMin, undefined, "fixed")!.pricePerDollar);
  });
});

describe("the keeper's own sale path with MODEL_SEED_FLOOR", () => {
  type Lookup = { ok: false; code: string; strike: number; seedBps: number };
  // A 5-minute sandbox cover 3% from SOL's 100 (liquidation at 96.5): far past the model's reach at base σ.
  const req = { symbol: "SOL" as const, side: "long" as const, duration: "5m" as const, demo: true, liqPrice: 96.5 };
  const lookup = async () => (await findOrCreateMarket({ ...req, findOnly: true }, OPERATOR)) as unknown as Lookup;

  beforeEach(() => {
    fake.opened.length = 0;
  });
  afterEach(() => {
    delete process.env.MODEL_SEED_FLOOR;
    delete process.env.RISK_MODES_V2;
  });

  it("off (the default): the pool opens at the 3% floor, and /state carries no seed-floor field", async () => {
    expect(seedFloorRule()).toBe("fixed");
    const named = await lookup();
    expect(named.code).toBe("not-found");
    expect(named.seedBps).toBe(300);
    expect((await getState()).seedFloor).toBeUndefined();
  });

  it("on, regime not measured yet: still the 3% floor", async () => {
    process.env.MODEL_SEED_FLOOR = "1";
    (globalThis as unknown as { __airbagPriceLog: Record<string, unknown[]> }).__airbagPriceLog.SOL = [];
    expect(regimeFor("SOL").regime).toBeNull();
    expect((await lookup()).seedBps).toBe(300);
  });

  it("on, RISK_MODES_V2 right after a restart: the mode reads NORMAL before σ is measured, and the keeper still names 3% (M1)", async () => {
    process.env.MODEL_SEED_FLOOR = "1";
    process.env.RISK_MODES_V2 = "1";
    // One fresh price, no σ yet: the state a keeper is in for its first minutes after a restart.
    (globalThis as unknown as { __airbagPriceLog: Record<string, unknown[]> }).__airbagPriceLog.SOL = [{ t: Date.now(), mark: 100, oracle: 100 }];
    expect(regimeFor("SOL")).toMatchObject({ regime: "NORMAL", sigmaRatio: null });
    expect(measuredRegimeFor("SOL").regime).toBeNull();
    // The price named here is the price the pool opens at (the NORMAL test below opens one).
    expect((await lookup()).seedBps).toBe(300);
  });

  it("on, regime NORMAL: the keeper names the tail-floored price and opens the pool at exactly that price", async () => {
    process.env.MODEL_SEED_FLOOR = "1";
    expect(seedFloorRule()).toBe("tail");
    // Fifteen minutes of steady prices: σ is measured and the regime is NORMAL.
    const g = globalThis as unknown as { __airbagPriceLog: Record<string, { t: number; mark: number; oracle: number }[]> };
    const log: { t: number; mark: number; oracle: number }[] = [];
    for (let t = Date.now() - 900_000; t <= Date.now(); t += 10_000) log.push({ t, mark: 100, oracle: 100 });
    g.__airbagPriceLog.SOL = log; // the keeper holds this object: set its key, never replace it
    expect(regimeFor("SOL").regime).toBe("NORMAL");
    expect(measuredRegimeFor("SOL").regime).toBe("NORMAL");
    const named = await lookup();
    expect(named.code).toBe("not-found");
    const secs = life("5m");
    expect(named.seedBps).toBe(seedPriceBpsWith("tail", 100, named.strike, DEFAULT_VOL.SOL, secs, seedMult(true)));
    expect(named.seedBps).toBeLessThan(300);
    expect(named.seedBps).toBeGreaterThanOrEqual(TAIL_FLOOR_MIN_BPS);
    const r = await findOrCreateMarket(req, OPERATOR);
    expect(r.ok).toBe(true);
    expect(fake.opened).toHaveLength(1);
    expect(fake.opened[0].initialPriceBps).toBe(named.seedBps);
    expect((await getState()).seedFloor).toBe("tail");
  });

  it("both ways the keeper prices a new pool pass the switch", () => {
    const core = fs.readFileSync(path.join(__dirname, "..", "keeper", "core.ts"), "utf8");
    // Three with claude/multi-venue: the two Phoenix ways, and the Hyperliquid quote (findOrCreateHlMarket), which
    // keeps the fixed floor. createPool opens both venues' pools: the switch applies to Phoenix's only.
    expect(core.match(/openingPriceBps\(\{/g)).toHaveLength(3);
    expect(core.match(/seedFloorNow\(seedFloorRule\(\), regimeFor\((symbol|req\.symbol)\), measuredRegimeFor\((symbol|req\.symbol)\)\)/g)).toHaveLength(2);
    expect(core).toMatch(/floor: seedFloorNow\(seedFloorRule\(\), regimeFor\(req\.symbol\), measuredRegimeFor\(req\.symbol\)\)/);
    expect(core).toMatch(/const floor = hl \? "fixed" : seedFloorNow\(seedFloorRule\(\), regimeFor\(symbol\), measuredRegimeFor\(symbol\)\);/);
  });
});

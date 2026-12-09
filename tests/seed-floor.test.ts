/**
 * Dec 7, 2026, 09:45 CST (train 4's gate, e2e/guardian.spec.ts): a fresh 1-hour sandbox pool was refused
 * by its own buyer. The keeper seeded it from Phoenix's mark (61.10: 1023 bps); the buyer's model floor
 * reads the feed nearest the trigger (`spotTowardStrike`: the oracle, 61.09: 1041.9 bps). A sandbox pool
 * has no margin between its seed and its floor, so the page said "This pool is priced below the current
 * odds of a touch", and the pool sat unsold for an hour holding 5,000 mUSDC against the SOL cap.
 *
 * The keeper now prices a new pool at the spot the floor reads (`openingPriceBps`, beside the floor in
 * src/lib/engine/model-floor.ts). What must hold:
 * - with the gate's numbers the pool opens at or above its floor, for a DN pool and for the mirrored UP one;
 * - with mark and oracle equal the price is the old one to the basis point;
 * - the price is never under the old one, whatever the oracle reads;
 * - the keeper's lookup (the price the page quotes before a pool is open) and the pool it then opens agree.
 *
 * The second half runs the keeper's own sale path (findOrCreateMarket); the chain and the price feed are
 * fakes, and nothing touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import { seedPriceBps } from "../src/lib/engine/barrier";
import { floorMultFrom, MODEL_FLOOR_TEXT, modelFloor, modelFloorRefusal, openingPriceBps, sigmaEffFrom, spotTowardStrike } from "../src/lib/engine/model-floor";
import { CREATE_PAD_SECS, DURATION_SECS } from "../src/lib/engine/strikes";
import { seedMult } from "../src/lib/risk/pricing";
import type { Dir, Sym } from "../src/lib/types";

const fake = vi.hoisted(() => ({
  /** The keeper's price for SOL: Phoenix's mark and oracle. */
  sol: { mark: 61.1, oracle: 61.09 },
  /** What the keeper asked the program to open: each new pool's price. */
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
  const tickFor = (s: Sym): ServerTick =>
    s === "SOL" ? { symbol: s, mark: fake.sol.mark, oracle: fake.sol.oracle, ts: Date.now() } : { symbol: s, mark: s === "BTC" ? 90_000 : 3_000, oracle: s === "BTC" ? 90_000 : 3_000, ts: Date.now() };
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

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-seedfloor-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
delete process.env.HALT_PCT;
delete process.env.KEEPER_STANDING_POOLS;
delete process.env.RISK_MODES_V2;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getState } = await import("../keeper/core");
const { OPERATOR } = await import("../keeper/limits");

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

/** The gate's pool: SOL, a DN trigger at 59.27, 1 hour and the create pad, at the keeper's own σ_eff. */
const GATE = { strike: 59.27, sigma: 1.7361, secs: 3625 };
const GATE_TICK = { mark: 61.1, oracle: 61.09 };

describe("a new pool opens at the spot its buyer's floor reads (the gate's numbers, Dec 7 09:45 CST)", () => {
  it("the fault: seeded from the mark, the pool is 1023 bps, under the 1041.8 bps floor at the oracle, and its buyer is refused", () => {
    const fromMark = seedPriceBps(GATE_TICK.mark, GATE.strike, GATE.sigma, GATE.secs);
    expect(fromMark).toBe(1023);
    const floorSpot = spotTowardStrike("DN", GATE_TICK);
    expect(floorSpot).toBe(61.09);
    expect(modelFloor({ spot: 61.09, strike: GATE.strike, sigma: GATE.sigma, secsLeft: GATE.secs }) * 10_000).toBeCloseTo(1041.84, 1);
    // A sandbox pool: seed and floor multipliers are both 1, so nothing stands between them.
    expect(modelFloorRefusal({ poolPrice: fromMark / 10_000, spot: floorSpot, strike: GATE.strike, sigma: GATE.sigma, secsLeft: GATE.secs })).toBe(MODEL_FLOOR_TEXT);
  });

  it("the fix: priced at the feed nearest the trigger the pool opens at 1042 bps, and its buyer is not refused", () => {
    const bps = openingPriceBps({ dir: "DN", tick: GATE_TICK, ...GATE });
    expect(bps).toBe(1042);
    expect(bps).toBe(seedPriceBps(61.09, GATE.strike, GATE.sigma, GATE.secs));
    expect(modelFloorRefusal({ poolPrice: bps / 10_000, spot: spotTowardStrike("DN", GATE_TICK), strike: GATE.strike, sigma: GATE.sigma, secsLeft: GATE.secs })).toBeNull();
  });

  it("the mirrored UP pool: the oracle a cent above the mark, the trigger above both", () => {
    const up = { strike: 63, sigma: GATE.sigma, secs: GATE.secs };
    const tick = { mark: 61.1, oracle: 61.11 };
    const fromMark = seedPriceBps(tick.mark, up.strike, up.sigma, up.secs);
    expect(fromMark).toBe(999);
    expect(spotTowardStrike("UP", tick)).toBe(61.11);
    expect(modelFloorRefusal({ poolPrice: fromMark / 10_000, spot: 61.11, strike: up.strike, sigma: up.sigma, secsLeft: up.secs })).toBe(MODEL_FLOOR_TEXT);
    const bps = openingPriceBps({ dir: "UP", tick, ...up });
    expect(bps).toBe(1018);
    expect(modelFloorRefusal({ poolPrice: bps / 10_000, spot: 61.11, strike: up.strike, sigma: up.sigma, secsLeft: up.secs })).toBeNull();
    // The feed on the far side of the mark changes nothing: the mark is then the nearest feed.
    expect(openingPriceBps({ dir: "UP", tick: { mark: 61.1, oracle: 61.09 }, ...up })).toBe(fromMark);
    expect(openingPriceBps({ dir: "DN", tick: { mark: 61.1, oracle: 61.11 }, ...GATE })).toBe(1023);
  });

  it("with mark and oracle equal the price is the old one to the basis point, at every multiplier", () => {
    for (const spot of [61.1, 60.2, 59.9, 75, 100]) {
      for (const [dir, strike] of [["DN", spot * 0.97], ["UP", spot * 1.03], ["DN", spot * 0.9], ["UP", spot * 1.002]] as [Dir, number][]) {
        for (const secs of [325, 925, 3625, 86_425]) {
          for (const mult of [undefined, 1, 1.3, 1.3 * 1.25, 1.3 * 1.15]) {
            const old = seedPriceBps(spot, strike, GATE.sigma, secs, mult);
            expect(openingPriceBps({ dir, tick: { mark: spot, oracle: spot }, strike, sigma: GATE.sigma, secs, mult }), `${dir} ${spot} ${strike} ${secs} ${mult}`).toBe(old);
          }
        }
      }
    }
  });

  it("never under the old price, whatever the oracle reads: nearer the trigger it is higher, past the trigger or missing it changes nothing", () => {
    const old = seedPriceBps(GATE_TICK.mark, GATE.strike, GATE.sigma, GATE.secs);
    for (const oracle of [61.5, 61.11, 61.1, 61.09, 61.0, 60.5, 59.5, 59.28, 59.27, 59.0, 50, 0, Number.NaN]) {
      const bps = openingPriceBps({ dir: "DN", tick: { mark: GATE_TICK.mark, oracle }, ...GATE });
      expect(bps, `oracle ${oracle}`).toBeGreaterThanOrEqual(old);
    }
    // An oracle far past the trigger would read as farther from it than the mark: the mark's price stands.
    expect(openingPriceBps({ dir: "DN", tick: { mark: GATE_TICK.mark, oracle: 50 }, ...GATE })).toBe(old);
    // A live pool's multiplier and the 300..9500 bps clamp are seedPriceBps's own.
    expect(openingPriceBps({ dir: "DN", tick: GATE_TICK, ...GATE, mult: 1.3 })).toBe(seedPriceBps(61.09, GATE.strike, GATE.sigma, GATE.secs, 1.3));
    expect(openingPriceBps({ dir: "DN", tick: { mark: 100, oracle: 99.99 }, strike: 80, sigma: 0.9, secs: 325 })).toBe(300);
  });
});

describe("the keeper's own sale path prices a 1-hour sandbox pool at the floor's spot", () => {
  const SECS = DURATION_SECS["1h"] + CREATE_PAD_SECS;
  // The test keeper has no price history, so its σ_eff is the base σ (0.85), well under the 1.7361 of the
  // gate's morning: at the gate's trigger (3% away) the price would sit on the 300 bps minimum and hide
  // the case. These triggers are nearer, where the model price is over the minimum.
  const DN_LIQ = 60.0;
  const UP_LIQ = 62.2;
  type Lookup = { ok: false; code: string; strike: number; seedBps: number };
  const lookup = async (side: "long" | "short", liqPrice: number) =>
    (await findOrCreateMarket({ symbol: "SOL", side, duration: "1h", demo: true, findOnly: true, liqPrice }, OPERATOR)) as unknown as Lookup;
  /** The page's floor check for a sandbox pool at `bps`, at the keeper's own σ_eff, as src/lib/use-cover.ts makes it. */
  const refusalAt = async (bps: number, dir: Dir, strike: number) => {
    const state = await getState();
    return modelFloorRefusal({
      poolPrice: bps / 10_000,
      spot: spotTowardStrike(dir, fake.sol),
      strike,
      sigma: sigmaEffFrom(state, "SOL"),
      secsLeft: SECS,
      mult: floorMultFrom(state, { symbol: "SOL", dir, demo: true }),
    });
  };

  beforeEach(() => {
    fake.sol = { mark: 61.1, oracle: 61.09 };
    fake.opened.length = 0;
  });

  it("DN, the oracle a cent under the mark: the price the keeper names is not refused by the floor (from the mark it would be)", async () => {
    const r = await lookup("long", DN_LIQ);
    expect(r.code).toBe("not-found");
    const sigma = sigmaEffFrom(await getState(), "SOL");
    const fromMark = seedPriceBps(61.1, r.strike, sigma, SECS);
    expect(fromMark).toBeGreaterThan(300);
    // The case bites at the keeper's own σ too: the old price is under the floor.
    expect(await refusalAt(fromMark, "DN", r.strike)).toBe(MODEL_FLOOR_TEXT);
    // A sandbox pool's own multiplier (1.05 from Dec 7; src/lib/risk/pricing.ts `seedMult`) is on top, at the floor's spot.
    expect(r.seedBps).toBe(openingPriceBps({ dir: "DN", tick: fake.sol, strike: r.strike, sigma, secs: SECS, mult: seedMult(true) }));
    expect(r.seedBps).toBeGreaterThan(fromMark);
    expect(await refusalAt(r.seedBps, "DN", r.strike)).toBeNull();
  });

  it("UP, the oracle a cent over the mark: the same", async () => {
    fake.sol = { mark: 61.1, oracle: 61.11 };
    const r = await lookup("short", UP_LIQ);
    expect(r.code).toBe("not-found");
    const sigma = sigmaEffFrom(await getState(), "SOL");
    const fromMark = seedPriceBps(61.1, r.strike, sigma, SECS);
    expect(fromMark).toBeGreaterThan(300);
    expect(await refusalAt(fromMark, "UP", r.strike)).toBe(MODEL_FLOOR_TEXT);
    expect(r.seedBps).toBe(openingPriceBps({ dir: "UP", tick: fake.sol, strike: r.strike, sigma, secs: SECS, mult: seedMult(true) }));
    expect(await refusalAt(r.seedBps, "UP", r.strike)).toBeNull();
  });

  it("mark and oracle equal: the keeper's price is the mark's own to the basis point (a sandbox pool's multiplier and nothing else)", async () => {
    fake.sol = { mark: 61.1, oracle: 61.1 };
    const sigma = sigmaEffFrom(await getState(), "SOL");
    const dn = await lookup("long", DN_LIQ);
    expect(dn.seedBps).toBeGreaterThan(300);
    expect(dn.seedBps).toBe(seedPriceBps(61.1, dn.strike, sigma, SECS, seedMult(true)));
    const up = await lookup("short", UP_LIQ);
    expect(up.seedBps).toBe(seedPriceBps(61.1, up.strike, sigma, SECS, seedMult(true)));
  });

  it("the pool the keeper opens carries the price it named, so the page's quote and the pool agree", async () => {
    const named = await lookup("long", DN_LIQ);
    expect(named.seedBps).toBeGreaterThan(300);
    const r = await findOrCreateMarket({ symbol: "SOL", side: "long", duration: "1h", demo: true, liqPrice: DN_LIQ }, OPERATOR);
    expect(r.ok).toBe(true);
    expect(fake.opened).toHaveLength(1);
    expect(fake.opened[0].initialPriceBps).toBe(named.seedBps);
    expect(await refusalAt(fake.opened[0].initialPriceBps, "DN", named.strike)).toBeNull();
  });

  it("every price the keeper opens a pool at comes from the one function beside the floor", () => {
    const core = fs.readFileSync(path.join(__dirname, "..", "keeper", "core.ts"), "utf8");
    expect(core).not.toMatch(/seedPriceBps/);
    // The standing set, a buyer's Phoenix pool and a buyer's Hyperliquid pool (behind its switch).
    expect(core.match(/openingPriceBps\(\{/g)).toHaveLength(3);
    // Every way a pool is opened hands createPool the whole price (mark and oracle), not the mark alone.
    expect(core.match(/(?<!function )createPool\([^)]*\btick\b/g)).toHaveLength(3);
  });
});

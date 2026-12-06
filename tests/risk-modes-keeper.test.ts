/**
 * PAUSE_REDUCTION_SPEC §5.4 / §6 P2 at the keeper, with RISK_MODES_V2 on: what each mode does to a sale
 * (POST /market, findOrCreateMarket), to the open pools (guardOpenPools) and to /state.
 *
 *   NORMAL    sells as today
 *   ELEVATED  an existing pool stops selling 1.5% from its trigger (was 1%)
 *   SURGE     1-hour cover only, strikes at least 4% away, one-third size, the seed price × 1.15;
 *             a live pool inside 2.5% is pulled; /state publishes the mode, its trigger and calmAt
 *   HARD      nothing sells; a move pulls every pool on the asset, volatility the live ones, a stale
 *             price none (as today)
 *
 * The mode mark is put in the store as the keeper's tick would leave it (the tick's own path is
 * tests/keeper-modes.test.ts and tests/risk-modes.test.ts). The chain, the price feed and the Phoenix
 * read are fakes, as in tests/risk-sale.test.ts; nothing here touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import type { PerpPosition, RiskMode, Sym } from "../src/lib/types";

const fake = vi.hoisted(() => ({
  sends: 0,
  reads: 0,
  solPx: 100,
  positions: [] as unknown[],
}));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const client = {
    yesMint: () => KP.generate().publicKey,
    noMint: () => KP.generate().publicKey,
    sendIxs: async () => {
      fake.sends += 1;
      return `sig-${fake.sends}`;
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
    keeperBalances: async () => ({ sol: 5, usdc: 40_000 }),
    fetchKeeperMarkets: async () => [],
    fetchMarketsBatch: async (pdas: string[]) => pdas.map(() => null),
    memoIx: () => {
      throw new Error("no memo in this test");
    },
    referenceIx: () => {
      throw new Error("no reference in this test");
    },
    // A pull's withdraw is never sent here: the test reads the pull the keeper recorded first.
    cuIx: () => {
      throw new Error("no compute budget in this test");
    },
    sleep: async () => undefined,
  };
});

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const px: Record<Sym, () => number> = { SOL: () => fake.solPx, BTC: () => 90_000, ETH: () => 3_000 };
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: px[s](), oracle: px[s](), ts: Date.now() });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../src/lib/adapters/phoenix", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/phoenix")>();
  return {
    ...real,
    fetchCandleWindow: async () => {
      throw new Error("no Phoenix candles in this test");
    },
  };
});

vi.mock("../keeper/indexer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/indexer")>();
  return { ...real, indexMarket: async () => undefined };
});

vi.mock("../src/lib/server/phoenix-positions", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/server/phoenix-positions")>();
  return {
    ...real,
    readTraderPositions: async () => {
      fake.reads += 1;
      return { ok: true, positions: fake.positions };
    },
  };
});

const SECRET = "test-proxy-secret-not-a-real-one";
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TRADER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-modes-keeper-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
process.env.KEEPER_PROXY_SECRET = SECRET;
process.env.COVER_MAX_PAYOUT_USDC = "500";
process.env.RISK_MODES_V2 = "true";
delete process.env.HALT_PCT;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getMarket, getState } = await import("../keeper/core");
const { loadStore, upsertMarket } = await import("../keeper/store");
const { guardOpenPools, regimeFor, sigmaEffFor } = await import("../keeper/pull");
const { crisisHoldUntil, STANDING_CRISIS_HOLD_SECS } = await import("../keeper/standing");
const { crisisStateOfMode, noteCrisisHistory } = await import("../keeper/crisis");
const { healthOf } = await import("../keeper/health");
const { quoteClaims, signQuote } = await import("../src/lib/server/quote-token");
const { seedPriceBps } = await import("../src/lib/engine/barrier");
const { seedMult } = await import("../src/lib/risk/pricing");
const { DURATION_SECS } = await import("../src/lib/engine/strikes");
const { RISK_MODES } = await import("../src/lib/risk/config");
type Req = Parameters<typeof findOrCreateMarket>[0];
type ModeMark = import("../keeper/halt").ModeMark;
type StoredMarket = import("../keeper/store").StoredMarket;

const g = globalThis as { __airbagPriceLog?: Partial<Record<Sym, { t: number; mark: number; oracle: number }[]>> };
const nowSecs = () => Math.floor(Date.now() / 1000);
const caller = { ipKey: "test", operator: true };

/** A live SOL long, 2.5% above its liquidation price at a $100 mark. */
const position: PerpPosition = {
  id: "p1",
  source: "phoenix-live",
  authority: TRADER,
  symbol: "SOL",
  side: "long",
  sizeBase: 10,
  notionalUsd: 1000,
  entryPrice: 100,
  markPrice: 100,
  oraclePrice: 100,
  leverage: 5,
  collateralUsd: 200,
  liqPrice: 97.5,
  distanceToLiqPct: 2.5,
  unrealizedPnlUsd: 0,
};

let poolN = 0;
function addPool(over: Partial<StoredMarket> & Pick<StoredMarket, "strike">): StoredMarket {
  poolN += 1;
  return upsertMarket({
    pda: Keypair.generate().publicKey.toBase58(),
    marketId: 8000 + poolN,
    name: `ABG:SOL:DN:${Math.round(over.strike * 100)}:15m:${poolN}`,
    symbol: "SOL",
    dir: "DN",
    endTs: nowSecs() + 900,
    demo: false,
    createdAt: nowSecs() - 10,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    seedUsdc: 5000,
    openDistPct: 5,
    ...over,
  });
}

/** An open 15m SOL pool at 98.5: inside the liquidation buffer, so the keeper joins it. */
const pool = addPool({ strike: 98.5 });

const quote = (over: Partial<Parameters<typeof quoteClaims>[0]> = {}) =>
  signQuote(
    quoteClaims(
      {
        buyer: BUYER,
        authority: TRADER,
        symbol: "SOL",
        side: "long",
        duration: "15m",
        trigger: "liq",
        demo: false,
        pool: pool.pda,
        strike: pool.strike,
        payoutRaw: 150_000_000,
        collateralUsd: 200,
        exempt: null,
        ...over,
      },
      nowSecs(),
    ),
    SECRET,
  );

const sale = (over: Partial<Req> = {}): Req => ({
  symbol: "SOL",
  side: "long",
  duration: "15m",
  demo: false,
  authority: TRADER,
  buyer: BUYER,
  quote: quote(),
  ...over,
});

/** A 1-hour cover at a `movePct` move, as the page asks for it. */
const moveSale = (movePct: number, payoutUsdc = 150, over: Partial<Req> = {}): Req =>
  sale({
    duration: "1h",
    movePct,
    quote: quote({ duration: "1h", trigger: movePct, pool: null, strike: undefined, payoutRaw: payoutUsdc * 1_000_000 }),
    ...over,
  });

/** Put SOL in `mode` as the keeper's tick would have left it, `trigger` set off just now. */
function setMode(mode: RiskMode, trigger: "move5" | "vol" = "move5"): ModeMark {
  const now = nowSecs();
  const hard = mode === "HARD";
  const paused = hard || mode === "SURGE";
  const hit = trigger === "vol" ? { trigger, sigmaRatio: hard ? 3.2 : 2.2 } : { trigger, feed: "mark", movePct: hard ? 2.6 : 1.6, windowMins: 5 };
  const mark: ModeMark = {
    hardAt: hard ? now : null,
    hard: hard ? hit : null,
    hardSince: hard ? now : null,
    hardClearSecs: RISK_MODES.HARD_CLEAR_MIN * 60,
    surgeAt: paused ? now : null,
    surge: paused ? hit : null,
    surgeSince: paused ? now : null,
    guard: false,
    dayRangePct: 3,
    mode,
    since: now,
    sigmaRatio: mode === "ELEVATED" ? 1.7 : 1,
  };
  (loadStore().modes ??= {}).SOL = mark;
  return mark;
}

const tickNow = (px = fake.solPx): Partial<Record<Sym, ServerTick>> => ({ SOL: { symbol: "SOL", mark: px, oracle: px, ts: Date.now() } });

beforeEach(() => {
  fake.solPx = 100;
  fake.positions = [position];
  fake.reads = 0;
  delete loadStore().modes;
  g.__airbagPriceLog ??= {};
  g.__airbagPriceLog.SOL = [];
});

afterAll(() => {
  delete process.env.RISK_MODES_V2;
  fs.rmSync(storeDir, { recursive: true, force: true });
});

describe("RISK_MODES_V2 at POST /market", () => {
  it("NORMAL sells as today, and /state publishes the mode", async () => {
    setMode("NORMAL");
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: true, created: false, market: { pda: pool.pda } });
    const s = await getState();
    expect(s.risk?.SOL?.mode).toMatchObject({ mode: "NORMAL", trigger: null, calmAt: null });
    expect(s.risk?.SOL?.regime).toBe("NORMAL");
    // /safety's Risk modes row: the keeper's minutes per mode, against the 3% targets.
    expect(s.riskModes).toMatchObject({ targetHardPct: 3, targetSurgePct: 3 });
    delete process.env.RISK_MODES_V2;
    try {
      expect((await getState()).riskModes).toBeNull();
    } finally {
      process.env.RISK_MODES_V2 = "true";
    }
  });

  it("SURGE: no 15-minute cover, refused before the keeper reads the position", async () => {
    setMode("SURGE");
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) {
      expect(r.error).toMatch(/^SOL is on surge terms, so only 1-hour cover sells right now, not 15m\./);
      expect(r.error).toContain("Markets are fast, so cover is on surge terms");
    }
    expect(fake.reads).toBe(0);
  });

  it("SURGE: one cover pays at most a third of the cap (165 of 500 USDC)", async () => {
    setMode("SURGE");
    const r = await findOrCreateMarket(moveSale(5, 200), caller);
    expect(r).toMatchObject({ ok: false, code: "capped" });
    if (!r.ok) expect(r.error).toMatch(/^SOL is on surge terms, so one cover pays at most 165 USDC right now\./);
    expect(fake.reads).toBe(0);
  });

  it("SURGE: a 1-hour trigger 3% from spot is refused; at 5% the pool would open at the fast-market premium", async () => {
    setMode("SURGE");
    const near = await findOrCreateMarket(moveSale(3, 150, { findOnly: true, quote: undefined }), caller);
    expect(near).toMatchObject({ ok: false, code: "uninsurable" });
    if (!near.ok) expect(near.error).toMatch(/a trigger must sit at least 4% from the live price \(this one is 3\.0%\)/);
    const far = await findOrCreateMarket(moveSale(5, 150, { findOnly: true, quote: undefined }), caller);
    expect(far).toMatchObject({ ok: false, code: "not-found" });
    if (far.ok || far.code !== "not-found") throw new Error("expected a lookup");
    const dur = DURATION_SECS["1h"] + 60; // the window and its create pad
    const sigma = sigmaEffFor("SOL");
    const surge = seedPriceBps(100, far.strike!, sigma, dur, seedMult(false, 1, RISK_MODES.SURGE_PRICE_MULT));
    const normal = seedPriceBps(100, far.strike!, sigma, dur, seedMult(false, 1));
    expect(far.seedBps).toBe(surge);
    expect(surge).toBeGreaterThanOrEqual(normal);
    setMode("NORMAL");
    const calm = await findOrCreateMarket(moveSale(5, 150, { findOnly: true, quote: undefined }), caller);
    if (calm.ok || calm.code !== "not-found") throw new Error("expected a lookup");
    expect(calm.seedBps).toBe(normal);
  });

  it("SURGE: a pool lookup offers one-third of the usual size, so the page asks for what the sale accepts", () => {
    setMode("NORMAL");
    const normal = getMarket(pool.pda)!.maxPayoutUsdc;
    expect(normal).toBeGreaterThan(0);
    setMode("SURGE");
    expect(getMarket(pool.pda)!.maxPayoutUsdc).toBe(Math.floor(normal * RISK_MODES.SURGE_SIZE_FRAC * 100) / 100);
  });

  it("SURGE is not a pause: /state publishes the mode, its trigger and calmAt; the regime reads ELEVATED", async () => {
    const mark = setMode("SURGE");
    const s = await getState();
    expect(s.risk?.SOL?.mode).toMatchObject({ mode: "SURGE", trigger: "move5", calmAt: mark.surgeAt! + RISK_MODES.SURGE_CLEAR_MIN * 60 });
    expect(s.risk?.SOL?.regime).toBe("ELEVATED");
    expect(s.haltReason).toBeNull();
  });

  it("ELEVATED: an existing pool 1.4% from its trigger sells no more cover (the 1.5% zone); NORMAL still sells it", async () => {
    fake.solPx = 99.9; // 1.42% above the 98.5 strike
    setMode("NORMAL");
    expect(await findOrCreateMarket(sale(), caller)).toMatchObject({ ok: true, market: { pda: pool.pda } });
    setMode("ELEVATED");
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) expect(r.error).toMatch(/^Too close to the trigger: SOL is 1\.42% from the strike \(halt zone 1\.50%\)/);
  });

  it("HARD on a move sells nothing, with the mode's words; /state's haltReason says so", async () => {
    setMode("HARD");
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) expect(r.error).toMatch(/^Cover on SOL is paused: a price feed moved 2\.6% within 5 minutes\. New cover resumes after 15 calm minutes/);
    const s = await getState();
    expect(s.risk?.SOL?.regime).toBe("CRISIS");
    expect(s.haltReason).toMatch(/^New SOL cover is paused \(market volatility\): A price feed moved 2\.6% within 5 minutes\./);
  });

  it("HARD on volatility sells nothing; the refusal does not say paused twice", async () => {
    setMode("HARD", "vol");
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) {
      expect(r.error).toMatch(/^New SOL cover is paused \(market volatility\): Volatility is 3\.2x its usual level\./);
      expect(r.error.match(/paused/g)).toHaveLength(1);
    }
    expect(regimeFor("SOL").regime).toBe("CRISIS");
  });
});

describe("RISK_MODES_V2 on the open pools (guardOpenPools)", () => {
  it("SURGE pulls a live pool 2.2% from its trigger (the 2.5% zone), not one 3% away, and not a demo pool by the wider zone", async () => {
    setMode("SURGE");
    const near = addPool({ strike: 97.8 });
    const far = addPool({ strike: 97.0 });
    const demo = addPool({ strike: 97.8, demo: true });
    const pulled = await guardOpenPools([near, far, demo], tickNow(), nowSecs());
    expect(pulled).toEqual([near.name]);
    expect(near.pull).toMatchObject({ reason: "halt-zone", haltPct: 2.5 });
    expect(far.pull ?? null).toBeNull();
    expect(demo.pull ?? null).toBeNull();
  });

  it("HARD on a move pulls every pool on the asset, demo ones too", async () => {
    setMode("HARD");
    const live = addPool({ strike: 95 });
    const demo = addPool({ strike: 95, demo: true });
    await guardOpenPools([live, demo], tickNow(), nowSecs());
    expect(live.pull).toMatchObject({ reason: "crisis", movePct: 2.6, windowMins: 5 });
    expect(demo.pull).toMatchObject({ reason: "crisis" });
  });

  it("HARD on volatility pulls the live pools only; a stale price pulls nothing", async () => {
    setMode("HARD", "vol");
    const live = addPool({ strike: 95 });
    const demo = addPool({ strike: 95, demo: true });
    await guardOpenPools([live, demo], tickNow(), nowSecs());
    expect(live.pull).toMatchObject({ reason: "crisis", sigmaRatio: 3.2 });
    expect(demo.pull ?? null).toBeNull();

    setMode("NORMAL");
    g.__airbagPriceLog!.SOL = [{ t: Date.now() - 40_000, mark: 100, oracle: 100 }];
    const quiet = addPool({ strike: 95 });
    await guardOpenPools([quiet], tickNow(), nowSecs());
    expect(regimeFor("SOL")).toMatchObject({ regime: "CRISIS", feedAgeSecs: 40 });
    expect(quiet.pull ?? null).toBeNull();
  });
});

describe("RISK_MODES_V2 standing pools", () => {
  it("stay shut 45 minutes after a HARD pull (2 h with the flag off)", () => {
    const now = nowSecs();
    const pulled = [{ symbol: "SOL" as Sym, standing: true, pull: { reason: "crisis" as const, requestedAt: now - 30 * 60, landedAt: null } }];
    expect(crisisHoldUntil("SOL", pulled, now)).toBe(now - 30 * 60 + RISK_MODES.STANDING_HARD_HOLD_SECS);
    expect(crisisHoldUntil("SOL", pulled, now + 16 * 60)).toBeNull();
    process.env.RISK_MODES_V2 = "false";
    try {
      expect(crisisHoldUntil("SOL", pulled, now + 16 * 60)).toBe(now - 30 * 60 + STANDING_CRISIS_HOLD_SECS);
    } finally {
      process.env.RISK_MODES_V2 = "true";
    }
  });
});

describe("RISK_MODES_V2 and the crisis record (FINAL_SWEEP J2 / J5)", () => {
  it("HARD on a move: /state's crisis names the move, since the HARD spell began, and resumes at the mode's calmAt", async () => {
    const mark = setMode("HARD", "move5");
    const s = await getState();
    expect(s.crisis?.SOL).toMatchObject({
      since: mark.hardSince,
      trigger: { kind: "move", movePct: 2.6, windowMins: 5 },
      earliestResumeTs: mark.hardAt! + RISK_MODES.HARD_CLEAR_MIN * 60,
    });
    expect(s.crisis?.SOL?.earliestResumeTs).toBe(s.risk?.SOL?.mode?.calmAt);
    expect(s.crisis?.BTC ?? null).toBeNull();
  });

  it("HARD on volatility names the σ ratio; SURGE and ELEVATED are no crisis (cover still sells)", async () => {
    setMode("HARD", "vol");
    expect((await getState()).crisis?.SOL?.trigger).toEqual({ kind: "volatility", sigmaRatio: 3.2 });
    for (const m of ["SURGE", "ELEVATED", "NORMAL"] as const) {
      setMode(m);
      expect((await getState()).crisis?.SOL ?? null).toBeNull();
    }
  });

  it("the keeper's crisis history opens a record on a HARD move or HARD volatility and closes it when HARD is over", () => {
    const now = nowSecs();
    const hardMove = { mode: "HARD", trigger: "move60", since: now - 120, calmAt: now + 780, crashGuard: false, dayRangePct: 8, movePct: 7.2, windowMins: 60, reason: "x" } as const;
    const history: Parameters<typeof noteCrisisHistory>[0] = [];
    expect(noteCrisisHistory(history, "SOL", crisisStateOfMode(hardMove, null, "oracle"), now)).toBe(true);
    expect(history).toEqual([{ symbol: "SOL", kind: "move", since: now - 120, endedAt: null, movePct: 7.2, windowMins: 60, feed: "oracle" }]);
    // SURGE after HARD: the pause is over, the record closes.
    expect(noteCrisisHistory(history, "SOL", crisisStateOfMode({ ...hardMove, mode: "SURGE" }, null), now + 900)).toBe(true);
    expect(history[0].endedAt).toBe(now + 900);
    const vol = crisisStateOfMode({ ...hardMove, trigger: "vol", sigmaRatio: 3.4, movePct: undefined, windowMins: undefined }, null);
    expect(vol).toEqual({ move: null, volCrisis: true, sigmaRatio: 3.4 });
    // A stale price is not a crisis record (as without the flag); a Block C mark from before the flag still is.
    expect(crisisStateOfMode({ ...hardMove, trigger: "stale" }, null)).toMatchObject({ move: null, volCrisis: false });
    const legacy = { since: now - 300, lastBreach: now - 60, movePct: 1.8, feed: "mark", windowMins: 5 };
    expect(crisisStateOfMode(null, legacy).move).toBe(legacy);
  });

  it("/health: each asset's mode, and the standing cool-down in words is the one in force (45 minutes with the flag)", () => {
    const now = nowSecs();
    const hard = { mode: "HARD", trigger: "move5", since: now - 60, calmAt: now + 840, crashGuard: false, dayRangePct: 3, movePct: 2.6, windowMins: 5, reason: "x" } as const;
    const input: Parameters<typeof healthOf>[0] = {
      configured: true,
      keeperPubkey: "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn",
      lastTickTs: now - 2,
      now,
      sol: 13.79,
      usdc: 75_000,
      seedUsdc: 5000,
      openPools: 3,
      standingEnabled: true,
      standing: { wanted: 6, filled: 0, dropped: 0, next: null, heldEmpty: 6, heldUntil: null, heldAssets: ["SOL"], heldBy: ["crisis"] },
      regimes: { SOL: { regime: "CRISIS", reason: "A price feed moved 2.6% within 5 minutes.", since: now - 60, feedAgeSecs: 2, sigmaRatio: 1 } },
      modes: { SOL: hard, BTC: null },
    };
    const h = healthOf(input);
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause" });
    expect(h.modeByAsset).toEqual({ SOL: { mode: "HARD", trigger: "move5", calmAt: now + 840 }, BTC: null });
    expect(h.haltReason).toContain("their 45-minute cool-down has passed.");
    // With the flag off the keeper sends no modes, and the hold is today's 2 hours.
    process.env.RISK_MODES_V2 = "false";
    try {
      const off = healthOf({ ...input, modes: undefined });
      expect(off.modeByAsset).toBeUndefined();
      expect(off.haltReason).toContain("their 2-hour cool-down has passed.");
    } finally {
      process.env.RISK_MODES_V2 = "true";
    }
  });
});

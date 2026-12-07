/**
 * A keeper restart and the volatility regime (Dec 6: the keeper reported NORMAL for six minutes after a
 * deploy while the market was over 2× its usual volatility, and would have sold live cover at calm prices).
 *
 *   (1) the volatility mark is on disk (store `volMarks`): a restart keeps a CRISIS, its calm clock and its
 *       open crisis-log record; a store from before the marks were kept there, with a record open, keeps
 *       that pause too
 *   (2) until realized σ is measured again the regime is "not measured", never NORMAL: no live sale and no
 *       live pool, the sandbox sells as usual; /state, /health and the chips say "measuring volatility"
 *   VOL_WARMUP_SECS is how long σ takes from an empty log at the keeper's 2-second tick, measured here
 *
 * The chain, the price feed and the Phoenix read are fakes; nothing here touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import type { PerpPosition, Sym } from "../src/lib/types";

const fake = vi.hoisted(() => ({ sends: 0, positions: [] as unknown[], skewMs: 0 }));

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
    cuIx: () => {
      throw new Error("no compute budget in this test");
    },
    sleep: async () => undefined,
  };
});

const PX: Record<Sym, number> = { SOL: 100, BTC: 90_000, ETH: 3_000 };

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  // `skewMs`: the price's timestamp ahead of the keeper's clock (Phoenix's clock a little fast).
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: PX[s], oracle: PX[s], ts: Date.now() + fake.skewMs });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../keeper/indexer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/indexer")>();
  return { ...real, indexMarket: async () => undefined };
});

vi.mock("../src/lib/server/phoenix-positions", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/server/phoenix-positions")>();
  return { ...real, readTraderPositions: async () => ({ ok: true, positions: fake.positions }) };
});

const SECRET = "test-proxy-secret-not-a-real-one";
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TRADER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-volrestart-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
process.env.KEEPER_PROXY_SECRET = SECRET;
process.env.COVER_MAX_PAYOUT_USDC = "500";
process.env.DEMO_IN_CRISIS = "true";
delete process.env.RISK_MODES_V2;
delete process.env.HALT_PCT;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getHealth, getState } = await import("../keeper/core");
const { flushStore, loadStore, upsertMarket } = await import("../keeper/store");
const { observePrices, regimeFor } = await import("../keeper/pull");
const { measuringUntilOf, realizedSigma, recordSample, VOL_READY_STEP_SECS, VOL_READY_STEPS } = await import("../keeper/halt");
const { VOL_WARMUP_SECS } = await import("../src/lib/risk/config");
const { MEASURING_RULE } = await import("../src/lib/risk/regime");
const { breakerView, regimeChips } = await import("../src/lib/risk/breaker");
const { quoteClaims, signQuote } = await import("../src/lib/server/quote-token");
type Req = Parameters<typeof findOrCreateMarket>[0];
type PriceSample = import("../keeper/halt").PriceSample;

const SYMS: Sym[] = ["SOL", "BTC", "ETH"];
const g = globalThis as { __airbagPriceLog?: Partial<Record<Sym, PriceSample[]>>; __airbagStore?: unknown };
const nowSecs = () => Math.floor(Date.now() / 1000);
const caller = { ipKey: "test", operator: true };

/**
 * The process dies and starts again: what was on disk is read back, and what was in memory (the price
 * log) is gone. The log object itself is the keeper module's, so it is emptied, not replaced.
 */
function restart(): void {
  flushStore(true);
  delete g.__airbagStore;
  for (const s of Object.keys(g.__airbagPriceLog ?? {})) delete g.__airbagPriceLog![s as Sym];
}

/** 15 minutes of prices, one every 10 s, up to now: `swing` moves 0.5% each minute (σ far over 2× base, no 1.5% move). */
function fill(s: Sym, swing: boolean): void {
  const end = Date.now();
  const log: PriceSample[] = [];
  for (let t = end - 900_000; t <= end; t += 10_000) {
    const mark = swing && Math.floor(t / 60_000) % 2 === 1 ? PX[s] * 1.005 : PX[s];
    log.push({ t, mark, oracle: mark });
  }
  g.__airbagPriceLog![s] = log;
}

const openVolRecord = (s: Sym) => loadStore().crisisHistory?.find((r) => r.symbol === s && r.kind === "volatility" && r.endedAt == null) ?? null;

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

/** An open 15m SOL pool inside the position's liquidation buffer, so a live sale joins it. */
const pool = upsertMarket({
  pda: Keypair.generate().publicKey.toBase58(),
  marketId: 7101,
  name: "ABG:SOL:DN:9850:15m:1",
  symbol: "SOL",
  dir: "DN",
  strike: 98.5,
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
});

const sale = (): Req => ({
  symbol: "SOL",
  side: "long",
  duration: "15m",
  demo: false,
  authority: TRADER,
  buyer: BUYER,
  quote: signQuote(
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
      },
      nowSecs(),
    ),
    SECRET,
  ),
});
const sandboxLookup: Req = { symbol: "SOL", side: "long", duration: "15m", demo: true, findOnly: true, liqPrice: 97.5 };

beforeEach(() => {
  fake.sends = 0;
  fake.skewMs = 0;
  fake.positions = [position];
  const d = loadStore();
  d.volMarks = {};
  d.crisisHistory = [];
  d.crisis = {};
  for (const s of Object.keys(g.__airbagPriceLog ?? {})) delete g.__airbagPriceLog![s as Sym];
});

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

describe("(1) the volatility mark survives a restart", () => {
  it("a CRISIS, its calm clock and its open crisis-log record are all still there after the restart", async () => {
    fill("SOL", true);
    await observePrices();
    const mark = loadStore().volMarks?.SOL;
    expect(mark).toMatchObject({ level: "CRISIS", calmSince: null });
    expect(openVolRecord("SOL")).toMatchObject({ since: mark!.since, endedAt: null });
    // Cooling when the keeper dies: 5 of the 20 calm minutes are on the clock.
    const calmSince = nowSecs() - 300;
    loadStore().volMarks!.SOL = { ...mark!, calmSince };

    restart();
    await observePrices();
    // σ is not measured yet (one price since the restart), and nothing of the pause was lost.
    expect(realizedSigma(g.__airbagPriceLog!.SOL!, Date.now())).toBeNull();
    expect(loadStore().volMarks?.SOL).toEqual({ level: "CRISIS", since: mark!.since, calmSince });
    expect(openVolRecord("SOL")).toMatchObject({ since: mark!.since, endedAt: null });
    expect(regimeFor("SOL").regime).toBe("CRISIS");
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) expect(r.error).toMatch(/^New SOL cover is paused \(market volatility\)/);
    expect(fake.sends).toBe(0);
  });

  it("a store from before the marks were on disk: a volatility record left open is the CRISIS still on", async () => {
    const since = nowSecs() - 600;
    const d = loadStore();
    d.crisisHistory = [{ symbol: "BTC", kind: "volatility", since, endedAt: null, sigmaRatio: 2.4 }];
    delete d.volMarks;

    restart();
    await observePrices();
    expect(loadStore().volMarks?.BTC).toEqual({ level: "CRISIS", since, calmSince: null });
    expect(openVolRecord("BTC")).toMatchObject({ since, endedAt: null, sigmaRatio: 2.4 });
    expect(regimeFor("BTC").regime).toBe("CRISIS");
  });

  it("a calm market after the restart is not a crisis: no mark and no record appear", async () => {
    restart();
    await observePrices();
    expect(loadStore().volMarks ?? {}).toEqual({});
    expect(loadStore().crisisHistory ?? []).toEqual([]);
  });
});

describe("(2) until σ is measured again: 'not measured', no live cover, the sandbox sells", () => {
  it("the regime is not measured (never NORMAL), with when it should be", async () => {
    restart();
    const t0 = Date.now();
    await observePrices(t0);
    for (const s of SYMS) {
      const v = regimeFor(s);
      expect(v).toMatchObject({ regime: null, sigmaRatio: null });
      expect(v.reason).toBe(`${s} volatility is still being measured: ${MEASURING_RULE}`);
      expect(Math.abs(v.measuringUntil! - (Math.floor(t0 / 1000) + VOL_WARMUP_SECS))).toBeLessThanOrEqual(1);
    }
  });

  it("/state, /health and the chips say 'measuring volatility'; no crisis banner", async () => {
    restart();
    await observePrices();
    const s = await getState();
    expect(s.regime).toBeNull();
    for (const sym of SYMS) {
      expect(s.risk?.[sym]).toMatchObject({ regime: null });
      expect(s.risk?.[sym]?.measuringUntil).toBeGreaterThan(nowSecs());
    }
    expect(s.haltReason).toContain(`Measuring SOL volatility (about 6 min more): ${MEASURING_RULE} The sandbox runs as usual.`);
    const chips = regimeChips(s, false);
    expect(chips.map((c) => c.tier)).toEqual(["unmeasured", "unmeasured", "unmeasured"]);
    for (const c of chips) expect(c.text).toMatch(/^Measuring volatility · live cover ~\d{1,2}:\d{2} [AP]M C[SD]T$/);
    expect(breakerView(s, false)).toBeNull();

    const h = await getHealth();
    expect(h.regimeByAsset).toEqual({ SOL: null, BTC: null, ETH: null });
    const regimeAlerts = h.alerts.filter((a) => a.signal === "regime");
    expect(regimeAlerts.map((a) => a.detail)).toEqual(SYMS.map((sym) => expect.stringMatching(new RegExp(`^Measuring ${sym} volatility \\(about 6 min more\\): `))));
    expect(regimeAlerts.every((a) => a.byDesign === true && a.level === "warn")).toBe(true);
  });

  it("a live sale is refused and the sandbox still prices; once σ is measured the live sale goes through", async () => {
    restart();
    await observePrices();
    const live = await findOrCreateMarket(sale(), caller);
    expect(live).toMatchObject({ ok: false, code: "uninsurable" });
    if (!live.ok) expect(live.error).toBe(`Measuring SOL volatility (about 6 min more): ${MEASURING_RULE} The sandbox runs as usual.`);
    expect(fake.sends).toBe(0);
    // The sandbox (demo pools, test mUSDC) is not held: it gets the price a new demo pool would open at.
    const demo = await findOrCreateMarket(sandboxLookup, caller);
    expect(demo).toMatchObject({ ok: false, code: "not-found" });
    if (!demo.ok) expect(demo.seedBps).toBeGreaterThan(0);

    // 15 calm minutes later, as the keeper's log would read: measured, NORMAL, and the live sale gets its pool.
    for (const s of SYMS) fill(s, false);
    expect(regimeFor("SOL")).toMatchObject({ regime: "NORMAL", sigmaRatio: 0 });
    expect(regimeFor("SOL").measuringUntil ?? null).toBeNull();
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: true, created: false, market: { pda: pool.pda } });
  });

  it("the keeper fails closed: not measured with no time to give still refuses live cover, and the sandbox still prices", async () => {
    // Prices stamped 5 s ahead of the keeper's clock are fresh, but none is in the σ window yet: regime null
    // and no measuringUntil. The refusal must not hang on that time.
    fake.skewMs = 5000;
    restart();
    await observePrices();
    expect(regimeFor("SOL")).toMatchObject({ regime: null, measuringUntil: null });
    const live = await findOrCreateMarket(sale(), caller);
    expect(live).toMatchObject({ ok: false, code: "uninsurable" });
    if (!live.ok) expect(live.error).toBe("SOL volatility is not measured yet: no live cover is sold until it is. The sandbox runs as usual.");
    expect(fake.sends).toBe(0);
    const demo = await findOrCreateMarket(sandboxLookup, caller);
    expect(demo).toMatchObject({ ok: false, code: "not-found" });
    if (!demo.ok) expect(demo.seedBps).toBeGreaterThan(0);
  });
});

describe("VOL_WARMUP_SECS", () => {
  it("from an empty log at the keeper's 2-second tick, σ is measured within VOL_WARMUP_SECS, wherever in the minute it starts", () => {
    const minute = 1_765_000_020_000 - (1_765_000_020_000 % 60_000);
    const took: number[] = [];
    for (const offset of [0, 2, 18, 30, 44, 58]) {
      const t0 = minute + offset * 1000;
      const log: PriceSample[] = [];
      let measuredAt: number | null = null;
      for (let t = t0; t <= t0 + 900_000 && measuredAt == null; t += 2000) {
        const mark = (t / 2000) % 2 === 0 ? 100 : 100.05;
        recordSample(log, { t, mark, oracle: mark });
        if (realizedSigma(log, t) != null) measuredAt = t;
      }
      expect(measuredAt, `offset ${offset}`).not.toBeNull();
      const secs = (measuredAt! - t0) / 1000;
      took.push(secs);
      expect(secs).toBeGreaterThanOrEqual(VOL_READY_STEPS * VOL_READY_STEP_SECS);
      expect(secs).toBeLessThanOrEqual(VOL_WARMUP_SECS);
      // What /state reports while it waits: the first price + VOL_WARMUP_SECS.
      expect(measuringUntilOf(log, t0)).toBe(Math.floor(t0 / 1000) + VOL_WARMUP_SECS);
    }
    // The estimate is not loose either: some start in the minute takes within 30 s of it.
    expect(Math.max(...took)).toBeGreaterThan(VOL_WARMUP_SECS - 30);
  });
});

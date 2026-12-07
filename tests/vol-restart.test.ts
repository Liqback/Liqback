/**
 * A keeper restart and the volatility regime (Dec 6: the keeper reported NORMAL for six minutes after a
 * deploy while the market was over 2× its usual volatility, and would have sold live cover at calm prices).
 *
 *   (1) the volatility mark is on disk (store `volMarks`): a restart keeps a CRISIS, its calm clock and its
 *       open crisis-log record; a store from before the marks were kept there, with a record open, keeps
 *       that pause too
 *   (2) until realized σ is measured again the regime is "not measured", never NORMAL: no live sale and no
 *       live pool, the sandbox sells as usual; /state, /health and the chips say "measuring volatility"
 *   (3) the 60-minute move rule sees the hour before the restart: at start-up the log is backfilled from
 *       Phoenix's 1-minute candle closes, which never count towards σ; a failed backfill starts clean and
 *       /state says how many minutes the rule can see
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
const { backfillPriceLog, crisisBlock, measuringBlock, observePrices, regimeFor } = await import("../keeper/pull");
const { candleCloses, measuringUntilOf, move60SeenMins, prependCloses, realizedSigma, recordSample, VOL_READY_STEP_SECS, VOL_READY_STEPS } =
  await import("../keeper/halt");
const { VOL_WARMUP_SECS } = await import("../src/lib/risk/config");
const { measuringWords } = await import("../src/lib/risk/regime");
const { breakerView, regimeChips } = await import("../src/lib/risk/breaker");
const { modeNow } = await import("../keeper/modes");
const { quoteClaims, signQuote } = await import("../src/lib/server/quote-token");
type Req = Parameters<typeof findOrCreateMarket>[0];
type PriceSample = import("../keeper/halt").PriceSample;
type CloseSource = import("../keeper/pull").CloseSource;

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
      expect(v.reason).toBe(measuringWords(s));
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
    expect(s.haltReason).toContain(measuringWords("SOL", " (about 6 min left)"));
    const chips = regimeChips(s, false);
    expect(chips.map((c) => c.tier)).toEqual(["unmeasured", "unmeasured", "unmeasured"]);
    for (const c of chips) expect(c.text).toMatch(/^Measuring volatility · live cover ~\d{1,2}:\d{2} [AP]M C[SD]T$/);
    expect(breakerView(s, false)).toBeNull();

    const h = await getHealth();
    expect(h.regimeByAsset).toEqual({ SOL: null, BTC: null, ETH: null });
    const regimeAlerts = h.alerts.filter((a) => a.signal === "regime");
    expect(regimeAlerts.map((a) => a.detail)).toEqual(SYMS.map((sym) => measuringWords(sym, " (about 6 min left)")));
    expect(regimeAlerts.every((a) => a.byDesign === true && a.level === "warn")).toBe(true);
  });

  it("a live sale is refused and the sandbox still prices; once σ is measured the live sale goes through", async () => {
    restart();
    await observePrices();
    const live = await findOrCreateMarket(sale(), caller);
    expect(live).toMatchObject({ ok: false, code: "uninsurable" });
    if (!live.ok) {
      expect(live.error).toBe(
        "The keeper is still measuring SOL volatility, which takes about 6 minutes after it restarts (about 6 min left). " +
          "Live SOL cover opens as soon as it is measured. Covers already bought keep tracking and settle as usual.",
      );
    }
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
    if (!live.ok) expect(live.error).toBe(measuringWords("SOL"));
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

describe("(3) the 60-minute move rule sees the hour before the restart", () => {
  /** Phoenix's 1-minute candles over the window asked for, every minute: `closeAt(symbol, minute start in s)`. */
  const candlesOf =
    (closeAt: (s: Sym, minuteSec: number) => number): CloseSource =>
    async (s, startSec, endSec) => {
      const rows: { time: number; markClose: number }[] = [];
      for (let m = Math.floor(startSec / 60) * 60; m <= endSec; m += 60) rows.push({ time: m * 1000, markClose: closeAt(s, m) });
      return rows;
    };

  /** The keeper's own SOL prices since its start at `t0`, one every 10 s up to 2 s ago, climbing straight from `a` to `b`. */
  function pricedSince(t0: number, a: number, b: number): void {
    const log = (g.__airbagPriceLog!.SOL ??= []);
    const end = Date.now() - 2000;
    for (let t = t0; t <= end; t += 10_000) {
      const mark = a + ((b - a) * (t - t0)) / (end - t0);
      recordSample(log, { t, mark, oracle: mark });
    }
  }

  it("2.5% in the hour before the restart and 2% after trips it: the keeper pauses SOL as it would have without the restart", async () => {
    const say = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const shout = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      restart();
      const t0 = Date.now() - 600_000;
      // Before the restart SOL sat at 100, then climbed to 102.5 over its last 45 minutes; BTC and ETH were flat.
      const before = candlesOf((s, m) => (s === "SOL" ? 100 + 2.5 * Math.min(1, Math.max(0, 1 - (t0 / 1000 - (m + 60)) / 60 / 45)) : PX[s]));
      expect(await backfillPriceLog(t0, before)).toEqual({ SOL: 60, BTC: 60, ETH: 60 });
      expect(say).toHaveBeenCalledWith("[keeper] price log: the hour before start-up read from Phoenix candles (SOL 60, BTC 60, ETH 60 min)");
      // Ten minutes since: 2% more, never 1.5% within 5 minutes.
      pricedSince(t0, 102.5, 104.55);
      PX.SOL = 104.55;
      await observePrices();

      expect(loadStore().crisis?.SOL).toMatchObject({ feed: "mark", windowMins: 60 });
      expect(loadStore().crisis!.SOL!.movePct).toBeCloseTo(4.55, 1);
      expect(crisisBlock("SOL")).toMatch(/^Cover on SOL is paused: a price feed moved 4\.\d% within 60 minutes\./);
      expect(shout).toHaveBeenCalledWith(expect.stringMatching(/^\[keeper\] CRISIS SOL: mark moved 4\.\d+% within 60 minutes; pulling every SOL pool$/));
      const s = await getState();
      expect(s.risk?.SOL).toMatchObject({ move60SeenMins: 60, crisis: { feed: "mark", windowMins: 60 } });
      expect(loadStore().crisisHistory?.find((r) => r.symbol === "SOL" && r.kind !== "volatility" && r.endedAt == null)).toBeTruthy();
      expect(loadStore().crisis?.BTC).toBeUndefined();
    } finally {
      PX.SOL = 100;
      say.mockRestore();
      shout.mockRestore();
    }
  });

  it("a failed backfill starts clean: one line in the log, the same prices trip nothing, and /state says the rule sees 10 minutes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      restart();
      const t0 = Date.now() - 600_000;
      const down: CloseSource = async () => {
        throw new Error("Phoenix 503");
      };
      expect(await backfillPriceLog(t0, down)).toEqual({ SOL: 0, BTC: 0, ETH: 0 });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/^\[keeper\] price log: the candle backfill came back short \(/);
      for (const sym of SYMS) expect(warn.mock.calls[0][0]).toContain(`${sym}: Phoenix 503`);
      expect(warn.mock.calls[0][0]).toMatch(/; the 60-minute move rule sees SOL 0, BTC 0, ETH 0 min until the keeper has logged the hour$/);
      expect(g.__airbagPriceLog?.SOL ?? []).toEqual([]);

      pricedSince(t0, 102.5, 104.55);
      PX.SOL = 104.55;
      await observePrices();
      expect(loadStore().crisis?.SOL).toBeUndefined();
      expect(crisisBlock("SOL")).toBeNull();
      const s = await getState();
      expect(s.risk?.SOL?.move60SeenMins).toBe(10);
      expect(s.risk?.BTC?.move60SeenMins).toBe(0);
    } finally {
      PX.SOL = 100;
      warn.mockRestore();
    }
  });

  it("the closes never count towards σ or the feed's age: volatility stays 'not measured' for its usual minutes", async () => {
    const say = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      restart();
      const t0 = Date.now();
      // A 0.5% swing every minute before the restart: σ far over 2× base, if the closes were read for it.
      await backfillPriceLog(t0, candlesOf((s, m) => PX[s] * ((m / 60) % 2 === 1 ? 1.005 : 1)));
      const log = g.__airbagPriceLog!.SOL!;
      expect(log.length).toBeGreaterThanOrEqual(60);
      expect(log.every((x) => x.candle === true && x.oracle === undefined)).toBe(true);
      // Before the keeper's own first price: as with an empty log, not a stale feed, not measured, no time to give; live cover refused.
      const pre = regimeFor("SOL", t0);
      expect(pre).toMatchObject({ regime: null, feedAgeSecs: null });
      expect(pre.measuringUntil ?? null).toBeNull();
      expect(measuringBlock("SOL", t0)).toBe(measuringWords("SOL"));
      // RISK_MODES_V2 reads the same log: no mode is published from the closes alone (not a stale-feed HARD).
      process.env.RISK_MODES_V2 = "true";
      try {
        expect(modeNow("SOL", log, t0)).toBeNull();
      } finally {
        delete process.env.RISK_MODES_V2;
      }

      await observePrices();
      const now = Date.now();
      expect(realizedSigma(log, now)).toBeNull();
      const v = regimeFor("SOL", now);
      expect(v).toMatchObject({ regime: null, feedAgeSecs: 0, sigmaRatio: null });
      expect(Math.abs(v.measuringUntil! - (Math.floor(now / 1000) + VOL_WARMUP_SECS))).toBeLessThanOrEqual(1);
      expect(loadStore().volMarks ?? {}).toEqual({});
      expect(move60SeenMins(log, now)).toBe(60);
    } finally {
      say.mockRestore();
    }
  });

  it("σ reads only the keeper's own prices: candle closes add neither 1-minute returns nor start-up steps", () => {
    const m0 = 1_765_000_020_000 - (1_765_000_020_000 % 60_000);
    const at = (mins: number, secs = 0) => m0 + mins * 60_000 + secs * 1000;
    // 15 minutes of closes before the start, swinging 0.5% a minute.
    const closes: PriceSample[] = Array.from({ length: 15 }, (_, i) => ({ t: at(i, 59.999), mark: i % 2 ? 100.5 : 100, candle: true }));
    const own = (everySecs: number, untilMins: number, untilSecs: number) => {
      const out: PriceSample[] = [];
      for (let t = at(15, 1); t <= at(untilMins, untilSecs); t += everySecs * 1000) out.push({ t, mark: 100, oracle: 100 });
      return out;
    };
    const asPrices = (log: PriceSample[]) => log.map(({ candle: _c, ...s }) => s);
    // 5 minutes of its own prices every 10 s: the 30 start-up steps, but only 4 returns of its own.
    const a = [...closes, ...own(10, 20, 1)];
    expect(realizedSigma(a, at(20, 1))).toBeNull();
    expect(realizedSigma(asPrices(a), at(20, 1))).not.toBeNull();
    // 6.5 minutes every 15 s: 5 returns of its own, but 26 start-up steps.
    const b = [...closes, ...own(15, 21, 31)];
    expect(realizedSigma(b, at(21, 31))).toBeNull();
    expect(realizedSigma(asPrices(b), at(21, 31))).not.toBeNull();
  });

  it("closes only, one per complete minute, and never over a minute the keeper priced itself", () => {
    const m0 = 1_765_000_020_000 - (1_765_000_020_000 % 60_000);
    const rows = [0, 1, 2, 3].map((i) => ({ time: m0 + i * 60_000, markClose: 100 + i, markHigh: 120, markLow: 80 }));
    // The fourth minute is still open when the candles are read.
    const closes = candleCloses(rows, (m0 + 3 * 60_000 + 30_000) / 1000);
    expect(closes).toEqual([0, 1, 2].map((i) => ({ t: m0 + i * 60_000 + 59_999, mark: 100 + i, candle: true })));
    // The keeper's own first price came 20 s into the third minute: that minute's close is not added.
    const log: PriceSample[] = [{ t: m0 + 2 * 60_000 + 20_000, mark: 102, oracle: 102 }];
    expect(prependCloses(log, closes)).toBe(2);
    expect(log.map((x) => x.t)).toEqual([m0 + 59_999, m0 + 60_000 + 59_999, m0 + 2 * 60_000 + 20_000]);
    expect(move60SeenMins(log, m0 + 3 * 60_000)).toBe(3);
  });
});

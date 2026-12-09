/**
 * Any position mode in the keeper's own sale path (keeper/core.ts findOrCreateMarket), switch mocked ON then OFF.
 * A typed-in sale (declared: true, on a quote the site signed as "declared"):
 * - skips the keeper's Phoenix position read (there is no account), and uses the typed liquidation price;
 * - still meets strikeInBand, the mode's 100 mUSDC cap and the switch;
 * - opens at most ANY_POSITION.MAX_OPEN_POOLS live pools between all typed-in asks, so Phoenix covers keep their room.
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

const fake = vi.hoisted(() => ({
  enabled: true,
  sends: 0,
  /** The keeper's own Phoenix reads. */
  reads: 0,
  positions: [] as unknown[],
  /** Force strikeInBand's next answer (null: the real one). */
  bandOnce: null as boolean | null,
  bandCalls: 0,
}));

vi.mock("../src/config/any-position", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/config/any-position")>();
  return {
    ...real,
    ANY_POSITION: {
      get ENABLED() {
        return fake.enabled;
      },
      MAX_PAYOUT_USDC: real.ANY_POSITION.MAX_PAYOUT_USDC,
      MAX_OPEN_POOLS: real.ANY_POSITION.MAX_OPEN_POOLS,
    },
  };
});

vi.mock("../src/lib/engine/strikes", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/engine/strikes")>();
  return {
    ...real,
    strikeInBand: (...a: Parameters<typeof real.strikeInBand>) => {
      fake.bandCalls += 1;
      if (fake.bandOnce != null) {
        const v = fake.bandOnce;
        fake.bandOnce = null;
        return v;
      }
      return real.strikeInBand(...a);
    },
  };
});

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const bn = (n: number) => ({ isZero: () => n === 0, toString: () => String(n) });
  const client = {
    yesMint: () => KP.generate().publicKey,
    noMint: () => KP.generate().publicKey,
    marketPda: () => KP.generate().publicKey,
    ix: {
      initializeMarket: async () => ({ tag: "init" }),
      depositLiquidity: async () => ({ tag: "deposit" }),
    },
    sendIxs: async () => {
      fake.sends += 1;
      return `sig-${fake.sends}`;
    },
    fetchLpPosition: async () => ({ shares: bn(0) }),
    fetchMarket: async () => ({ totalLpShares: bn(0) }),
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

const PX: Record<Sym, number> = { SOL: 100, BTC: 90_000, ETH: 3_000 };

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: PX[s], oracle: PX[s], ts: Date.now() });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../keeper/indexer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/indexer")>()),
  indexMarket: async () => 0,
}));

vi.mock("../keeper/yield/epoch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../keeper/yield/epoch")>()),
  yieldStep: async () => undefined,
  houseCapacityUsdc: () => null,
}));

vi.mock("../src/lib/server/phoenix-positions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/phoenix-positions")>()),
  readTraderPositions: async () => {
    fake.reads += 1;
    return { ok: true, positions: fake.positions };
  },
}));

const SECRET = "test-proxy-secret-not-a-real-one";
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TRADER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "liqback-anypos-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
process.env.KEEPER_PROXY_SECRET = SECRET;
process.env.COVER_MAX_PAYOUT_USDC = "500";
delete process.env.HALT_PCT;
delete process.env.KEEPER_STANDING_POOLS;
delete process.env.RISK_MODES_V2;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, DECLARED_POOLS_FULL } = await import("../keeper/core");
const { loadStore } = await import("../keeper/store");
const { quoteClaims, signQuote } = await import("../src/lib/server/quote-token");
const { ANY_POSITION } = await import("../src/config/any-position");
type Req = Parameters<typeof findOrCreateMarket>[0];

const caller = { ipKey: "test", operator: true };
const nowSecs = () => Math.floor(Date.now() / 1000);

/** 15 calm minutes of prices: the keeper has measured volatility, so live cover sells (tests/vol-restart.test.ts). */
const g = globalThis as { __airbagPriceLog?: Partial<Record<Sym, { t: number; mark: number; oracle: number }[]>> };
const warm = (s: Sym, endMs = Date.now()) => {
  g.__airbagPriceLog ??= {};
  const log: { t: number; mark: number; oracle: number }[] = [];
  for (let t = endMs - 900_000; t <= endMs; t += 10_000) log.push({ t, mark: PX[s], oracle: PX[s] });
  g.__airbagPriceLog[s] = log;
};

type Ask = { symbol: Sym; side: "long" | "short"; duration: "15m" | "1h"; liqPrice: number };

/** The strike the keeper would sell this ask at: an open pool's, or a new pool's (a lookup spends nothing). */
async function strikeFor(a: Ask, extra: Partial<Req> = {}): Promise<number> {
  const r = await findOrCreateMarket({ ...a, demo: false, findOnly: true, ...extra }, caller);
  if (r.ok) return r.market.strike;
  if (r.strike == null) throw new Error(`no strike: ${JSON.stringify(r)}`);
  return r.strike;
}

const declaredQuote = (a: Ask, strike: number, over: Partial<Parameters<typeof quoteClaims>[0]> = {}) =>
  signQuote(
    quoteClaims(
      { buyer: BUYER, authority: null, symbol: a.symbol, side: a.side, duration: a.duration, trigger: "liq", demo: false, pool: null, strike, payoutRaw: 50_000_000, collateralUsd: null, exempt: "declared", ...over },
      nowSecs(),
    ),
    SECRET,
  );

/** A typed-in sale, as the page sends it after /api/cover/quote. */
async function declaredSale(a: Ask, over: Partial<Parameters<typeof quoteClaims>[0]> = {}): Promise<Req> {
  const strike = await strikeFor(a, { declared: true });
  return { ...a, demo: false, declared: true, buyer: BUYER, quote: declaredQuote(a, strike, over) };
}

const SOL_LONG: Ask = { symbol: "SOL", side: "long", duration: "15m", liqPrice: 92 };

beforeEach(() => {
  fake.enabled = true;
  fake.reads = 0;
  fake.bandOnce = null;
  fake.bandCalls = 0;
  fake.positions = [];
  for (const s of ["SOL", "BTC", "ETH"] as const) warm(s);
});

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

describe("a typed-in sale in the keeper (switch on)", () => {
  it("opens a pool on the typed liquidation price without a Phoenix read, through strikeInBand, and marks it", async () => {
    const req = await declaredSale(SOL_LONG);
    const sends = fake.sends;
    fake.bandCalls = 0;
    const r = await findOrCreateMarket(req, caller);
    expect(r).toMatchObject({ ok: true, created: true });
    expect(fake.reads, "no account to read").toBe(0);
    expect(fake.bandCalls, "the band check ran").toBeGreaterThan(0);
    expect(fake.sends).toBe(sends + 1);
    if (!r.ok) return;
    // The trigger sits just ahead of the typed line: 0.5% to 1.5% above 92.
    expect(r.market.strike).toBeGreaterThanOrEqual(92 * 1.005 - 1e-9);
    expect(r.market.strike).toBeLessThanOrEqual(92 * 1.015 + 1e-9);
    expect(loadStore().markets[r.market.pda].declaredOpen).toBe(true);
  });

  it("is refused when strikeInBand says no, and sends nothing", async () => {
    const req = await declaredSale({ ...SOL_LONG, symbol: "ETH", liqPrice: 2760 });
    const sends = fake.sends;
    fake.bandOnce = false;
    const r = await findOrCreateMarket(req, caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable", error: "That trigger is too close to (or too far from) the live price for a new pool." });
    expect(fake.sends).toBe(sends);
    expect(fake.reads).toBe(0);
  });

  it("is refused over the mode's 100 mUSDC cap, even on a signed quote", async () => {
    const req = await declaredSale(SOL_LONG, { payoutRaw: (ANY_POSITION.MAX_PAYOUT_USDC + 50) * 1_000_000 });
    const r = await findOrCreateMarket(req, caller);
    expect(r).toMatchObject({ ok: false, code: "quote", error: expect.stringMatching(/100 USDC cap/) });
  });

  it("is refused on a Phoenix quote, and a typed-in quote never stands in for a Phoenix sale", async () => {
    const strike = await strikeFor(SOL_LONG, { declared: true });
    const phoenixQuote = declaredQuote(SOL_LONG, strike, { authority: TRADER, exempt: null, collateralUsd: 200 });
    const r = await findOrCreateMarket({ ...SOL_LONG, demo: false, declared: true, buyer: BUYER, quote: phoenixQuote }, caller);
    expect(r).toMatchObject({ ok: false, code: "quote" });
    const swapped = await findOrCreateMarket({ ...SOL_LONG, demo: false, authority: TRADER, buyer: BUYER, quote: declaredQuote(SOL_LONG, strike) }, caller);
    expect(swapped).toMatchObject({ ok: false, code: "quote" });
    expect(fake.reads).toBe(0);
  });
});

describe("typed-in asks have their own open-pool cap", () => {
  it(`opens at most ${2} live pools between them; a Phoenix cover still opens one after that`, async () => {
    expect(ANY_POSITION.MAX_OPEN_POOLS).toBe(2);
    const declaredOpen = () => Object.values(loadStore().markets).filter((m) => m.declaredOpen && !m.resolved).length;
    // One is open from the first test; one more fills the cap.
    const btc = await findOrCreateMarket(await declaredSale({ symbol: "BTC", side: "long", duration: "15m", liqPrice: 82_800 }), caller);
    expect(btc).toMatchObject({ ok: true, created: true });
    expect(declaredOpen()).toBe(ANY_POSITION.MAX_OPEN_POOLS);

    const sends = fake.sends;
    const third = await findOrCreateMarket(await declaredSale({ symbol: "ETH", side: "short", duration: "15m", liqPrice: 3_240 }), caller);
    expect(third).toMatchObject({ ok: false, code: "busy", error: DECLARED_POOLS_FULL });
    expect(fake.sends).toBe(sends);

    // A Phoenix cover on a new pool is not held by the typed-in cap (its own Phoenix read, as always).
    const pos: PerpPosition = {
      id: "p1", source: "phoenix-live", authority: TRADER, symbol: "ETH", side: "short", sizeBase: 1, notionalUsd: 3000, entryPrice: 3000,
      markPrice: 3000, oraclePrice: 3000, leverage: 10, collateralUsd: 300, liqPrice: 3240, distanceToLiqPct: 8, unrealizedPnlUsd: 0,
    };
    fake.positions = [pos];
    const ask: Ask = { symbol: "ETH", side: "short", duration: "15m", liqPrice: 3240 };
    const strike = await strikeFor(ask, { authority: TRADER });
    const phoenix = await findOrCreateMarket(
      { ...ask, demo: false, authority: TRADER, buyer: BUYER, quote: declaredQuote(ask, strike, { authority: TRADER, exempt: null, collateralUsd: 300 }) },
      caller,
    );
    expect(phoenix).toMatchObject({ ok: true, created: true });
    expect(fake.reads).toBe(1);
  });

  it("joining an open pool is not limited by it", async () => {
    // The SOL pool from the first test is open: a typed-in ask on the same line joins it.
    const r = await findOrCreateMarket(await declaredSale(SOL_LONG), caller);
    expect(r).toMatchObject({ ok: true, created: false });
  });
});

describe("switch off", () => {
  it("the keeper refuses a typed-in sale before anything is read or sent", async () => {
    const req = await declaredSale({ symbol: "SOL", side: "short", duration: "1h", liqPrice: 108 });
    fake.enabled = false;
    const sends = fake.sends;
    const r = await findOrCreateMarket(req, caller);
    expect(r).toMatchObject({ ok: false, code: "quote" });
    expect(fake.reads).toBe(0);
    expect(fake.sends).toBe(sends);
  });
});

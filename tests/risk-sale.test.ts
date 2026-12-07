/**
 * P0-3 at the sale boundary: the keeper's POST /market (findOrCreateMarket) for a live sale.
 *
 *   A2 / R-API-3   no quote, or a forged one: refused before any network call or send
 *   R-DATA-1       a price older than 10 s sells nothing
 *   R-VOL-1        an asset in the CRISIS regime sells nothing
 *   R-HALT-2       an existing pool whose spot is inside its halt zone sells no more cover
 *   quote binding  a quote for another pool is refused; the right one gets the pool
 *   /state         regime, utilization, haltReason and the seed are reported
 *
 * Also: the stale-feed CRISIS is judged against the newest price the keeper has, the one the sale
 * itself just read included (an in-process keeper ticks only while a page polls /state).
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
  sends: 0,
  reads: 0,
  solPx: 100,
  tickAgeMs: 0,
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
    cuIx: () => {
      throw new Error("no compute budget in this test");
    },
    sleep: async () => undefined,
  };
});

vi.mock("../src/lib/adapters/price", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/price")>();
  const px: Record<Sym, () => number> = { SOL: () => fake.solPx, BTC: () => 90_000, ETH: () => 3_000 };
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, mark: px[s](), oracle: px[s](), ts: Date.now() - fake.tickAgeMs });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../keeper/indexer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/indexer")>();
  return { ...real, indexMarket: async () => undefined };
});

/** The server's own Phoenix read. */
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

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-p03-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
process.env.KEEPER_PROXY_SECRET = SECRET;
process.env.COVER_MAX_PAYOUT_USDC = "500";
// FINAL_SWEEP J3, as fly.toml sets it on devnet: the sandbox keeps running during a circuit breaker.
process.env.DEMO_IN_CRISIS = "true";
delete process.env.HALT_PCT;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getState } = await import("../keeper/core");
const { loadStore, upsertMarket } = await import("../keeper/store");
const { regimeFor } = await import("../keeper/pull");
const { quoteClaims, signQuote } = await import("../src/lib/server/quote-token");
type Req = Parameters<typeof findOrCreateMarket>[0];

const g = globalThis as {
  __airbagPriceLog?: Partial<Record<Sym, { t: number; mark: number; oracle: number }[]>>;
};
const nowSecs = () => Math.floor(Date.now() / 1000);
const PX: Record<Sym, number> = { SOL: 100, BTC: 90_000, ETH: 3_000 };
/**
 * 15 calm minutes of prices, one every 10 s, up to `endMs`: what the keeper has after running a while, so
 * realized σ is measured (a cold log is "not measured" and sells no live cover; tests/vol-restart.test.ts).
 */
const warm = (s: Sym, endMs: number = Date.now()) => {
  g.__airbagPriceLog ??= {};
  const log: { t: number; mark: number; oracle: number }[] = [];
  for (let t = endMs - 900_000; t <= endMs; t += 10_000) log.push({ t, mark: PX[s], oracle: PX[s] });
  g.__airbagPriceLog[s] = log;
};
/** The asset's volatility mark, on disk as the keeper keeps it. */
const setVolMark = (s: Sym, mark: { level: "CRISIS" | "ELEVATED"; since: number; calmSince: number | null } | null) => {
  const d = loadStore();
  d.volMarks ??= {};
  if (mark) d.volMarks[s] = mark;
  else delete d.volMarks[s];
};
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

/** An open 15m SOL pool at 98.5: inside the liquidation buffer (97.99 to 98.96), so the keeper joins it. */
const pool = upsertMarket({
  pda: Keypair.generate().publicKey.toBase58(),
  marketId: 7001,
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

const quote = (over: Partial<Parameters<typeof quoteClaims>[0]> = {}, secret = SECRET) =>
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
    secret,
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

beforeEach(() => {
  fake.solPx = 100;
  fake.tickAgeMs = 0;
  fake.positions = [position];
  fake.reads = 0;
  for (const s of ["SOL", "BTC", "ETH"] as const) warm(s);
  setVolMark("SOL", null);
});

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

describe("P0-3 at POST /market", () => {
  it("a valid quote for this pool gets the pool, after the keeper's own Phoenix read", async () => {
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: true, created: false, market: { pda: pool.pda } });
    expect(fake.reads).toBe(1);
    expect(fake.sends).toBe(0);
  });

  it("A2: a live sale without a quote is refused before anything is read or sent", async () => {
    const r = await findOrCreateMarket(sale({ quote: undefined }), caller);
    expect(r).toMatchObject({ ok: false, code: "quote" });
    if (!r.ok) expect(r.error).toMatch(/no signed quote/);
    expect(fake.reads).toBe(0);
    expect(fake.sends).toBe(0);
  });

  it("A2: a forged quote (raised payout, old signature) and a quote from another key are refused", async () => {
    const [body, sig] = quote().split(".");
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    const forged = `${Buffer.from(JSON.stringify({ ...claims, payoutRaw: 500_000_000, collateralUsd: 50_000 })).toString("base64url")}.${sig}`;
    for (const q of [forged, quote({}, "not-the-keeper-secret")]) {
      const r = await findOrCreateMarket(sale({ quote: q }), caller);
      expect(r).toMatchObject({ ok: false, code: "quote" });
    }
    expect(fake.reads).toBe(0);
  });

  it("A2: another wallet's quote is refused", async () => {
    const r = await findOrCreateMarket(sale({ buyer: "Other111111111111111111111111111111111111111" }), caller);
    expect(r).toMatchObject({ ok: false, code: "quote" });
  });

  it("a quote for another pool is refused once the pool is chosen", async () => {
    const r = await findOrCreateMarket(sale({ quote: quote({ pool: Keypair.generate().publicKey.toBase58() }) }), caller);
    expect(r).toMatchObject({ ok: false, code: "quote" });
    if (!r.ok) expect(r.error).toMatch(/pool changed since this quote/);
  });

  it("R-DATA-1: a price 11 s old sells nothing (10 s is the line for a sale)", async () => {
    fake.tickAgeMs = 11_000;
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) expect(r.error).toMatch(/older than 10 s/);
    expect(fake.reads).toBe(0);
  });

  it("R-VOL-1: an asset in the CRISIS regime sells nothing; /state says why", async () => {
    setVolMark("SOL", { level: "CRISIS", since: nowSecs() - 60, calmSince: null });
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) expect(r.error).toMatch(/^New SOL cover is paused \(market volatility\)/);
    const s = await getState();
    expect(s.regime).toBe("CRISIS");
    expect(s.risk?.SOL?.regime).toBe("CRISIS");
    expect(s.haltReason).toMatch(/^New SOL cover is paused/);
  });

  it("FINAL_SWEEP J3: in the CRISIS regime the sandbox still prices (devnet, DEMO_IN_CRISIS); live cover stays paused", async () => {
    setVolMark("SOL", { level: "CRISIS", since: nowSecs() - 60, calmSince: null });
    const live = await findOrCreateMarket(sale(), caller);
    expect(live).toMatchObject({ ok: false, code: "uninsurable" });
    if (!live.ok) expect(live.error).toMatch(/^New SOL cover is paused \(market volatility\)/);
    // A sandbox lookup is not refused as paused: it gets the price a new demo pool would open at.
    const demo = await findOrCreateMarket({ symbol: "SOL", side: "long", duration: "15m", demo: true, findOnly: true, liqPrice: 97.5 }, caller);
    expect(demo).toMatchObject({ ok: false, code: "not-found" });
    if (!demo.ok) expect(demo.seedBps).toBeGreaterThan(0);
    const s = await getState();
    expect(s.demoInCrisis).toBe(true);
    expect(s.risk?.SOL?.regime).toBe("CRISIS");
  });

  it("R-HALT-2: an existing pool whose spot is inside its halt zone sells no more cover", async () => {
    fake.solPx = 99.3; // 0.81% above the 98.5 strike, inside its 1% halt zone
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: false, code: "uninsurable" });
    if (!r.ok) expect(r.error).toMatch(/^Too close to the trigger: SOL is 0\.81% from the strike/);
  });

  it("the stale-feed CRISIS: a log 40 s old is CRISIS, and a sale that reads a fresh price clears it", async () => {
    warm("SOL", Date.now() - 40_000);
    expect(regimeFor("SOL")).toMatchObject({ regime: "CRISIS", feedAgeSecs: 40 });
    expect(regimeFor("SOL").reason).toMatch(/40 s old/);
    const r = await findOrCreateMarket(sale(), caller);
    expect(r).toMatchObject({ ok: true, market: { pda: pool.pda } });
    expect(regimeFor("SOL")).toMatchObject({ regime: "NORMAL", feedAgeSecs: 0 });
  });

  it("/state reports regime, utilization, haltReason and the seed", async () => {
    const s = await getState();
    expect(s.regime).toBe("NORMAL");
    expect(s.haltReason).toBeNull();
    expect(s.seedUsdc).toBeGreaterThan(0);
    expect(s.utilization).toMatchObject({ deployedUsdc: 5000 });
    expect(s.utilization!.capUsdc).toBeGreaterThan(0);
    expect(s.utilization!.pct).toBeCloseTo((5000 / s.utilization!.capUsdc) * 100, 1);
    expect(Object.keys(loadStore().markets)).toContain(pool.pda);
  });

  it("A13: neither /state nor a refusal carries the proxy secret or the quote key derived from it", async () => {
    const { quoteKey } = await import("../src/lib/server/quote-token");
    const key = quoteKey(SECRET);
    const bodies = [JSON.stringify(await getState()), JSON.stringify(await findOrCreateMarket(sale({ quote: "x.y" }), caller))];
    for (const b of bodies) {
      expect(b).not.toContain(SECRET);
      expect(b).not.toContain(key.toString("hex"));
      expect(b).not.toContain(key.toString("base64url"));
    }
  });
});

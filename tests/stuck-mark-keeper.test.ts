/**
 * A stuck Phoenix mark in the keeper (keeper/stuck.ts): what it does while the mark is stuck, across a
 * restart, and when it is fresh again.
 *   - the spell goes into the store; the asset is CRISIS with the stuck-mark reason; a live lookup is refused
 *     with "Phoenix price isn't updating"; /state, /health name it
 *   - a pool's touch ignores the stuck mark: through K alone it is no touch
 *   - a restart mid-spell starts stuck; 30 in-step readings end the spell
 *   - the resolver holds a NO over a recorded spell, or over 10 frozen mark minutes in the candles
 * The chain and the price feed are fakes; nothing here touches the network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { ServerTick } from "../src/lib/adapters/price";
import type { Sym } from "../src/lib/types";

const fake = vi.hoisted(() => ({ px: { SOL: { mark: 100, oracle: 100 }, BTC: { mark: 90_000, oracle: 90_000 }, ETH: { mark: 3000, oracle: 3000 } } as Record<string, { mark: number; oracle: number }> }));

vi.mock("@pm-amm/sdk", () => ({ PmAmmClient: class {}, mapAnchorError: () => null }));

vi.mock("../keeper/chain", async () => {
  const { PublicKey: PK, Keypair: KP } = await import("@solana/web3.js");
  const { keeperEnv } = await import("../keeper/env");
  const client = { yesMint: () => KP.generate().publicKey, noMint: () => KP.generate().publicKey, sendIxs: async () => "sig" };
  const connection = { getTokenAccountBalance: async () => ({ value: { amount: "0" } }), getSignaturesForAddress: async () => [], getParsedTransaction: async () => null };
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
  const tickFor = (s: Sym): ServerTick => ({ symbol: s, ...fake.px[s], ts: Date.now() });
  const many = async (syms: Sym[]) => Object.fromEntries(syms.map((s) => [s, tickFor(s)]));
  return { ...real, getTicksTogether: many, getTicks: many, getTick: async (s: Sym) => tickFor(s) };
});

vi.mock("../keeper/indexer", async (importOriginal) => {
  const real = await importOriginal<typeof import("../keeper/indexer")>();
  return { ...real, indexMarket: async () => undefined };
});

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-stuckmark-"));
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");
process.env.KEEPER_AUTO_FAUCET = "false";
delete process.env.RISK_MODES_V2;
delete (globalThis as { __airbagStore?: unknown }).__airbagStore;

const { findOrCreateMarket, getHealth, getState } = await import("../keeper/core");
const { flushStore, loadStore, upsertMarket } = await import("../keeper/store");
const { notePrice, regimeBlock, regimeFor } = await import("../keeper/pull");
const { CANDLE_FREEZE_MINS, frozenMarkRun, markStuckNow, resetStuckTrackers, stuckSpellsOverlapping } = await import("../keeper/stuck");
const { stuckHold } = await import("../keeper/resolver");
const { applySample } = await import("../keeper/watcher");

afterAll(() => {
  fs.rmSync(storeDir, { recursive: true, force: true });
});

const nowSecs = () => Math.floor(Date.now() / 1000);
const tick = (t: number, mark: number, oracle: number): ServerTick => ({ symbol: "SOL", mark, oracle, ts: t });

describe("a stuck SOL mark, end to end in the keeper", () => {
  // 40 readings 2 s apart ending now: the mark stays at 100 while the oracle steps to 100.5.
  const T0 = Date.now() - 80_000;
  const pool = upsertMarket({
    pda: Keypair.generate().publicKey.toBase58(),
    marketId: 7201,
    name: "ABG:SOL:DN:9900:5m:1",
    symbol: "SOL",
    dir: "DN",
    strike: 99,
    endTs: nowSecs() + 300,
    demo: false,
    createdAt: Math.floor(T0 / 1000) - 30,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    seedUsdc: 5000,
    openDistPct: 1,
  });

  it("is called stuck (flat) once the mark has not moved for 60 s while the oracle moved 0.5%, and the spell is stored", () => {
    for (let i = 0; i < 40; i++) {
      const t = T0 + i * 2000;
      notePrice(tick(t, 100, i === 0 ? 100 : 100.5), t);
    }
    const s = markStuckNow("SOL");
    expect(s).toMatchObject({ rule: "flat", since: Math.floor(T0 / 1000), ref: "oracle" });
    expect(loadStore().stuckMarks).toEqual([expect.objectContaining({ symbol: "SOL", rule: "flat", since: Math.floor(T0 / 1000), endedAt: null })]);
  });

  it("the asset is CRISIS in its own words; a live lookup is refused; /state and /health name it", async () => {
    const r = regimeFor("SOL");
    expect(r.regime).toBe("CRISIS");
    expect(r.markStuck).not.toBeNull();
    expect(r.reason).toMatch(/^Phoenix price isn't updating: the SOL mark has not moved for \d+ s while Phoenix's oracle moved\./);
    expect(regimeBlock("SOL")).toMatch(/^New SOL cover is paused \(Phoenix price isn't updating\)/);
    expect(regimeFor("BTC").markStuck).toBeUndefined();
    // The lookup reads its own fresh price (mark 100, oracle 100.5): still stuck.
    fake.px.SOL = { mark: 100, oracle: 100.5 };
    const res = await findOrCreateMarket({ symbol: "SOL", side: "long", duration: "15m", demo: false, findOnly: true, liqPrice: 97.5 }, { ipKey: "test", operator: true });
    expect(res).toMatchObject({ ok: false, code: "uninsurable" });
    expect((res as { error: string }).error).toMatch(/Phoenix price isn't updating/);
    const st = await getState();
    expect(st.risk?.SOL?.markStuck).toMatchObject({ rule: "flat" });
    expect(st.risk?.BTC?.markStuck).toBeNull();
    expect(st.crisis?.SOL?.trigger).toMatchObject({ kind: "stuck-mark", rule: "flat" });
    const h = await getHealth();
    expect(h.alerts.map((a) => a.signal)).toContain("mark-stuck");
    expect(h.markStuckByAsset?.SOL).toMatchObject({ rule: "flat" });
  });

  it("the stuck mark through K is no touch; with Pyth off nothing else can make one", () => {
    const now = Date.now();
    const m = loadStore().markets[pool.pda];
    const stuck = markStuckNow("SOL") != null;
    expect(stuck).toBe(true);
    // The mark prints 98.9, through K = 99, twice 2 s apart; the oracle is at 100.5.
    expect(applySample(m, { symbol: "SOL", mark: 98.9, oracle: 100.5, ts: now }, nowSecs(), now, stuck)).toBeNull();
    expect(applySample(m, { symbol: "SOL", mark: 98.9, oracle: 100.5, ts: now + 2000 }, nowSecs() + 2, now + 2000, stuck)).toBeNull();
    expect(m.touch).toBeNull();
    // The same two samples with the mark trusted are a touch (rule a).
    const fresh = { ...m, cross: undefined, touch: null };
    applySample(fresh, { symbol: "SOL", mark: 98.9, oracle: 100.5, ts: now + 4000 }, nowSecs() + 4, now + 4000, false);
    expect(applySample(fresh, { symbol: "SOL", mark: 98.9, oracle: 100.5, ts: now + 6000 }, nowSecs() + 6, now + 6000, false)?.rule).toBe("mark");
  });

  it("the resolver holds a NO over the spell, and not for a window outside it", () => {
    const reason = stuckHold(pool, [], nowSecs());
    expect(reason).toMatch(/^Phoenix's SOL mark was stuck from \d\d:\d\d UTC to still on, inside the window \(unchanged while the other prices moved\); a NO needs review$/);
    expect(stuckHold({ symbol: "SOL", createdAt: Math.floor(T0 / 1000) - 900, endTs: Math.floor(T0 / 1000) - 600 }, [], nowSecs())).toBeNull();
    expect(stuckHold({ ...pool, symbol: "BTC" }, [], nowSecs())).toBeNull();
  });

  it("a restart mid-spell starts stuck (the spell is on disk)", () => {
    flushStore(true);
    delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
    resetStuckTrackers();
    expect(markStuckNow("SOL")).toMatchObject({ rule: "flat", since: Math.floor(T0 / 1000) });
    expect(regimeFor("SOL").regime).toBe("CRISIS");
  });

  it("fresh again after 30 readings in step: the spell is closed, the regime no longer stuck, the hold stays for overlapping windows", () => {
    const t1 = Date.now() + 1000;
    for (let i = 0; i < 30; i++) {
      const t = t1 + i * 2000;
      notePrice(tick(t, 100.5 + (i % 2) * 0.01, 100.5), t);
    }
    expect(markStuckNow("SOL")).toBeNull();
    const rec = loadStore().stuckMarks!.find((r) => r.symbol === "SOL")!;
    expect(rec.endedAt).toBe(Math.floor((t1 + 29 * 2000) / 1000));
    expect(regimeFor("SOL", t1 + 29 * 2000).markStuck).toBeUndefined();
    expect(stuckSpellsOverlapping("SOL", pool.createdAt, pool.endTs, nowSecs())).toHaveLength(1);
    expect(stuckHold(pool, [], nowSecs())).toMatch(/to \d\d:\d\d UTC, inside the window/);
  });
});

describe("the resolver's candle rule: 10 frozen mark minutes in the window hold a NO", () => {
  const start = 1_796_000_040; // a minute boundary
  const candles = (frozen: number) => {
    const out = [{ time: (start - 60) * 1000, markOpen: 99, markHigh: 100.2, markLow: 98.8, markClose: 100 }];
    for (let i = 0; i < frozen; i++) out.push({ time: (start + i * 60) * 1000, markOpen: 100, markHigh: 100, markLow: 100, markClose: 100 });
    out.push({ time: (start + frozen * 60) * 1000, markOpen: 100, markHigh: 101, markLow: 100, markClose: 100.8 });
    return out;
  };
  it(`${CANDLE_FREEZE_MINS} minutes hold, ${CANDLE_FREEZE_MINS - 1} do not; outside the window they do not`, () => {
    expect(CANDLE_FREEZE_MINS).toBe(10);
    expect(frozenMarkRun(candles(10), start, start + 900)).toEqual({ start, minutes: 10 });
    expect(frozenMarkRun(candles(9), start, start + 900)).toBeNull();
    expect(frozenMarkRun(candles(10), start + 3600, start + 4500)).toBeNull();
    const pool = { symbol: "ETH" as const, createdAt: start - 30, endTs: start + 870 };
    const iso = new Date(start * 1000).toISOString().slice(11, 16);
    expect(stuckHold(pool, candles(12), start + 2000)).toBe(`Phoenix's ETH mark did not move for 12 minutes from ${iso} UTC, inside the window; a NO needs review`);
    expect(stuckHold(pool, candles(9), start + 2000)).toBeNull();
    // A candle missing its open or close (some back-fill reads) ends a run.
    const gappy = candles(12).map((c, i) => (i === 6 ? { ...c, markOpen: undefined } : c));
    expect(frozenMarkRun(gappy, start, start + 900)).toBeNull();
  });
});

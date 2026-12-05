/**
 * The resolver against REAL_MONEY_TEST_PLAN.md §1.3: U1-U4 (late resolution, failed fetch, a missing minute,
 * the partial first minute), the grace before a NO, chain-memo evidence, and property P3 (random 1-second paths
 * and keeper outages of 0-6 h: the resolved side is the truth or "retry", never wrong).
 *
 * Only the chain is replaced (no transaction is signed or sent); Phoenix is the candle simulator in
 * ./support/phoenix-sim, which answers both the old `limit` query and the bounded `startTime/endTime` window.
 */
import fs from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { encodeTouchMemo } from "@/lib/engine/proof";
import { keeperEnv } from "@keeper/env";
import { flushStore, loadStore, upsertMarket, type StoreData, type StoredMarket } from "@keeper/store";
import { resolveIfDue } from "@keeper/resolver";
import { applyCandles, applySample } from "@keeper/watcher";
import {
  candleAt,
  flatPath,
  gaussian,
  phoenixSim,
  priceAt,
  rng,
  simFetch,
  wick,
  type PhoenixSim,
  type PricePath,
  type SimCandle,
} from "./support/phoenix-sim";

const chainMock = vi.hoisted(() => ({
  sides: [] as string[],
  sigs: [] as { signature: string; err: null; memo: string | null; blockTime: number | null }[],
  sigError: null as Error | null,
  /** Called as the resolve goes out: what a keeper that dies right after the send would find on restart. */
  atSend: null as (() => void) | null,
}));

vi.mock("@keeper/env", async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const storePath = path.join(os.tmpdir(), `airbag-resolver-test-${process.pid}`, "keeper-store.json");
  const env = {
    phoenixUrl: "https://phoenix.test",
    programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
    storePath,
    pollMs: 2000,
    keypair: null,
    demoSimEnabled: true,
  };
  return { keeperEnv: () => env };
});

// The SDK's CommonJS entry does not load under vitest; the resolver only needs its error mapper here.
vi.mock("@pm-amm/sdk", () => ({
  mapAnchorError: (e: unknown) => (/MarketAlreadyResolved|6000/.test(String((e as Error)?.message ?? e)) ? { name: "MarketAlreadyResolved" } : null),
}));

vi.mock("@keeper/chain", async () => {
  const { PublicKey: Pk } = await import("@solana/web3.js");
  const keeper = new Pk(new Uint8Array(32).fill(3));
  const c = {
    client: {
      fetchMarket: async () => ({ resolved: false, winningSide: 0 }),
      send: {
        resolveMarket: async (_pda: unknown, side: string) => {
          chainMock.atSend?.();
          chainMock.sides.push(side);
          return `RESOLVE-${chainMock.sides.length}`;
        },
      },
    },
    connection: {
      getSignaturesForAddress: async () => {
        if (chainMock.sigError) throw chainMock.sigError;
        return chainMock.sigs;
      },
      getParsedTransaction: async () => ({
        transaction: { message: { accountKeys: [{ signer: true, pubkey: keeper }] } },
        meta: { err: null, logMessages: [] },
      }),
    },
  };
  return {
    chain: () => c,
    withRpc: <T,>(fn: (x: typeof c) => Promise<T>) => fn(c),
    keeperPubkey: () => keeper,
    cuIx: () => ({}),
    memoIx: () => ({}),
    referenceIx: () => ({}),
    sleep: async () => undefined,
  };
});

/** A minute boundary, so the offsets below read as "seconds into minute 0". */
const BASE = 1_800_000_000;
const PDA = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
const K = 95;

const box: { sim: PhoenixSim | null } = { sim: null };
const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
vi.spyOn(console, "log").mockImplementation(() => undefined);
vi.stubGlobal("fetch", simFetch(() => box.sim!));
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  chainMock.sides.length = 0;
  chainMock.sigs = [];
  chainMock.sigError = null;
  chainMock.atSend = null;
  errors.mockClear();
});

/** A 5-minute SOL down pool (325 s with the create pad) opened 7 s into minute 0: minute 0 and minute 5 are partial. */
function pool(over: Partial<StoredMarket> = {}): StoredMarket {
  const createdAt = over.createdAt ?? BASE + 7;
  const endTs = over.endTs ?? createdAt + 325;
  return {
    pda: PDA,
    marketId: 1,
    name: `ABG:SOL:${over.dir ?? "DN"}:${over.strike ?? K}:${endTs}`,
    symbol: "SOL",
    dir: "DN",
    strike: K,
    endTs,
    demo: false,
    createdAt,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    ...over,
  };
}

/** Phoenix (simulated) for a flat $100 path from 10 minutes before BASE to 2 hours after. */
function phoenix(): PhoenixSim {
  box.sim = phoenixSim(flatPath(BASE - 600, 3 * 3600), BASE);
  return box.sim;
}

/** The keeper's live loop: one sample every `step` seconds over [from, to). */
function live(m: StoredMarket, path: PricePath, from: number, to: number, step = 2) {
  for (let t = from; t < to; t += step) {
    const px = priceAt(path, t);
    applySample(m, { symbol: "SOL", mark: px, oracle: px, ts: t * 1000 }, t);
  }
}

async function resolveAt(m: StoredMarket, t: number) {
  box.sim!.now = t;
  return resolveIfDue(m, t);
}

const alerted = () => errors.mock.calls.some((args) => /ALERT/.test(args.map(String).join(" ")));

describe("resolveIfDue reads the pool's own window and never resolves NO on incomplete evidence (§1.3)", () => {
  it("U1: resolves YES 10 minutes late when the touch was at minute 1 and nothing was recorded live", async () => {
    const ph = phoenix();
    const m = pool();
    wick(ph.path, BASE + 80, BASE + 85, 94); // minute 1, wholly inside the window
    const out = await resolveAt(m, m.endTs + 600);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["yes"]);
    expect(m.resolved?.side).toBe("yes");
    expect(m.touch?.source).toBe("phoenix-mark");
    expect(m.touch?.price).toBe(94);
  });

  it("I9: the evidence a resolve rests on is on disk before the resolve is sent (a crash after the send keeps it)", async () => {
    const storePath = keeperEnv().storePath;
    const onDisk = () => (JSON.parse(fs.readFileSync(storePath, "utf8")) as StoreData).markets[PDA];
    const seen: (StoredMarket | undefined)[] = [];
    chainMock.atSend = () => seen.push(onDisk());
    try {
      // A NO: its candle coverage.
      phoenix();
      const no = upsertMarket(pool());
      flushStore(true);
      expect(await resolveAt(no, no.endTs + 130)).toBe("resolved");
      expect(chainMock.sides).toEqual(["no"]);
      expect(seen[0]?.coverage?.minutes).toBe(6);
      expect(seen[0]?.resolved).toBeNull();
      // A YES found in the candles: its touch, which the next tick publishes as a memo.
      const ph = phoenix();
      wick(ph.path, BASE + 80, BASE + 85, 94);
      const yes = upsertMarket(pool());
      flushStore(true);
      expect(await resolveAt(yes, yes.endTs + 600)).toBe("resolved");
      expect(chainMock.sides).toEqual(["no", "yes"]);
      expect(seen[1]?.touch?.price).toBe(94);
      expect(seen[1]?.resolved).toBeNull();
    } finally {
      delete loadStore().markets[PDA];
      flushStore(true);
    }
  });

  it("U2: a candle fetch that fails is a retry with an alert, never a NO", async () => {
    const ph = phoenix();
    ph.down = true;
    const m = pool();
    const out = await resolveAt(m, m.endTs + 600);
    expect(out).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(m.resolved).toBeNull();
    expect(alerted()).toBe(true);
  });

  it("D6 at unit level: after Phoenix recovers the same pool resolves on a later tick", async () => {
    const ph = phoenix();
    ph.down = true;
    const m = pool();
    expect(await resolveAt(m, m.endTs + 130)).toBe("retry");
    ph.down = false;
    let out = await resolveAt(m, m.endTs + 200);
    for (let t = m.endTs + 260; out === "retry" && t < m.endTs + 900; t += 60) out = await resolveAt(m, t);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["no"]);
  });

  it("U3: one missing minute inside the window is a retry, never a NO", async () => {
    const ph = phoenix();
    ph.missing.add(BASE + 180); // minute 3 of the pool
    const m = pool();
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(alerted()).toBe(true);
  });

  it("U4: a touch inside the partial first minute, after the pool opened, resolves YES", async () => {
    const ph = phoenix();
    const m = pool({ createdAt: BASE + 30, endTs: BASE + 30 + 325 });
    // Through K from second 45 to the end of minute 0 (its close is through K), back at 100 from minute 1.
    wick(ph.path, BASE + 45, BASE + 60, 94.5);
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["yes"]);
    expect(m.touch?.price).toBe(94.5);
  });

  it("U4b: a sampled min through K with no receipt is not a verdict on its own; the mark candles decide", async () => {
    phoenix(); // the mark stayed at 100 all window
    // The running min folds in every feed; a min through K that the live rule did not turn into a receipt
    // is a lone oracle/Pyth print (§1.5), so it must not pay. Every minute is present and clear: NO.
    const m = pool({ minPx: 94.8, maxPx: 100, samples: 40 });
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["no"]);
    expect(m.coverage?.minutes).toBe(6);
  });

  it("a wick in minute 0 but BEFORE the pool opened is never a YES, and never a NO (held for review)", async () => {
    const ph = phoenix();
    const m = pool({ createdAt: BASE + 30, endTs: BASE + 30 + 325 });
    wick(ph.path, BASE + 10, BASE + 12, 94); // inside minute 0, 18 s before the pool existed
    live(m, ph.path, m.createdAt, m.endTs); // the keeper watched every 2 s from the open: no touch
    expect(m.touch).toBeNull();
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(alerted()).toBe(true);
  });

  it("a wick in the last minute but AFTER endTs is never a YES, and never a NO (held for review)", async () => {
    const ph = phoenix();
    const m = pool(); // endTs is 32 s into minute 5
    wick(ph.path, m.endTs + 10, m.endTs + 13, 94);
    live(m, ph.path, m.createdAt, m.endTs);
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("retry");
    expect(chainMock.sides).toEqual([]);
  });

  it("complete coverage and no touch resolves NO, and stores the coverage it relied on (I9)", async () => {
    const ph = phoenix();
    const m = pool();
    live(m, ph.path, m.createdAt, m.endTs);
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["no"]);
    const proof = (m as StoredMarket & { coverage?: { minutes: number; from: number; to: number; low: number } }).coverage;
    expect(proof).toMatchObject({ minutes: 6, from: BASE, to: BASE + 360 });
    expect(proof!.low).toBe(100);
  });
});

describe("grace before resolving", () => {
  it("without a receipt it waits until endTs + 120 s, so the last candle is final", async () => {
    phoenix();
    const m = pool();
    expect(await resolveAt(m, m.endTs + 2)).toBe("not-yet");
    expect(await resolveAt(m, m.endTs + 119)).toBe("not-yet");
    expect(chainMock.sides).toEqual([]);
    expect(await resolveAt(m, m.endTs + 120)).toBe("resolved");
    expect(chainMock.sides).toEqual(["no"]);
  });

  it("with a stored keeper receipt it resolves YES at endTs: the simulated-wick path stays fast", async () => {
    phoenix();
    const m = pool({ demo: true });
    m.touch = { price: 91.2, source: "demo-sim", ts: BASE + 100, mark: 95, oracle: 95, min: 91.2, max: 100, simulated: true };
    expect(await resolveAt(m, m.endTs + 1)).toBe("not-yet");
    expect(await resolveAt(m, m.endTs + 2)).toBe("resolved");
    expect(chainMock.sides).toEqual(["yes"]);
    expect(box.sim!.calls).toEqual([]); // a receipt needs no candle read
  });
});

describe("chain memo evidence", () => {
  it("a keeper-signed touch memo on chain resolves YES with no local record", async () => {
    phoenix();
    const m = pool();
    const memo = encodeTouchMemo(m, { price: 94.9, source: "phoenix-oracle", ts: BASE + 200, mark: 95.1, oracle: 94.9, min: 94.9, max: 100, simulated: false });
    chainMock.sigs = [{ signature: "MEMO-SIG", err: null, memo: `[${memo.length}] ${memo}`, blockTime: BASE + 201 }];
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["yes"]);
    expect(m.touch?.memoSig).toBe("MEMO-SIG");
  });

  it("a signature history that cannot be read is a retry, never a NO", async () => {
    phoenix();
    chainMock.sigError = new Error("503 Service Unavailable");
    const m = pool();
    const out = await resolveAt(m, m.endTs + 130);
    expect(out).toBe("retry");
    expect(chainMock.sides).toEqual([]);
  });
});

// ---- P3 ----------------------------------------------------------------------------------------------

interface Trial {
  seed: number;
  dir: "DN" | "UP";
  window: number;
  createdAt: number;
  endTs: number;
  strike: number;
  outage: [number, number] | null;
  mode: "ok" | "down" | "gap";
  truth: "yes" | "no";
}

/** One random pool, price path, keeper outage and Phoenix failure mode. */
function makeTrial(seed: number): { trial: Trial; path: PricePath; missing: Set<number> } {
  const r = rng(seed);
  const window = [300, 900, 3600][Math.floor(r() * 3)] + 25;
  const createdAt = BASE + Math.floor(r() * 86_400);
  const endTs = createdAt + window;
  const dir: "DN" | "UP" = r() < 0.5 ? "DN" : "UP";
  const outage: [number, number] | null =
    r() < 0.25 ? null : (() => {
      const start = createdAt - 1800 + Math.floor(r() * (window + 2100));
      return [start, start + Math.floor(r() * 6 * 3600)];
    })();
  const t0 = createdAt - 180;
  const tEnd = Math.max(endTs, outage ? outage[1] : 0) + 900;
  const px = new Float64Array(tEnd - t0);
  const sigma = 0.0005;
  px[0] = 100;
  for (let i = 1; i < px.length; i++) px[i] = px[i - 1] * Math.exp(sigma * gaussian(r));
  const path: PricePath = { t0, px };
  const spot = priceAt(path, createdAt);
  const d = (0.2 + 1.4 * r()) * sigma * Math.sqrt(window);
  const strike = Number((dir === "DN" ? spot * (1 - d) : spot * (1 + d)).toFixed(4));
  // Short wicks just through K, most of them near the window's edges where partial minutes live.
  const wicks = r() < 0.6 ? 1 + Math.floor(r() * 2) : 0;
  for (let w = 0; w < wicks; w++) {
    const where = r();
    const center =
      where < 0.3 ? createdAt - 40 + Math.floor(r() * 80) : where < 0.6 ? endTs - 40 + Math.floor(r() * 80) : createdAt + Math.floor(r() * window);
    const len = 1 + Math.floor(r() * 5);
    const through = dir === "DN" ? strike * (1 - 0.002 * r()) : strike * (1 + 0.002 * r());
    for (let t = center; t < center + len; t++) if (t >= t0 && t < tEnd) px[t - t0] = through;
  }
  let truth: "yes" | "no" = "no";
  for (let t = createdAt; t < endTs; t++) {
    const v = priceAt(path, t);
    if (dir === "DN" ? v <= strike : v >= strike) {
      truth = "yes";
      break;
    }
  }
  const pick = r();
  const mode: Trial["mode"] = pick < 0.15 ? "down" : pick < 0.3 ? "gap" : "ok";
  const missing = new Set<number>();
  if (mode === "gap") {
    const first = Math.floor(createdAt / 60) * 60;
    const last = Math.floor((endTs - 1) / 60) * 60;
    missing.add(first + 60 * Math.floor(r() * ((last - first) / 60 + 1)));
  }
  return { trial: { seed, dir, window, createdAt, endTs, strike, outage, mode, truth }, path, missing };
}

/** Run one trial through the keeper: live samples while up, the watcher's candle back-fill after a gap, then resolution. */
async function runTrial(seed: number): Promise<{ trial: Trial; got: "yes" | "no" | "retry" }> {
  const { trial, path, missing } = makeTrial(seed);
  const sim = phoenixSim(path, trial.createdAt);
  sim.missing = missing;
  box.sim = sim;
  const m = pool({ dir: trial.dir, strike: trial.strike, createdAt: trial.createdAt, endTs: trial.endTs });
  const up = (t: number) => !trial.outage || t < trial.outage[0] || t >= trial.outage[1];

  let last: number | null = null;
  for (let t = trial.createdAt + (seed % 2); t < trial.endTs; t += 2) {
    if (!up(t)) continue;
    if (last != null && t - last > 90 && trial.mode !== "down") {
      // What the watcher does after a gap: fold the whole final minutes since the last sample.
      const candles: SimCandle[] = [];
      for (let s = Math.floor((last - 60) / 60) * 60; s + 60 <= t; s += 60) {
        const c = missing.has(s) ? null : candleAt(path, s, t);
        if (c) candles.push(c);
      }
      applyCandles(m, candles, t);
    }
    const px = priceAt(path, t);
    applySample(m, { symbol: "SOL", mark: px, oracle: px, ts: t * 1000 }, t);
    last = t;
  }

  sim.down = trial.mode === "down";
  let attempts = 0;
  for (let t = trial.endTs + 2; t < trial.endTs + 8 * 3600 && attempts < 4; t += 2) {
    if (!up(t)) {
      t = trial.outage![1] - 2;
      continue;
    }
    const out = await resolveAt(m, t);
    if (out === "not-yet") continue;
    if (out !== "retry") break;
    attempts++;
    t += 60;
  }
  return { trial, got: m.resolved?.side ?? "retry" };
}

describe("P3: random 1-second paths and keeper outages of 0-6 h", () => {
  it("the resolved side is always the truth or a retry, never a wrong NO or a wrong YES", async () => {
    const wrong: { trial: Trial; got: string }[] = [];
    const tally = { yes: 0, no: 0, retry: 0, truthYes: 0 };
    const held = { phoenixDown: 0, missingMinute: 0, edgeMinute: 0 };
    for (let seed = 1; seed <= 300; seed++) {
      chainMock.sides.length = 0;
      const { trial, got } = await runTrial(seed);
      tally[got]++;
      if (got === "retry") held[trial.mode === "down" ? "phoenixDown" : trial.mode === "gap" ? "missingMinute" : "edgeMinute"]++;
      if (trial.truth === "yes") tally.truthYes++;
      if (got !== "retry" && got !== trial.truth) wrong.push({ trial, got });
    }
    expect(wrong.map((w) => `seed ${w.trial.seed}: truth ${w.trial.truth}, resolved ${w.got} (${w.trial.mode}, outage ${w.trial.outage ? `${(w.trial.outage[1] - w.trial.outage[0]) / 60 | 0} min` : "none"})`)).toEqual([]);
    // The fixture really exercises both sides, and most pools still resolve.
    expect(tally.truthYes).toBeGreaterThan(60);
    expect(300 - tally.truthYes).toBeGreaterThan(60);
    expect(tally.yes + tally.no).toBeGreaterThan(150);
    process.stdout.write(`    P3 tally over 300 trials: ${JSON.stringify(tally)}; held because ${JSON.stringify(held)}\n`);
  }, 120_000);
});

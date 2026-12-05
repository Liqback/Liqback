/**
 * The touch rule of REAL_MONEY_TEST_PLAN §1.5: a touch is the Phoenix mark at or through K, or two of mark,
 * oracle and Pyth there within 0.3% of each other, held over two consecutive samples at least 2 s apart.
 * Pyth counts only when published within 10 s with conf/price ≤ 0.5%. U5, U6, U7 and the property test P4.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComputeBudgetProgram, PACKET_DATA_SIZE, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { checkTouch, PERSIST_MAX_GAP_MS, PERSIST_MS, PYTH_MAX_AGE_MS, stepTouch } from "@/lib/engine/barrier";
import { decodeTouchMemo, encodeTouchMemo } from "@/lib/engine/proof";
import type { ServerTick } from "@/lib/adapters/price";
import type { Dir, TouchProof } from "@/lib/types";
import type { StoredMarket } from "@keeper/store";
import { applySample, applySimWick } from "@keeper/watcher";

const T0 = 2_000_000_000; // unix s
const T0_MS = T0 * 1000;

const market = (dir: Dir = "DN", strike = 68, over: Partial<StoredMarket> = {}): StoredMarket => ({
  pda: "Pda1111111111111111111111111111111111111111",
  marketId: 1,
  name: `ABG:SOL:${dir}:${strike.toFixed(4)}:${T0 + 1_000_000}`,
  symbol: "SOL",
  dir,
  strike,
  endTs: T0 + 1_000_000,
  demo: false,
  createdAt: T0,
  minPx: null,
  maxPx: null,
  samples: 0,
  touch: null,
  resolved: null,
  ...over,
});

interface Sample {
  /** Phoenix's snapshot time (unix ms). */
  atMs: number;
  mark: number;
  oracle: number;
  pyth?: number;
  pythConf?: number;
  pythMs?: number;
}

const LAG_MS = 150;
const tickOf = (s: Sample): ServerTick => ({
  symbol: "SOL",
  mark: s.mark,
  oracle: s.oracle,
  pyth: s.pyth,
  pythConf: s.pythConf,
  pythMs: s.pythMs,
  sourceMs: s.atMs,
  ts: s.atMs + LAG_MS,
});
/** Feed a tick to the watcher as the keeper would, `laterMs` after it was read (a cached tick served again). */
const feed = (m: StoredMarket, t: ServerTick, laterMs = 0): TouchProof | null =>
  applySample(m, t, Math.floor((t.ts + laterMs) / 1000), t.ts + laterMs);
const at = (i: number, stepMs = 2000) => T0_MS + 10_000 + i * stepMs;

describe("U5: a single Pyth print through K, mark and oracle above it", () => {
  it("is not a touch, not even when Pyth stays there", () => {
    const m = market("DN", 68);
    for (let i = 0; i < 6; i++) {
      const pyth = i === 2 ? 67 : 68.39;
      expect(feed(m, tickOf({ atMs: at(i), mark: 68.4, oracle: 68.38, pyth, pythConf: 0.01, pythMs: at(i) - 500 }))).toBeNull();
    }
    for (let i = 6; i < 20; i++) {
      expect(feed(m, tickOf({ atMs: at(i), mark: 68.4, oracle: 68.38, pyth: 67, pythConf: 0.01, pythMs: at(i) - 500 }))).toBeNull();
    }
    expect(m.touch).toBeNull();
    expect(m.minPx).toBe(67); // the print is still on the path, honestly
  });

  it("is a touch once the oracle agrees with Pyth within 0.3% for two samples (rule 2of3)", () => {
    const m = market("DN", 68);
    const s = (i: number, oracle: number) => tickOf({ atMs: at(i), mark: 68.4, oracle, pyth: 67, pythConf: 0.01, pythMs: at(i) - 500 });
    expect(feed(m, s(0, 68.38))).toBeNull();
    expect(feed(m, s(1, 67.05))).toBeNull();
    const proof = feed(m, s(2, 67.1))!;
    expect(proof.rule).toBe("2of3");
    expect(proof.price).toBe(67); // the more extreme of the agreeing pair, at the first sample
    expect(proof.source).toBe("pyth");
    expect(proof.pyth).toBe(67);
    expect(proof.pythTs).toBe((at(1) - 500) / 1000);
    expect(proof.markTs).toBe(at(1) / 1000);
    expect(proof.oracleTs).toBe(at(1) / 1000);
    expect(proof.confirmPx).toBe(67);
  });
});

describe("U6: a stale Pyth price is ignored", () => {
  const run = (pythAgeMs: number) => {
    const m = market("DN", 68);
    let proof: TouchProof | null = null;
    for (let i = 0; i < 10 && !proof; i++) {
      proof = feed(m, tickOf({ atMs: at(i), mark: 68.5, oracle: 67.9, pyth: 67.92, pythConf: 0.01, pythMs: at(i) - pythAgeMs }));
    }
    return { m, proof };
  };

  it("publish_time 30 s old: oracle and Pyth agreeing through K do not touch", () => {
    const { m, proof } = run(30_000);
    expect(proof).toBeNull();
    expect(m.touch).toBeNull();
    expect(checkTouch("DN", 68, { mark: 68.5, oracle: 67.9, pyth: 67.92, pythConf: 0.01, pythMs: T0_MS - 30_000 }, T0_MS)!.sampleMin).toBe(67.9);
  });

  it("publish_time 30 s in the future is as suspect, and is ignored too", () => {
    expect(run(-30_000).proof).toBeNull();
  });

  it("the same prices with Pyth 3 s old do touch, so it is the age that decides", () => {
    const { proof } = run(3_000);
    expect(proof?.rule).toBe("2of3");
  });

  it("the limit is 10 s: Pyth at exactly 10 s still counts, just past it does not", () => {
    const sample = (age: number) => ({ mark: 68.5, oracle: 67.9, pyth: 67.92, pythConf: 0.01, pythMs: T0_MS - age });
    expect(checkTouch("DN", 68, sample(PYTH_MAX_AGE_MS), T0_MS)!.agree).not.toBeNull();
    expect(checkTouch("DN", 68, sample(PYTH_MAX_AGE_MS + 1), T0_MS)!.agree).toBeNull();
    // a Pyth price with no publish time at all cannot be shown to be fresh
    expect(checkTouch("DN", 68, { ...sample(0), pythMs: undefined }, T0_MS)!.agree).toBeNull();
  });

  it("a Pyth price that did not count is left out of the receipt", () => {
    const m = market("DN", 68);
    feed(m, tickOf({ atMs: at(0), mark: 67.9, oracle: 68.2, pyth: 67.5, pythConf: 0.01, pythMs: at(0) - 30_000 }));
    const proof = feed(m, tickOf({ atMs: at(1), mark: 67.8, oracle: 68.2, pyth: 67.5, pythConf: 0.01, pythMs: at(1) - 30_000 }))!;
    expect(proof.rule).toBe("mark");
    expect(proof.pyth).toBeUndefined();
    expect(proof.pythTs).toBeUndefined();
    expect(proof.min).toBe(67.8); // nor does it move the path low
  });
});

describe("U7: the mark through K for one sample is not a touch until the second", () => {
  it("fires on the second sample 2 s later, with the first sample's price and time", () => {
    const m = market("DN", 68);
    expect(feed(m, tickOf({ atMs: at(0), mark: 68.3, oracle: 68.3 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: at(1), mark: 67.9, oracle: 68.3 }))).toBeNull();
    expect(m.touch).toBeNull();
    const proof = feed(m, tickOf({ atMs: at(2), mark: 67.95, oracle: 68.3 }))!;
    expect(proof).toMatchObject({
      rule: "mark",
      price: 67.9,
      source: "phoenix-mark",
      ts: Math.floor((at(1) + LAG_MS) / 1000),
      confirmTs: Math.floor((at(2) + LAG_MS) / 1000),
      confirmPx: 67.95,
      mark: 67.9,
      oracle: 68.3,
      markTs: at(1) / 1000,
      oracleTs: at(1) / 1000,
      simulated: false,
    });
  });

  it("a second sample under 2 s later does not confirm; the next one at 2 s does", () => {
    const m = market("UP", 72);
    expect(feed(m, tickOf({ atMs: at(0), mark: 72.1, oracle: 71 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: at(0) + 1000, mark: 72.2, oracle: 71 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: at(0) + PERSIST_MS - 1, mark: 72.2, oracle: 71 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: at(0) + PERSIST_MS, mark: 72.05, oracle: 71 }))!.price).toBe(72.1);
  });

  it("the same Phoenix snapshot served twice is one sample, however late it is read again", () => {
    const m = market("DN", 68);
    const t = tickOf({ atMs: at(0), mark: 67.9, oracle: 68.3 });
    expect(feed(m, t)).toBeNull();
    expect(feed(m, t, 2_000)).toBeNull();
    expect(feed(m, t, 6_000)).toBeNull();
    expect(feed(m, { ...t, ts: t.ts + 4_000 })).toBeNull(); // re-read, same snapshot time
    expect(m.touch).toBeNull();
    expect(feed(m, tickOf({ atMs: at(1), mark: 67.9, oracle: 68.3 }))).not.toBeNull();
  });

  it("without a Phoenix snapshot time, the read time tells samples apart", () => {
    const m = market("DN", 68);
    const t = (ms: number): ServerTick => ({ symbol: "SOL", mark: 67.9, oracle: 68.3, ts: ms });
    expect(applySample(m, t(at(0)), Math.floor(at(0) / 1000), at(0))).toBeNull();
    expect(applySample(m, t(at(1)), Math.floor(at(1) / 1000), at(1))).not.toBeNull();
  });

  it("the mark back on the safe side ends the cross, and the next one starts over", () => {
    const m = market("DN", 68);
    feed(m, tickOf({ atMs: at(0), mark: 67.9, oracle: 68.3 }));
    expect(feed(m, tickOf({ atMs: at(1), mark: 68.1, oracle: 68.3 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: at(2), mark: 67.9, oracle: 68.3 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: at(3), mark: 67.9, oracle: 68.3 }))!.ts).toBe(Math.floor((at(2) + LAG_MS) / 1000));
  });

  it("two samples further apart than the gap limit are not consecutive", () => {
    const m = market("DN", 68);
    feed(m, tickOf({ atMs: at(0), mark: 67.9, oracle: 68.3 }));
    const late = at(0) + PERSIST_MAX_GAP_MS + 1;
    expect(feed(m, tickOf({ atMs: late, mark: 67.9, oracle: 68.3 }))).toBeNull();
    expect(feed(m, tickOf({ atMs: late + 2000, mark: 67.9, oracle: 68.3 }))!.ts).toBe(Math.floor((late + LAG_MS) / 1000));
  });

  it("stepTouch does not change the state it is given", () => {
    const s0 = stepTouch(undefined, "DN", 68, { atMs: at(0), mark: 67.9, oracle: 68.3 }, at(0), T0).state;
    const copy = JSON.parse(JSON.stringify(s0));
    stepTouch(s0, "DN", 68, { atMs: at(1), mark: 67.9, oracle: 68.3 }, at(1), T0 + 2);
    expect(s0).toEqual(copy);
  });
});

describe("the simulated wick (judge path) is unchanged", () => {
  it("records a touch on a demo pool at once, with no two-sample wait and no rule", () => {
    const m = market("DN", 68, { demo: true, name: `ABG:SOL:DN:68.0000:${T0 + 1_000_000}:D` });
    feed(m, tickOf({ atMs: at(0), mark: 67.9, oracle: 68.3 })); // an open cross does not get in the way
    const proof = applySimWick(m, { mark: 70, oracle: 70 }, T0 + 20);
    expect(proof).toMatchObject({ simulated: true, source: "demo-sim", price: 67.2 });
    expect(proof.rule).toBeUndefined();
    expect(m.touch).toBe(proof);
    // later live samples leave the receipt alone and close the open cross
    expect(feed(m, tickOf({ atMs: at(1), mark: 67.9, oracle: 68.3 }))).toBeNull();
    expect(m.touch).toBe(proof);
    expect(m.cross).toBeUndefined();
  });
});

describe("the receipt memo stays small enough to land", () => {
  // Worst case: a BTC name, every number at full float length, every optional field present.
  const ugly = (x: number) => x + Math.PI * 1e-9;
  const name = `ABG:BTC:UP:100000.0000:${T0 + 3600}:D`;
  const before: TouchProof = {
    price: ugly(100000),
    source: "phoenix-oracle",
    ts: T0 + 20,
    mark: ugly(99990),
    oracle: ugly(100001),
    pyth: ugly(100000.5),
    min: ugly(98765),
    max: ugly(100002),
    simulated: false,
  };
  const after: TouchProof = {
    ...before,
    rule: "2of3",
    confirmTs: T0 + 22,
    confirmPx: ugly(100003),
    markTs: ugly(T0 + 19),
    oracleTs: ugly(T0 + 19),
    pythTs: T0 + 18,
  };
  const signer = new PublicKey(new Uint8Array(32).fill(7));
  const pda = new PublicKey(new Uint8Array(32).fill(9));
  // The three instructions of publishTouchProof (keeper/resolver.ts), built as keeper/chain.ts builds them:
  // cuIx(150_000), memoIx(memo, signer), referenceIx(signer, pda). chain.ts itself does not load under vitest.
  const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
  const memoIx = (text: string) =>
    new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(text, "utf8") });
  const referenceIx = () => {
    const ix = SystemProgram.transfer({ fromPubkey: signer, toPubkey: signer, lamports: 0 });
    ix.keys.push({ pubkey: pda, isSigner: false, isWritable: false });
    return ix;
  };
  /** The keeper's touch transaction as publishTouchProof sends it, signed once. */
  const txBytes = (memo: string) => {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 }), memoIx(memo), referenceIx());
    tx.feePayer = signer;
    tx.recentBlockhash = new PublicKey(new Uint8Array(32).fill(1)).toBase58();
    return tx.serializeMessage().length + 1 + 64;
  };
  const bytes = (s: string) => new TextEncoder().encode(s).length;

  it("old and new receipts both fit one packet with room to spare", () => {
    const oldMemo = encodeTouchMemo({ name }, before);
    const newMemo = encodeTouchMemo({ name }, after);
    expect(decodeTouchMemo(newMemo)!.proof).toEqual(after);
    const grew = bytes(newMemo) - bytes(oldMemo);
    expect(grew).toBeGreaterThan(0);
    expect(grew).toBeLessThan(140);
    expect(bytes(newMemo)).toBeLessThan(400);
    expect(txBytes(newMemo)).toBeLessThan(PACKET_DATA_SIZE - 500);
    expect(txBytes(newMemo) - txBytes(oldMemo)).toBe(grew);
  });

  it("a receipt without the new fields encodes exactly as before", () => {
    expect(encodeTouchMemo({ name }, before)).not.toMatch(/rule=|cts=|cpx=|mts=|ots=|pts=/);
  });
});

describe("price feed: source times and Pyth freshness", () => {
  const realFetch = globalThis.fetch;
  const NOW_MS = 1_800_000_000_000;
  const SOL_PYTH_ID = "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d"; // Hermes sends the 0x
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const route = (opts: { phoenixTs?: unknown; publish?: () => number | undefined; hermesUp?: () => boolean }) =>
    vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/v2/updates/price/latest")) {
        if (opts.hermesUp && !opts.hermesUp()) return new Response("down", { status: 503 });
        const publish = opts.publish?.();
        return json({
          parsed: [{ id: SOL_PYTH_ID, price: { price: "6795000000", conf: "1000000", expo: -8, ...(publish != null ? { publish_time: publish } : {}) } }],
        });
      }
      return json({ symbol: "SOL", mark_price: 68, oracle_price: 68.01, ...(opts.phoenixTs !== undefined ? { timestamp_ms: opts.phoenixTs } : {}) });
    }) as typeof fetch;

  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as { __airbagFeed?: unknown }).__airbagFeed;
    vi.useFakeTimers({ now: NOW_MS, toFake: ["Date"] });
    vi.stubEnv("PYTH_HERMES_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    globalThis.fetch = realFetch;
  });

  it("carries Phoenix's own snapshot time, and ignores one in the wrong unit", async () => {
    globalThis.fetch = route({ phoenixTs: String(NOW_MS - 300) });
    const { getTick } = await import("@/lib/adapters/price");
    expect((await getTick("SOL"))!.sourceMs).toBe(NOW_MS - 300);

    vi.setSystemTime(Date.now() + 2000);
    globalThis.fetch = route({ phoenixTs: Math.floor(NOW_MS / 1000) }); // seconds, not ms
    expect((await getTick("SOL"))!.sourceMs).toBeUndefined();

    vi.setSystemTime(Date.now() + 2000);
    globalThis.fetch = route({});
    expect((await getTick("SOL"))!.sourceMs).toBeUndefined();
  });

  it("attaches Pyth with its publish time while fresh, and not when 30 s old (U6 at the feed)", async () => {
    globalThis.fetch = route({ publish: () => Math.floor(Date.now() / 1000) - 2 });
    const { getTick } = await import("@/lib/adapters/price");
    const t = (await getTick("SOL"))!;
    expect(t.pyth).toBeCloseTo(67.95, 9);
    expect(t.pythConf).toBeCloseTo(0.01, 9);
    expect(t.pythMs).toBe((Math.floor(NOW_MS / 1000) - 2) * 1000);

    vi.setSystemTime(Date.now() + 2000);
    globalThis.fetch = route({ publish: () => Math.floor(Date.now() / 1000) - 30 });
    const stale = (await getTick("SOL"))!;
    expect(stale.mark).toBe(68);
    expect(stale.pyth).toBeUndefined();
    expect(stale.pythMs).toBeUndefined();
  });

  it("a Hermes that keeps failing no longer leaves an old price attached", async () => {
    // Before: the price stayed attached while a refresh had been TRIED in the last 10 s, so a Hermes failing
    // every second kept a price of any age in the touch rule. Now its own publish time has to be fresh.
    let up = true;
    const firstPublish = Math.floor(NOW_MS / 1000);
    globalThis.fetch = route({ publish: () => firstPublish, hermesUp: () => up });
    const { getTick } = await import("@/lib/adapters/price");
    expect((await getTick("SOL"))!.pyth).toBeDefined();
    up = false;
    for (let s = 2; s <= 14; s += 2) {
      vi.setSystemTime(NOW_MS + s * 1000);
      const t = (await getTick("SOL"))!;
      expect(t.pyth !== undefined).toBe(s <= PYTH_MAX_AGE_MS / 1000);
    }
  });

  it("a Pyth price with no publish_time is not attached", async () => {
    globalThis.fetch = route({ publish: () => undefined });
    const { getTick } = await import("@/lib/adapters/price");
    expect((await getTick("SOL"))!.pyth).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// P4. Random three-feed paths. Glitches (one feed, one sample, up to ±5%) never touch; a single non-mark feed
// glitched for any number of samples never touches; a mark that stays through K always touches, on the first
// sample at least 2 s after it crossed.

/** mulberry32: small, seeded, reproducible. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type FeedName = "mark" | "oracle" | "pyth";
const FEEDS: FeedName[] = ["mark", "oracle", "pyth"];

/** A path whose three feeds all stay strictly on the safe side of K (≥ 0.15% away). */
function safePath(r: () => number, dir: Dir, strike: number, n: number): Sample[] {
  const away = dir === "DN" ? 1 : -1;
  let margin = 0.002 + r() * 0.03;
  let t = T0_MS + 10_000;
  const out: Sample[] = [];
  for (let i = 0; i < n; i++) {
    margin = Math.min(0.04, Math.max(0.002, margin + (r() - 0.5) * 0.002));
    const mark = strike * (1 + away * margin);
    t += 1500 + Math.floor(r() * 1100); // 1.5 to 2.6 s between polls
    if (r() < 0.03) t += PERSIST_MAX_GAP_MS + 1 + Math.floor(r() * 60_000); // now and then a stalled keeper
    const pyth = mark * (1 + (r() - 0.5) * 0.001);
    const pythAge = r() < 0.15 ? 10_001 + r() * 50_000 : r() * 3000; // sometimes stale
    const pythConfRatio = r() < 0.15 ? 0.006 + r() * 0.03 : r() * 0.004; // sometimes wide
    out.push({
      atMs: t,
      mark,
      oracle: mark * (1 + (r() - 0.5) * 0.001),
      pyth,
      pythConf: pyth * pythConfRatio,
      pythMs: t - pythAge,
    });
  }
  return out;
}

/** One feed moved by up to ±5%: exactly 5% a quarter of the time, either way. */
function glitch(r: () => number, s: Sample, f: FeedName): Sample {
  const size = r() < 0.25 ? 0.05 : 0.001 + r() * 0.049;
  const sign = r() < 0.75 ? -1 : 1;
  return { ...s, [f]: (s[f] as number) * (1 + sign * size) };
}

/** Run the samples through the watcher; a cached tick is now and then served again. Returns the index that touched. */
function run(r: () => number, m: StoredMarket, samples: Sample[]): { index: number; proof: TouchProof } | null {
  for (let i = 0; i < samples.length; i++) {
    const t = tickOf(samples[i]);
    const p = feed(m, t);
    if (p) return { index: i, proof: p };
    if (r() < 0.15) {
      const again = feed(m, t, 1000 + Math.floor(r() * 3000));
      if (again) throw new Error(`a repeated tick touched at ${i}`);
    }
  }
  return null;
}

const strikeFor = (r: () => number) => [68, 1700, 43_000][Math.floor(r() * 3)] * (0.9 + r() * 0.2);
const RUNS = 400;

describe("P4: touch-rule properties over random three-feed paths", () => {
  it("single-sample, single-feed glitches of up to ±5% never touch", () => {
    let glitched = 0;
    let throughK = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = rng(seed);
      const dir: Dir = r() < 0.5 ? "DN" : "UP";
      const strike = strikeFor(r);
      const path = safePath(r, dir, strike, 30 + Math.floor(r() * 30));
      // Glitched samples are never next to each other: each one is a single sample.
      for (let i = 0; i < path.length; i++) {
        if (r() < 0.35) {
          const f = FEEDS[Math.floor(r() * 3)];
          path[i] = glitch(r, path[i], f);
          const v = path[i][f] as number;
          if (dir === "DN" ? v <= strike : v >= strike) throughK++;
          glitched++;
          i++;
        }
      }
      const m = market(dir, strike);
      const hit = run(r, m, path);
      if (hit) throw new Error(`seed ${seed}: touched at sample ${hit.index} (${JSON.stringify(hit.proof)})`);
      expect(m.touch).toBeNull();
    }
    // The generator really did push feeds through K, often.
    expect(glitched).toBeGreaterThan(RUNS * 5);
    expect(throughK).toBeGreaterThan(RUNS);
  });

  it("one oracle or Pyth feed held through K for any number of samples never touches", () => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = rng(10_000 + seed);
      const dir: Dir = r() < 0.5 ? "DN" : "UP";
      const strike = strikeFor(r);
      const path = safePath(r, dir, strike, 30);
      const f: FeedName = r() < 0.5 ? "oracle" : "pyth";
      const from = Math.floor(r() * 10);
      const to = from + 1 + Math.floor(r() * 20);
      const size = 0.001 + r() * 0.05;
      for (let i = from; i < Math.min(to, path.length); i++) {
        path[i] = { ...path[i], [f]: strike * (dir === "DN" ? 1 - size : 1 + size) };
      }
      const m = market(dir, strike);
      const hit = run(r, m, path);
      if (hit) throw new Error(`seed ${seed}: ${f} alone touched at ${hit.index}`);
    }
  });

  it("a mark that stays through K always touches, on the first sample at least 2 s after it crossed", () => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = rng(20_000 + seed);
      const dir: Dir = r() < 0.5 ? "DN" : "UP";
      const strike = strikeFor(r);
      const n = 30 + Math.floor(r() * 20);
      const path = safePath(r, dir, strike, n);
      const s = 3 + Math.floor(r() * (n - 10));
      // Before the cross: isolated single-feed glitches, none on the sample just before it.
      for (let i = 0; i < s - 2; i++) {
        if (r() < 0.3) {
          path[i] = glitch(r, path[i], FEEDS[Math.floor(r() * 3)]);
          i++;
        }
      }
      // From s on the mark is at or through K (exactly at K now and then); oracle and Pyth do anything.
      for (let i = s; i < n; i++) {
        const depth = r() < 0.1 ? 0 : r() * 0.03;
        const mark = strike * (dir === "DN" ? 1 - depth : 1 + depth);
        let p: Sample = { ...path[i], mark };
        if (r() < 0.4) p = glitch(r, p, r() < 0.5 ? "oracle" : "pyth");
        if (r() < 0.3) p = { ...p, oracle: p.oracle * (1 + (r() - 0.5) * 0.1) };
        path[i] = p;
      }
      // The touch the rule promises: the first sample >= 2 s after the cross began, restarting after a stall.
      let start = s;
      let expected = -1;
      for (let j = s + 1; j < n; j++) {
        if (path[j].atMs - path[j - 1].atMs > PERSIST_MAX_GAP_MS) start = j;
        else if (path[j].atMs - path[start].atMs >= PERSIST_MS) {
          expected = j;
          break;
        }
      }
      if (expected < 0) continue; // the path ended inside the 2 s (rare): nothing is promised
      const m = market(dir, strike);
      const hit = run(r, m, path);
      if (!hit) throw new Error(`seed ${seed}: the mark held through K from ${s} and never touched`);
      expect(hit.index, `seed ${seed}`).toBe(expected);
      expect(hit.proof.rule).toBe("mark");
      expect(hit.proof.price).toBe(path[start].mark);
      expect(hit.proof.ts).toBe(Math.floor((path[start].atMs + LAG_MS) / 1000));
      expect(hit.proof.confirmPx).toBe(path[expected].mark);
      expect(hit.proof.markTs).toBe(path[start].atMs / 1000);
    }
  });
});

/**
 * The keeper's Hyperliquid side (keeper/hl-watch.ts, keeper/hl-risk.ts, the resolver's Hyperliquid branch), on
 * recorded Hyperliquid answers (tests/fixtures/hyperliquid: one `metaAndAssetCtxs` read with its Date header, and
 * 41 minutes of SOL trade candles). Only the chain is replaced: no transaction is signed or sent. Any request that
 * is not to Hyperliquid's info API fails the test, so a Hyperliquid pool can be seen never to read a Phoenix price.
 *
 * Also: Phoenix's own paths (the watcher, the guard, the verifier's pool list) never take a Hyperliquid pool.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { encodeTouchMemo } from "@/lib/engine/proof";
import { parseHlMarks, type HlMarkTick, type HlMetaAndAssetCtxs } from "@/lib/venues/hyperliquid";
import type { StoredMarket } from "@keeper/store";

const chainMock = vi.hoisted(() => ({
  sides: [] as string[],
  sigs: [] as { signature: string; err: null; memo: string | null; blockTime: number | null }[],
}));

vi.mock("@keeper/env", async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const storePath = path.join(os.tmpdir(), `airbag-hl-keeper-test-${process.pid}`, "keeper-store.json");
  const env = { phoenixUrl: "https://phoenix.test", programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", storePath, pollMs: 2000, keypair: null, demoSimEnabled: true };
  return { keeperEnv: () => env };
});

vi.mock("@pm-amm/sdk", () => ({ mapAnchorError: () => null }));

vi.mock("@keeper/chain", async () => {
  const { PublicKey: Pk } = await import("@solana/web3.js");
  const keeper = new Pk(new Uint8Array(32).fill(3));
  const c = {
    client: {
      fetchMarket: async () => ({ resolved: false, winningSide: 0 }),
      send: {
        resolveMarket: async (_pda: unknown, side: string) => {
          chainMock.sides.push(side);
          return `RESOLVE-${chainMock.sides.length}`;
        },
      },
    },
    connection: {
      getSignaturesForAddress: async () => chainMock.sigs,
      getParsedTransaction: async () => ({ transaction: { message: { accountKeys: [{ signer: true, pubkey: keeper }] } }, meta: { err: null, logMessages: [] } }),
    },
  };
  return {
    chain: () => c,
    withRpc: <T,>(fn: (x: typeof c) => Promise<T>) => fn(c),
    // No keeper key for the pull paths: preparePulls returns at once, and nothing is signed.
    keeperPubkey: () => keeper,
    cuIx: () => ({}),
    memoIx: () => ({}),
    referenceIx: () => ({}),
    sleep: async () => undefined,
  };
});

const fx = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, "fixtures", "hyperliquid", name), "utf8")) as T;
const READ = fx<{ date: string; readMs: number; body: HlMetaAndAssetCtxs }>("mark-read.json");
const SOL_CANDLES = fx<{ response: { t: number }[] }>("candles-sol-1m.json").response;
const FIRST = 1796775060;
const at = (minute: number) => FIRST + minute * 60;

/** Hyperliquid's info API, answered from the recordings; every other host is a failure. */
const requests: string[] = [];
vi.stubGlobal(
  "fetch",
  vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    requests.push(u);
    if (!u.startsWith("https://api.hyperliquid.xyz/info")) throw new Error(`unexpected request to ${u}`);
    const body = JSON.parse(String(init?.body)) as { type: string; req?: { startTime: number; endTime: number } };
    if (body.type === "candleSnapshot") {
      const rows = SOL_CANDLES.filter((c) => c.t >= body.req!.startTime && c.t <= body.req!.endTime);
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (body.type === "metaAndAssetCtxs") return new Response(JSON.stringify(READ.body), { status: 200, headers: { date: READ.date } });
    throw new Error(`unexpected info request ${body.type}`);
  }),
);
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
vi.spyOn(console, "log").mockImplementation(() => undefined);

const { applyHlSample, crossCheckHlPools, sampleHlMarkets, weighHlWindow, HL_GAP_SECS } = await import("@keeper/hl-watch");
const { resolveIfDue } = await import("@keeper/resolver");
const { sampleOpenMarkets } = await import("@keeper/watcher");
const { guardOpenPools } = await import("@keeper/pull");
const { poolsToVerify } = await import("@keeper/verifier");
const { hlLogFor, hlRiskBlock, hlRiskView, noteHlPrices } = await import("@keeper/hl-risk");

const PDA = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
const K = 59.8;

/** A 5-minute Hyperliquid SOL down pool inside the recorded hour (opened 7 s into minute 5). */
function hlPool(over: Partial<StoredMarket> = {}): StoredMarket {
  const createdAt = over.createdAt ?? at(5) + 7;
  const endTs = over.endTs ?? createdAt + 325;
  return {
    pda: PDA,
    marketId: 1,
    name: `ABG-HL:SOL:DN:${over.strike ?? K}:${endTs}`,
    venue: "hyperliquid",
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

/** The recorded SOL read, re-stamped at unix second `t` (Hyperliquid's clock and ours agree), with its mark set to `mark`. */
function tickAt(t: number, mark: number): HlMarkTick & { hlTs: number } {
  const sol = parseHlMarks(READ.body, new Date(t * 1000).toUTCString(), t * 1000).SOL!;
  return { ...sol, mark, hlTs: t };
}

/** The keeper's live loop over [from, to): one sample every `step` s at `price(t)`. */
function live(m: StoredMarket, from: number, to: number, price: (t: number) => number, step = 2) {
  const out = [];
  for (let t = from; t < to; t += step) {
    const p = applyHlSample(m, tickAt(t, price(t)), t);
    if (p) out.push(p);
  }
  return out;
}

beforeEach(() => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(5) * 1000);
  chainMock.sides.length = 0;
  chainMock.sigs = [];
  requests.length = 0;
  errors.mockClear();
});

describe("sampling Hyperliquid's mark for an ABG-HL pool", () => {
  it("records the touch with every deciding sample, on Hyperliquid's mark only", () => {
    const m = hlPool();
    const touches = live(m, m.createdAt, m.createdAt + 60, (t) => (t >= m.createdAt + 30 ? 59.79 : 59.9));
    expect(touches).toHaveLength(1);
    expect(m.touch).toMatchObject({
      source: "hyperliquid-mark",
      price: 59.79,
      ts: m.createdAt + 30,
      markTs: m.createdAt + 30,
      confirmTs: m.createdAt + 32,
      confirmMarkTs: m.createdAt + 32,
      confirmPx: 59.79,
      endpoint: "hl/info:metaAndAssetCtxs",
      rule: "mark",
      simulated: false,
    });
    expect(m.minPx).toBe(59.79);
    expect(m.maxPx).toBe(59.9);
    expect(m.hlCover).toEqual({ first: m.createdAt, last: m.createdAt + 58, gaps: [] });
    expect(encodeTouchMemo(m, m.touch!)).toContain(`|mts=${m.createdAt + 30}|cmts=${m.createdAt + 32}|ep=hl/info:metaAndAssetCtxs`);
  });

  it("notes a gap of more than 90 s and settles it from the final trade candles", async () => {
    const m = hlPool({ strike: 59.4 });
    live(m, m.createdAt, m.createdAt + 20, () => 59.9);
    const back = m.createdAt + 20 + HL_GAP_SECS + 60;
    vi.setSystemTime(back * 1000);
    await sampleHlMarkets([m], { SOL: tickAt(back, 59.9) }, back);
    expect(m.hlCover?.gaps).toHaveLength(1);
    expect(m.hlCover?.gaps[0]).toMatchObject({ from: m.createdAt + 18, to: back, state: "clear" });
    expect(requests.every((u) => u.startsWith("https://api.hyperliquid.xyz/"))).toBe(true);
  });

  it("finds a touch in a gap's trade candles (src=hyperliquid-trade)", async () => {
    const m = hlPool({ createdAt: at(15) + 7, strike: 60.2 });
    live(m, m.createdAt, m.createdAt + 20, () => 60.3);
    const back = at(19) + 5;
    vi.setSystemTime(back * 1000);
    const out = await sampleHlMarkets([m], { SOL: tickAt(back, 60.3) }, back);
    expect(out).toHaveLength(1);
    // Minute 16 (low 59.879) is the first whole minute of the gap that traded more than 0.5% through 60.2.
    expect(m.touch).toMatchObject({ source: "hyperliquid-trade", price: 59.879, ts: at(17), endpoint: "hl/info:candleSnapshot" });
  });

  it("Phoenix's watcher, guard and verifier list never take a Hyperliquid pool", async () => {
    const m = hlPool();
    expect(await sampleOpenMarkets([m], m.createdAt + 10)).toEqual([]);
    expect(requests).toEqual([]); // not even a Phoenix price read
    const pulled = await guardOpenPools([m], { SOL: { symbol: "SOL", mark: K, oracle: K, ts: Date.now() } }, m.createdAt + 10);
    expect(pulled).toEqual([]);
    expect(m.pull).toBeUndefined();
    const resolved = { ...m, resolved: { side: "no" as const, sig: null, ts: m.endTs } };
    expect(poolsToVerify([resolved].filter((p) => p.venue !== "hyperliquid"), m.endTs + 10)).toEqual([]);
  });
});

describe("resolving an ABG-HL pool on the keeper's mark samples", () => {
  it("resolves NO when the samples covered the window, none reached K, and the trades agree, reading no Phoenix price", async () => {
    // K 59.40: every recorded trade low stays more than 0.5% above it.
    const m = hlPool({ strike: 59.4 });
    live(m, m.createdAt, m.endTs, () => 59.9);
    const out = await resolveIfDue(m, m.endTs + 130);
    expect(out).toBe("resolved");
    expect(chainMock.sides).toEqual(["no"]);
    expect(m.coverage).toMatchObject({ from: m.createdAt, to: m.endTs, low: 59.9, high: 59.9 });
    expect(requests.filter((u) => !u.startsWith("https://api.hyperliquid.xyz/"))).toEqual([]);
    expect(requests.length).toBeGreaterThan(0); // the trades were read before the NO
  });

  it("never resolves NO on the samples alone: trades within the band of K hold the pool (security review H1)", async () => {
    // Every sample at 59.95, above K 59.80, but the recorded trades came within 0.5% of K.
    const m = hlPool();
    live(m, m.createdAt, m.endTs, () => 59.95);
    expect(m.hlCover?.gaps).toEqual([]);
    expect(await resolveIfDue(m, m.endTs + 130)).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(m.resolveHold?.reason).toMatch(/samples never reached K, but the trade candles do not confirm a NO \(.+\); needs review$/);
  });

  it("an 80 s hole in the samples is a gap now, and the NO waits on it (security review H1)", async () => {
    // A cascade: the venue answers nothing for 80 s. Under the old 90 s rule this hole was not a gap at all.
    const m = hlPool();
    live(m, m.createdAt, m.createdAt + 40, () => 59.95);
    live(m, m.createdAt + 120, m.endTs, () => 59.95);
    expect(m.hlCover?.gaps).toHaveLength(1);
    expect(m.hlCover?.gaps[0]).toMatchObject({ from: m.createdAt + 38, to: m.createdAt + 120, state: "open", after: 59.95 });
    expect(await resolveIfDue(m, m.endTs + 130)).toBe("retry");
    expect(chainMock.sides).toEqual([]);
  });

  it("covers the window's start: a pool first sampled 60 s after it opened has that minute judged as a gap", async () => {
    const m = hlPool({ strike: 59.4 });
    const first = m.createdAt + 60;
    vi.setSystemTime(first * 1000);
    await sampleHlMarkets([m], { SOL: tickAt(first, 59.9) }, first);
    expect(m.hlCover?.gaps).toHaveLength(1);
    expect(m.hlCover?.gaps[0]).toMatchObject({ from: m.createdAt, to: first, state: "clear", after: 59.9 });
    expect(HL_GAP_SECS).toBe(10);
  });

  it("a slow candle read never holds the pass: past the budget the gap stays open for the resolver (security review M1)", async () => {
    const m = hlPool({ strike: 59.4 });
    live(m, m.createdAt, m.createdAt + 20, () => 59.9);
    const back = m.createdAt + 60;
    vi.setSystemTime(back * 1000);
    vi.useRealTimers();
    const started = Date.now();
    const never = () => new Promise<never>(() => undefined);
    await sampleHlMarkets([m], { SOL: { ...tickAt(back, 59.9), readMs: Date.now() } }, back, never, undefined, (t): t is HlMarkTick & { hlTs: number } => t != null, 50);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(m.hlCover?.gaps[0]).toMatchObject({ state: "open", reason: "the trade candles could not be read" });
  });

  it("resolves YES on the keeper's receipt", async () => {
    const m = hlPool();
    live(m, m.createdAt, m.endTs, (t) => (t >= m.createdAt + 100 ? 59.7 : 59.9));
    expect(m.touch?.source).toBe("hyperliquid-mark");
    expect(await resolveIfDue(m, m.endTs + 5)).toBe("resolved");
    expect(chainMock.sides).toEqual(["yes"]);
  });

  it("holds the pool (never NO) when a stretch without samples cannot be settled from trades", async () => {
    const m = hlPool({ strike: 59.85 }); // the recorded trades come within 0.5% of 59.85 every minute
    live(m, m.createdAt, m.createdAt + 60, () => 59.95);
    live(m, m.createdAt + 200, m.endTs, () => 59.95);
    expect(m.hlCover?.gaps).toHaveLength(1);
    expect(await resolveIfDue(m, m.endTs + 130)).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(m.resolveHold?.reason).toMatch(/stretch\(es\) without a keeper mark sample that trades cannot settle/);
  });

  it("holds a pool the keeper never sampled", async () => {
    const m = hlPool();
    const v = await weighHlWindow(m, m.endTs + 130);
    expect(v).toEqual({ side: null, reason: "the keeper took no Hyperliquid mark sample in this pool's window; needs review" });
  });
});

describe("the cross-check, kept with the pool for /proof", () => {
  it("agrees with a NO the trades bear out, and flags a YES they contradict", async () => {
    const no = hlPool({ strike: 59.4, resolved: { side: "no", sig: "S1", ts: at(11) } });
    const yes = hlPool({
      strike: 59.4,
      pda: new PublicKey(new Uint8Array(32).fill(8)).toBase58(),
      resolved: { side: "yes", sig: "S2", ts: at(11) },
      touch: { source: "hyperliquid-mark", price: 59.39, ts: at(7) + 20, mark: 59.39, oracle: 59.4, min: 59.39, max: 59.9, simulated: false, markTs: at(7) + 20, confirmMarkTs: at(7) + 22 },
    });
    const run = await crossCheckHlPools([no, yes], at(12));
    expect(run).toMatchObject({ checked: 2, disagreements: 1, unknown: 0 });
    expect(no.crossCheck?.verdict).toBe("agrees");
    expect(yes.crossCheck).toMatchObject({ verdict: "disagrees", checkedAt: at(12) });
    expect(yes.crossCheck?.reason).toMatch(/stayed more than 0\.5% from 59\.4/);
  });
});

describe("Hyperliquid's own risk state (per venue and symbol)", () => {
  it("holds live cover until the volatility is measured, and pauses it on a 5-minute move", () => {
    hlLogFor("SOL").length = 0;
    expect(hlRiskBlock("SOL", Date.now())).toMatch(/opens once the keeper has measured its volatility/);
    const t0 = Date.now() - 200_000;
    const base: HlMarkTick = { symbol: "SOL", mark: 60, oracle: 60, hlTs: Math.floor(t0 / 1000), readMs: t0, endpoint: "hl/info:metaAndAssetCtxs" };
    noteHlPrices({ SOL: base }, t0);
    noteHlPrices({ SOL: { ...base, mark: 57, oracle: 57, readMs: t0 + 60_000 } }, t0 + 60_000);
    expect(hlRiskBlock("SOL", t0 + 61_000)).toMatch(/^Cover on SOL \(Hyperliquid\) is paused: its price moved 5\.\d% within 5 minutes/);
  });

  it("/state's hlRisk: Hyperliquid's mark and oracle from the read in hand, its age, σ, and the keeper's refusal word for word", () => {
    const ticks = parseHlMarks(READ.body, READ.date, READ.readMs);
    const now = READ.readMs + 3_400;
    const view = hlRiskView(ticks, now);
    for (const sym of ["SOL", "BTC", "ETH"] as const) {
      expect(view[sym]).toMatchObject({ mark: ticks[sym]!.mark, oracle: ticks[sym]!.oracle, hlTs: ticks[sym]!.hlTs, feedAgeSecs: 3, block: hlRiskBlock(sym, now) });
      expect(view[sym]!.sigmaEff).toBeGreaterThan(0);
    }
    // Before the first read: no price and no age, so the page sells nothing on it.
    expect(hlRiskView({}, now).BTC).toMatchObject({ mark: null, oracle: null, hlTs: null, feedAgeSecs: null });
  });
});

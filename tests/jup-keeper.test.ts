/**
 * The keeper's Jupiter side (keeper/jup-watch.ts, the shared touch rule in keeper/hl-watch.ts with `JUP_WATCH`, the
 * resolver's Jupiter branch, src/lib/venues/jupiter-check.ts), VENUES.JUPITER_ENABLED. The oracle read is the recorded
 * getMultipleAccounts answer in tests/fixtures/jupiter/positions.json. Pyth's history is NOT recorded: it answers only
 * with a key, which this repo never holds, so the Pyth candles here are a synthetic answer in Pyth's documented UDF
 * format (`s`, `t`, `o`, `h`, `l`, `c`). Every request to the network fails the test: with no key, nothing is asked.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { decodeTouchMemo, encodeTouchMemo } from "@/lib/engine/proof";
import { decodeJupOracle } from "@/lib/venues/jupiter";
import { jupCrossCheck, jupRecordCheck } from "@/lib/venues/jupiter-check";
import { parsePythHistory, PYTH_CANDLE_ENDPOINT, PythHistoryUnavailable, fetchPythCandles } from "@/lib/venues/pyth-candles";
import type { VenueCandle } from "@/lib/venues/types";
import type { StoredMarket } from "@keeper/store";

const chainMock = vi.hoisted(() => ({ sides: [] as string[] }));

vi.mock("@keeper/env", async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const storePath = path.join(os.tmpdir(), `airbag-jup-keeper-test-${process.pid}`, "keeper-store.json");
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
      getSignaturesForAddress: async () => [],
      getParsedTransaction: async () => ({ transaction: { message: { accountKeys: [{ signer: true, pubkey: keeper }] } }, meta: { err: null, logMessages: [] } }),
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

type Rpc = { date: string; readMs: number; body: { result: { context: { slot: number }; value: ({ data: [string, string] } | null)[] } } };
const REC = JSON.parse(readFileSync(join(__dirname, "fixtures", "jupiter", "positions.json"), "utf8")) as {
  custodies: { keys: Record<string, string>; read: Rpc };
  oracles: { keys: string[]; read: Rpc };
};
const ACCOUNTS = new Map<string, string | null>();
Object.values(REC.custodies.keys).forEach((k, i) => ACCOUNTS.set(k, REC.custodies.read.body.result.value[i]?.data[0] ?? null));
REC.oracles.keys.forEach((k, i) => ACCOUNTS.set(k, REC.oracles.read.body.result.value[i]?.data[0] ?? null));
const ORACLE_SLOT = REC.oracles.read.body.result.context.slot;
const gets: string[][] = [];
/** getMultipleAccounts, answered from the recording. */
const getFx = async (keys: string[]) => {
  gets.push(keys);
  return { slot: ORACLE_SLOT, data: keys.map((k) => (ACCOUNTS.get(k) ? Uint8Array.from(Buffer.from(ACCOUNTS.get(k)!, "base64")) : null)) };
};

const requests: string[] = [];
vi.stubGlobal(
  "fetch",
  vi.fn(async (url: RequestInfo | URL) => {
    requests.push(String(url));
    throw new Error(`unexpected request to ${String(url)}`);
  }),
);
vi.stubEnv("PYTH_HERMES_API_KEY", "");
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
vi.spyOn(console, "error").mockImplementation(() => undefined);
vi.spyOn(console, "log").mockImplementation(() => undefined);

const { applyHlSample, sampleHlMarkets, weighHlWindow, HL_GAP_SECS } = await import("@keeper/hl-watch");
const { crossCheckJupPools, JUP_RISK, JUP_WATCH, jupOracleUsable, readJupTicks } = await import("@keeper/jup-watch");
const { resolveIfDue } = await import("@keeper/resolver");
const { sampleOpenMarkets } = await import("@keeper/watcher");
const { poolsToVerify } = await import("@keeper/verifier");

const PDA = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
const ACC = REC.oracles.keys[0]!;
const T0 = 1796783100;
const K = 130;

function jpPool(over: Partial<StoredMarket> = {}): StoredMarket {
  const createdAt = over.createdAt ?? T0 + 7;
  const endTs = over.endTs ?? createdAt + 325;
  return {
    pda: PDA,
    marketId: 1,
    name: `ABG-JP:SOL:DN:${over.strike ?? K}:${endTs}`,
    venue: "jupiter",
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

/** One read of Jupiter's SOL oracle at unix second `t`: published that second, answered at slot `slotAt(t)`. */
const slotAt = (t: number) => ORACLE_SLOT + Math.floor((t - T0) * 2.5);
function tickAt(t: number, price: number, publish = t) {
  return { symbol: "SOL" as const, mark: price, oracle: price, hlTs: publish, readMs: t * 1000, endpoint: `solana:${ACC}`, slot: slotAt(t), account: ACC };
}
function live(m: StoredMarket, from: number, to: number, price: (t: number) => number, step = 2) {
  const out = [];
  for (let t = from; t < to; t += step) {
    const p = applyHlSample(m, tickAt(t, price(t)), t, JUP_WATCH);
    if (p) out.push(p);
  }
  return out;
}

/** Pyth's answer in its UDF format: one row a minute from `from`, every low at `low(t)` (SYNTHETIC: see the header). */
function udf(from: number, minutes: number, low: (t: number) => number) {
  const t = Array.from({ length: minutes }, (_, i) => from + i * 60);
  return { s: "ok", t, o: t.map(() => 135), h: t.map(() => 136), l: t.map(low), c: t.map(() => 135) };
}
const pythFrom = (body: unknown) => async (_s: string, a: number, b: number): Promise<VenueCandle[]> => parsePythHistory(body, a, b);

beforeEach(() => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime((T0 + 10) * 1000);
  chainMock.sides.length = 0;
  requests.length = 0;
  gets.length = 0;
});

describe("reading Jupiter's oracle (recorded accounts)", () => {
  it("one tick per market from the dovesAg account its custody names: price, publish time, account, slot", async () => {
    const readMs = REC.oracles.read.readMs;
    const ticks = await readJupTicks(getFx, () => readMs);
    REC.oracles.keys.forEach((acc, i) => {
      const d = decodeJupOracle(Uint8Array.from(Buffer.from(REC.oracles.read.body.result.value[i]!.data[0], "base64")))!;
      const t = Object.values(ticks).find((x) => x!.account === acc)!;
      expect(t).toMatchObject({ mark: d.price, oracle: d.price, hlTs: d.publishTs, endpoint: `solana:${acc}`, slot: ORACLE_SLOT, readMs });
    });
    expect(Object.keys(ticks).sort()).toEqual(["BTC", "ETH", "SOL"]);
    // The custodies are kept a minute: the next read is one request, on the three oracle accounts only.
    gets.length = 0;
    await readJupTicks(getFx, () => readMs + 2000);
    expect(gets).toHaveLength(1);
    expect([...gets[0]!].sort()).toEqual([...REC.oracles.keys].sort());
    expect(requests).toEqual([]);
  });

  it("a read whose oracle is more than 30 s old, or published ahead of our clock, is not a sample of now", () => {
    expect(jupOracleUsable(tickAt(T0, 130))).toBe(true);
    expect(jupOracleUsable({ ...tickAt(T0, 130), hlTs: T0 - 31 })).toBe(false);
    expect(jupOracleUsable({ ...tickAt(T0, 130), hlTs: T0 + 6 })).toBe(false);
    expect(jupOracleUsable({ ...tickAt(T0, 0) })).toBe(false);
  });
});

describe("sampling Jupiter's oracle for an ABG-JP pool", () => {
  it("records the touch with both reads: price, on-chain publish time, oracle account and slot", () => {
    const m = jpPool();
    const touches = live(m, m.createdAt, m.createdAt + 60, (t) => (t >= m.createdAt + 30 ? 129.9 : 131));
    expect(touches).toHaveLength(1);
    expect(m.touch).toMatchObject({
      source: "jupiter-oracle",
      price: 129.9,
      ts: m.createdAt + 30,
      markTs: m.createdAt + 30,
      confirmTs: m.createdAt + 32,
      confirmMarkTs: m.createdAt + 32,
      confirmPx: 129.9,
      endpoint: `solana:${ACC}`,
      slot: slotAt(m.createdAt + 30),
      confirmSlot: slotAt(m.createdAt + 32),
      simulated: false,
    });
    const memo = encodeTouchMemo(m, m.touch!);
    expect(memo).toContain(`ep=solana:${ACC}`);
    expect(memo).toContain(`slot=${slotAt(m.createdAt + 30)}`);
    expect(memo).toContain(`cslot=${slotAt(m.createdAt + 32)}`);
    const back = decodeTouchMemo(memo)!;
    expect(back.proof).toMatchObject({ source: "jupiter-oracle", slot: slotAt(m.createdAt + 30), confirmSlot: slotAt(m.createdAt + 32), endpoint: `solana:${ACC}` });
  });

  it("two reads of the same on-chain publish are one sample: no touch until the oracle is written again", () => {
    const m = jpPool();
    const p = m.createdAt + 30;
    expect(applyHlSample(m, tickAt(p, 129.9), p, JUP_WATCH)).toBeNull();
    expect(applyHlSample(m, tickAt(p + 2, 129.9, p), p + 2, JUP_WATCH)).toBeNull();
    expect(applyHlSample(m, tickAt(p + 4, 129.9, p), p + 4, JUP_WATCH)).toBeNull();
    expect(applyHlSample(m, tickAt(p + 6, 129.9), p + 6, JUP_WATCH)).not.toBeNull();
  });

  it("a gap with no Pyth key stays open, and the pool is held for review at expiry (never NO); nothing is requested", async () => {
    const m = jpPool({ strike: 125 });
    live(m, m.createdAt, m.createdAt + 20, () => 131);
    const back = m.createdAt + 20 + HL_GAP_SECS + 60;
    vi.setSystemTime(back * 1000);
    await sampleHlMarkets([m], { SOL: tickAt(back, 131) }, back, JUP_WATCH.read, JUP_WATCH, jupOracleUsable);
    expect(m.hlCover?.gaps).toHaveLength(1);
    expect(m.hlCover?.gaps[0]).toMatchObject({ state: "open" });
    live(m, back + 2, m.endTs, () => 131);
    vi.setSystemTime((m.endTs + 130) * 1000);
    expect(await resolveIfDue(m, m.endTs + 130)).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(m.resolveHold?.reason).toMatch(/stretch\(es\) without a keeper oracle sample that Pyth candles cannot settle/);
    expect(requests).toEqual([]);
    await expect(fetchPythCandles("SOL", 1, 2)).rejects.toBeInstanceOf(PythHistoryUnavailable);
  });

  it("with Pyth readable, a gap's candles can settle it, and a touch in them is src=jupiter-pyth", async () => {
    const m = jpPool({ createdAt: T0 + 7, strike: 130 });
    live(m, m.createdAt, m.createdAt + 20, () => 131);
    const back = T0 + 4 * 60 + 5;
    vi.setSystemTime(back * 1000);
    // Minutes 2 and 3 went more than 0.5% through 130 (two in a row confirm it); the rest stay well above it.
    const body = udf(T0 - 60, 8, (t) => (t === T0 + 120 || t === T0 + 180 ? 129.2 : 134));
    const out = await sampleHlMarkets([m], { SOL: tickAt(back, 131) }, back, pythFrom(body), JUP_WATCH, jupOracleUsable);
    expect(out).toHaveLength(1);
    expect(m.touch).toMatchObject({ source: "jupiter-pyth", price: 129.2, endpoint: PYTH_CANDLE_ENDPOINT });
  });

  it("one Pyth minute through K, with the next oracle read above it, is not a touch (security review M2)", async () => {
    const m = jpPool({ createdAt: T0 + 7, strike: 130 });
    live(m, m.createdAt, m.createdAt + 20, () => 131);
    const back = T0 + 4 * 60 + 5;
    vi.setSystemTime(back * 1000);
    const body = udf(T0 - 60, 8, (t) => (t === T0 + 120 ? 129.2 : 134));
    expect(await sampleHlMarkets([m], { SOL: tickAt(back, 131) }, back, pythFrom(body), JUP_WATCH, jupOracleUsable)).toEqual([]);
    expect(m.touch).toBeNull();
    expect(m.hlCover?.gaps[0]).toMatchObject({ state: "open", after: 131 });
    expect(m.hlCover?.gaps[0].reason).toMatch(/one minute is not a touch/);
  });

  it("Phoenix's watcher and verifier list never take a Jupiter pool", async () => {
    const m = jpPool();
    expect(await sampleOpenMarkets([m], m.createdAt + 10)).toEqual([]);
    expect(requests).toEqual([]);
    const resolved = { ...m, resolved: { side: "no" as const, sig: null, ts: m.endTs } };
    expect(poolsToVerify([resolved].filter((p) => (p.venue ?? "phoenix") === "phoenix"), m.endTs + 10)).toEqual([]);
  });
});

describe("resolving an ABG-JP pool on the keeper's oracle reads", () => {
  it("without a Pyth key, a pool whose reads covered the window and never reached K is held, never NO (security review H1)", async () => {
    const m = jpPool();
    live(m, m.createdAt, m.endTs, () => 131);
    expect(await resolveIfDue(m, m.endTs + 130)).toBe("retry");
    expect(chainMock.sides).toEqual([]);
    expect(m.resolveHold?.reason).toMatch(/oracle samples never reached K, but the Pyth candles do not confirm a NO/);
  });

  it("with Pyth's candles over the window all more than 0.5% from K, the same reads settle NO", async () => {
    const m = jpPool();
    live(m, m.createdAt, m.endTs, () => 131);
    const body = udf(T0 - 180, 12, () => 134);
    const v = await weighHlWindow(m, m.endTs + 130, pythFrom(body), JUP_WATCH);
    expect(v.side).toBe("no");
    if (v.side === "no") expect(v.via).toMatch(/Pyth candles over the window all more than 0\.5% from it$/);
  });

  it("resolves YES on the keeper's receipt", async () => {
    const m = jpPool();
    live(m, m.createdAt, m.endTs, (t) => (t >= m.createdAt + 100 ? 129 : 131));
    expect(await resolveIfDue(m, m.endTs + 5)).toBe("resolved");
    expect(chainMock.sides).toEqual(["yes"]);
  });

  it("holds a pool the keeper never read", async () => {
    const m = jpPool();
    expect(await weighHlWindow(m, m.endTs + 130, JUP_WATCH.read, JUP_WATCH)).toEqual({
      side: null,
      reason: "the keeper took no Jupiter oracle sample in this pool's window; needs review",
    });
  });
});

describe("the cross-check: the keeper's own reads, then Pyth", () => {
  const yesTouch = (over: object = {}) => ({
    source: "jupiter-oracle" as const,
    price: 129.9,
    ts: T0 + 37,
    mark: 129.9,
    oracle: 129.9,
    min: 129.9,
    max: 131,
    simulated: false,
    markTs: T0 + 37,
    confirmTs: T0 + 39,
    confirmMarkTs: T0 + 39,
    confirmPx: 129.9,
    endpoint: `solana:${ACC}`,
    slot: slotAt(T0 + 37),
    confirmSlot: slotAt(T0 + 39),
    ...over,
  });
  const base = { dir: "DN" as const, strike: K, createdAt: T0 + 7, endTs: T0 + 332 };

  it("a YES receipt that follows its rule agrees on its own; one that breaks it disagrees whatever Pyth says", () => {
    expect(jupRecordCheck({ ...base, side: "yes", touch: yesTouch(), minPx: 129.9, maxPx: 131 })?.verdict).toBe("agrees");
    const bad = jupCrossCheck({ ...base, side: "yes", touch: yesTouch({ confirmSlot: slotAt(T0 + 30), confirmMarkTs: T0 + 37 }), minPx: 129.9, maxPx: 131 }, null, "no key", T0 + 400);
    expect(bad.verdict).toBe("disagrees");
    expect(bad.reason).toMatch(/two different on-chain publish times; its confirming slot is before the first/);
  });

  it("NO: the keeper's own low is checked, then Pyth's candles", () => {
    const no = { ...base, side: "no" as const, touch: null, minPx: 130.5, maxPx: 131 };
    const rows = parsePythHistory(udf(T0 - 60, 8, () => 134), T0 - 60, T0 + 400);
    const c = jupCrossCheck(no, rows, null, T0 + 400);
    expect(c.verdict).toBe("agrees");
    expect(c.reason).toMatch(/^the keeper's oracle samples stayed above 130 \(low 130\.5\); /);
    expect(jupCrossCheck({ ...no, minPx: 129.5 }, rows, null, T0 + 400).verdict).toBe("disagrees");
  });

  it("crossCheckJupPools keeps the verdict with the pool; without Pyth it is 'unknown', saying why", async () => {
    const no = jpPool({ resolved: { side: "no", sig: "S1", ts: T0 + 340 }, minPx: 130.5, maxPx: 131 });
    const run = await crossCheckJupPools([no], T0 + 500);
    expect(run).toMatchObject({ checked: 1, unknown: 1, disagreements: 0 });
    expect(no.crossCheck?.reason).toMatch(/Pyth could not be read \(this keeper has no Pyth key/);
    const again = await crossCheckJupPools([no], T0 + 520, pythFrom(udf(T0 - 60, 8, () => 134)));
    expect(again.checked).toBe(1);
    expect(no.crossCheck?.verdict).toBe("agrees");
  });

  it("parsePythHistory: UDF rows in the window, 'no_data' as none, an error as an error", () => {
    const rows = parsePythHistory(udf(T0, 3, () => 129), T0 + 60, T0 + 600);
    expect(rows.map((r) => r.time)).toEqual([(T0 + 60) * 1000, (T0 + 120) * 1000]);
    expect(rows[0]).toMatchObject({ low: 129, high: 136, basis: "pyth" });
    expect(parsePythHistory({ s: "no_data" }, T0, T0 + 60)).toEqual([]);
    expect(() => parsePythHistory({ s: "error", errmsg: "bad symbol" }, T0, T0 + 60)).toThrow(/bad symbol/);
  });
});

describe("loading", () => {
  it("jup-watch reads no value from hl-watch while it loads (the two import each other through adopt and resolver)", () => {
    // A spread of HL_WATCH here once left `import("keeper/hl-watch")` failing with "Cannot access 'HL_WATCH' before
    // initialization", and the real keeper never started (tests/kill.test.ts, tests/limits.test.ts).
    const src = readFileSync(join(__dirname, "..", "keeper", "jup-watch.ts"), "utf8");
    expect(src).not.toMatch(/HL_WATCH/);
    expect(Object.keys(JUP_WATCH).sort()).toEqual(["candleEndpoint", "candleName", "check", "crisisNow", "name", "price", "read", "settles", "source", "venue", "volCrisis"]);
  });
});

describe("Jupiter's own risk state", () => {
  it("holds live cover until the volatility is measured, and pauses it on a 5-minute move, in Jupiter's name", () => {
    JUP_RISK.logFor("SOL").length = 0;
    expect(JUP_RISK.riskBlock("SOL", Date.now())).toMatch(/opens once the keeper has measured its volatility/);
    const t0 = Date.now() - 200_000;
    JUP_RISK.note({ SOL: { ...tickAt(Math.floor(t0 / 1000), 130), readMs: t0 } }, t0);
    JUP_RISK.note({ SOL: { ...tickAt(Math.floor(t0 / 1000) + 60, 123), readMs: t0 + 60_000 } }, t0 + 60_000);
    expect(JUP_RISK.riskBlock("SOL", t0 + 61_000)).toMatch(/^Cover on SOL \(Jupiter\) is paused: its price moved 5\.\d% within 5 minutes/);
  });

  it("/state's jupRisk: the oracle from the read in hand, its age and the keeper's refusal word for word", () => {
    const now = (T0 + 3) * 1000 + 400;
    const view = JUP_RISK.riskView({ SOL: tickAt(T0, 131) }, now);
    expect(view.SOL).toMatchObject({ mark: 131, oracle: 131, hlTs: T0, feedAgeSecs: 3, block: JUP_RISK.riskBlock("SOL", now) });
    expect(JUP_RISK.riskView({}, now).BTC).toMatchObject({ mark: null, oracle: null, hlTs: null, feedAgeSecs: null });
  });
});

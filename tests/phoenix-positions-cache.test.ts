/**
 * The server's cache of Phoenix reads (src/lib/server/phoenix-positions.ts): fresh for 5 s, served stale
 * for 2 minutes when Phoenix fails, and gone from memory after 2 minutes whether or not the address is
 * read again. The extension's privacy policy states the last part (src/lib/extension-privacy.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upstream = vi.hoisted(() => ({ reads: 0, fail: false }));

vi.mock("../src/lib/adapters/phoenix", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/adapters/phoenix")>();
  return {
    ...real,
    fetchMarketsMeta: async () => [],
    fetchTraderState: async () => {
      upstream.reads++;
      if (upstream.fail) throw new real.PhoenixHttpError(503);
      return {};
    },
    parseTraderState: (authority: string) => [{ authority }],
  };
});
vi.mock("../src/lib/adapters/price", () => ({ getTicksTogether: async () => ({}) }));

type Mod = typeof import("../src/lib/server/phoenix-positions");
let mod: Mod;

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  upstream.reads = 0;
  upstream.fail = false;
  mod = await import("../src/lib/server/phoenix-positions");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the Phoenix read cache", () => {
  it("answers a repeat within 5 s from memory", async () => {
    expect((await mod.readTraderPositions(A)).ok).toBe(true);
    const again = await mod.readTraderPositions(A);
    expect(again).toMatchObject({ ok: true, cached: true });
    expect(upstream.reads).toBe(1);
    vi.advanceTimersByTime(5_000);
    await mod.readTraderPositions(A);
    expect(upstream.reads).toBe(2);
  });

  it("serves the last read, marked stale, when Phoenix fails within 2 minutes", async () => {
    await mod.readTraderPositions(A);
    upstream.fail = true;
    vi.advanceTimersByTime(119_000);
    expect(await mod.readTraderPositions(A)).toMatchObject({ ok: true, cached: true, stale: true });
  });

  it("drops a read after 2 minutes even if the address is never read again", async () => {
    await mod.readTraderPositions(A);
    expect(mod.cachedReadCount()).toBe(1);
    vi.advanceTimersByTime(119_999);
    expect(mod.cachedReadCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(mod.cachedReadCount()).toBe(0);
  });

  it("has nothing to fall back on past 2 minutes", async () => {
    await mod.readTraderPositions(A);
    upstream.fail = true;
    vi.advanceTimersByTime(120_000);
    expect(await mod.readTraderPositions(A)).toEqual({ ok: false, busy: false });
  });

  it("a read of one address sweeps out the expired reads of others", async () => {
    await mod.readTraderPositions(A);
    vi.advanceTimersByTime(60_000);
    await mod.readTraderPositions(B);
    // Skip the timers, as a frozen serverless instance would, and move the clock only.
    vi.setSystemTime(Date.now() + 61_000);
    expect(mod.cachedReadCount()).toBe(2);
    await mod.readTraderPositions(B);
    expect(mod.cachedReadCount()).toBe(1);
  });

  it("a newer read of the same address is not dropped by the older read's timer", async () => {
    await mod.readTraderPositions(A);
    vi.advanceTimersByTime(60_000);
    await mod.readTraderPositions(A);
    expect(upstream.reads).toBe(2);
    vi.advanceTimersByTime(60_000);
    expect(mod.cachedReadCount()).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(mod.cachedReadCount()).toBe(0);
  });

  it("holds at most 200 addresses", async () => {
    for (let i = 0; i < 205; i++) await mod.readTraderPositions(`addr${i}`);
    expect(mod.cachedReadCount()).toBe(200);
  });
});

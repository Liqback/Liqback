/**
 * The bounded Phoenix candle read (fetchCandleWindow) and the coverage rule the resolver applies to it
 * (judgeWindow). The time unit and the edge behaviour come from one recorded probe of the live API:
 * tests/fixtures/phoenix-candles-window.json.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/phoenix-candles-window.json";
import { fetchCandleWindow, PhoenixHttpError } from "@/lib/adapters/phoenix";
import { judgeWindow, windowMinutes } from "@keeper/coverage";
import { flatPath, phoenixSim, simFetch, wick } from "./support/phoenix-sim";

afterEach(() => vi.unstubAllGlobals());

const BASE = 1_800_000_000;
const URL_BASE = "https://phoenix.test";

describe("the recorded probe of Phoenix /v1/candles (one request, 2026-12-05)", () => {
  const rows = fixture.body as { time: number; markLow: number; markHigh: number; markOpen: number; markClose: number }[];

  it("takes startTime/endTime in milliseconds and answers 200", () => {
    expect(fixture.status).toBe(200);
    expect(fixture.request.unitSent).toBe("ms");
    expect(String(fixture.request.startTime)).toHaveLength(13);
  });

  it("returns every candle overlapping the range, oldest first: the minute containing startTime and the one containing endTime", () => {
    // Both edges were sent 30 s into a minute; a 12-minute span came back as 13 candles.
    expect(rows).toHaveLength(13);
    expect(rows[0].time).toBe(fixture.request.startTime - 30_000);
    expect(rows[12].time).toBe(fixture.request.endTime - 30_000);
    for (let i = 1; i < rows.length; i++) expect(rows[i].time - rows[i - 1].time).toBe(60_000);
    for (const r of rows) expect(r.markLow).toBeLessThanOrEqual(r.markHigh);
  });
});

describe("fetchCandleWindow", () => {
  it("asks for the minute containing the start through the end, in milliseconds", async () => {
    const sim = phoenixSim(flatPath(BASE - 600, 7200), BASE + 3600);
    vi.stubGlobal("fetch", simFetch(() => sim));
    const got = await fetchCandleWindow(URL_BASE, "SOL", BASE + 37, BASE + 637);
    expect(sim.calls).toHaveLength(1);
    const q = new URL(`${URL_BASE}${sim.calls[0]}`).searchParams;
    expect(q.get("timeframe")).toBe("1m");
    expect(Number(q.get("startTime"))).toBe(BASE * 1000);
    expect(Number(q.get("endTime"))).toBe((BASE + 637) * 1000);
    expect(Number(q.get("limit"))).toBeLessThanOrEqual(1500);
    expect(got.map((c) => c.time / 1000 - BASE)).toEqual([0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600]);
  });

  it("pages past the API's cap: 3,001 minutes with 500 rows a request, none twice", async () => {
    const sim = phoenixSim(flatPath(BASE - 600, 200_000), BASE + 190_000);
    sim.cap = 500;
    vi.stubGlobal("fetch", simFetch(() => sim));
    const got = await fetchCandleWindow(URL_BASE, "SOL", BASE, BASE + 3000 * 60);
    expect(got).toHaveLength(3001);
    expect(new Set(got.map((c) => c.time)).size).toBe(3001);
    expect(sim.calls.length).toBeGreaterThanOrEqual(7);
    expect(sim.calls.length).toBeLessThanOrEqual(9);
  });

  it("pages long windows even when the API would return them in one go", async () => {
    const sim = phoenixSim(flatPath(BASE - 600, 200_000), BASE + 190_000);
    vi.stubGlobal("fetch", simFetch(() => sim));
    const got = await fetchCandleWindow(URL_BASE, "SOL", BASE, BASE + 3000 * 60);
    expect(got).toHaveLength(3001);
    for (const call of sim.calls) expect(Number(new URL(`${URL_BASE}${call}`).searchParams.get("limit"))).toBeLessThanOrEqual(1500);
  });

  it("stops at a gap at the end of the window instead of asking forever", async () => {
    const sim = phoenixSim(flatPath(BASE - 600, 7200), BASE + 3600);
    for (let s = BASE + 600; s <= BASE + 900; s += 60) sim.missing.add(s);
    vi.stubGlobal("fetch", simFetch(() => sim));
    const got = await fetchCandleWindow(URL_BASE, "SOL", BASE, BASE + 900);
    expect(got).toHaveLength(10);
    expect(sim.calls.length).toBeLessThanOrEqual(3);
  });

  it("passes on Phoenix's Retry-After and refuses a body that is not a list", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 429, headers: { "retry-after": "7" } }));
    const err = await fetchCandleWindow(URL_BASE, "SOL", BASE, BASE + 600).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoenixHttpError);
    expect((err as PhoenixHttpError).retryAfterSecs).toBe(7);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "no" }), { status: 200 }));
    await expect(fetchCandleWindow(URL_BASE, "SOL", BASE, BASE + 600)).rejects.toThrow(/candles/i);
  });
});

describe("judgeWindow: what the candles prove about [createdAt, endTs)", () => {
  const pool = (over: Partial<{ dir: "DN" | "UP"; strike: number; createdAt: number; endTs: number; minPx: number | null; maxPx: number | null }> = {}) => ({
    dir: "DN" as const,
    strike: 95,
    createdAt: BASE + 7,
    endTs: BASE + 332,
    minPx: null,
    maxPx: null,
    ...over,
  });
  /** The candles Phoenix would serve at `now` (the minute in progress as it stands), minus `skip`. */
  const candles = (path: ReturnType<typeof flatPath>, now: number, skip: number[] = []) => {
    const out = [];
    for (let s = BASE - 60; s <= BASE + 420; s += 60) {
      if (skip.includes(s)) continue;
      const from = Math.max(s, path.t0);
      const to = Math.min(s + 60, now);
      if (to <= from) continue;
      const seg = Array.from(path.px.slice(from - path.t0, to - path.t0));
      out.push({ time: s * 1000, markLow: Math.min(...seg), markHigh: Math.max(...seg), markOpen: seg[0], markClose: seg[seg.length - 1] });
    }
    return out;
  };

  it("needs every minute that overlaps the window: a partial first and last minute included", () => {
    expect(windowMinutes(BASE + 7, BASE + 332).map((s) => s - BASE)).toEqual([0, 60, 120, 180, 240, 300]);
    // endTs on a minute boundary: the minute that starts at endTs is outside the window
    expect(windowMinutes(BASE, BASE + 300).map((s) => s - BASE)).toEqual([0, 60, 120, 180, 240]);
  });

  it("complete and clean is a NO it can stand behind, with the range it saw", () => {
    const v = judgeWindow(pool(), candles(flatPath(BASE - 120, 900), BASE + 460), BASE + 460);
    expect(v).toMatchObject({ kind: "clear", coverage: { minutes: 6, from: BASE, to: BASE + 360, low: 100, high: 100 } });
  });

  it("a missing minute, or a last minute that is not final yet, is incomplete", () => {
    const p = flatPath(BASE - 120, 900);
    expect(judgeWindow(pool(), candles(p, BASE + 460, [BASE + 120]), BASE + 460)).toMatchObject({ kind: "incomplete", missing: [BASE + 120] });
    expect(judgeWindow(pool(), candles(p, BASE + 340), BASE + 340)).toMatchObject({ kind: "incomplete", missing: [BASE + 300] });
  });

  it("a whole minute through K is a touch, even with a gap elsewhere", () => {
    const p = flatPath(BASE - 120, 900);
    wick(p, BASE + 130, BASE + 131, 94.2);
    const v = judgeWindow(pool(), candles(p, BASE + 460, [BASE + 240]), BASE + 460);
    expect(v).toMatchObject({ kind: "touch", proof: { price: 94.2, source: "phoenix-mark", ts: BASE + 180, simulated: false } });
  });

  it("the partial first minute: its close is inside the window, its low may not be", () => {
    const closes = flatPath(BASE - 120, 900);
    wick(closes, BASE + 50, BASE + 60, 94.6);
    expect(judgeWindow(pool({ createdAt: BASE + 30, endTs: BASE + 355 }), candles(closes, BASE + 480), BASE + 480)).toMatchObject({ kind: "touch", proof: { price: 94.6, ts: BASE + 60 } });
    const before = flatPath(BASE - 120, 900);
    wick(before, BASE + 5, BASE + 8, 90);
    expect(judgeWindow(pool({ createdAt: BASE + 30, endTs: BASE + 355 }), candles(before, BASE + 480), BASE + 480)).toMatchObject({ kind: "ambiguous", minute: BASE, edge: "first" });
  });

  it("the partial last minute through K could be after endTs: never a YES, never a NO", () => {
    const p = flatPath(BASE - 120, 900);
    wick(p, BASE + 340, BASE + 342, 94);
    expect(judgeWindow(pool(), candles(p, BASE + 460), BASE + 460)).toMatchObject({ kind: "ambiguous", minute: BASE + 300, edge: "last" });
  });

  it("an up barrier reads the highs", () => {
    const p = flatPath(BASE - 120, 900);
    wick(p, BASE + 200, BASE + 202, 105.5);
    const v = judgeWindow(pool({ dir: "UP", strike: 105 }), candles(p, BASE + 460), BASE + 460);
    expect(v).toMatchObject({ kind: "touch", proof: { price: 105.5, ts: BASE + 240 } });
    expect(judgeWindow(pool({ dir: "UP", strike: 106 }), candles(p, BASE + 460), BASE + 460).kind).toBe("clear");
  });
});

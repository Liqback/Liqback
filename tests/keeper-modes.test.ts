/**
 * keeper/modes.ts (PAUSE_REDUCTION_SPEC §4, RISK_MODES_V2): the keeper's per-asset mode state. The mark
 * is on disk, the crash guard's 24-hour ring is filled from Phoenix's candles at boot (here a candle
 * source the test hands in; nothing touches the network), a ring that is short keeps the guard on, and
 * with the flag off nothing runs at all.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RISK, RISK_MODES } from "../src/lib/risk/config";
import type { Sym } from "../src/lib/types";

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-modes-"));
process.env.KEEPER_STORE_PATH = path.join(storeDir, "keeper-store.json");

const { recordSample, DAY_MIN_COVERAGE } = await import("../keeper/halt");
const modes = await import("../keeper/modes");
const { loadStore } = await import("../keeper/store");

type Candle = { time: number; markHigh: number; markLow: number };
type PriceSample = import("../keeper/halt").PriceSample;

const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const PX = 90_000;

/** Flat 1-minute candles over [startSec, endSec], ±0.1% around `px`. */
function flatCandles(px = PX) {
  return vi.fn(async (_s: Sym, startSec: number, endSec: number): Promise<Candle[]> => {
    const out: Candle[] = [];
    for (let m = Math.floor(startSec / 60); m * 60 <= endSec; m++) out.push({ time: m * 60_000, markHigh: px * 1.001, markLow: px * 0.999 });
    return out;
  });
}

/** The price moving `pct` % in a straight line over `mins` minutes from T0, flat before and after. */
const ramp = (pct: number, mins: number) => (t: number) => PX * (1 + (pct / 100) * Math.min(1, Math.max(0, (t - T0) / (mins * 60_000))));

/** A price log from an hour before T0 to `untilMs`, sampled every 10 s. */
function logOf(px: (t: number) => number, untilMs: number): PriceSample[] {
  const log: PriceSample[] = [];
  for (let t = T0 - 3_600_000; t <= untilMs; t += 10_000) recordSample(log, { t, mark: px(t), oracle: px(t) });
  return log;
}

function tickThrough(sym: Sym, log: PriceSample[], fromMs: number, toMs: number) {
  let mark = null;
  for (let t = fromMs; t <= toMs; t += 10_000) {
    const upTo = log.filter((s) => s.t <= t);
    modes.noteModePrice(sym, upTo[upTo.length - 1]);
    mark = modes.updateMode(sym, upTo, t);
  }
  return mark;
}

beforeEach(() => {
  modes.resetModeRings();
  delete loadStore().modes;
});
afterEach(() => {
  delete process.env.RISK_MODES_V2;
  vi.restoreAllMocks();
});
afterAll(() => fs.rmSync(storeDir, { recursive: true, force: true }));

describe("RISK_MODES_V2 off: nothing runs", () => {
  it("no candle read, no mark, no published mode", async () => {
    const candles = flatCandles();
    expect(modes.backfillShortRings(T0, candles)).toEqual([]);
    expect(candles).not.toHaveBeenCalled();
    const log = logOf(ramp(0, 1), T0);
    modes.noteModePrice("BTC", log[log.length - 1]);
    expect(modes.updateMode("BTC", log, T0)).toBeNull();
    expect(modes.modeNow("BTC", log, T0)).toBeNull();
    expect(loadStore().modes).toBeUndefined();
    expect(modes.dayRingFor("BTC").minute.some((m) => Number.isFinite(m) && m > 0)).toBe(false);
  });
});

describe("RISK_MODES_V2 on", () => {
  beforeEach(() => {
    process.env.RISK_MODES_V2 = "true";
  });

  it("boot: a short ring is backfilled from 24 h of Phoenix candles, once per asset, off the tick's path", async () => {
    const candles = flatCandles();
    const jobs = modes.backfillShortRings(T0, candles);
    expect(jobs).toHaveLength(3);
    expect(candles).toHaveBeenCalledTimes(3);
    const [sym, start, end] = candles.mock.calls[0];
    expect(sym).toBe("SOL");
    expect(end - start).toBe(RISK_MODES.CRASH_GUARD_WINDOW_SECS);
    const minutes = await Promise.all(jobs);
    for (const m of minutes) expect(m).toBeGreaterThanOrEqual(DAY_MIN_COVERAGE);
    // Full rings are not read again.
    expect(modes.backfillShortRings(T0 + 600_000, candles)).toEqual([]);
    expect(candles).toHaveBeenCalledTimes(3);
  });

  it("a failed backfill keeps the crash guard on and is retried after BACKFILL_RETRY_SECS, not every tick", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = vi.fn(async (): Promise<Candle[]> => {
      throw new Error("fetch failed for https://example.invalid/v1/candles?key=abc");
    });
    expect(await Promise.all(modes.backfillShortRings(T0, down))).toEqual([0, 0, 0]);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("https://"))).toBe(false);
    expect(modes.backfillShortRings(T0 + (modes.BACKFILL_RETRY_SECS - 1) * 1000, down)).toEqual([]);
    // Fail closed: with no 24-hour record, a 1.6% / 5 min move is HARD under the strict rules.
    const log = logOf(ramp(1.6, 5), T0 + 5 * 60_000);
    const mark = tickThrough("BTC", log, T0 - 600_000, T0 + 5 * 60_000);
    expect(mark?.guard).toBe(true);
    expect(mark?.mode).toBe("HARD");
    const up = flatCandles();
    expect(modes.backfillShortRings(T0 + modes.BACKFILL_RETRY_SECS * 1000, up)).toHaveLength(3);
  });

  it("with the ring full and calm, a 1.6% / 5 min move is SURGE, on disk, and clears 10 calm minutes after its last trigger", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await Promise.all(modes.backfillShortRings(T0 - 600_000, flatCandles()));
    const log = logOf(ramp(1.6, 5), T0 + 30 * 60_000);
    const mark = tickThrough("BTC", log, T0 - 600_000, T0 + 5 * 60_000);
    expect(mark?.guard).toBe(false);
    expect(mark?.mode).toBe("SURGE");
    expect(loadStore().modes?.BTC?.mode).toBe("SURGE");
    const view = modes.modeNow("BTC", log.filter((s) => s.t <= T0 + 5 * 60_000), T0 + 5 * 60_000);
    expect(view?.mode).toBe("SURGE");
    expect(view?.trigger).toBe("move5");
    const last = loadStore().modes!.BTC!.surgeAt!;
    expect(view?.calmAt).toBe(last + RISK_MODES.SURGE_CLEAR_MIN * 60);
    // The 5-minute window rolls past the step; 10 minutes after the last trigger it is over.
    tickThrough("BTC", log, T0 + 5 * 60_000 + 10_000, T0 + 30 * 60_000);
    expect(loadStore().modes?.BTC?.mode).not.toBe("SURGE");
    expect(loadStore().modes?.BTC?.mode).not.toBe("HARD");
  });

  it("a restart keeps the HARD mark from disk; a stale price is HARD with no end time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await Promise.all(modes.backfillShortRings(T0 - 600_000, flatCandles()));
    const log = logOf(ramp(3, 5), T0 + 5 * 60_000);
    tickThrough("BTC", log, T0 - 600_000, T0 + 5 * 60_000);
    expect(loadStore().modes?.BTC?.mode).toBe("HARD");
    // After a restart the price log is empty but the mark is still there.
    modes.resetModeRings();
    const fresh: PriceSample[] = [{ t: T0 + 360_000, mark: PX * 1.03, oracle: PX * 1.03 }];
    const view = modes.modeNow("BTC", fresh, T0 + 365_000);
    expect(view?.mode).toBe("HARD");
    expect(view?.calmAt).toBe(loadStore().modes!.BTC!.hardAt! + RISK_MODES.HARD_CLEAR_MIN * 60);
    const stale = modes.modeNow("BTC", fresh, T0 + 360_000 + (RISK.STALE_CRISIS_SECS + 5) * 1000);
    expect(stale?.mode).toBe("HARD");
    expect(stale?.trigger).toBe("stale");
    expect(stale?.calmAt).toBeNull();
  });

  it("never had a price and no mark: no mode (unavailable, not NORMAL)", () => {
    expect(modes.modeNow("ETH", [], T0)).toBeNull();
  });

  it("after a restart a calm mark from disk is not published until a price comes in; a pause still is", () => {
    const now = Math.floor(T0 / 1000);
    loadStore().modes = {
      BTC: { hardAt: null, hard: null, hardSince: null, hardClearSecs: 900, surgeAt: null, surge: null, surgeSince: null, guard: false, dayRangePct: 2, mode: "NORMAL", since: now, sigmaRatio: 1 },
    };
    expect(modes.modeNow("BTC", [], T0 + 60_000)).toBeNull();
    loadStore().modes!.BTC = { ...loadStore().modes!.BTC!, surgeAt: now, surge: { trigger: "move5", movePct: 1.7, windowMins: 5 }, surgeSince: now, mode: "SURGE" };
    expect(modes.modeNow("BTC", [], T0 + 60_000)?.mode).toBe("SURGE");
  });
});

describe("/safety's Risk modes row: minutes per mode", () => {
  beforeEach(() => {
    process.env.RISK_MODES_V2 = "true";
    delete loadStore().modeDays;
  });

  it("counts each asset once a minute in its mode, by CST day; an asset with no mode is not counted", () => {
    const modeOf = (s: Sym) => (s === "SOL" ? "HARD" : s === "BTC" ? "NORMAL" : null);
    // 23:58 CST on Dec 5 to 00:02 CST on Dec 6, ticks every 20 s.
    const start = Date.UTC(2026, 11, 6, 5, 58);
    for (let t = start; t < start + 4 * 60_000; t += 20_000) modes.countModeMinutes(t, modeOf);
    const days = loadStore().modeDays!;
    expect(days.map((d) => d.day)).toEqual(["2026-12-05", "2026-12-06"]);
    expect(days[0].minutes.SOL).toEqual({ NORMAL: 0, ELEVATED: 0, SURGE: 0, HARD: 2 });
    expect(days[1].minutes.BTC).toEqual({ NORMAL: 2, ELEVATED: 0, SURGE: 0, HARD: 0 });
    expect(days[1].minutes.ETH).toBeUndefined();
  });

  it("summarises today and up to 30 days, saying how many days it covers, against the 3% targets", () => {
    const day = (d: string, hard: number, surge: number, normal: number) => ({ day: d, minutes: { SOL: { NORMAL: normal, ELEVATED: 0, SURGE: surge, HARD: hard } } });
    const nowMs = Date.UTC(2026, 11, 6, 18, 0); // noon CST, Dec 6
    const s = modes.modeSummary([day("2026-12-04", 0, 0, 1440), day("2026-12-05", 144, 72, 1224), day("2026-12-06", 36, 0, 684)], nowMs)!;
    expect(s.today.SOL).toEqual({ minutes: 720, hardPct: 5, surgePct: 0, elevatedPct: 0, normalPct: 95 });
    expect(s.last30.SOL).toMatchObject({ days: 3, since: "2026-12-04", minutes: 3600, hardPct: 5, surgePct: 2 });
    expect(s.today.BTC).toBeUndefined();
    expect(s.last30.BTC).toBeUndefined();
    expect(s).toMatchObject({ targetHardPct: 3, targetSurgePct: 3 });
    delete process.env.RISK_MODES_V2;
    expect(modes.modeSummary([], nowMs)).toBeNull();
  });
});

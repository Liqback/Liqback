/**
 * Hyperliquid settlement, the pure parts (owner's decision, Dec 8 2026: "Mark price, cross-check"), on recorded
 * answers from Hyperliquid's public info API (tests/fixtures/hyperliquid):
 *   - the keeper's mark read and Hyperliquid's own time for it (the HTTP Date header of the answer);
 *   - the touch rule on the mark alone, and the receipt that names every deciding sample;
 *   - the memo: the Hyperliquid fields round-trip, and a Phoenix receipt's memo text is unchanged;
 *   - a gap in the samples judged from trade candles, and the cross-check of a resolved pool.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeTouchMemo, encodeTouchMemo } from "../src/lib/engine/proof";
import type { TouchProof } from "../src/lib/types";
import { crossCheckResolution, HL_TRADE_BAND_REL, judgeGapFromTrades } from "../src/lib/venues/hyperliquid-check";
import { HL_MARK_ENDPOINT, hlMarkUsable, parseCandles, parseHlMarks, type HlMetaAndAssetCtxs } from "../src/lib/venues/hyperliquid";
import { hlTouchProof, hlTradeProof, stepHlMark, type HlSample } from "../src/lib/venues/hl-touch";

const fx = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, "fixtures", "hyperliquid", name), "utf8")) as T;
const READ = fx<{ date: string; readMs: number; body: HlMetaAndAssetCtxs }>("mark-read.json");
const SOL_CANDLES = fx<{ response: unknown }>("candles-sol-1m.json").response;
/** The recorded SOL minutes: 1796775060 … 1796777460 (unix s), trade lows 59.775 … 60.08. */
const FIRST = 1796775060;
const LAST = 1796777460;
const candles = parseCandles(SOL_CANDLES, FIRST, LAST + 60);
const at = (minute: number) => FIRST + minute * 60;

describe("the keeper's Hyperliquid mark read", () => {
  it("takes mark and oracle from the answer and Hyperliquid's time from its Date header", () => {
    const ticks = parseHlMarks(READ.body, READ.date, READ.readMs);
    expect(ticks.SOL).toMatchObject({ symbol: "SOL", mark: 59.946, oracle: 59.977, endpoint: HL_MARK_ENDPOINT });
    expect(ticks.BTC?.mark).toBe(47669);
    expect(ticks.SOL?.hlTs).toBe(Date.parse(READ.date) / 1000);
    expect(READ.date).toBe("Wed, 09 Dec 2026 01:56:56 GMT");
    expect(hlMarkUsable(ticks.SOL)).toBe(true);
  });

  it("does not count an answer with no server time, or one whose time is more than 15 s from ours", () => {
    expect(hlMarkUsable(parseHlMarks(READ.body, null, READ.readMs).SOL)).toBe(false);
    expect(hlMarkUsable(parseHlMarks(READ.body, READ.date, READ.readMs + 16_000).SOL)).toBe(false);
    expect(hlMarkUsable(parseHlMarks(READ.body, READ.date, READ.readMs + 14_000).SOL)).toBe(true);
  });
});

describe("the touch rule on Hyperliquid's mark", () => {
  const hlTs0 = Date.parse(READ.date) / 1000;
  const s = (mark: number, dtSecs: number, oracle = mark, hlDt = dtSecs): HlSample => ({
    mark,
    oracle,
    hlTs: hlTs0 + hlDt,
    readMs: READ.readMs + dtSecs * 1000,
    endpoint: HL_MARK_ENDPOINT,
  });
  const K = 59.9;

  it("fires on two samples through K at least 2 s apart, on two different Hyperliquid seconds", () => {
    const a = stepHlMark(undefined, "DN", K, s(59.89, 0), 1000);
    expect(a.fired).toBeNull();
    expect(a.state.mark).toMatchObject({ mark: 59.89, hlTs: hlTs0, ts: 1000 });
    const b = stepHlMark(a.state, "DN", K, s(59.88, 2), 1002);
    expect(b.fired).toEqual({ first: a.state.mark, confirm: { price: 59.88, atMs: READ.readMs + 2000, hlTs: hlTs0 + 2 } });
  });

  it("does not fire on a repeat, on the same Hyperliquid second, or under 2 s", () => {
    const a = stepHlMark(undefined, "DN", K, s(59.89, 0), 1000);
    expect(stepHlMark(a.state, "DN", K, s(59.88, 0), 1000).fired).toBeNull(); // same read again
    expect(stepHlMark(a.state, "DN", K, s(59.88, 3, 59.88, 0), 1003).fired).toBeNull(); // Hyperliquid's clock did not move
    expect(stepHlMark(a.state, "DN", K, s(59.88, 1.5), 1001).fired).toBeNull();
  });

  it("decides on the mark alone: an oracle through K with the mark above it is not a touch", () => {
    const a = stepHlMark(undefined, "DN", K, s(59.95, 0, 59.5), 1000);
    const b = stepHlMark(a.state, "DN", K, s(59.95, 2, 59.5), 1002);
    expect(a.through || b.through).toBe(false);
    expect(b.fired).toBeNull();
  });

  it("starts over when a sample is back above K, or after a gap of more than 90 s", () => {
    const a = stepHlMark(undefined, "DN", K, s(59.89, 0), 1000);
    const back = stepHlMark(a.state, "DN", K, s(59.91, 1), 1001);
    expect(back.state.mark).toBeUndefined();
    expect(stepHlMark(back.state, "DN", K, s(59.89, 3), 1003).fired).toBeNull();
    const late = stepHlMark(a.state, "DN", K, s(59.88, 91), 1091);
    expect(late.fired).toBeNull();
    expect(late.state.mark?.ts).toBe(1091);
  });
});

describe("the Hyperliquid receipt on chain", () => {
  const hlTs0 = Date.parse(READ.date) / 1000;
  const first = { atMs: READ.readMs, ts: 1796775301, mark: 59.89, oracle: 59.93, hlTs: hlTs0, endpoint: HL_MARK_ENDPOINT };
  const proof = hlTouchProof({ first, confirm: { price: 59.88, atMs: READ.readMs + 2000, hlTs: hlTs0 + 2 } }, { minPx: 59.88, maxPx: 60.02 }, 1796775303);
  const name = "ABG-HL:SOL:DN:59.9:1796775625";

  it("names every sample that decided the touch: value, Hyperliquid's time, the endpoint", () => {
    const memo = encodeTouchMemo({ name }, proof);
    expect(memo).toBe(
      `ABG-TOUCH/1|${name}|px=59.89|src=hyperliquid-mark|ts=1796775301|mark=59.89|oracle=59.93|min=59.88|max=60.02|sim=0|rule=mark|cts=1796775303|cpx=59.88|mts=${hlTs0}|cmts=${hlTs0 + 2}|ep=hl/info:metaAndAssetCtxs`,
    );
    expect(new TextEncoder().encode(memo).length).toBeLessThan(400);
    const back = decodeTouchMemo(memo);
    expect(back?.name).toBe(name);
    expect(back?.proof).toMatchObject({ price: 59.89, source: "hyperliquid-mark", markTs: hlTs0, confirmMarkTs: hlTs0 + 2, confirmPx: 59.88, endpoint: HL_MARK_ENDPOINT });
  });

  it("leaves a Phoenix receipt's memo text exactly as before (no cmts, no ep)", () => {
    const phoenix: TouchProof = { price: 94, source: "phoenix-mark", ts: 100, mark: 94, oracle: 94.1, min: 94, max: 100, simulated: false, rule: "mark", confirmTs: 102, confirmPx: 93.9, markTs: 99, oracleTs: 99 };
    expect(encodeTouchMemo({ name: "ABG:SOL:DN:95:1800000332" }, phoenix)).toBe(
      "ABG-TOUCH/1|ABG:SOL:DN:95:1800000332|px=94|src=phoenix-mark|ts=100|mark=94|oracle=94.1|min=94|max=100|sim=0|rule=mark|cts=102|cpx=93.9|mts=99|ots=99",
    );
    const back = decodeTouchMemo("ABG-TOUCH/1|ABG:SOL:DN:95:1800000332|px=94|src=phoenix-mark|ts=100|mark=94|oracle=94.1|min=94|max=100|sim=0");
    expect(back?.proof.confirmMarkTs).toBeUndefined();
    expect(back?.proof.endpoint).toBeUndefined();
  });

  it("a touch found in a trade candle says so (src=hyperliquid-trade, stamped at the minute's end)", () => {
    const p = hlTradeProof(at(0), 59.775, { minPx: 59.775, maxPx: 59.9 }, "hl/info:candleSnapshot");
    expect(encodeTouchMemo({ name }, p)).toBe(`ABG-TOUCH/1|${name}|px=59.775|src=hyperliquid-trade|ts=${at(1)}|mark=59.775|oracle=59.775|min=59.775|max=59.9|sim=0|ep=hl/info:candleSnapshot`);
  });
});

describe("a gap in the keeper's samples, judged from the recorded SOL trade candles (band 0.5%)", () => {
  it("is clear when every minute stayed further than the band from K", () => {
    // K 59.40: K × 1.005 = 59.697, under every low in the recording (lowest 59.775).
    expect(judgeGapFromTrades("DN", 59.4, at(2) + 10, at(6) + 30, candles).kind).toBe("clear");
  });

  it("is a touch when a whole minute traded through K by more than the band", () => {
    // K 60.20: K × 0.995 = 59.899; minute 17 (59.834 low) is wholly inside the gap.
    const v = judgeGapFromTrades("DN", 60.2, at(16) + 30, at(19), candles);
    expect(v).toMatchObject({ kind: "touch", price: 59.834, minute: at(17) });
  });

  it("stays open when trades came within the band, or a minute is missing", () => {
    expect(judgeGapFromTrades("DN", 59.8, at(16) + 30, at(19), candles).kind).toBe("open"); // 59.834 is 0.06% from K
    const holed = candles.filter((c) => c.time !== at(4) * 1000);
    const v = judgeGapFromTrades("DN", 59.4, at(2) + 10, at(6) + 30, holed);
    expect(v.kind).toBe("open");
    expect(v.reason).toMatch(/1 minute\(s\).*no trade candle/);
    expect(judgeGapFromTrades("DN", 59.4, at(2), at(6), null).kind).toBe("open");
  });
});

describe("a touch in a gap needs confirming (security review M2)", () => {
  // Synthetic minutes around K 60 (band 0.5%: a minute is "through" with a low under 59.7).
  const row = (minute: number, low: number) => ({ time: at(minute) * 1000, open: 60.2, high: 60.3, low, close: 60.2, basis: "trade" as const });
  const calm = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => row(from + i, 60.1));

  it("one print through K is not a touch: the gap stays open and says why", () => {
    const rows = [...calm(0, 3), row(3, 59.5), ...calm(4, 8)];
    const v = judgeGapFromTrades("DN", 60, at(1), at(7), rows);
    expect(v.kind).toBe("open");
    expect(v.reason).toMatch(/neither the next minute nor the keeper's next mark sample confirms it: one minute is not a touch/);
  });

  it("the same print with the keeper's next sample at or through K is a touch", () => {
    const rows = [...calm(0, 3), row(3, 59.5), ...calm(4, 8)];
    expect(judgeGapFromTrades("DN", 60, at(1), at(7), rows, HL_TRADE_BAND_REL, undefined, 59.95)).toMatchObject({ kind: "touch", minute: at(3), price: 59.5 });
    expect(judgeGapFromTrades("DN", 60, at(1), at(7), rows, HL_TRADE_BAND_REL, undefined, 60.05).kind).toBe("open");
  });

  it("two minutes in a row through K are a touch on their own", () => {
    const rows = [...calm(0, 3), row(3, 59.5), row(4, 59.6), ...calm(5, 8)];
    const v = judgeGapFromTrades("DN", 60, at(1), at(7), rows);
    expect(v).toMatchObject({ kind: "touch", minute: at(3), price: 59.5 });
    // Two minutes through K that are not next to each other are not a pair.
    const apart = [...calm(0, 3), row(3, 59.5), row(4, 60.1), row(5, 59.6), ...calm(6, 8)];
    expect(judgeGapFromTrades("DN", 60, at(1), at(7), apart).kind).toBe("open");
  });

  it("candles of another kind never settle a gap", () => {
    const rows = calm(0, 8).map((c) => ({ ...c, basis: "mark" as const }));
    expect(judgeGapFromTrades("DN", 60, at(1), at(7), rows as never).kind).toBe("open");
  });
});

describe("the cross-check of a resolved Hyperliquid pool against the recorded SOL trades", () => {
  const window = { dir: "DN" as const, createdAt: at(5) + 7, endTs: at(5) + 7 + 325 };

  it("agrees with a NO when every minute stayed further than the band from K", () => {
    expect(crossCheckResolution({ ...window, strike: 59.4, side: "no", touch: null }, candles).verdict).toBe("agrees");
  });

  it("flags a NO when trades went through K by more than the band", () => {
    const v = crossCheckResolution({ ...window, createdAt: at(15) + 7, endTs: at(15) + 7 + 325, strike: 60.2, side: "no", touch: null }, candles);
    expect(v.verdict).toBe("disagrees");
    expect(v.reason).toMatch(/^resolved NO, but the \d\d:\d\d UTC candle traded/);
  });

  it("agrees with a mark receipt when trades in its minute came within the band of K", () => {
    const touch = { source: "hyperliquid-mark", price: 59.79, ts: at(17) + 20, markTs: at(17) + 20, confirmMarkTs: at(17) + 22 };
    const v = crossCheckResolution({ ...window, strike: 59.8, side: "yes", touch }, candles);
    expect(v.verdict).toBe("agrees");
  });

  it("flags a mark receipt when trades in its minute stayed further than the band from K", () => {
    const touch = { source: "hyperliquid-mark", price: 59.39, ts: at(17) + 20, markTs: at(17) + 20, confirmMarkTs: at(17) + 22 };
    const v = crossCheckResolution({ ...window, strike: 59.4, side: "yes", touch }, candles);
    expect(v.verdict).toBe("disagrees");
    expect(v.reason).toContain("low 59.834");
  });

  it("cannot settle a receipt whose minute has no candle, nor a window that came within the band", () => {
    const touch = { source: "hyperliquid-mark", price: 59.39, ts: at(60), markTs: at(60) };
    expect(crossCheckResolution({ ...window, strike: 59.4, side: "yes", touch }, candles).verdict).toBe("unknown");
    expect(crossCheckResolution({ ...window, strike: 59.82, side: "no", touch: null }, candles).verdict).toBe("unknown");
    expect(crossCheckResolution({ ...window, strike: 59.4, side: "no", touch: null }, null).verdict).toBe("unknown");
  });

  it("uses the 0.5% band", () => {
    expect(HL_TRADE_BAND_REL).toBe(0.005);
  });
});

/**
 * Stuck Phoenix mark (src/lib/risk/stuck-mark.ts): the rules, pinned to what Phoenix's own candles showed.
 *
 * The fixture (tests/fixtures/stuck-mark/phoenix-freezes.json) is four stretches of Phoenix's 1-minute mark
 * candles with Binance spot beside them as the oracle's stand-in, from the year cached on Dec 9 2026:
 *   Mar 3 2026 SOL   57 minutes frozen while spot moved 0.8–1.8%       -> stuck (flat), fresh after the jump
 *   Mar 23 2026 BTC  2 minutes frozen through a 3% rise                -> stuck (flat) within 60 s
 *   Aug 12 2026 BTC  28 minutes frozen while spot moved under 0.25%    -> not stuck (nothing to hide)
 *   Dec 4 2026 SOL   a 7% drop in 6 minutes, the mark moving with spot -> not stuck
 * Each minute is replayed as 30 readings 2 s apart (the keeper's tick): a frozen minute holds its value, a
 * moving one goes from open to close; spot likewise.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkTouch, stepTouch } from "../src/lib/engine/barrier";
import { distanceToStrikePct } from "../keeper/halt";
import { assetCrisisOf } from "../keeper/crisis";
import { healthOf, type HealthInput } from "../keeper/health";
import { breakerView, regimeChips, triggerShort } from "../src/lib/risk/breaker";
import { regimeRefusal, type RegimeView } from "../src/lib/risk/regime";
import { triggerWords } from "../src/lib/safety/crisis-log";
import {
  freshTracker,
  markStuckWords,
  MARK_STUCK_SHORT,
  stepStuckMark,
  STUCK_FLAT_MOVE,
  STUCK_FLAT_SECS,
  STUCK_GAP,
  STUCK_GAP_SECS,
  STUCK_READING_GAP_MS,
  STUCK_RECOVER_GAP,
  STUCK_RECOVER_READINGS,
  stuckTracker,
  type StuckReading,
  type StuckTracker,
} from "../src/lib/risk/stuck-mark";
import { phoenixPriceLine } from "../src/app/safety/SafetyView";
import type { KeeperState, MarkStuck } from "../src/lib/types";

type Row = [number, number, number, number, number, number, number, number, number];
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "stuck-mark", "phoenix-freezes.json"), "utf8")) as {
  cases: { symbol: string; why: string; rows: Row[] }[];
};

/** Replay minute candles as 2-second readings; every event, with the reading's time. */
function replay(rows: Row[]): { kind: "stuck" | "fresh"; at: number; stuck: MarkStuck }[] {
  let tr = freshTracker();
  const events: { kind: "stuck" | "fresh"; at: number; stuck: MarkStuck }[] = [];
  for (const [t, mo, mh, ml, mc, so, , , sc] of rows) {
    const frozen = mo === mh && mh === ml && ml === mc;
    for (let k = 0; k < 30; k++) {
      const f = k / 29;
      const at = t + k * 2000;
      const r = stepStuckMark(tr, { t: at, mark: frozen ? mo : mo + (mc - mo) * f, oracle: so + (sc - so) * f });
      tr = r.tracker;
      if (r.event) events.push({ kind: r.event.kind, at, stuck: r.event.stuck });
    }
  }
  return events;
}

const utc = (s: string) => Date.parse(`${s}Z`);
const caseOf = (i: number) => fixture.cases[i];

describe("the thresholds are the measured ones", () => {
  it("flat: 60 s unchanged while a reference moves over 0.25%; gap: over 1% for 120 s; fresh: 30 readings within 0.25%", () => {
    expect([STUCK_FLAT_SECS, STUCK_FLAT_MOVE, STUCK_GAP, STUCK_GAP_SECS, STUCK_RECOVER_GAP, STUCK_RECOVER_READINGS]).toEqual([60, 0.0025, 0.01, 120, 0.0025, 30]);
  });
});

describe("Phoenix's real freezes (fixture)", () => {
  it("Mar 3 2026, SOL: stuck (flat) from when the mark last moved, 22:22:58; fresh once it moved with spot again after the 23:19 jump", () => {
    const c = caseOf(0);
    expect(c.why).toMatch(/^Mar 3 2026/);
    const ev = replay(c.rows);
    expect(ev.map((e) => e.kind)).toEqual(["stuck", "fresh"]);
    const [stuck, fresh] = ev;
    expect(stuck.stuck.rule).toBe("flat");
    expect(stuck.stuck.since * 1000).toBe(utc("2026-03-03T22:22:58"));
    // Spot drifted slowly: the flat rule's 0.25% was passed 14 minutes in. The spell starts where the mark froze.
    expect(stuck.at).toBe(utc("2026-03-03T22:36:38"));
    expect(fresh.at).toBe(utc("2026-03-03T23:19:58"));
    expect(fresh.stuck.maxGapPct).toBeGreaterThan(1.6);
  });

  it("Mar 23 2026, BTC: stuck 60 s after the mark last moved, 2.9% from spot; fresh two minutes later", () => {
    const ev = replay(caseOf(1).rows);
    expect(ev.map((e) => [e.kind, new Date(e.at).toISOString()])).toEqual([
      ["stuck", "2026-03-23T11:06:58.000Z"],
      ["fresh", "2026-03-23T11:08:58.000Z"],
    ]);
    expect(ev[0].stuck).toMatchObject({ rule: "flat", unchangedSecs: 60 });
    expect(ev[0].stuck.gapPct).toBeCloseTo(2.86, 2);
  });

  it("Aug 12 2026, BTC: 28 minutes frozen in a calm market is not stuck (spot never moved 0.25%)", () => {
    expect(replay(caseOf(2).rows)).toEqual([]);
  });

  it("Dec 4 2026, SOL: a 7% drop in 6 minutes with the mark moving is not stuck", () => {
    expect(replay(caseOf(3).rows)).toEqual([]);
  });
});

/** Readings 2 s apart from `t0`, with a fixed mark and an oracle that `ref(i)` gives. */
function run(tr: StuckTracker, t0: number, n: number, mark: (i: number) => number, oracle: (i: number) => number, pyth?: (i: number) => number) {
  const out: ReturnType<typeof stepStuckMark>["event"][] = [];
  for (let i = 0; i < n; i++) {
    const r: StuckReading = { t: t0 + i * 2000, mark: mark(i), oracle: oracle(i), ...(pyth ? { pyth: pyth(i) } : {}) };
    const s = stepStuckMark(tr, r);
    tr = s.tracker;
    out.push(s.event);
  }
  return { tr, events: out.filter(Boolean) };
}

describe("the rules at their edges", () => {
  const T0 = 1_800_000_000_000;
  it("flat: 58 s unchanged is not stuck; 60 s is, with the move over 0.25% and not at 0.24%", () => {
    // The oracle steps 0.30% right away; the mark stays.
    const a = run(freshTracker(), T0, 30, () => 100, (i) => (i === 0 ? 100 : 100.3));
    expect(a.events).toEqual([]); // the 30th reading is 58 s after the first
    const b = run(freshTracker(), T0, 31, () => 100, (i) => (i === 0 ? 100 : 100.3));
    expect(b.events).toHaveLength(1);
    expect(b.events[0]).toMatchObject({ kind: "stuck", stuck: { rule: "flat", since: T0 / 1000, unchangedSecs: 60 } });
    const c = run(freshTracker(), T0, 200, () => 100, (i) => (i === 0 ? 100 : 100.24));
    expect(c.events).toEqual([]);
  });

  it("gap: over 1% from the nearer reference for 118 s is not stuck; 120 s is", () => {
    // The mark moves (so the flat rule never applies) but sits 1.1% under the oracle.
    const mark = (i: number) => 100 + (i % 2) * 0.01;
    const a = run(freshTracker(), T0, 60, mark, () => 101.1);
    expect(a.events).toEqual([]);
    const b = run(freshTracker(), T0, 61, mark, () => 101.1);
    expect(b.events[0]).toMatchObject({ kind: "stuck", stuck: { rule: "gap", since: T0 / 1000 } });
    // The nearer of the oracle and Pyth counts: Pyth beside the mark clears it.
    const c = run(freshTracker(), T0, 200, mark, () => 101.1, () => 100.05);
    expect(c.events).toEqual([]);
  });

  it("either reference moving is enough for the flat rule; Pyth alone counts when Phoenix sends no oracle", () => {
    const a = run(freshTracker(), T0, 31, () => 100, () => 100, (i) => (i === 0 ? 100 : 100.3));
    expect(a.events[0]).toMatchObject({ kind: "stuck", stuck: { rule: "flat", ref: "oracle" } });
    const b = run(freshTracker(), T0, 31, () => 100, () => Number.NaN, (i) => (i === 0 ? 100 : 100.3));
    expect(b.events[0]).toMatchObject({ kind: "stuck", stuck: { rule: "flat", ref: "pyth" } });
  });

  it("with no reference at all nothing is judged", () => {
    expect(run(freshTracker(), T0, 300, () => 100, () => Number.NaN).events).toEqual([]);
  });

  it("readings over 90 s apart start the clocks again (a keeper that slept is not a frozen mark)", () => {
    let tr = run(freshTracker(), T0, 5, () => 100, () => 100).tr;
    const s = stepStuckMark(tr, { t: T0 + 8000 + STUCK_READING_GAP_MS + 1, mark: 100, oracle: 101 });
    tr = s.tracker;
    expect(s.event).toBeNull();
    expect(tr.markSince).toBe(T0 + 8000 + STUCK_READING_GAP_MS + 1);
  });

  it("fresh again only after 30 in-step readings in a row; one out of step starts the count again", () => {
    const stuck = run(freshTracker(), T0, 31, () => 100, (i) => (i === 0 ? 100 : 100.3));
    let tr = stuck.tr;
    expect(tr.stuck).not.toBeNull();
    const moving = (i: number) => 100.3 + (i % 2) * 0.01;
    const a = run(tr, T0 + 62_000, 29, moving, () => 100.3);
    expect(a.events).toEqual([]);
    tr = a.tr;
    expect(tr.stuck?.inStep).toBe(29);
    // Out of step (0.3% off): back to 0.
    tr = stepStuckMark(tr, { t: T0 + 62_000 + 29 * 2000, mark: 100.3, oracle: 100.6 }).tracker;
    expect(tr.inStep).toBe(0);
    const b = run(tr, T0 + 62_000 + 30 * 2000, 30, moving, () => 100.3);
    expect(b.events).toEqual([expect.objectContaining({ kind: "fresh" })]);
    expect(b.tr.stuck).toBeNull();
  });

  it("a tracker restarted stuck (an open spell in the store) stays stuck until it sees the mark in step", () => {
    const s: MarkStuck = { rule: "flat", since: 1, detectedAt: 2, mark: 0, ref: "oracle", refPrice: 0, gapPct: 0.5, maxGapPct: 0.5, unchangedSecs: 0, inStep: 0, inStepNeeded: 30 };
    const r = run(stuckTracker(s), T0, 29, (i) => 100 + (i % 2) * 0.01, () => 100);
    expect(r.tr.stuck).not.toBeNull();
    expect(stepStuckMark(r.tr, { t: T0 + 29 * 2000, mark: 100.01, oracle: 100 }).event?.kind).toBe("fresh");
  });
});

describe("while stuck, the touch rule and the halt zone leave the mark out", () => {
  const NOW = 1_800_000_000_000;
  it("a stuck mark through K alone is no touch; the oracle and Pyth agreeing through K still are (rule b)", () => {
    const k = 100;
    const base = { oracle: 101, pyth: undefined as number | undefined, pythMs: NOW };
    expect(checkTouch("DN", k, { mark: 99, ...base }, NOW)?.crossed).toBe(true);
    expect(checkTouch("DN", k, { mark: 99, ...base, markStuck: true }, NOW)?.crossed).toBe(false);
    const both = { mark: 101, oracle: 99.9, pyth: 99.85, pythMs: NOW, markStuck: true };
    const c = checkTouch("DN", k, both, NOW)!;
    expect(c.mark).toBe(false);
    expect(c.agree).toEqual({ source: "pyth", price: 99.85 }); // the more extreme of the pair
    // Two samples 2 s apart make the touch, under rule "2of3".
    const one = stepTouch(undefined, "DN", k, { ...both, atMs: NOW }, NOW, NOW / 1000);
    const two = stepTouch(one.state, "DN", k, { ...both, atMs: NOW + 2000 }, NOW + 2000, NOW / 1000 + 2);
    expect(two.fired?.rule).toBe("2of3");
    // With Pyth off (prod on Dec 6: pythEnabled false) the oracle alone through K is never enough.
    expect(checkTouch("DN", k, { mark: 101, oracle: 99, markStuck: true }, NOW)?.crossed).toBe(false);
  });

  it("the halt zone is measured from the oracle when the mark is left out", () => {
    expect(distanceToStrikePct("DN", 100, { mark: 105, oracle: 101 })).toBeCloseTo(5, 6);
    expect(distanceToStrikePct("DN", 100, { mark: Number.NaN, oracle: 101 })).toBeCloseTo(1, 6);
  });
});

const STUCK: MarkStuck = {
  rule: "flat",
  since: 1_796_600_000,
  detectedAt: 1_796_600_060,
  mark: 85.92,
  ref: "oracle",
  refPrice: 87.1,
  gapPct: 1.36,
  maxGapPct: 1.66,
  unchangedSecs: 840,
  inStep: 0,
  inStepNeeded: 30,
};

describe("the named state: refusal words, /state's crisis, the chips, /health and /safety", () => {
  const view: RegimeView = { regime: "CRISIS", reason: markStuckWords("SOL", STUCK), since: STUCK.since, feedAgeSecs: 1, sigmaRatio: 1, markStuck: STUCK };

  it("the refusal says Phoenix's price isn't updating, not market volatility", () => {
    const r = regimeRefusal("SOL", view)!;
    expect(r).toMatch(/^New SOL cover is paused \(Phoenix price isn't updating\): Phoenix price isn't updating: the SOL mark has not moved for 840 s while Phoenix's oracle moved\./);
    expect(r).not.toMatch(/volatility/);
    expect(regimeRefusal("SOL", { ...view, markStuck: null })).toMatch(/\(market volatility\)/);
    expect(markStuckWords("BTC", { ...STUCK, rule: "gap", gapPct: 1.234, ref: "pyth" })).toBe(
      "Phoenix price isn't updating: the BTC mark is 1.23% from Pyth. New cover resumes once the mark moves with the other prices again.",
    );
  });

  it("the crisis record's trigger is the stuck mark, with no end time", () => {
    const c = assetCrisisOf({ symbol: "SOL", regime: view, move: null, vol: null, pools: [], now: STUCK.since + 600 })!;
    expect(c.trigger).toEqual({ kind: "stuck-mark", rule: "flat", gapPct: 1.36 });
    expect(c.since).toBe(STUCK.since);
    expect(c.earliestResumeTs).toBeNull();
    expect(triggerShort(c.trigger)).toBe(MARK_STUCK_SHORT);
    expect(triggerWords("SOL", c.trigger)).toBe("SOL Phoenix price not updating");
    const keeper = {
      risk: { SOL: { regime: "CRISIS", regimeReason: view.reason, markStuck: STUCK }, BTC: { regime: "NORMAL" }, ETH: { regime: "NORMAL" } },
      crisis: { SOL: c },
    } as unknown as KeeperState;
    expect(regimeChips(keeper, false)[0]).toEqual({ symbol: "SOL", tier: "paused", text: "Paused · Phoenix price isn't updating · until it moves with the other prices" });
    const b = breakerView(keeper, false)!;
    expect(b.body[0]).toMatch(/^Phoenix's SOL price stopped updating while the other prices moved, at /);
    expect(b.body).toContain("New cover resumes as soon as the price is fresh again.");
  });

  it("/health: a mark-stuck warn alert, and markStuckByAsset per asset", () => {
    const input: HealthInput = {
      configured: true,
      keeperPubkey: "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn",
      lastTickTs: STUCK.since + 598,
      now: STUCK.since + 600,
      sol: 8.5,
      usdc: 50_000,
      seedUsdc: 5000,
      openPools: 6,
      standingEnabled: false,
      standing: null,
      regimes: { SOL: view, BTC: { regime: "NORMAL", reason: null, since: null, feedAgeSecs: 1, sigmaRatio: 1 } },
    };
    const h = healthOf(input, "0.1.0+test");
    expect(h.status).toBe("amber");
    expect(h.alerts).toContainEqual({ signal: "mark-stuck", level: "warn", detail: markStuckWords("SOL", STUCK) });
    expect(h.markStuckByAsset).toEqual({ SOL: STUCK, BTC: null });
    expect(h.haltReason).toMatch(/Phoenix price isn't updating/);
    const calm = healthOf({ ...input, regimes: { BTC: input.regimes!.BTC } }, "0.1.0+test");
    expect(calm.alerts.some((a) => a.signal === "mark-stuck")).toBe(false);
  });

  it("/safety's Phoenix price row", () => {
    expect(phoenixPriceLine(null)).toBe("unavailable");
    expect(phoenixPriceLine({ SOL: null, BTC: null, ETH: null })).toBe("SOL, BTC, ETH updating");
    expect(phoenixPriceLine({ SOL: STUCK, BTC: null, ETH: null })).toMatch(/^SOL not updating since .+ \(mark 85\.92, oracle 87\.1, 1\.36% apart\) · BTC, ETH updating$/);
  });
});

describe("the public rules list names the stuck-mark rule with these thresholds", () => {
  it("reads exactly", async () => {
    const { RISK_RULE_LINES } = await import("../src/lib/risk/panel");
    expect(RISK_RULE_LINES).toContain(
      "A Phoenix price that stops updating pauses new cover on that asset: its mark unchanged for 60 s while Phoenix's oracle or Pyth moved over 0.25%, or over 1% from the nearer of them for 120 s. Meanwhile the mark does not count towards a touch, and a pool whose window overlaps the stuck time, or 10 or more frozen minutes in Phoenix's candles, is held for review instead of settling NO. Cover resumes after 30 readings in a row with the mark moving and within 0.25% of them.",
    );
  });
});

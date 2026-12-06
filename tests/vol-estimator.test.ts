/**
 * BUILD_REVIEW_02671a5 decision (f), step 1: the keeper's realized σ is read on 1-minute returns, the
 * bars REGIME_BACKTEST set the 1.5×/2.0× lines on. At 10-second steps the mark's sub-minute noise
 * roughly doubled the figure (live SOL read 1.02–1.35 while its 1-minute 15-minute σ sat near 0.57),
 * which paused cover on noise. The lines themselves are unchanged.
 *
 * Why the step matters: noise of variance v on each sample adds 2v to every return's variance, so the
 * expected annualised variance read at step Δt is σ² + 2v·year/Δt. At Δt = 60 s that noise term is a
 * sixth of what it is at 10 s, while a real move adds the same σ² at either step.
 */
import { describe, expect, it } from "vitest";
import {
  realizedSigma,
  recordSample,
  VOL_MIN_RETURNS,
  VOL_READY_STEP_SECS,
  VOL_READY_STEPS,
  VOL_STEP_SECS,
  VOL_WINDOW_SECS,
  type PriceSample,
} from "../keeper/halt";
import { DEFAULT_VOL, SECONDS_PER_YEAR } from "../src/lib/engine/barrier";
import { CRISIS_CLEAR_SECS, RISK } from "../src/lib/risk/config";
import { nextVolMark, volLevel, type VolMark } from "../src/lib/risk/regime";
import type { Regime } from "../src/lib/types";

const T0 = 1_796_400_000; // a whole minute (unix seconds)
const at = (secs: number, mark: number): PriceSample => ({ t: (T0 + secs) * 1000, mark, oracle: mark });
/** The per-minute log return that annualises to σ. */
const perMinute = (sigma: number) => sigma / Math.sqrt(SECONDS_PER_YEAR / 60);

/**
 * A tick every 10 s holding each minute's price: minute m's ticks run from 55 s to 5 s before its
 * boundary (m · 60), so its close is at m · 60 − 5. An undefined price: no tick in that minute.
 */
function minuteTicks(prices: (number | undefined)[]): PriceSample[] {
  const log: PriceSample[] = [];
  prices.forEach((p, m) => {
    if (p == null) return;
    for (let k = 55; k >= 5; k -= 10) log.push(at(m * 60 - k, p));
  });
  return log;
}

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

/** Standard normal draws (Box–Muller) from a seeded uniform source. */
function normal(u: () => number): () => number {
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

/**
 * A seeded path sampled every `stepSecs`: a driftless random walk at `sigma` (annualised), plus
 * independent noise of `noisePct` (% standard deviation, in log terms) on each sample, the way a mark
 * jitters around the price inside a minute.
 */
function noisyPath(o: { secs: number; stepSecs: number; sigma: number; noisePct: number; seed: number }): PriceSample[] {
  const z = normal(rng(o.seed));
  const perStep = o.sigma * Math.sqrt(o.stepSecs / SECONDS_PER_YEAR);
  const log: PriceSample[] = [];
  let x = Math.log(100);
  for (let s = 0; s <= o.secs; s += o.stepSecs) {
    if (s > 0) x += perStep * z();
    recordSample(log, at(s, Math.exp(x + (o.noisePct / 100) * z())), 1e9);
  }
  return log;
}

/** The samples a 15-minute reading at `nowSecs` can use (the whole log works too; this is only faster). */
function around(log: PriceSample[], nowSecs: number): PriceSample[] {
  const lo = (T0 + nowSecs - VOL_WINDOW_SECS - 120) * 1000;
  const hi = (T0 + nowSecs) * 1000;
  let i = 0;
  let j = log.length;
  while (i < j) {
    const k = (i + j) >> 1;
    if (log[k].t < lo) i = k + 1;
    else j = k;
  }
  let e = i;
  while (e < log.length && log[e].t <= hi) e++;
  return log.slice(i, e);
}

/** Every whole-minute reading from minute 16 to the end of the path. */
function readings(log: PriceSample[], secs: number, stepSecs: number): number[] {
  const out: number[] = [];
  for (let s = 16 * 60; s <= secs; s += 60) {
    const v = realizedSigma(around(log, s), (T0 + s) * 1000, VOL_WINDOW_SECS, stepSecs);
    if (v != null) out.push(v);
  }
  return out;
}

/** √(mean σ̂²): realized variance is unbiased, so this converges on √(σ² + 2v·year/Δt). */
const rms = (xs: number[]) => Math.sqrt(xs.reduce((a, b) => a + b * b, 0) / xs.length);

describe("realized σ on 1-minute returns (decision f)", () => {
  it("steps a minute over a 15-minute window, and reports after about 5 minutes as before", () => {
    expect(VOL_STEP_SECS).toBe(60);
    expect(VOL_WINDOW_SECS).toBe(900);
    expect(VOL_MIN_RETURNS * VOL_STEP_SECS).toBe(300);
    // The 10-second estimator's start-up rule, unchanged.
    expect(VOL_READY_STEPS).toBe(30);
    expect(VOL_READY_STEP_SECS).toBe(10);
  });

  it("reads 1-minute closes: a full log gives 15 returns, and older minutes do not count", () => {
    const r = perMinute(1.2);
    const log: PriceSample[] = [];
    let px = 100;
    // An hour of 2-second samples: 0.4% wiggles every 2 s for 40 minutes, then ±r on each minute.
    for (let s = 0; s <= 3600; s += 2) {
      if (s < 2400) px *= Math.exp((s % 4 === 0 ? 1 : -1) * 0.004);
      else if (s % 60 === 0) px *= Math.exp(((s / 60) % 2 === 0 ? 1 : -1) * r);
      recordSample(log, at(s, px), 1e9);
    }
    expect(realizedSigma(log, (T0 + 3600) * 1000)).toBeCloseTo(1.2, 6);
  });

  it("only whole minutes count, so the figure holds still between minute boundaries", () => {
    const log = noisyPath({ secs: 1800, stepSecs: 3, sigma: 0.8, noisePct: 0.02, seed: 7 });
    const a = realizedSigma(log, (T0 + 1500) * 1000);
    expect(a).not.toBeNull();
    for (const extra of [1, 17, 42, 59]) expect(realizedSigma(log, (T0 + 1500 + extra) * 1000)).toBe(a);
    expect(realizedSigma(log, (T0 + 1560) * 1000)).not.toBe(a);
  });

  it("reports once it has VOL_MIN_RETURNS 1-minute returns and the old start-up rule's 30 steps of 10 s", () => {
    const r = perMinute(0.9);
    const log = minuteTicks(Array.from({ length: 8 }, (_, m) => 100 * Math.exp((m % 2) * r)));
    // At 4:59 there are 34 steps of 10 s but only 4 whole-minute returns...
    expect(realizedSigma(log, (T0 + 4 * 60 + 59) * 1000)).toBeNull();
    // ...and at 5:00, 5.
    expect(realizedSigma(log, (T0 + 5 * 60) * 1000)).toBeCloseTo(0.9, 6);
    // Seven whole-minute returns from one price a minute: 7 steps, not 30, so no figure (as before).
    const sparse = log.filter((s) => (s.t / 1000 - T0 + 5) % 60 === 0);
    expect(sparse).toHaveLength(8);
    expect(realizedSigma(sparse, (T0 + 7 * 60) * 1000)).toBeNull();
  });

  it("a gap in the log is one longer return, weighed by its length", () => {
    const r = perMinute(0.7);
    const prices: (number | undefined)[] = [];
    let px = 100;
    for (let m = 0; m <= 15; m++) {
      // Minutes 6–8 have no tick: the move from minute 5 to minute 9 spans 4 minutes, so it is 2r (√4 · r).
      if (m >= 6 && m <= 8) {
        prices.push(undefined);
        continue;
      }
      px *= Math.exp((m % 2 === 0 ? 1 : -1) * (m === 9 ? 2 : 1) * r);
      prices.push(px);
    }
    expect(realizedSigma(minuteTicks(prices), (T0 + 900) * 1000)).toBeCloseTo(0.7, 6);
  });

  it("a close a few seconds after the one before is skipped, not read as a short return", () => {
    const r = perMinute(0.7);
    const prices: (number | undefined)[] = [];
    let px = 100;
    for (let m = 0; m <= 15; m++) {
      if (m === 7) {
        prices.push(undefined);
        continue;
      }
      // Minute 8's close is read against minute 6's: a 2-minute move of √2 · r.
      px *= Math.exp((m % 2 === 0 ? 1 : -1) * (m === 8 ? Math.SQRT2 : 1) * r);
      prices.push(px);
    }
    const log = minuteTicks(prices);
    // Minute 7's only tick, 8 s after minute 6's close (6:00 − 5 s) and 1% off the path: a close, but too soon.
    const m6 = prices[6]!;
    log.push(at(6 * 60 + 3, m6 * 1.01));
    log.sort((a, b) => a.t - b.t);
    expect(realizedSigma(log, (T0 + 900) * 1000)).toBeCloseTo(0.7, 6);
  });

  it("a real move reads the same at 10-second and 1-minute steps: the change does not hide volatility", () => {
    const secs = 12 * 3600;
    const log = noisyPath({ secs, stepSecs: 2, sigma: 1.9, noisePct: 0, seed: 11 });
    const at60 = rms(readings(log, secs, 60));
    const at10 = rms(readings(log, secs, 10));
    expect(at60 / 1.9).toBeGreaterThan(0.93);
    expect(at60 / 1.9).toBeLessThan(1.07);
    expect(at60 / at10).toBeGreaterThan(0.93);
    expect(at60 / at10).toBeLessThan(1.07);
    // SOL at 1.9 is still CRISIS (2.2x its 0.85 base).
    expect(volLevel(at60, DEFAULT_VOL.SOL)).toBe("CRISIS");
  });

  for (const sym of ["SOL", "BTC", "ETH"] as const) {
    it(`sub-minute noise no longer inflates the ${sym} ratio into a pause`, () => {
      // A calm market (true 1-minute σ at 0.7× the base) and a 0.05% per-sample jitter: about the size
      // that read live SOL at 1.0–1.35 on 10-second steps while its 1-minute σ was near 0.57.
      const base = DEFAULT_VOL[sym];
      const sigma = 0.7 * base;
      const secs = 12 * 3600;
      const log = noisyPath({ secs, stepSecs: 2, sigma, noisePct: 0.05, seed: 3 });
      const r10 = readings(log, secs, 10);
      const r60 = readings(log, secs, 60);
      const at10 = rms(r10);
      const at60 = rms(r60);
      // The noise term 2v·year/Δt: 1.58 at 10 s, 0.26 at 60 s (v = 0.0005²), a sixth.
      const noise10 = at10 ** 2 - sigma ** 2;
      const noise60 = at60 ** 2 - sigma ** 2;
      expect(noise10 / noise60).toBeGreaterThan(4.5);
      expect(noise10 / noise60).toBeLessThan(7.5);
      // On 10-second steps the noise alone reads ELEVATED or worse (no live 24h cover); on 1-minute
      // steps the market reads as the calm market it is.
      expect(at10 / base).toBeGreaterThan(RISK.ELEVATED_X);
      expect(at60 / base).toBeLessThan(1.25);
      const share = (xs: number[], lv: Regime[]) => xs.filter((x) => lv.includes(volLevel(x, base)!)).length / xs.length;
      expect(share(r10, ["ELEVATED", "CRISIS"])).toBeGreaterThan(0.5);
      expect(share(r60, ["CRISIS"])).toBe(0);
    });
  }

  it("the calm-minutes rule still clears a CRISIS: 20 minutes in a row under the ELEVATED line", () => {
    const base = DEFAULT_VOL.SOL;
    const wild = perMinute(base * 3);
    const calm = perMinute(base * 0.5);
    const log: PriceSample[] = [];
    let px = 100;
    let mark: VolMark | null = null;
    let crisisAt: number | null = null;
    let calmAt: number | null = null;
    let normalAt: number | null = null;
    // 20 wild minutes, then calm ones: a tick every 2 seconds, each minute's move on the minute. Each
    // tick records its price in the keeper's 65-minute log and reads it, as keeper/pull.ts does.
    for (let s = 0; s <= 90 * 60; s += 2) {
      if (s > 0 && s % 60 === 0) px *= Math.exp(((s / 60) % 2 === 0 ? 1 : -1) * (s <= 20 * 60 ? wild : calm));
      recordSample(log, at(s, px));
      const lvl = volLevel(realizedSigma(log, (T0 + s) * 1000), base);
      mark = nextVolMark(mark, lvl, T0 + s);
      if (mark?.level === "CRISIS" && crisisAt == null) crisisAt = s;
      if (crisisAt != null && calmAt == null && lvl === "NORMAL") calmAt = s;
      if (crisisAt != null && normalAt == null && mark?.level === "NORMAL") normalAt = s;
    }
    // CRISIS once there are 5 returns (minute 5), at 3x base.
    expect(crisisAt).toBe(5 * 60);
    // Back under the line at minute 32, with 3 wild minutes of 15 left in the window (1.41x)...
    expect(calmAt).toBe(32 * 60);
    // ...and the CRISIS clears CRISIS_CLEAR_SECS (5 + 15 = 20 minutes) later, no sooner.
    expect(normalAt! - calmAt!).toBe(CRISIS_CLEAR_SECS);
  });
});

import { describe, expect, it } from "vitest";
import {
  checkTouch,
  seedPriceBps,
  touchProbability,
  updateExtremes,
  SEED_BPS_MAX,
  SEED_BPS_MIN,
} from "@/lib/engine/barrier";
import { policyStatus } from "@/lib/engine/policy";
import { decodeTouchMemo, encodeTouchMemo } from "@/lib/engine/proof";
import { applyCandles, applySample, applySimWick } from "@keeper/watcher";
import type { StoredMarket } from "@keeper/store";

describe("touch probability (reflection principle)", () => {
  it("matches 2·Φ(−|ln(S/K)|/(σ√T)) for the 5m Fast −0.25% bucket", () => {
    // σ√T = 0.85·√(300/31,536,000) ≈ 0.002622; d ≈ 0.9547; 2Φ(−d) ≈ 0.3397
    expect(touchProbability(100, 99.75, 0.85, 300)).toBeCloseTo(0.34, 2);
  });

  it("is 1 at the barrier and falls as the barrier moves away", () => {
    expect(touchProbability(100, 100, 0.85, 300)).toBeCloseTo(1, 6);
    const near = touchProbability(100, 97, 0.85, 3600);
    const far = touchProbability(100, 88, 0.85, 3600);
    expect(near).toBeGreaterThan(far);
  });

  it("rises with the window and is symmetric in log space", () => {
    expect(touchProbability(100, 95, 0.85, 86_400)).toBeGreaterThan(touchProbability(100, 95, 0.85, 3600));
    expect(touchProbability(100, 95, 0.85, 3600)).toBeCloseTo(touchProbability(100, 100 / 0.95, 0.85, 3600), 6);
  });

  it("clamps the seed price to 3%..95%", () => {
    expect(seedPriceBps(100, 96, 0.85, 300)).toBe(SEED_BPS_MIN); // a −4% move in 5 minutes is ~0
    expect(seedPriceBps(100, 99.999, 0.85, 86_400)).toBe(SEED_BPS_MAX);
    const mid = seedPriceBps(100, 97, 0.85, 86_400);
    expect(mid).toBeGreaterThan(SEED_BPS_MIN);
    expect(mid).toBeLessThan(SEED_BPS_MAX);
  });
});

describe("touch rule (conservative, protects the insured)", () => {
  it("DN touches on the LOWEST of mark/oracle", () => {
    const r = checkTouch("DN", 68, { mark: 67.99, oracle: 68.4 })!;
    expect(r.touched).toBe(true);
    expect(r.source).toBe("phoenix-mark");
    expect(checkTouch("DN", 68, { mark: 68.2, oracle: 67.9 })!.source).toBe("phoenix-oracle");
    expect(checkTouch("DN", 68, { mark: 68.01, oracle: 68.4 })!.touched).toBe(false);
  });

  it("UP touches on the HIGHEST of mark/oracle", () => {
    expect(checkTouch("UP", 75, { mark: 74.2, oracle: 75 })!.touched).toBe(true);
    expect(checkTouch("UP", 75, { mark: 74.2, oracle: 74.99 })!.touched).toBe(false);
  });

  it("uses Pyth when present, but skips a tick whose conf/price exceeds 2%", () => {
    expect(checkTouch("DN", 68, { mark: 68.5, oracle: 68.5, pyth: 67.9, pythConf: 0.05 })!.source).toBe("pyth");
    const wide = checkTouch("DN", 68, { mark: 68.5, oracle: 68.5, pyth: 60, pythConf: 3 })!;
    expect(wide.touched).toBe(false);
  });

  it("returns null with no usable price", () => {
    expect(checkTouch("DN", 68, { mark: NaN, oracle: 0 })).toBeNull();
  });

  it("tracks running extremes", () => {
    let e = updateExtremes({ minPx: null, maxPx: null }, 70, 70.2);
    e = updateExtremes(e, 69.5, 69.9);
    e = updateExtremes(e, 70.4, 70.6);
    expect(e).toEqual({ minPx: 69.5, maxPx: 70.6 });
  });
});

const market = (over: Partial<StoredMarket> = {}): StoredMarket => ({
  pda: "Pda1111111111111111111111111111111111111111",
  marketId: 1,
  name: "ABG:SOL:DN:68.0000:2000000300:D",
  symbol: "SOL",
  dir: "DN",
  strike: 68,
  endTs: 2_000_000_300,
  demo: true,
  createdAt: 2_000_000_000,
  minPx: null,
  maxPx: null,
  samples: 0,
  touch: null,
  resolved: null,
  ...over,
});

describe("watcher", () => {
  it("stamps exactly one proof, on the first touching sample", () => {
    const m = market();
    const tick = (mark: number) => ({ symbol: "SOL" as const, mark, oracle: mark + 0.02, ts: Date.now() });
    expect(applySample(m, tick(70), 2_000_000_010)).toBeNull();
    const proof = applySample(m, tick(67.95), 2_000_000_020)!;
    expect(proof.price).toBe(67.95);
    expect(proof.simulated).toBe(false);
    expect(proof.min).toBe(67.95);
    expect(proof.max).toBe(70.02);
    expect(applySample(m, tick(66), 2_000_000_030)).toBeNull(); // already locked
    expect(m.touch).toBe(proof);
    expect(m.minPx).toBe(66);
  });

  it("a demo wick is labelled simulated and lands in the stored path min/max", () => {
    // Regression: the wick used to write the receipt but leave minPx/maxPx null,
    // so a restart before the next sample lost the path and the policy page showed "—".
    const m = market();
    const proof = applySimWick(m, { mark: 70, oracle: 70.02 }, 2_000_000_010);
    expect(proof.simulated).toBe(true);
    expect(proof.source).toBe("demo-sim");
    expect(proof.price).toBe(67.2); // 4% under spot, already through the 68 strike
    expect(m.touch).toBe(proof);
    expect(m.minPx).toBe(67.2);
    expect(m.maxPx).toBe(70);
    expect(proof.min).toBe(m.minPx);
    expect(proof.max).toBe(m.maxPx);
  });

  it("a demo wick never stops short of the strike, in either direction", () => {
    const dn = market({ strike: 60 });
    expect(applySimWick(dn, { mark: 70, oracle: 70 }, 2_000_000_010).price).toBe(60);
    const up = market({ dir: "UP", strike: 80, name: "ABG:SOL:UP:80.0000:2000000300:D" });
    expect(applySimWick(up, { mark: 70, oracle: 70 }, 2_000_000_010).price).toBe(80);
    expect(up.maxPx).toBe(80);
    expect(up.minPx).toBe(70);
  });

  it("a demo wick keeps earlier real extremes", () => {
    const m = market();
    applySample(m, { symbol: "SOL", mark: 72, oracle: 72.1, ts: Date.now() }, 2_000_000_005);
    applySimWick(m, { mark: 70, oracle: 70 }, 2_000_000_010);
    expect(m.maxPx).toBe(72.1);
    expect(m.minPx).toBe(67.2);
  });

  it("ignores samples after endTs", () => {
    const m = market();
    expect(applySample(m, { symbol: "SOL", mark: 60, oracle: 60, ts: Date.now() }, 2_000_000_301)).toBeNull();
    expect(m.touch).toBeNull();
  });

  it("back-fills from 1m mark candles, but only candles wholly inside the window", () => {
    const m = market({ createdAt: 2_000_000_030 });
    const c = (startSecs: number, lo: number, hi: number) => ({ time: startSecs * 1000, markLow: lo, markHigh: hi });
    // minute [0,60) starts before the pool existed: its low must NOT count
    const before = applyCandles(m, [c(2_000_000_000, 60, 70)], 2_000_000_290);
    expect(before).toBeNull();
    expect(m.touch).toBeNull();
    // minute [60,120) is inside the window and dips through K
    const proof = applyCandles(m, [c(2_000_000_060, 67.5, 69.9)], 2_000_000_290)!;
    expect(proof.price).toBe(67.5);
    expect(m.minPx).toBe(67.5);
    // a candle that runs past endTs is ignored too
    const m2 = market();
    expect(applyCandles(m2, [c(2_000_000_280, 1, 2)], 2_000_000_400)).toBeNull();
  });
});

describe("touch proof memo", () => {
  it("round-trips through the on-chain receipt format", () => {
    const m = market();
    const proof = {
      price: 67.95,
      source: "phoenix-mark" as const,
      ts: 2_000_000_020,
      mark: 67.95,
      oracle: 68.01,
      min: 67.95,
      max: 70.02,
      simulated: false,
    };
    const memo = encodeTouchMemo(m, proof);
    expect(new TextEncoder().encode(memo).length).toBeLessThan(400);
    // RPC returns memos as "[len] text"
    const decoded = decodeTouchMemo(`[${memo.length}] ${memo}`)!;
    expect(decoded.name).toBe(m.name);
    expect(decoded.proof).toEqual({ ...proof, pyth: undefined });
  });

  it("keeps the simulated flag and rejects unrelated memos", () => {
    const m = market();
    const memo = encodeTouchMemo(m, {
      price: 65.3, source: "demo-sim", ts: 1, mark: 68, oracle: 68, min: 65.3, max: 68, simulated: true,
    });
    expect(decodeTouchMemo(memo)!.proof.simulated).toBe(true);
    expect(decodeTouchMemo("gm")).toBeNull();
  });
});

describe("policy lifecycle", () => {
  const r = { endTs: 1000 };
  it("walks ACTIVE → TRIGGERED → SETTLING → CLAIMABLE → CLAIMED", () => {
    const touch = { price: 1, source: "phoenix-mark" as const, ts: 1, mark: 1, oracle: 1, min: 1, max: 1, simulated: false };
    expect(policyStatus(r, { touch: null, resolved: null, endTs: 1000 }, 500)).toBe("active");
    expect(policyStatus(r, { touch, resolved: null, endTs: 1000 }, 500)).toBe("triggered");
    expect(policyStatus(r, { touch, resolved: null, endTs: 1000 }, 1001)).toBe("settling");
    expect(policyStatus(r, { touch, resolved: { side: "yes", sig: "s", ts: 1002 }, endTs: 1000 }, 1003)).toBe("claimable");
    expect(policyStatus({ ...r, claimSig: "c" }, null, 1003)).toBe("claimed");
  });
  it("expires when resolved NO, and never shows claimable before resolution", () => {
    expect(policyStatus(r, { touch: null, resolved: { side: "no", sig: "s", ts: 1002 }, endTs: 1000 }, 1003)).toBe("expired");
    expect(policyStatus(r, { touch: null, resolved: null, endTs: 1000 }, 1001)).toBe("settling");
    expect(policyStatus({ ...r, exitSig: "x" }, null, 10)).toBe("exited");
  });
});

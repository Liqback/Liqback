import { describe, expect, it } from "vitest";
import { CASHOUT, CASHOUT_COPY } from "@/config/cashout";
import { coverValue, readPoolTrading, readRiskSignals, sellBackErrorCopy, sellBackGate, SELL_MIN_SECS_LEFT } from "@/lib/engine/cover-value";
import { quoteExit, syntheticMarket } from "@/lib/engine/quote";
import { marketState, minOutput, quoteSwap } from "@/lib/pmamm-kit/pm-amm-helpers";
import type { PolicyStatus } from "@/lib/types";

const NOW = 2_000_000_000;
const pool = (bps = 1200, seedUsdc = 1000, durationSecs = 300) => syntheticMarket({ seedUsdc, priceBps: bps, durationSecs, now: NOW });

describe("cover value meter", () => {
  it("is exactly quoteSwap(yesToUsdc) on the policy's YES, 2% fee included, to the raw unit", () => {
    for (const yes of [1_000_000, 25_000_000, 137_420_000]) {
      for (const t of [NOW, NOW + 60, NOW + 200]) {
        const m = pool();
        const v = coverValue(m, yes, t)!;
        const q = quoteSwap(m, "yesToUsdc", yes, t);
        expect(v.valueRaw).toBe(q.out);
        expect(v.feeRaw).toBe(q.fee);
        // The fee is 2% of the curve's gross output, taken off what the holder receives.
        expect(v.feeRaw).toBe(Math.floor(((v.valueRaw + v.feeRaw) * 200) / 10_000));
        // The sell-back button sends exactly this floor (1% slippage), the same as the exit path.
        expect(v.minOutRaw).toBe(minOutput(q, CASHOUT.SELL_SLIPPAGE_BPS));
        expect(v.minOutRaw).toBe(quoteExit(m, yes, t).minOutRaw);
      }
    }
  });

  it("carries the pool's market-implied touch chance from marketState", () => {
    const m = pool(2500);
    const v = coverValue(m, 10_000_000, NOW + 30)!;
    expect(v.touchChance).toBeCloseTo(marketState(m, NOW + 30).price, 12);
    expect(v.touchChance).toBeCloseTo(0.25, 2);
  });

  it("is worth less than the payout before a touch, and rises with the pool's price", () => {
    const low = coverValue(pool(800), 50_000_000, NOW)!;
    const high = coverValue(pool(6000), 50_000_000, NOW)!;
    expect(low.valueRaw).toBeLessThan(50_000_000);
    expect(high.valueRaw).toBeGreaterThan(low.valueRaw);
    expect(high.valueRaw).toBeLessThan(50_000_000);
  });

  it("has no value to show once the pool has expired or resolved, or for no YES (never a made-up zero)", () => {
    expect(coverValue(pool(), 10_000_000, NOW + 300)).toBeNull();
    expect(coverValue({ ...pool(), resolved: true, winningSide: 1 } as ReturnType<typeof pool>, 10_000_000, NOW)).toBeNull();
    expect(coverValue(pool(), 0, NOW)).toBeNull();
    expect(coverValue(null, 10_000_000, NOW)).toBeNull();
  });
});

describe("sell back: open on an armed policy while its pool trades, closed once the pool stops", () => {
  const base = { status: "active" as PolicyStatus, ownsWallet: true, secondsLeft: 200, pool: { closed: null } };

  it("is open in ACTIVE on a pool that still trades", () => {
    expect(sellBackGate(base)).toEqual({ ok: true });
    expect(sellBackGate({ ...base, pool: undefined })).toEqual({ ok: true });
  });

  it("is closed in TRIGGERED: the keeper pulls the pool on a touch, so the claim at expiry is what pays", () => {
    const g = sellBackGate({ ...base, status: "triggered" });
    expect(g).toMatchObject({ ok: false, code: "touched" });
    expect(!g.ok && g.reason).toMatch(/claimable at expiry/);
    // The keeper market can show the touch before the policy's status catches up.
    expect(sellBackGate({ ...base, pool: { closed: "touched" } })).toMatchObject({ ok: false, code: "touched" });
  });

  it("is closed on a pool the keeper pulled its liquidity from, with the expiry payout said instead", () => {
    for (const closed of ["pulled", "halted"] as const) {
      const g = sellBackGate({ ...base, pool: { closed } });
      expect(g).toMatchObject({ ok: false, code: closed });
      expect(!g.ok && g.reason).toBe(CASHOUT_COPY.pausedLine);
    }
    expect(CASHOUT_COPY.pausedLine).toMatch(/claimable at expiry/);
  });

  it("is not closed by a keeper-wide sales halt or by any regime, CRISIS included, while the pool trades", () => {
    for (const regime of ["NORMAL", "ELEVATED", "CRISIS", null] as const) {
      for (const salesHalted of [true, false]) {
        expect(sellBackGate({ ...base, risk: { regime, salesHalted, haltReason: salesHalted ? "volatility" : null } })).toEqual({ ok: true });
      }
    }
  });

  it("is closed after the window, when settled, for another wallet's policy, and in the last seconds", () => {
    for (const status of ["settling", "claimable", "claimed", "expired", "exited"] as PolicyStatus[]) {
      expect(sellBackGate({ ...base, status })).toMatchObject({ ok: false, code: "window" });
    }
    expect(sellBackGate({ ...base, ownsWallet: false })).toMatchObject({ ok: false, code: "wallet" });
    expect(sellBackGate({ ...base, secondsLeft: SELL_MIN_SECS_LEFT })).toMatchObject({ ok: false, code: "late" });
    expect(sellBackGate({ ...base, secondsLeft: SELL_MIN_SECS_LEFT + 1 })).toEqual({ ok: true });
  });
});

describe("pool trading state from the keeper market (pull-halt's `pull`, keeper/pull.ts)", () => {
  const landed = { state: "landed", reason: "crisis", requestedAt: 1, landedAt: 2, withdrawSig: "w", redeemSig: null, redeemedUsdc: null };

  it("is open by default and for a market with no touch and no pull", () => {
    for (const m of [null, undefined, {}, { touch: null }, { touch: null, pull: null }, { pull: undefined }, { pull: "landed" }]) {
      expect(readPoolTrading(m)).toEqual({ closed: null });
    }
  });

  it("is closed by a touch, and paused by any keeper pull: halted in the halt zone, pulled for every other reason", () => {
    expect(readPoolTrading({ touch: { price: 1, ts: 1 } })).toEqual({ closed: "touched" });
    expect(readPoolTrading({ touch: null, pull: { ...landed, reason: "halt-zone", distPct: 0.8, haltPct: 1 } })).toEqual({ closed: "halted" });
    for (const reason of ["crisis", "kill-switch", "standing", "manual", "touch"]) {
      expect(readPoolTrading({ touch: null, pull: { ...landed, reason } })).toEqual({ closed: "pulled" });
    }
    // A pull still landing after a touch: /state withholds the touch and the reason, and sell-back pauses.
    expect(readPoolTrading({ touch: null, pull: { ...landed, state: "pending", reason: null, landedAt: null } })).toEqual({ closed: "pulled" });
    // The keeper had no shares to pull: still no sell-back, as pull-halt's page sells no cover from it.
    expect(readPoolTrading({ pull: { ...landed, state: "none" } })).toEqual({ closed: "pulled" });
    // A touch wins: the pool pays at expiry, whatever else is set.
    expect(readPoolTrading({ touch: { price: 1 }, pull: landed })).toEqual({ closed: "touched" });
  });

  it("turns a sale refused with InsufficientLiquidity (6004) into plain words, and leaves other errors alone", () => {
    expect(sellBackErrorCopy("InsufficientLiquidity")).toBe(CASHOUT_COPY.pulledError);
    expect(sellBackErrorCopy("insufficientLiquidity")).toBe(CASHOUT_COPY.pulledError);
    for (const other of ["SlippageExceeded", "InsufficientOutput", "MarketExpired", "", null, undefined]) {
      expect(sellBackErrorCopy(other)).toBeNull();
    }
    expect(CASHOUT_COPY.pulledError).toMatch(/Nothing was sold/);
  });
});

describe("risk signals from the keeper (pull-halt's crisis pause per asset, P0-3 regime; safe defaults)", () => {
  it("reads regime and halt when present, and says nothing when absent or malformed", () => {
    expect(readRiskSignals({ regime: "CRISIS", haltReason: "volatility" })).toEqual({ regime: "CRISIS", salesHalted: true, haltReason: "volatility" });
    expect(readRiskSignals({ regime: "NORMAL" })).toEqual({ regime: "NORMAL", salesHalted: false, haltReason: null });
    expect(readRiskSignals({})).toEqual({ regime: null, salesHalted: false, haltReason: null });
    expect(readRiskSignals(null)).toEqual({ regime: null, salesHalted: false, haltReason: null });
    expect(readRiskSignals({ regime: "PANIC", haltReason: 7 })).toEqual({ regime: null, salesHalted: false, haltReason: null });
  });

  it("reads a crisis pause on the asset asked about, and only that asset", () => {
    const keeper = { risk: { SOL: { sigmaEff: 1.2, realizedSigma: 0.9, crisis: { movePct: 6.24, feed: "mark", calmAt: 1 } }, BTC: { sigmaEff: 0.55, realizedSigma: null, crisis: null } } };
    expect(readRiskSignals(keeper, "SOL")).toEqual({ regime: null, salesHalted: true, haltReason: "SOL moved 6.2% within 5 minutes" });
    expect(readRiskSignals(keeper, "BTC")).toEqual({ regime: null, salesHalted: false, haltReason: null });
    expect(readRiskSignals(keeper, "ETH")).toEqual({ regime: null, salesHalted: false, haltReason: null });
    expect(readRiskSignals(keeper)).toEqual({ regime: null, salesHalted: false, haltReason: null });
    expect(readRiskSignals({ risk: { SOL: { crisis: {} } } }, "SOL")).toEqual({ regime: null, salesHalted: true, haltReason: "SOL is in a crisis pause" });
    expect(readRiskSignals({ risk: "x" }, "SOL")).toEqual({ regime: null, salesHalted: false, haltReason: null });
  });
});

describe("copy rules", () => {
  it("never promises an instant full payout; the expiry claim stays as the exact alternative", () => {
    const all = Object.values(CASHOUT_COPY).join(" ");
    expect(all).not.toMatch(/instant full payout|guarantee|risk-free/i);
    expect(CASHOUT_COPY.claimLine).toMatch(/claimable at expiry/);
    expect(CASHOUT_COPY.meterSub).toBe("What the pool would pay you today.");
    expect(CASHOUT_COPY.sellPrompt).toBe("Changed your mind? Sell this cover back to the pool.");
  });
});

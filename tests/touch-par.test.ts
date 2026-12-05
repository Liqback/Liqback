import { afterEach, describe, expect, it } from "vitest";
import { phiInv } from "@pm-amm/sdk/math";
import { CASHOUT } from "@/config/cashout";
import { syntheticMarket } from "@/lib/engine/quote";
import { liquidityPullAllowed, parKey, planTouchPar, priceAfterYesBuy, type ParPlanInput } from "@/lib/engine/touch-par";
import { marketState, quoteSwap } from "@/lib/pmamm-kit/pm-amm-helpers";
import { parPrecheck } from "@keeper/touch-par-state";
import type { StoredMarket } from "@keeper/store";

const NOW = 2_000_000_000;
const usdc = (n: number) => Math.round(n * 1_000_000);
/** A touched-looking pool: $50 seed, priced at `bps`, five minutes left. */
const pool = (bps = 1750, seedUsdc = 50) => syntheticMarket({ seedUsdc, priceBps: bps, durationSecs: 300, now: NOW });

const input = (over: Partial<ParPlanInput> = {}): ParPlanInput => ({
  market: pool(),
  pda: "Pool1111111111111111111111111111111111111111",
  endTs: NOW + 300,
  demo: false,
  touch: { simulated: false },
  now: NOW + 3,
  outsideYesRaw: usdc(10_000),
  vaultRaw: usdc(20_000),
  keeperUsdcRaw: usdc(100_000),
  keeperFloorRaw: usdc(50),
  otherLpShares: 0,
  doneKeys: new Set(),
  enabled: true,
  ...over,
});

describe("priceAfterYesBuy follows the program's curve", () => {
  it("is the current price for no input and rises with the input toward 1", () => {
    const m = pool();
    const p0 = marketState(m, NOW + 3).price;
    expect(priceAfterYesBuy(m, 0, NOW + 3)).toBeCloseTo(p0, 12);
    let last = p0;
    for (const a of [1, 5, 20, 50, 200]) {
      const p = priceAfterYesBuy(m, usdc(a), NOW + 3);
      expect(p).toBeGreaterThan(last);
      expect(p).toBeLessThan(1);
      last = p;
    }
    expect(last).toBeGreaterThan(0.99);
    expect(priceAfterYesBuy(m, usdc(1_000_000), NOW + 3)).toBeLessThanOrEqual(1);
  });

  it("agrees with quoteSwap: the YES paid out is what the curve releases to reach that price", () => {
    const m = pool();
    const t = NOW + 3;
    const s = marketState(m, t);
    for (const a of [3, 12, 40]) {
      const amountIn = usdc(a);
      const dIn = amountIn - Math.floor((amountIn * 200) / 10_000);
      const u2 = phiInv(priceAfterYesBuy(m, amountIn, t));
      const y2 = s.y + dIn;
      const x2 = y2 - s.lEff * u2;
      const expected = dIn + (s.x - x2);
      // Within $0.0001 on trades of $3–$40: the inverse normal CDF round trip, nothing more.
      expect(Math.abs(quoteSwap(m, "usdcToYes", amountIn, t).out - expected)).toBeLessThan(100);
    }
  });
});

describe("planTouchPar", () => {
  it("with room to spare, spends the least that lifts the pool to TOUCH_PAR_BPS", () => {
    const plan = planTouchPar(input());
    expect(plan.kind).toBe("trade");
    if (plan.kind !== "trade") return;
    const target = CASHOUT.TOUCH_PAR_BPS / 10_000;
    expect(plan.priceBefore).toBeLessThan(target);
    expect(plan.priceAfter).toBeGreaterThanOrEqual(target);
    expect(plan.capBinding).toBe(false);
    // Tight: a little less does not reach the target.
    expect(priceAfterYesBuy(pool(), plan.usdcInRaw - Math.ceil(plan.usdcInRaw / 2000), NOW + 3)).toBeLessThan(target);
    // The swap carries the same 1% slippage floor as every other swap.
    expect(plan.minOutRaw).toBe(Math.floor((plan.expectedOutRaw * 9_900) / 10_000));
    expect(plan.expectedOutRaw).toBe(quoteSwap(pool(), "usdcToYes", plan.usdcInRaw, NOW + 3).out);
    expect(plan.key).toBe(parKey(input().pda, input().endTs));
  });

  it("never spends more than TOUCH_PAR_BUDGET_FRAC of the YES held outside the pool", () => {
    const plan = planTouchPar(input({ outsideYesRaw: usdc(25), vaultRaw: usdc(80) }));
    expect(plan.kind).toBe("trade");
    if (plan.kind !== "trade") return;
    expect(plan.capRaw).toBe(Math.floor(CASHOUT.TOUCH_PAR_BUDGET_FRAC * usdc(25)));
    expect(plan.usdcInRaw).toBe(plan.capRaw);
    expect(plan.capBinding).toBe(true);
    expect(plan.priceAfter).toBeLessThan(CASHOUT.TOUCH_PAR_BPS / 10_000);
  });

  it("never spends more than the vault's headroom over what outside holders are owed", () => {
    const plan = planTouchPar(input({ outsideYesRaw: usdc(25), vaultRaw: usdc(31) }));
    expect(plan.kind).toBe("trade");
    if (plan.kind !== "trade") return;
    expect(plan.capRaw).toBe(usdc(6));
    expect(plan.usdcInRaw).toBeLessThanOrEqual(usdc(6));
    expect(planTouchPar(input({ outsideYesRaw: usdc(25), vaultRaw: usdc(25) }))).toMatchObject({ kind: "skip", reason: "no-headroom" });
  });

  it("leaves the keeper its floor, or does not trade", () => {
    const ok = planTouchPar(input());
    if (ok.kind !== "trade") throw new Error("expected a trade");
    const justEnough = planTouchPar(input({ keeperUsdcRaw: ok.usdcInRaw + usdc(50) }));
    expect(justEnough.kind).toBe("trade");
    expect(planTouchPar(input({ keeperUsdcRaw: ok.usdcInRaw + usdc(50) - 1 }))).toMatchObject({ kind: "skip", reason: "keeper-floor" });
  });

  it("is idempotent by marketPda:endTs: a traded key is never traded again", () => {
    const key = parKey(input().pda, input().endTs);
    expect(planTouchPar(input({ doneKeys: new Set([key]) }))).toMatchObject({ kind: "skip", reason: "already-done" });
    // The same pool address with another endTs is another key (a different pool generation).
    expect(planTouchPar(input({ doneKeys: new Set([parKey(input().pda, NOW + 999)]) })).kind).toBe("trade");
  });

  it("never trades a :D demo pool, whatever else is true", () => {
    for (const touch of [{ simulated: true }, { simulated: false }]) {
      expect(planTouchPar(input({ demo: true, touch, acceptSimulatedTouch: true }))).toMatchObject({ kind: "skip", reason: "demo-pool" });
    }
  });

  it("needs a recorded touch, and a real one unless a probe accepts a simulated one explicitly", () => {
    expect(planTouchPar(input({ touch: null }))).toMatchObject({ kind: "skip", reason: "not-touched" });
    expect(planTouchPar(input({ touch: { simulated: true } }))).toMatchObject({ kind: "skip", reason: "simulated-touch" });
    expect(planTouchPar(input({ touch: { simulated: true }, acceptSimulatedTouch: true })).kind).toBe("trade");
  });

  it("does nothing when switched off, with no holders, beside other underwriters, near par, or at the bell", () => {
    expect(planTouchPar(input({ enabled: false }))).toMatchObject({ kind: "skip", reason: "disabled" });
    expect(planTouchPar(input({ outsideYesRaw: 0 }))).toMatchObject({ kind: "skip", reason: "no-holders" });
    expect(planTouchPar(input({ otherLpShares: 1 }))).toMatchObject({ kind: "skip", reason: "shared-pool" });
    expect(planTouchPar(input({ market: pool(9450) }))).toMatchObject({ kind: "skip", reason: "near-par" });
    expect(planTouchPar(input({ now: NOW + 300 - CASHOUT.TOUCH_PAR_MIN_SECS_LEFT + 1 }))).toMatchObject({ kind: "skip", reason: "too-late" });
  });

  it("does nothing on a resolved pool", () => {
    const resolved = { ...pool(), resolved: true, winningSide: 1 } as typeof pool extends () => infer M ? M : never;
    expect(planTouchPar(input({ market: resolved }))).toMatchObject({ kind: "skip", reason: "resolved" });
  });
});

describe("R-GUARD-2 never strands holders", () => {
  it("a touched pool with holders keeps its liquidity; untouched or empty pools may be pulled", () => {
    expect(liquidityPullAllowed({ touched: true, outsideYesRaw: 1 })).toBe(false);
    expect(liquidityPullAllowed({ touched: true, outsideYesRaw: 0 })).toBe(true);
    expect(liquidityPullAllowed({ touched: false, outsideYesRaw: usdc(100) })).toBe(true);
  });
});

describe("keeper pull-to-par precheck: the refusals that need no chain read", () => {
  const g = globalThis as unknown as { __airbagStore?: { data: unknown; dirty: boolean } };
  const market = (over: Partial<StoredMarket> = {}): StoredMarket => ({
    pda: "Pool1111111111111111111111111111111111111111",
    marketId: 1,
    name: "ABG:SOL:DN:50.0000:2000000300",
    symbol: "SOL",
    dir: "DN",
    strike: 50,
    endTs: NOW + 300,
    demo: false,
    createdAt: NOW,
    minPx: 49,
    maxPx: 52,
    samples: 3,
    touch: { price: 50, source: "phoenix-mark", ts: NOW + 60, mark: 50, oracle: 50.1, min: 49, max: 52, simulated: false },
    resolved: null,
    ...over,
  });
  const useStore = (markets: StoredMarket[]) => {
    g.__airbagStore = {
      data: { version: 1, markets: Object.fromEntries(markets.map((m) => [m.pda, m])), events: [], lastTickTs: null, lastDiscoverMs: 0, lastFaucetMs: 0, gas: {}, gasLifetime: {}, rate: {} },
      dirty: false,
    };
  };
  afterEach(() => {
    delete g.__airbagStore;
  });

  it("a second tick after a sent trade does not trade again", () => {
    const m = market();
    (m as StoredMarket & { par: unknown }).par = { key: parKey(m.pda, m.endTs), state: "sent", attempts: 1, ts: NOW + 61, usdcInRaw: 1, minOutRaw: 1, priceBefore: 0.2, priceAfter: 0.95, capBinding: false, sig: "x" };
    useStore([m]);
    expect(parPrecheck(m, { enabled: true })).toBe("already-done");
  });

  it("a send that timed out is never retried (it may have landed); a program refusal may be, once", () => {
    const m = market();
    const rec = { key: parKey(m.pda, m.endTs), attempts: 1, ts: NOW + 61, usdcInRaw: 1, minOutRaw: 1, priceBefore: 0.2, priceAfter: 0.95, capBinding: false };
    (m as StoredMarket & { par: unknown }).par = { ...rec, state: "sent", error: "timed out" };
    useStore([m]);
    expect(parPrecheck(m, { enabled: true })).toBe("already-done");
    // Refused by the program on the first try: the pool may be planned again.
    (m as StoredMarket & { par: unknown }).par = { ...rec, state: "failed", error: "SlippageExceeded", attempts: 1 };
    expect(parPrecheck(m, { enabled: true })).toBeNull();
    // ...but not after TOUCH_PAR_MAX_ATTEMPTS.
    (m as StoredMarket & { par: unknown }).par = { ...rec, state: "failed", error: "SlippageExceeded", attempts: CASHOUT.TOUCH_PAR_MAX_ATTEMPTS };
    expect(parPrecheck(m, { enabled: true })).toBe("already-done");
  });

  it("a pool it decided not to trade is not re-read on every tick", () => {
    const m = market();
    (m as StoredMarket & { parCheck: unknown }).parCheck = { key: parKey(m.pda, m.endTs), reason: "keeper-floor", atMs: 1_000_000 };
    useStore([m]);
    expect(parPrecheck(m, { enabled: true }, 1_000_000 + CASHOUT.TOUCH_PAR_RECHECK_MS - 1)).toBe("keeper-floor");
    expect(parPrecheck(m, { enabled: true }, 1_000_000 + CASHOUT.TOUCH_PAR_RECHECK_MS)).toBeNull();
  });

  it("demo pools, simulated touches, untouched and resolved pools, and the off switch", () => {
    useStore([]);
    expect(parPrecheck(market({ demo: true }), { enabled: true })).toBe("demo-pool");
    expect(parPrecheck(market({ touch: { ...market().touch!, simulated: true, source: "demo-sim" } }), { enabled: true })).toBe("simulated-touch");
    expect(parPrecheck(market({ touch: null }), { enabled: true })).toBe("not-touched");
    expect(parPrecheck(market({ resolved: { side: "yes", sig: null, ts: NOW + 302 } }), { enabled: true })).toBe("resolved");
    expect(parPrecheck(market(), { enabled: false })).toBe("disabled");
  });

  it("ships off: probe V7 failed, so by default neither the keeper check nor the planner trades", () => {
    useStore([]);
    expect(CASHOUT.TOUCH_PAR_ENABLED).toBe(false);
    expect(parPrecheck(market())).toBe("disabled");
    expect(planTouchPar(input({ enabled: undefined }))).toMatchObject({ kind: "skip", reason: "disabled" });
  });
});

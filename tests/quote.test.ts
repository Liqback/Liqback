import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { marketState, quoteSwap } from "@/lib/pmamm-kit/pm-amm-helpers";
import { FRESH_POOL_BRIDGE_SECS, indicativeSeed, quoteCover, SEARCH_STEPS, solvePremium, solvePremiumAtMost, syntheticMarket } from "@/lib/engine/quote";

const NOW = 2_000_000_000;
/** A fresh pool: $1,000 seed at 3% (the floor), 5-minute window. */
const pool = (seedUsdc = 1000, priceBps = 300, durationSecs = 300) =>
  syntheticMarket({ seedUsdc, priceBps, durationSecs, now: NOW });

describe("synthetic pool mirrors the program's first deposit", () => {
  it("max(reserveYes, reserveNo) equals the seed and the price equals the seed price", () => {
    const s = marketState(pool(1000, 300), NOW);
    expect(Math.max(s.x, s.y) / 1e6).toBeCloseTo(1000, 3);
    expect(s.price).toBeCloseTo(0.03, 3);
    expect(s.x).toBeGreaterThan(s.y); // cheap YES ⇒ the pool is long YES
    const even = marketState(pool(500, 5000), NOW);
    expect(even.x / 1e6).toBeCloseTo(500, 3);
    expect(even.y / 1e6).toBeCloseTo(500, 3);
    expect(even.price).toBeCloseTo(0.5, 6);
  });

  it("liquidity decays as √(T−t)", () => {
    const m = pool(1000, 300, 400);
    const start = marketState(m, NOW);
    const later = marketState(m, NOW + 300); // 100 of 400 s left → √(1/4)
    expect(later.x / start.x).toBeCloseTo(0.5, 6);
  });
});

describe("solvePremium (quoteSwap search)", () => {
  it("returns the smallest input that still delivers the target YES", () => {
    const m = pool();
    const target = 200_000_000; // $200 payout
    const sol = solvePremium(m, target, NOW)!;
    expect(sol.outRaw).toBeGreaterThanOrEqual(target);
    // tight: shaving a few cents off the input must miss the target
    const lessIn = sol.premiumRaw - Math.ceil(sol.premiumRaw / 2 ** (SEARCH_STEPS - 2)) - 10;
    expect(quoteSwap(m, "usdcToYes", lessIn, NOW).out).toBeLessThan(target);
    // overshoot is negligible
    expect(sol.outRaw - target).toBeLessThan(target * 0.002);
  });

  it("a premium is a fraction of the payout, never a multiple of it", () => {
    const sol = solvePremium(pool(), 200_000_000, NOW)!;
    expect(sol.premiumRaw).toBeLessThan(200_000_000 * 0.2);
    expect(sol.premiumRaw).toBeGreaterThan(200_000_000 * 0.03); // above spot: fee + impact
  });

  it("includes the 2% fee and a 1% slippage floor", () => {
    const sol = solvePremium(pool(), 100_000_000, NOW)!;
    expect(sol.feeRaw).toBe(Math.floor((sol.premiumRaw * 200) / 10_000));
    expect(sol.minOutRaw).toBe(Math.floor((sol.outRaw * 9900) / 10_000));
  });

  it("is monotonic: more cover costs more, and costs more per dollar (price impact)", () => {
    const m = pool();
    const a = solvePremium(m, 100_000_000, NOW)!;
    const b = solvePremium(m, 400_000_000, NOW)!;
    expect(b.premiumRaw).toBeGreaterThan(a.premiumRaw * 4);
  });

  it("returns null for a pool that cannot fill the order", () => {
    // $5 of depth cannot sell $500 of cover at any price below $1.03
    expect(solvePremium(pool(5), 500_000_000, NOW)).toBeNull();
    expect(solvePremium(pool(), 0, NOW)).toBeNull();
  });
});

describe("quoteCover", () => {
  const input = { marginUsdc: 500, notionalUsd: 12_500, now: NOW };

  it("sizes shares as α·M — never multiplied by spot", () => {
    const q = quoteCover({ ...input, market: pool(5000), alpha: 0.8 })!;
    expect(q.payoutUsdc).toBe(400);
    expect(q.outRaw).toBeGreaterThanOrEqual(400_000_000);
    expect(q.clamped).toBe(false);
  });

  it("derives the headline metrics from the solved premium", () => {
    const q = quoteCover({ ...input, market: pool(5000), alpha: 1 })!;
    expect(q.premiumUsdc).toBeCloseTo(q.premiumRaw / 1e6, 9);
    expect(q.premiumPctOfMargin).toBeCloseTo((q.premiumUsdc / 500) * 100, 9);
    expect(q.payoutMultiple).toBeCloseTo(500 / q.premiumUsdc, 9);
    expect(q.effectiveLeverage).toBeCloseTo(12_500 / (500 + q.premiumUsdc), 9);
    expect(q.avgPrice).toBeGreaterThan(q.poolPrice); // you always pay above spot
    expect(q.poolPrice).toBeCloseTo(0.03, 3);
  });

  it("a deep pool quotes near the 3% floor; a thin one is honest about impact", () => {
    const deep = quoteCover({ ...input, market: pool(20_000), alpha: 1 })!;
    const thin = quoteCover({ ...input, market: pool(600), alpha: 1, maxImpact: Infinity })!;
    expect(deep.premiumPctOfMargin).toBeLessThan(4.5);
    expect(thin.premiumPctOfMargin).toBeGreaterThan(deep.premiumPctOfMargin * 2);
  });

  it("price-move cover sizes against the loss at the trigger, not the margin", () => {
    // $12,500 notional, -2% trigger: the move costs $250. 80% of that is $200.
    const q = quoteCover({ ...input, market: pool(5000), alpha: 0.8, coverBaseUsdc: 250 })!;
    expect(q.payoutUsdc).toBe(200);
    expect(q.requestedUsdc).toBe(200);
    expect(q.coverBaseUsdc).toBe(250);
    expect(q.coverPct).toBeCloseTo(80, 9);
    expect(q.premiumPctOfMargin).toBeCloseTo((q.premiumUsdc / 500) * 100, 9);
    expect(quoteCover({ ...input, market: pool(5000), alpha: 1 })!.coverBaseUsdc).toBe(500);
    expect(quoteCover({ ...input, market: pool(5000), alpha: 1, coverBaseUsdc: 0 })).toBeNull();
  });

  it("respects the server payout cap", () => {
    const q = quoteCover({ ...input, market: pool(5000), alpha: 1, maxPayoutUsdc: 250 })!;
    expect(q.payoutUsdc).toBe(250);
    expect(q.clamped).toBe(true);
  });

  it("at the per-cover cap, the order lands at or under it, never over (finding 11: $500.42 on a $500 cap)", () => {
    const m = pool(5000);
    const cap = 500;
    // Sized at the real time NOW, quoted for a landing 3 s later (as Activate does).
    const q = quoteCover({ ...input, market: m, alpha: 1, coverBaseUsdc: 800, maxPayoutUsdc: cap, now: NOW + 3, capAt: NOW })!;
    expect(q.payoutUsdc).toBe(cap);
    // What the swap buys at every moment it can land (from the quote's own second on): never over the cap.
    for (const t of [NOW, NOW + 1, NOW + 3, NOW + 6, NOW + 20]) {
      expect(quoteSwap(m, "usdcToYes", q.premiumRaw, t).out, `landing at +${t - NOW}s`).toBeLessThanOrEqual(cap * 1e6);
    }
    // And it is the most the cap allows: one micro-mUSDC more buys over it.
    expect(quoteSwap(m, "usdcToYes", q.premiumRaw + 1, NOW).out).toBeGreaterThan(cap * 1e6);
    // Under the cap the order is still sized from below: at least the payout asked for.
    const under = quoteCover({ ...input, market: m, alpha: 1, coverBaseUsdc: 300, maxPayoutUsdc: cap, now: NOW })!;
    expect(under.outRaw).toBeGreaterThanOrEqual(300 * 1e6);
    // The old way, sized from below 3 s ahead, landed over the cap when the swap landed sooner.
    const before = solvePremium(m, cap * 1e6, NOW + 3)!;
    expect(quoteSwap(m, "usdcToYes", before.premiumRaw, NOW).out).toBeGreaterThan(cap * 1e6);
    expect(solvePremiumAtMost(m, cap * 1e6, NOW)!.outRaw).toBeLessThanOrEqual(cap * 1e6);
  });

  it("fair-fill guard: a thin pool sells less cover instead of bad cover", () => {
    const unguarded = quoteCover({ ...input, market: pool(400), alpha: 1, maxImpact: Infinity })!;
    const guarded = quoteCover({ ...input, market: pool(400), alpha: 1 })!;
    expect(unguarded.payoutMultiple).toBeLessThan(6); // $500 from a $400 pool is a terrible fill
    expect(guarded.depthLimited).toBe(true);
    expect(guarded.clamped).toBe(true);
    expect(guarded.requestedUsdc).toBe(500);
    expect(guarded.payoutUsdc).toBeLessThan(500);
    expect(guarded.payoutUsdc % 1).toBe(0); // whole dollars
    expect(guarded.avgPrice).toBeLessThanOrEqual(guarded.poolPrice * 2.5 + 1e-9);
    expect(guarded.payoutMultiple).toBeGreaterThan(12);
    expect(guarded.outRaw).toBeGreaterThanOrEqual(guarded.payoutUsdc * 1e6);
  });

  it("fair-fill guard leaves a deep pool alone", () => {
    const q = quoteCover({ ...input, market: pool(5000), alpha: 1 })!;
    expect(q.depthLimited).toBe(false);
    expect(q.payoutUsdc).toBe(500);
  });

  it("refuses an expired or resolved pool", () => {
    expect(quoteCover({ ...input, market: pool(), alpha: 1, now: NOW + 301 })).toBeNull();
  });
});

describe("a pool that just opened keeps its opening price while the card reads it", () => {
  const seed = { seedBps: 300, seedUsdc: 5000 };
  const opened = { createdAt: NOW - 9 };
  const at = (o: Partial<Parameters<typeof indicativeSeed>[0]>) =>
    indicativeSeed({ notFound: null, lastSeed: seed, pool: opened, poolRead: false, now: NOW, ...o });

  it("a 'no pool yet' answer prices from its own seed, and only from that", () => {
    expect(at({ notFound: { seedBps: 412, seedUsdc: 2500 }, pool: null })).toEqual({ seedBps: 412, seedUsdc: 2500 });
    // An answer without a seed has nothing to price from; the last one is for a pool that was not there.
    expect(at({ notFound: {}, pool: null })).toBeNull();
    expect(at({ notFound: { seedBps: 300 }, pool: null })).toBeNull();
  });

  it("a pool found since, not yet read, is priced from the last seed (the cycle 25 dead key)", () => {
    expect(at({})).toEqual(seed);
    expect(at({ pool: { createdAt: NOW - FRESH_POOL_BRIDGE_SECS } })).toEqual(seed);
    // A keeper clock a little ahead of the browser's is still a pool that just opened.
    expect(at({ pool: { createdAt: NOW + 3 } })).toEqual(seed);
  });

  it("once the pool is read, or is past its first minute, or there was no earlier answer, nothing is bridged", () => {
    expect(at({ poolRead: true })).toBeNull();
    expect(at({ pool: { createdAt: NOW - FRESH_POOL_BRIDGE_SECS - 1 } })).toBeNull();
    expect(at({ lastSeed: null })).toBeNull();
    expect(at({ pool: null })).toBeNull();
  });

  it("the bridged quote is the one the card already showed: same seed, same price", () => {
    const shown = pool(5000, 300);
    const bridged = at({})!;
    const again = syntheticMarket({ seedUsdc: bridged.seedUsdc, priceBps: bridged.seedBps, durationSecs: 300, now: NOW });
    expect(marketState(again, NOW).price).toBeCloseTo(marketState(shown, NOW).price, 12);
  });

  it("the cover hook files a seed under the cover it answered, prices from indicativeSeed, and the card says the pool is open", () => {
    const root = process.cwd();
    const hook = readFileSync(join(root, "src/lib/use-cover.ts"), "utf8").replace(/\s+/g, " ");
    expect(hook).toContain("async ([, key]: [string, string]) =>");
    expect(hook).toContain("setLastSeed({ key, seedBps: r.seedBps, seedUsdc: r.seedUsdc })");
    expect(hook).toContain("lastSeed: lastSeed?.key === lookupKey ? lastSeed : null,");
    expect(hook).toContain("poolRead: account != null,");
    const card = readFileSync(join(root, "src/components/CoverCard.tsx"), "utf8").replace(/\s+/g, " ");
    expect(card).toContain('cover.pool ? " · indicative: pool just opened, reading it" : " · indicative: pool opens when you activate"');
  });
});

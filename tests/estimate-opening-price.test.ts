/**
 * The Portfolio / nudge / extension estimate is the price a new live pool opens at, priced the way the keeper
 * prices it (keeper/core.ts: openingPriceBps at seedMult, over window + CREATE_PAD_SECS, from the feed nearest
 * the trigger, at the published volatility never under base). Before Dec 8 it was the bare model at base
 * volatility over the bare window: 1.3x or more under the pool whenever the 3% floor did not bind.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_VOL, seedPriceBps } from "@/lib/engine/barrier";
import { openingPriceBps } from "@/lib/engine/model-floor";
import { CREATE_PAD_SECS } from "@/lib/engine/strikes";
import { seedMult } from "@/lib/risk/pricing";
import { EMBED } from "@/config/embed";
import { embedQuote, embedStrike, estimateOpeningBps, estimateSigma, sigmaOf } from "@/lib/embed/card";
import { estimateFor } from "@/lib/portfolio";
import type { PerpPosition } from "@/lib/types";

const pos = (over: Partial<PerpPosition> = {}): PerpPosition =>
  ({
    id: "p1",
    source: "phoenix-live",
    authority: "Auth1111111111111111111111111111111111111111",
    symbol: "SOL",
    side: "long",
    sizeBase: 10,
    notionalUsd: 1500,
    entryPrice: 150,
    markPrice: 150,
    oraclePrice: 149.9,
    leverage: 10,
    collateralUsd: 150,
    liqPrice: 147.5,
    ...over,
  }) as PerpPosition;

const opening = (p: PerpPosition, sigma: number) =>
  openingPriceBps({
    dir: p.side === "long" ? "DN" : "UP",
    tick: { mark: p.markPrice, oracle: p.oraclePrice },
    strike: embedStrike(p.symbol, p.side, p.liqPrice!),
    sigma,
    secs: EMBED.windowSecs + CREATE_PAD_SECS,
    mult: seedMult(false),
  });

describe("the estimate is the keeper's opening price", () => {
  it("equals openingPriceBps at seedMult(false), window + pad, feed toward the trigger, base volatility", () => {
    const p = pos();
    const q = embedQuote(p)!;
    expect(q.pricePerDollar * 10_000).toBe(opening(p, DEFAULT_VOL.SOL));
    expect(estimateOpeningBps(p, q.strike, EMBED.windowSecs)).toBe(opening(p, DEFAULT_VOL.SOL));
  });

  it("uses the published volatility when it is above base, and never goes under base", () => {
    const p = pos();
    const strike = embedStrike("SOL", "long", 147.5);
    expect(estimateOpeningBps(p, strike, EMBED.windowSecs, 1.4)).toBe(opening(p, 1.4));
    expect(estimateOpeningBps(p, strike, EMBED.windowSecs, 0.2)).toBe(opening(p, DEFAULT_VOL.SOL));
    expect(estimateSigma("SOL", null)).toBe(DEFAULT_VOL.SOL);
    expect(estimateSigma("SOL", Number.NaN)).toBe(DEFAULT_VOL.SOL);
  });

  it("is at least PRICE_MULT over the old bare-model figure when the floor does not bind", () => {
    const p = pos();
    const strike = embedStrike("SOL", "long", 147.5);
    const old = seedPriceBps(p.markPrice, strike, DEFAULT_VOL.SOL, EMBED.windowSecs);
    expect(old).toBeGreaterThan(300); // the 3% floor does not bind here
    expect(estimateOpeningBps(p, strike, EMBED.windowSecs)).toBeGreaterThanOrEqual(Math.round(old * seedMult(false)) - 1);
  });

  it("prices from the feed nearest the trigger (a short reads the higher feed)", () => {
    const p = pos({ side: "short", markPrice: 150, oraclePrice: 150.4, liqPrice: 152.5 });
    expect(embedQuote(p)!.pricePerDollar * 10_000).toBe(opening(p, DEFAULT_VOL.SOL));
    expect(opening(p, DEFAULT_VOL.SOL)).toBeGreaterThan(opening({ ...p, oraclePrice: 150 }, DEFAULT_VOL.SOL));
  });

  it("the Portfolio row's premium carries the same price, fee grossed up", () => {
    const p = pos();
    const e = estimateFor(p, 1.1)!;
    const bps = opening(p, 1.1);
    expect(e.premiumUsdc).toBe(Math.ceil(((e.payoutUsdc * bps) / 10_000 / (1 - EMBED.feeRate)) * 100) / 100);
  });

  it("sigmaOf reads /state risk sigmaEff per asset and skips what is missing", () => {
    expect(sigmaOf({ SOL: { sigmaEff: 1.2 }, BTC: null })).toEqual({ SOL: 1.2 });
    expect(sigmaOf(undefined)).toEqual({});
  });
});

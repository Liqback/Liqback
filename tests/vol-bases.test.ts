/**
 * FINAL_SWEEP_e2ac717 §6 (BUILD_REVIEW_02671a5 FIX-4): the base σ per asset, pinned to the calibration,
 * and the two properties the calibration relies on.
 *
 * Source: Binance spot 1-minute klines, BTCUSDT / ETHUSDT / SOLUSDT, from data.binance.vision: monthly
 * 2022-11, 2024-08, 2025-01, 2025-02, 2025-06, 2026-09 and 2026-10, daily 2026-11-01 to 2026-12-05, every
 * zip checked against Binance's .CHECKSUM; plus 2026-12-06 08:00–13:45 UTC from Binance's market-data
 * mirror for check b. scripts/vol-calibration.data.txt lists every file with its sha256 and the figures.
 * Target p90 ratio 1.494 (REGIME_BACKTEST SOL: p90 1.27 over its 0.85 base), as §6 step 2 runs it.
 *
 * What set the values (scripts/vol-calibration.ts, the keeper's own estimator and regime lines):
 *   - check a, last 90 days (2026-09-07 to 2026-12-05), minutes paused by volatility alone:
 *       SOL 0.85: 3.2%.  BTC 0.55: 6.4%, 0.75: 2.7%.  ETH 0.65: 6.8%, 0.80: 2.9%.
 *     Minutes over 2× base (PAUSE_REDUCTION_SPEC's equal-share rule): SOL 2.1%, BTC 1.9%, ETH 2.1%.
 *     ELEVATED (no live 24h cover) at the new bases: BTC 0.9%, ETH 1.4%.
 *   - check b, Dec 6 06:00–08:00 CST: the move rule held BTC in CRISIS 70% of the minutes at any base;
 *     at 0.75 every paused BTC minute was the move rule's (volatility alone: 0%).
 *   - check c, FTX (2022-11-08 to 11-10) and Aug 5 2024 (00:00–12:00 UTC): CRISIS covered 100% of the
 *     minutes in the top 1% of absolute 60-minute moves, every asset, old and new bases.
 *   - check d, scripts/regime-replay-real.ts on Nov 2022 and Aug 2024 at the new bases, 12 honest buyer
 *     streams: no underfunded pool, no Boost wipe, the whole book never below its start (data file).
 * The p90-matched bases (p90 / 1.494) come out lower, BTC 0.47–0.52 and ETH 0.58–0.69, because SOL's own
 * p90 ratio in these files is 1.16 (90 days) to 1.66 (all months), not 1.494: the rule does not even
 * reproduce SOL's base here, so the bases follow §6's acceptance checks (pause shares matched to SOL).
 */
import { describe, expect, it } from "vitest";
import {
  CRISIS_LONG_WINDOW_SECS,
  inCrisis,
  largestMove,
  realizedSigma,
  recordSample,
  sigmaEffective,
  updateCrisis,
  type PriceSample,
} from "../keeper/halt";
import { DEFAULT_VOL, SEED_BPS_MAX, SEED_BPS_MIN, seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import { modelFloor, modelFloorRefusal } from "../src/lib/engine/model-floor";
import { RISK } from "../src/lib/risk/config";
import { floorMult, seedMult } from "../src/lib/risk/pricing";
import { nextVolMark, regimeOf, volLevel } from "../src/lib/risk/regime";
import type { Sym } from "../src/lib/types";

describe("base σ per asset (FINAL_SWEEP_e2ac717 §6)", () => {
  it("pins the calibrated bases: SOL 0.85 (REGIME_BACKTEST), BTC 0.75 and ETH 0.80 (§6, Binance 1-minute data)", () => {
    expect(DEFAULT_VOL).toEqual({ SOL: 0.85, BTC: 0.75, ETH: 0.8 });
  });

  it("check b: a 5.4% hour with no 1.5% five minutes is a CRISIS at any base, however high", () => {
    // BTC on Dec 6: up 5.4% in an hour, never 1.5% inside five minutes. One price every 15 seconds.
    const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);
    let log: PriceSample[] = [];
    const steps = 240;
    for (let i = 0; i <= steps; i++) {
      const price = 100 * (1 + 0.054 * (i / steps));
      log = recordSample(log, { t: t0 + i * 15_000, mark: price, oracle: price });
    }
    const nowMs = t0 + steps * 15_000;
    const now = Math.floor(nowMs / 1000);
    const move5 = largestMove(log, nowMs);
    const move60 = largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS);
    expect(move5!.movePct).toBeLessThan(RISK.CRISIS_MOVE_5M_PCT);
    expect(move60!.movePct).toBeGreaterThan(RISK.CRISIS_MOVE_60M_PCT);
    const crisis = updateCrisis(null, move5, now, move60);
    expect(crisis && inCrisis(crisis, now)).toBe(true);
    const realized = realizedSigma(log, nowMs);
    for (const base of [DEFAULT_VOL.BTC, 0.55, 0.95, 10]) {
      const vol = nextVolMark(null, volLevel(realized, base), now);
      const view = regimeOf({ symbol: "BTC", crisis, vol, realized, base, feedAgeSecs: 0 });
      expect(view.regime).toBe("CRISIS");
      expect(view.reason).toContain("within 60 minutes");
    }
    // The same path without the move rule: at a high enough base the volatility line alone would not pause.
    const calm = regimeOf({ symbol: "BTC", crisis: null, vol: nextVolMark(null, volLevel(realized, 10), now), realized, base: 10, feedAgeSecs: 0 });
    expect(calm.regime).not.toBe("CRISIS");
  });

  it("check e: at the new bases every live seed price is at least the 3% floor and over the page's model floor", () => {
    const syms: Sym[] = ["SOL", "BTC", "ETH"];
    let checked = 0;
    for (const sym of syms) {
      for (const realized of [null, 0.2, DEFAULT_VOL[sym], 2 * DEFAULT_VOL[sym]]) {
        const sigma = sigmaEffective(sym, realized);
        expect(sigma).toBeGreaterThanOrEqual(DEFAULT_VOL[sym]);
        for (const distPct of [0.5, 1, 2, 4, 8, 15]) {
          for (const secsLeft of [300, 3600, 6 * 3600, 86_400]) {
            for (const strike of [100 * (1 - distPct / 100), 100 * (1 + distPct / 100)]) {
              const seed = seedPriceBps(100, strike, sigma, secsLeft, seedMult(false)) / 10_000;
              expect(seed).toBeGreaterThanOrEqual(SEED_BPS_MIN / 10_000);
              const p = touchProbability(100, strike, sigma, secsLeft);
              // Under the 95% cap the seed is 1.3 × p_model, over the 0.85 × 1.3 × p_model floor.
              if (p * seedMult(false) * 10_000 <= SEED_BPS_MAX) {
                expect(seed).toBeGreaterThanOrEqual(modelFloor({ spot: 100, strike, sigma, secsLeft, mult: floorMult(false) }) - 1e-4);
                expect(modelFloorRefusal({ spot: 100, strike, sigma, secsLeft, poolPrice: seed, mult: floorMult(false) })).toBeNull();
                checked++;
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it("check e: a calm BTC or ETH pool is priced at least as high as at the old base (more conservative)", () => {
    const old: Record<Sym, number> = { SOL: 0.85, BTC: 0.55, ETH: 0.65 };
    for (const sym of ["BTC", "ETH"] as const) {
      for (const distPct of [1, 2, 4]) {
        for (const secsLeft of [3600, 86_400]) {
          const strike = 100 * (1 - distPct / 100);
          expect(seedPriceBps(100, strike, sigmaEffective(sym, 0.2), secsLeft, seedMult(false))).toBeGreaterThanOrEqual(
            seedPriceBps(100, strike, old[sym], secsLeft, seedMult(false)),
          );
        }
      }
    }
  });
});

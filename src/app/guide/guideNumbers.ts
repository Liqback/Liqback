import raw from "../../../public/yield/backtest.json";
import { DURATION_LABEL, DURATIONS, MOVE_OPTIONS } from "@/lib/engine/strikes";
import { CRISIS_CLEAR_SECS, RISK } from "@/lib/risk/config";
import { TEST_FUNDS_SOL, TEST_FUNDS_USDC } from "@/lib/test-funds";
import { fmtApproxYearly, fmtSignedPct, fmtYearlyRange, parseBacktest, trancheFigures } from "@/lib/yield/backtest";
import { BOOST_TARGET, KAPPA } from "@/lib/yield/params";

/**
 * Every figure /guide states, read from the modules the pages and the keeper use (GUIDE_AND_TOUR_SPEC §2: "never
 * hard-code figures that live elsewhere"), so the guide can't drift from Risk Rules or Earn Yield.
 */
export interface GuideNumbers {
  /** Volatility over this multiple of the asset's usual level pauses new cover. */
  crisisX: number;
  /** A range this large (%) within 5 minutes, or within 60 minutes, pauses new cover. */
  move5Pct: number;
  move60Pct: number;
  /** Calm minutes before new cover resumes. */
  calmMin: number;
  haltPct: number;
  live5mStrikePct: number;
  lastSaleSecs: number;
  staleSalesSecs: number;
  staleCrisisSecs: number;
  maxPayoutUsd: number;
  day24SharePct: number;
  priceMult: number;
  /** Safe's first claim on its share of the income, %. */
  safeFirstPct: number;
  safeSharePct: number;
  boostSharePct: number;
  /** The cover card's window and trigger choices, as it labels them. */
  windows: string[];
  movesPct: number[];
  /** Liqback's own test funds, per claim (src/lib/test-funds.ts): test mUSDC and SOL for fees. */
  testFundsUsdc: number;
  testFundsSol: number;
  /** The Earn Yield backtest's figures, as /earn prints them; null when the file can't be read. */
  yield: {
    safeTypical: string;
    safeRange: string;
    boostTypical: string;
    boostRange: string;
    boostWorst: string;
    boostWorstWindow: string;
  } | null;
}

export function guideNumbers(): GuideNumbers {
  const bt = parseBacktest(raw);
  const safe = bt ? trancheFigures(bt, "safe") : null;
  const boost = bt ? trancheFigures(bt, "boost") : null;
  return {
    crisisX: RISK.CRISIS_X,
    move5Pct: RISK.CRISIS_MOVE_5M_PCT,
    move60Pct: RISK.CRISIS_MOVE_60M_PCT,
    calmMin: Math.round(CRISIS_CLEAR_SECS / 60),
    haltPct: RISK.HALT_ZONE_PCT,
    live5mStrikePct: RISK.LIVE_5M_MIN_STRIKE_PCT,
    lastSaleSecs: RISK.LAST_SALE_SECS,
    staleSalesSecs: RISK.STALE_SALES_SECS,
    staleCrisisSecs: RISK.STALE_CRISIS_SECS,
    maxPayoutUsd: RISK.MAX_PAYOUT_PER_COVER_USDC,
    day24SharePct: Math.round(RISK.MAX_24H_SEED_FRAC * 100),
    priceMult: RISK.PRICE_MULT,
    safeFirstPct: Math.round(KAPPA * 100),
    safeSharePct: Math.round((1 - BOOST_TARGET) * 100),
    boostSharePct: Math.round(BOOST_TARGET * 100),
    windows: DURATIONS.map((d) => DURATION_LABEL[d]),
    movesPct: [...MOVE_OPTIONS],
    testFundsUsdc: TEST_FUNDS_USDC,
    testFundsSol: TEST_FUNDS_SOL,
    yield:
      safe && boost
        ? {
            safeTypical: fmtApproxYearly(safe.headline),
            safeRange: fmtYearlyRange(safe.range),
            boostTypical: fmtApproxYearly(boost.headline),
            boostRange: fmtYearlyRange(boost.range),
            boostWorst: fmtSignedPct(boost.worstWindow.pct),
            boostWorstWindow: boost.worstWindow.regime,
          }
        : null,
  };
}

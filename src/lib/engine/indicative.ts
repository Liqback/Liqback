/**
 * FINAL_SWEEP §3 J4: "What you'd pay" while new cover on a live position's asset is paused. In place
 * of an empty quote, a greyed row with the price a new live pool would open at once cover resumes:
 * the keeper's own opening price (PRICE_MULT × the touch odds at the σ_eff it publishes,
 * `seedPriceBps`, with the seed floor the keeper publishes on /state: src/lib/risk/seed-floor.ts) for the
 * strike it would choose (`chooseStrike`). It is a model figure, said to be
 * one, and not for sale. Pure.
 *
 * Never a number on a stale input: when the page's price or the keeper's price (σ_eff is worked out
 * from it) is older than the sale line (10 s), or σ_eff is not published, the row says so instead.
 */
import { fmtUsd } from "../format";
import { RISK } from "../risk/config";
import { seedPriceBpsWith, type SeedFloorRule } from "../risk/seed-floor";
import type { DurationPreset, Side, Sym } from "../types";
import { chooseStrike, DURATION_LABEL, DURATION_SECS } from "./strikes";

export const INDICATIVE_STALE = "Indicative price unavailable: the price feed is stale.";
export const INDICATIVE_NO_SIGMA = "Indicative price unavailable: the keeper is not publishing today's volatility right now.";
export const INDICATIVE_NO_SIZE = "Indicative price unavailable: this cover cannot be sized right now.";

export interface IndicativeInput {
  symbol: Sym;
  side: Side;
  duration: DurationPreset;
  liqPrice: number | null;
  /** Price-move cover: the trigger's distance (%); null for liquidation cover. */
  movePct: number | null;
  /** The page's live price and its age (seconds). */
  spot: number | null;
  spotAgeSecs: number | null;
  /** The keeper's σ_eff for the asset (null when it does not publish one) and the age of the price it rests on. */
  sigmaEff: number | null;
  sigmaAgeSecs: number | null;
  /** What the cover would pay if touched (USDC). */
  payoutUsd: number | null;
  now: number;
  /**
   * The seed floor the keeper publishes on /state (`seedFloor`): "tail" while it runs with MODEL_SEED_FLOOR,
   * else "fixed" (today's 3%). The estimate is for when cover resumes, after the calm wait: it reads the
   * rule as the keeper would apply it then, not the 3% it keeps during the pause itself.
   */
  seedFloor?: SeedFloorRule;
}

export interface Indicative {
  text: string;
  /** Null whenever `text` says the figure is unavailable. */
  priceUsd: number | null;
  strike: number | null;
}

const fresh = (age: number | null): boolean => age != null && Number.isFinite(age) && age >= 0 && age <= RISK.STALE_SALES_SECS;
const none = (text: string): Indicative => ({ text, priceUsd: null, strike: null });

export function indicativeWhilePaused(a: IndicativeInput): Indicative {
  if (a.spot == null || !(a.spot > 0) || !fresh(a.spotAgeSecs)) return none(INDICATIVE_STALE);
  if (a.sigmaEff == null || !(a.sigmaEff > 0)) return none(INDICATIVE_NO_SIGMA);
  if (!fresh(a.sigmaAgeSecs)) return none(INDICATIVE_STALE);
  if (a.payoutUsd == null || !(a.payoutUsd > 0)) return none(INDICATIVE_NO_SIZE);
  const choice = chooseStrike({ symbol: a.symbol, side: a.side, liqPrice: a.liqPrice, movePct: a.movePct, spot: a.spot, duration: a.duration, demo: false, now: a.now, pools: [] });
  if (choice.kind === "uninsurable") return none(`Indicative price unavailable: ${choice.reason.replace(/\.\s*$/, "")}.`);
  const bps = seedPriceBpsWith(a.seedFloor, a.spot, choice.strike, a.sigmaEff, DURATION_SECS[a.duration], RISK.PRICE_MULT);
  const priceUsd = Math.round(a.payoutUsd * bps) / 10_000;
  return {
    text: `Indicative when cover resumes: ~${fmtUsd(priceUsd)} for ${fmtUsd(a.payoutUsd, a.payoutUsd >= 1000 ? 0 : 2)} of cover (${DURATION_LABEL[a.duration]}) · model at today's volatility × ${RISK.PRICE_MULT} · not for sale`,
    priceUsd,
    strike: choice.strike,
  };
}

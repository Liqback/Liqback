/**
 * Everything the v2 launch cards take from the repo, printed as JSON (render.mjs runs this with tsx and
 * writes data/data.js). Nothing here is typed in by hand: the words, the logo, the illustration's candles,
 * the simulated result and the worked example are all read from, or computed by, the code the site runs.
 *
 * THE WORKED EXAMPLE is computed with the same chain the cover card uses for its indicative quote before
 * a pool exists (src/lib/use-cover.ts):
 *   chooseStrike -> seedPriceBps(spot, strike, base volatility, window, PRICE_MULT)
 *                -> syntheticMarket(seed, price, window) -> quoteCover (pm-AMM swap; 2% fee and price impact included)
 * It is an example: a made-up position at a made-up price, at SOL's base volatility (DEFAULT_VOL), on a
 * new pool with the devnet profile's default seed. A real quote reads the live price, today's volatility
 * and the real pool, and will differ. Every card that prints it says "Example".
 */
import { SIM_DATA, SIM_DOC, SIM_RULE_SETS, simHeadline, simScopeNote } from "../../../src/config/proof";
import { BRAND, GET_COVERED_SUBTITLE, RELEASE_LABEL, TAGLINE } from "../../../src/lib/config";
import { ADJUST_DEFAULTS, UNDER_KEY_LINE, WINDOW_WORDS, YOU_GET_LABEL } from "../../../src/lib/cover-face";
import { DEFAULT_VOL, seedPriceBps, touchProbability } from "../../../src/lib/engine/barrier";
import { quoteCover, syntheticMarket } from "../../../src/lib/engine/quote";
import { chooseStrike, DURATION_SECS } from "../../../src/lib/engine/strikes";
import { STORY_BEATS, STORY_CANDLES, STORY_CHARTS, STORY_EXAMPLE_LABEL, STORY_TITLE } from "../../../src/lib/home/story";
import * as SITE_LOGO from "../../../src/lib/logo";
import { RISK } from "../../../src/lib/risk/config";
import { TEST_FUNDS_SOL, TEST_FUNDS_USDC } from "../../../src/lib/test-funds";
import type { DurationPreset } from "../../../src/lib/types";

/** The example position: a SOL long whose margin is the payout asked for (the card starts on 100% of margin). */
const EXAMPLE = {
  symbol: "SOL" as const,
  side: "long" as const,
  /** A made-up price. */
  spot: 60,
  /** Liquidation price, % below that price. */
  liqPctBelow: 5,
  marginUsd: 400,
  /** Only used for the quote's leverage field, which no card prints. */
  notionalUsd: 4000,
  duration: "1h" as DurationPreset,
  /** The devnet profile's default seed per pool (keeper/profile.ts, COVER_SEED_USDC's default). */
  seedUsdc: 5000,
};

function example() {
  const now = 1_800_000_000; // any fixed time: the example does not depend on the clock
  const liqPrice = EXAMPLE.spot * (1 - EXAMPLE.liqPctBelow / 100);
  const secs = DURATION_SECS[EXAMPLE.duration];
  const choice = chooseStrike({ symbol: EXAMPLE.symbol, side: EXAMPLE.side, liqPrice, spot: EXAMPLE.spot, duration: EXAMPLE.duration, demo: false, now, pools: [] });
  if (choice.kind === "uninsurable") throw new Error(`the example is not insurable: ${choice.reason}`);
  const sigma = DEFAULT_VOL[EXAMPLE.symbol];
  const bps = seedPriceBps(EXAMPLE.spot, choice.strike, sigma, secs, RISK.PRICE_MULT);
  const market = syntheticMarket({ seedUsdc: EXAMPLE.seedUsdc, priceBps: bps, durationSecs: secs, now });
  const q = quoteCover({ market, marginUsdc: EXAMPLE.marginUsd, alpha: 1, notionalUsd: EXAMPLE.notionalUsd, maxPayoutUsdc: RISK.MAX_PAYOUT_PER_COVER_USDC, now });
  if (!q || q.clamped) throw new Error("the example could not be quoted in full");
  return {
    inputs: { ...EXAMPLE, liqPrice, sigma, priceMult: RISK.PRICE_MULT, seedBpsMin: RISK.SEED_BPS_MIN },
    window: WINDOW_WORDS[EXAMPLE.duration],
    strike: choice.strike,
    touchProbability: touchProbability(EXAMPLE.spot, choice.strike, sigma, secs),
    seedPriceBps: bps,
    marginUsd: EXAMPLE.marginUsd,
    payoutUsd: q.payoutUsdc,
    premiumUsd: Math.round(q.premiumUsdc * 100) / 100,
    functions: "chooseStrike, seedPriceBps, syntheticMarket, quoteCover (src/lib/engine)",
  };
}

/**
 * The site's own mark, for a kit with no drawn mark in brand/ (common.js logoSvg). Read by name from whatever
 * src/lib/logo.ts exports, so this file runs and type-checks on a tree from before or after the site's logo
 * changed (Dec 7, 2026: one outline, LOGO_MARK_PATH, in place of LOGO_BAR and LOGO_DOME_PATH). A missing part
 * is null, and the kit's own brand/mark.svg, the same outline, is what the cards draw.
 */
const siteLogo: Record<string, unknown> = { ...SITE_LOGO };

console.log(
  JSON.stringify({
    brand: { name: BRAND, tagline: TAGLINE, subtitle: GET_COVERED_SUBTITLE, release: RELEASE_LABEL },
    logo: {
      orange: siteLogo.LOGO_ORANGE ?? null,
      rx: siteLogo.LOGO_TILE_RX ?? null,
      mark: siteLogo.LOGO_MARK_PATH ?? null,
      bar: siteLogo.LOGO_BAR ?? null,
      dome: siteLogo.LOGO_DOME_PATH ?? null,
    },
    story: { title: STORY_TITLE, exampleLabel: STORY_EXAMPLE_LABEL, beats: STORY_BEATS, candles: STORY_CANDLES, chart: STORY_CHARTS.wide },
    face: { youGet: YOU_GET_LABEL, underKey: UNDER_KEY_LINE, defaultWindow: WINDOW_WORDS[ADJUST_DEFAULTS.duration] },
    testFunds: { usdc: TEST_FUNDS_USDC, sol: TEST_FUNDS_SOL },
    sim: {
      headline: simHeadline(),
      scope: simScopeNote(),
      sets: SIM_RULE_SETS.map((s) => ({ id: s.id, label: s.label, runs: s.runs, underfunded: s.underfunded, lossBeyondSeed: s.lossBeyondSeed, shipped: s.shipped })),
      data: SIM_DATA,
      doc: SIM_DOC,
    },
    example: example(),
  }),
);

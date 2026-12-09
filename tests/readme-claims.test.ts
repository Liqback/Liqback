import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GAS_DAILY_BUDGET_SOL,
  GAS_GRANT_SOL,
  GAS_TOTAL_GRANTS,
  GAS_WALLET_GRANTS,
  GAS_WALLET_LIFETIME,
  GAS_WINDOW_SECS,
} from "../keeper/gas";
import {
  DEMO_MAX_OPEN_POOLS,
  DEMO_POOL_LIMITS,
  GLOBAL_SEED_CAP_FRAC,
  KEEPER_MIN_SOL,
  PER_ASSET_SEED_CAP_FRAC,
  POOL_LIMITS,
  SIM_PER_IP_PER_MINUTE,
  TICK_COALESCE_SECS,
  TICK_PER_IP_PER_MINUTE,
} from "../keeper/limits";
import { MAX_BODY_BYTES } from "../src/lib/server/schemas";
import { CLUSTER_LABEL, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT, sourceLink, TAGLINE } from "@/lib/config";
import { AGREE_RATIO, PERSIST_MS, PYTH_MAX_AGE_MS, PYTH_MAX_CONF_RATIO, SEED_BPS_MAX, SEED_BPS_MIN } from "@/lib/engine/barrier";
import { BACKTEST, REGIME_RULES_SHIPPED } from "@/config/safety";
import { CRISIS_CLEAR_SECS, RISK } from "@/lib/risk/config";
import { DEMO_PRESET, liqPriceIsolated } from "@/lib/engine/liq";
import { encodeTouchMemo } from "@/lib/engine/proof";
import { LANDING_ALLOWANCE_SECS, MAX_FILL_IMPACT, quoteCover, SEARCH_STEPS, syntheticMarket } from "@/lib/engine/quote";
import { CREATE_PAD_SECS, DURATIONS, DURATION_SECS, LIQ_BUFFER, MAX_LIQ_DISTANCE, MAX_STRIKE_GAP, MOVE_OPTIONS } from "@/lib/engine/strikes";

/**
 * The README and docs/TECHNICAL.md are read next to the product. Every figure below is quoted in one
 * of them; each is derived here from the constant or function the product actually runs on, so
 * changing one without the other fails the build. The README is the short version (what it is, the
 * three steps, the links for judges); the rules and their figures are in docs/TECHNICAL.md, and
 * each check reads the file that makes the claim. Found wanting on 2026-12-04: the proof memo's
 * format, which pools get the pad, "4–5% of margin", what the keeper remembers, when CI runs.
 */
const root = process.cwd();
const readme = readFileSync(join(root, "README.md"), "utf8").replace(/\r\n/g, "\n");
/** The README as running text: line breaks and list indentation folded to single spaces. */
const prose = readme.replace(/\s+/g, " ");
const tech = readFileSync(join(root, "docs/TECHNICAL.md"), "utf8").replace(/\r\n/g, "\n");
/** docs/TECHNICAL.md as running text, folded the same way. */
const techProse = tech.replace(/\s+/g, " ");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };

describe("the README's and docs/TECHNICAL.md's figures are the code's figures", () => {
  it("the locked lines", () => {
    expect(readme).toContain(`**${TAGLINE}**`);
    // The settlement rule, in the payout bullet (the blockquote that repeated it is gone, train 19).
    expect(readme).toContain("a fixed payout locks for you. You claim it when the window ends.");
    expect(readme).toContain(`\`${CLUSTER_LABEL}\``);
    expect(readme).toContain("`LIQBACK v0.1 · NON-CUSTODIAL · SOLANA DEVNET`");
    expect(readme).toContain("`Try it now — no wallet needed`");
  });

  it("the demo position: 25x Long SOL on $500, liquidation 4% below its entry", () => {
    const { leverage, side, symbol, collateralUsd } = DEMO_PRESET;
    const sideWord = side === "long" ? "Long" : "Short";
    // The README names it in its example and in step 2; the step in full is in docs/TECHNICAL.md.
    expect(prose).toContain(`a ${leverage}x ${sideWord.toLowerCase()} on ${symbol} with $${collateralUsd} of margin`);
    expect(prose).toContain(`On the sample ${leverage}x ${sideWord} ${symbol} position`);
    expect(techProse).toContain(`**${leverage}x ${sideWord} ${symbol}** position ($${collateralUsd} collateral`);
    const drop = (1 - liqPriceIsolated(side, 100, leverage) / 100) * 100;
    expect(drop).toBeCloseTo(4, 9);
    expect(techProse).toContain(`its liquidation line starts ${Math.round(drop)}% below it`);
  });

  it("windows, triggers and the liquidation band", () => {
    expect(techProse).toContain(`Pick a window (${DURATIONS.join(" / ")})`);
    expect(techProse).toContain(`Pick a trigger of ${MOVE_OPTIONS.join(" / ")}% from the live price`);
    expect(techProse).toContain(`The barrier sits ${LIQ_BUFFER * 100}% to ${MAX_STRIKE_GAP * 100}% on the safe side of the liquidation price`);
    expect(techProse).toContain(`${LIQ_BUFFER * 100}% from liquidation otherwise`);
    // "liquidation prices 100%+ away or missing, which liquidation cover cannot price": the limit is 15%.
    expect(MAX_LIQ_DISTANCE).toBe(0.15);
  });

  it("every pool is padded, so a 5-minute pool runs 5 min 25 s", () => {
    expect(CREATE_PAD_SECS).toBe(25);
    expect(techProse).toContain(`Every pool gets a ${CREATE_PAD_SECS}s pad`);
    const total = DURATION_SECS["5m"] + CREATE_PAD_SECS;
    const said = `${Math.floor(total / 60)} min ${total % 60} s`;
    expect(said).toBe("5 min 25 s");
    expect(techProse.split(said).length - 1).toBeGreaterThanOrEqual(2); // the third step in full and the deviations list
    // The README's third step gives the pool by its window's name and no length of its own.
    expect(prose).toContain("you claim it when the 5-minute pool ends");
    expect(prose).not.toMatch(/\d+ min \d+ s/);
    expect(prose).not.toMatch(/5-minute pools get a/);
    expect(techProse).not.toMatch(/5-minute pools get a/);
  });

  it("the proof memo is written as the codec writes it", () => {
    const memo = encodeTouchMemo({ name: "name" }, { price: 1, source: "phoenix-mark", ts: 2, mark: 3, oracle: 4, min: 5, max: 6, simulated: false });
    const shape = memo.replace(/=[^|]*/g, "=…").replace(/sim=…$/, "sim=0");
    expect(shape).toBe("ABG-TOUCH/1|name|px=…|src=…|ts=…|mark=…|oracle=…|min=…|max=…|sim=0");
    expect(tech).toContain(`\`${shape}\``);
    const withPyth = encodeTouchMemo({ name: "name" }, { price: 1, source: "pyth", ts: 2, mark: 3, oracle: 4, pyth: 7, min: 5, max: 6, simulated: true });
    expect(withPyth).toContain("|oracle=4|pyth=7|min=5|"); // "with pyth=… after oracle"
    expect(techProse).toContain("with `pyth=…` after `oracle` when Pyth counted");
    // A live touch under the two-sample rule appends its optional fields after `sim`, in this order.
    const live = encodeTouchMemo(
      { name: "name" },
      { price: 1, source: "phoenix-mark", ts: 2, mark: 3, oracle: 4, min: 5, max: 6, simulated: false, rule: "mark", confirmTs: 8, confirmPx: 9, markTs: 10, oracleTs: 11, pythTs: 12 },
    );
    const suffix = live.slice(memo.length).replace(/=[^|]*/g, "=…");
    expect(suffix).toBe("|rule=…|cts=…|cpx=…|mts=…|ots=…|pts=…");
    expect(techProse).toContain(`then \`${suffix}\` on a live touch`);
  });

  it("quote figures: what full cover costs on a full pool, and the two depth examples", () => {
    expect(SEED_BPS_MIN).toBe(300);
    expect(techProse).toContain("Measured at a 3% seed price on a 5-minute pool");
    const NOW = 2_000_000_000;
    const pool = (seedUsdc: number) => syntheticMarket({ seedUsdc, priceBps: SEED_BPS_MIN, durationSecs: DURATION_SECS["5m"] + CREATE_PAD_SECS, now: NOW });
    const ask = (seedUsdc: number, payoutUsd: number) =>
      quoteCover({ market: pool(seedUsdc), marginUsdc: DEMO_PRESET.collateralUsd, coverBaseUsdc: payoutUsd, alpha: 1, notionalUsd: 12_500, maxPayoutUsdc: 500, now: NOW })!;

    const full = ask(5000, 500);
    expect(full.clamped).toBe(false);
    expect(techProse).toContain(`about 4% of margin for full cover on a 5-minute window when the pool has its full $5,000 seed ($${full.premiumUsdc.toFixed(2)} for $500)`);
    // The README's example quotes the same figure.
    expect(prose).toContain(`Full cover on a 5-minute window is quoted at about $${full.premiumUsdc.toFixed(2)} when the pool holds its full $5,000, and it pays $500`);
    expect(full.premiumPctOfMargin).toBeGreaterThan(3.5);
    expect(full.premiumPctOfMargin).toBeLessThan(4.2);
    // "under half that at 50%"
    expect(ask(5000, 250).premiumUsdc).toBeLessThan(full.premiumUsdc / 2);
    // "more when the keeper's balance seeds a thinner pool"
    expect(ask(2500, 500).premiumUsdc).toBeGreaterThan(full.premiumUsdc);

    const deep = ask(5000, 400);
    expect(techProse).toContain(`a $5,000 pool sells a $400 payout for $${deep.premiumUsdc.toFixed(2)} (${deep.payoutMultiple.toFixed(1)}x)`);
    expect(techProse).toContain(`a $500 pool sells $200 for $${ask(500, 200).premiumUsdc.toFixed(2)}`);
  });

  it("the fair-fill guard, the landing allowance and the solver", () => {
    expect(techProse).toContain(`the average fill may be at most ${MAX_FILL_IMPACT}× the pool's marginal price`);
    expect(techProse).toContain(`Executable quotes are priced ${LANDING_ALLOWANCE_SECS} seconds ahead`);
    expect(techProse).toContain(`then bisects ${SEARCH_STEPS} steps inside`);
  });

  it("the keeper's rules", () => {
    expect(techProse).toContain(
      `Pyth counts only when its \`publish_time\` is within ${PYTH_MAX_AGE_MS / 1000} s and its confidence interval is within ${PYTH_MAX_CONF_RATIO * 100}% of price`,
    );
    expect(techProse).toContain(`two of mark, oracle and Pyth are ≤ K within ${AGREE_RATIO * 100}% of each other`);
    expect(techProse).toContain(`it must hold in two consecutive samples at least ${PERSIST_MS / 1000} s apart`);
    expect(GAS_WINDOW_SECS).toBe(3600);
    expect(GAS_WALLET_GRANTS).toBe(1);
    expect(techProse).toContain(`once per wallet per hour and at most ${GAS_WALLET_LIFETIME} times per wallet ever`);
    expect(techProse).toContain(`at most ${GAS_TOTAL_GRANTS} grants an hour in total`);
    expect(techProse).toContain(`within a daily budget of ${GAS_DAILY_BUDGET_SOL} SOL (\`GAS_DAILY_BUDGET_SOL\`)`);
    expect(techProse).toContain(`never below the keeper's own ${KEEPER_MIN_SOL} SOL reserve`);
    expect(techProse).toContain(
      `a new pool is allowed ${POOL_LIMITS.perIpPerMinute} a minute and ${POOL_LIMITS.perIpPerHour} an hour per visitor IP, and ${POOL_LIMITS.globalPerMinute} a minute and ${POOL_LIMITS.globalPerHour} an hour across everyone`,
    );
    expect(techProse).toContain(
      `sandbox pools have their own caps that never touch those: ${DEMO_POOL_LIMITS.perIpPerMinute} a minute and ${DEMO_POOL_LIMITS.perIpPerHour} an hour per visitor IP, ${DEMO_POOL_LIMITS.globalPerMinute} a minute and ${DEMO_POOL_LIMITS.globalPerHour} an hour across everyone, and at most ${DEMO_MAX_OPEN_POOLS} open at once`,
    );
    expect(techProse).toContain(`limited to ${SIM_PER_IP_PER_MINUTE} a minute per IP and a manual keeper tick to ${TICK_PER_IP_PER_MINUTE} a minute`);
    expect(techProse).toContain(`within ${TICK_COALESCE_SECS} seconds of the last pass shares it`);
    expect(MAX_BODY_BYTES).toBe(4096);
    expect(techProse).toContain("Request bodies over 4 KB are refused");
    // Constants that are private to the keeper: read where they are declared.
    const store = readFileSync(join(root, "keeper/store.ts"), "utf8");
    expect(store).toMatch(/const MAX_MARKETS = 400;/);
    expect(store).toMatch(/const MAX_EVENTS = 2000;/);
    expect(techProse).toContain("about 400 pools");
    expect(techProse).toContain("the last 2,000 events");
    const core = readFileSync(join(root, "keeper/core.ts"), "utf8");
    expect(GAS_GRANT_SOL).toBe(0.012);
    expect(core).toMatch(/if \(keeperSol - \(unseen \+ 1\) \* \(GAS_GRANT_SOL \+ TX_FEE_SOL\) < KEEPER_MIN_SOL\) \{/);
    expect(techProse).toContain("sends that burner 0.012 devnet SOL");
    const resolver = readFileSync(join(root, "keeper/resolver.ts"), "utf8");
    expect(resolver).toMatch(/const MEMO_MAX_ATTEMPTS = 8;/);
    expect(techProse).toContain("up to eight times in the hour after the pool ends");
    const env = readFileSync(join(root, "keeper/env.ts"), "utf8");
    expect(env).toMatch(/KEEPER_POLL_MS, 2000\)/);
    expect(techProse).toContain("Every 2 seconds it samples Phoenix");
  });

  it("REGIME_BACKTEST §5's rules as the keeper runs them, and §6's paragraph only now that they ship", () => {
    const pct = (frac: number) => Math.round(frac * 100);
    expect(techProse).toContain(`once the price is within ${RISK.HALT_ZONE_PCT}% of the strike`);
    expect(techProse).toContain(`(at least ${RISK.LIVE_5M_MIN_STRIKE_PCT}% for a 5-minute window)`);
    expect(techProse).toContain(
      `If any feed ranges ${RISK.CRISIS_MOVE_5M_PCT}% or more within 5 minutes, or ${RISK.CRISIS_MOVE_60M_PCT}% within 60 minutes (high to low)`,
    );
    expect(techProse).toContain(`until ${CRISIS_CLEAR_SECS / 60} calm minutes have passed`);
    expect(techProse).toContain(`its realized σ is over ${RISK.CRISIS_X}× the base σ`);
    expect(techProse).toContain(`after ${CRISIS_CLEAR_SECS / 60} minutes in a row back under ${RISK.ELEVATED_X}× the base σ`);
    expect(techProse).toContain(`A live pool is seeded at ${RISK.PRICE_MULT} × the touch probability`);
    expect(techProse).toContain(`never under a ${SEED_BPS_MIN / 100}% or over a ${SEED_BPS_MAX / 100}% price`);
    expect(techProse).toContain(`under ${RISK.MODEL_FLOOR_FRAC} × ${RISK.PRICE_MULT} = ${(RISK.MODEL_FLOOR_FRAC * RISK.PRICE_MULT).toFixed(3)} × that probability`);
    expect(RISK.BUSY_IMBALANCE_WEIGHT).toBe(1);
    expect(techProse).toContain(`min(${RISK.BUSY_MAX_MULT}, 1 + imbalance + ${RISK.BUSY_MOVE_WEIGHT_PER_PCT} × the last hour's move`);
    expect(techProse).toContain(
      `within ${pct(GLOBAL_SEED_CAP_FRAC)}% of the keeper's mUSDC overall and ${pct(PER_ASSET_SEED_CAP_FRAC)}% per asset, and a new live pool also needs it within ${pct(RISK.GLOBAL_SEED_CAP_FRAC)}% overall and ${pct(RISK.SIDE_SEED_CAP_FRAC)}% on its side`,
    );
    expect(techProse).toContain(`more than ${pct(RISK.SIDE_SEED_CAP_FRAC)}% of the keeper's mUSDC, a live pool's seed and the $500 cap shrink in proportion`);
    expect(techProse).toContain(`Live 24 h pools hold at most ${pct(RISK.MAX_24H_SEED_FRAC)}% of it`);
    // §6, with the numbers /safety shows from the same file.
    expect(REGIME_RULES_SHIPPED).toBe(true);
    expect(BACKTEST.regimes).toBe(9);
    expect(techProse).toContain("from nine market regimes");
    expect(techProse).toContain(`Across ${BACKTEST.runs.toLocaleString("en-US")} simulated runs, no pool ever owed more than the collateral in its own vault`);
    expect(techProse).toContain(`worst result in any regime was −${Math.abs(BACKTEST.worstPoolResultPct)}%, with a worst drawdown of ${BACKTEST.worstDrawdownPct}%`);
    expect(techProse).toContain(`Cover sales paused automatically for ${BACKTEST.ftxPausedPct}% of the FTX window`);
    expect(techProse).toContain("Backtest on assumed buyer demand. It is not a guarantee, and underwriters can lose their deposit.");
    expect(techProse).not.toMatch(/sets no per-side cap|per-side cap on the public beta/);
    expect(prose).not.toMatch(/sets no per-side cap|per-side cap on the public beta/);
  });

  it("versions, addresses and when CI runs", () => {
    expect(pkg.dependencies["@pm-amm/sdk"]).toBe("0.2.0");
    expect(readme).toContain("`@pm-amm/sdk@0.2.0`");
    expect(pkg.dependencies.next).toMatch(/^\^?15\./);
    expect(tech).toContain("Next.js 15 App Router");
    expect(readme).toContain(`pm-AMM program \`${PM_AMM_PROGRAM_ID_DEFAULT}\``);
    expect(prose).toContain(`mUSDC mint \`${DEVNET_USDC_MINT}\``);
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8").replace(/\r\n/g, "\n");
    // Manual only since 8 Dec 2026: no push or pull_request trigger, so a push records no run.
    expect(ci).toMatch(/^on:\s+workflow_dispatch:\s*$/m);
    expect(ci).not.toMatch(/^\s+(push|pull_request|schedule):/m);
    expect(techProse).toContain("run locally before every push to `main`");
    expect(techProse).toContain("only when started by hand from the Actions tab");
    expect(techProse).not.toContain("on every push to `main` and on every pull request");
    expect(prose).not.toContain("on every push to `main` and on every pull request");
  });
});

describe("what a judge finds from the live site (spec §7: live URL, public repo)", () => {
  it("the footer links to the source only when it is set, and only over https", () => {
    expect(sourceLink(undefined)).toBeNull();
    expect(sourceLink("")).toBeNull();
    expect(sourceLink("   ")).toBeNull();
    expect(sourceLink("http://github.com/x/y")).toBeNull();
    expect(sourceLink("javascript:alert(1)")).toBeNull();
    expect(sourceLink("not a url")).toBeNull();
    expect(sourceLink("https://localhost/x")).toBeNull();
    expect(sourceLink(" https://github.com/someone/AirBag ")).toBe("https://github.com/someone/AirBag");
  });

  it("the footer, .env.example and docs/TECHNICAL.md all carry it, and that doc says why CI checks are missing", () => {
    const footer = readFileSync(join(root, "src/components/Footer.tsx"), "utf8");
    expect(footer).toContain("const source = config.sourceUrl;");
    expect(footer).toContain("{source && (");
    const config = readFileSync(join(root, "src/lib/config.ts"), "utf8");
    expect(config).toContain("sourceUrl: process.env.NEXT_PUBLIC_SOURCE_URL,");
    expect(config).toContain("sourceUrl: sourceLink(env.sourceUrl),");
    expect(readFileSync(join(root, ".env.example"), "utf8")).toMatch(/^NEXT_PUBLIC_SOURCE_URL=$/m);
    expect(techProse).toContain("| `NEXT_PUBLIC_SOURCE_URL` | the public repository's URL;");
    expect(techProse).toContain("GitHub stopped starting those runs on this repository");
  });
});

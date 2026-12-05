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
import { KEEPER_MIN_SOL, POOL_LIMITS, SIM_PER_IP_PER_MINUTE, TICK_COALESCE_SECS, TICK_PER_IP_PER_MINUTE } from "../keeper/limits";
import { MAX_BODY_BYTES } from "../src/lib/server/schemas";
import { CLUSTER_LABEL, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT, SETTLEMENT_LINE, sourceLink, TAGLINE } from "@/lib/config";
import { AGREE_RATIO, PERSIST_MS, PYTH_MAX_AGE_MS, PYTH_MAX_CONF_RATIO, SEED_BPS_MIN } from "@/lib/engine/barrier";
import { DEMO_PRESET, liqPriceIsolated } from "@/lib/engine/liq";
import { encodeTouchMemo } from "@/lib/engine/proof";
import { LANDING_ALLOWANCE_SECS, MAX_FILL_IMPACT, quoteCover, SEARCH_STEPS, syntheticMarket } from "@/lib/engine/quote";
import { CREATE_PAD_SECS, DURATIONS, DURATION_SECS, LIQ_BUFFER, MAX_LIQ_DISTANCE, MAX_STRIKE_GAP, MOVE_OPTIONS } from "@/lib/engine/strikes";

/**
 * The README is read next to the product. Every figure below is quoted in it; each is derived here
 * from the constant or function the product actually runs on, so changing one without the other
 * fails the build. Found wanting on 2026-12-04: the proof memo's format, which pools get the pad,
 * "4–5% of margin", what the keeper remembers, when CI runs.
 */
const root = process.cwd();
const readme = readFileSync(join(root, "README.md"), "utf8").replace(/\r\n/g, "\n");
/** The README as running text: line breaks and list indentation folded to single spaces. */
const prose = readme.replace(/\s+/g, " ");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };

describe("README figures are the code's figures", () => {
  it("the locked lines", () => {
    expect(readme).toContain(`**${TAGLINE}**`);
    expect(readme).toContain(`> ${SETTLEMENT_LINE}`);
    expect(readme).toContain(`\`${CLUSTER_LABEL}\``);
    expect(readme).toContain("`AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`");
    expect(readme).toContain("`Try it now — no wallet needed`");
  });

  it("the demo position: 25x Long SOL on $500, liquidation 4% below its entry", () => {
    const { leverage, side, symbol, collateralUsd } = DEMO_PRESET;
    expect(prose).toContain(`**${leverage}x ${side === "long" ? "Long" : "Short"} ${symbol}** position ($${collateralUsd} collateral`);
    const drop = (1 - liqPriceIsolated(side, 100, leverage) / 100) * 100;
    expect(drop).toBeCloseTo(4, 9);
    expect(prose).toContain(`its liquidation line starts ${Math.round(drop)}% below it`);
  });

  it("windows, triggers and the liquidation band", () => {
    expect(prose).toContain(`Pick a window (${DURATIONS.join(" / ")})`);
    expect(prose).toContain(`Pick a trigger of ${MOVE_OPTIONS.join(" / ")}% from the live price`);
    expect(prose).toContain(`The barrier sits ${LIQ_BUFFER * 100}% to ${MAX_STRIKE_GAP * 100}% on the safe side of the liquidation price`);
    expect(prose).toContain(`${LIQ_BUFFER * 100}% from liquidation otherwise`);
    // "liquidation prices 100%+ away or missing, which liquidation cover cannot price": the limit is 15%.
    expect(MAX_LIQ_DISTANCE).toBe(0.15);
  });

  it("every pool is padded, so a 5-minute pool runs 5 min 25 s", () => {
    expect(CREATE_PAD_SECS).toBe(25);
    expect(prose).toContain(`Every pool gets a ${CREATE_PAD_SECS}s pad`);
    const total = DURATION_SECS["5m"] + CREATE_PAD_SECS;
    const said = `${Math.floor(total / 60)} min ${total % 60} s`;
    expect(said).toBe("5 min 25 s");
    expect(prose.split(said).length - 1).toBeGreaterThanOrEqual(2); // the demo notes and the deviations list
    expect(prose).not.toMatch(/5-minute pools get a/);
  });

  it("the proof memo is written as the codec writes it", () => {
    const memo = encodeTouchMemo({ name: "name" }, { price: 1, source: "phoenix-mark", ts: 2, mark: 3, oracle: 4, min: 5, max: 6, simulated: false });
    const shape = memo.replace(/=[^|]*/g, "=…").replace(/sim=…$/, "sim=0");
    expect(shape).toBe("ABG-TOUCH/1|name|px=…|src=…|ts=…|mark=…|oracle=…|min=…|max=…|sim=0");
    expect(readme).toContain(`\`${shape}\``);
    const withPyth = encodeTouchMemo({ name: "name" }, { price: 1, source: "pyth", ts: 2, mark: 3, oracle: 4, pyth: 7, min: 5, max: 6, simulated: true });
    expect(withPyth).toContain("|oracle=4|pyth=7|min=5|"); // "with pyth=… after oracle"
    expect(prose).toContain("with `pyth=…` after `oracle` when Pyth counted");
    // A live touch under the two-sample rule appends its optional fields after `sim`, in this order.
    const live = encodeTouchMemo(
      { name: "name" },
      { price: 1, source: "phoenix-mark", ts: 2, mark: 3, oracle: 4, min: 5, max: 6, simulated: false, rule: "mark", confirmTs: 8, confirmPx: 9, markTs: 10, oracleTs: 11, pythTs: 12 },
    );
    const suffix = live.slice(memo.length).replace(/=[^|]*/g, "=…");
    expect(suffix).toBe("|rule=…|cts=…|cpx=…|mts=…|ots=…|pts=…");
    expect(prose).toContain(`then \`${suffix}\` on a live touch`);
  });

  it("quote figures: what full cover costs on a full pool, and the two depth examples", () => {
    expect(SEED_BPS_MIN).toBe(300);
    expect(prose).toContain("Measured at a 3% seed price on a 5-minute pool");
    const NOW = 2_000_000_000;
    const pool = (seedUsdc: number) => syntheticMarket({ seedUsdc, priceBps: SEED_BPS_MIN, durationSecs: DURATION_SECS["5m"] + CREATE_PAD_SECS, now: NOW });
    const ask = (seedUsdc: number, payoutUsd: number) =>
      quoteCover({ market: pool(seedUsdc), marginUsdc: DEMO_PRESET.collateralUsd, coverBaseUsdc: payoutUsd, alpha: 1, notionalUsd: 12_500, maxPayoutUsdc: 500, now: NOW })!;

    const full = ask(5000, 500);
    expect(full.clamped).toBe(false);
    expect(prose).toContain(`about 4% of margin for full cover on a 5-minute window when the pool has its full $5,000 seed ($${full.premiumUsdc.toFixed(2)} for $500)`);
    expect(full.premiumPctOfMargin).toBeGreaterThan(3.5);
    expect(full.premiumPctOfMargin).toBeLessThan(4.2);
    // "under half that at 50%"
    expect(ask(5000, 250).premiumUsdc).toBeLessThan(full.premiumUsdc / 2);
    // "more when the keeper's balance seeds a thinner pool"
    expect(ask(2500, 500).premiumUsdc).toBeGreaterThan(full.premiumUsdc);

    const deep = ask(5000, 400);
    expect(prose).toContain(`a $5,000 pool sells a $400 payout for $${deep.premiumUsdc.toFixed(2)} (${deep.payoutMultiple.toFixed(1)}x)`);
    expect(prose).toContain(`a $500 pool sells $200 for $${ask(500, 200).premiumUsdc.toFixed(2)}`);
  });

  it("the fair-fill guard, the landing allowance and the solver", () => {
    expect(prose).toContain(`the average fill may be at most ${MAX_FILL_IMPACT}× the pool's marginal price`);
    expect(prose).toContain(`Executable quotes are priced ${LANDING_ALLOWANCE_SECS} seconds ahead`);
    expect(prose).toContain(`then bisects ${SEARCH_STEPS} steps inside`);
  });

  it("the keeper's rules", () => {
    expect(prose).toContain(
      `Pyth counts only when its \`publish_time\` is within ${PYTH_MAX_AGE_MS / 1000} s and its confidence interval is within ${PYTH_MAX_CONF_RATIO * 100}% of price`,
    );
    expect(prose).toContain(`two of mark, oracle and Pyth are ≤ K within ${AGREE_RATIO * 100}% of each other`);
    expect(prose).toContain(`it must hold in two consecutive samples at least ${PERSIST_MS / 1000} s apart`);
    expect(GAS_WINDOW_SECS).toBe(3600);
    expect(GAS_WALLET_GRANTS).toBe(1);
    expect(prose).toContain(`once per wallet per hour and at most ${GAS_WALLET_LIFETIME} times per wallet ever`);
    expect(prose).toContain(`at most ${GAS_TOTAL_GRANTS} grants an hour in total`);
    expect(prose).toContain(`within a daily budget of ${GAS_DAILY_BUDGET_SOL} SOL (\`GAS_DAILY_BUDGET_SOL\`)`);
    expect(prose).toContain(`never below the keeper's own ${KEEPER_MIN_SOL} SOL reserve`);
    expect(prose).toContain(
      `a new pool is allowed ${POOL_LIMITS.perIpPerMinute} a minute and ${POOL_LIMITS.perIpPerHour} an hour per visitor IP, and ${POOL_LIMITS.globalPerMinute} a minute and ${POOL_LIMITS.globalPerHour} an hour across everyone`,
    );
    expect(prose).toContain(`limited to ${SIM_PER_IP_PER_MINUTE} a minute per IP and a manual keeper tick to ${TICK_PER_IP_PER_MINUTE} a minute`);
    expect(prose).toContain(`within ${TICK_COALESCE_SECS} seconds of the last pass shares it`);
    expect(MAX_BODY_BYTES).toBe(4096);
    expect(prose).toContain("Request bodies over 4 KB are refused");
    // Constants that are private to the keeper: read where they are declared.
    const store = readFileSync(join(root, "keeper/store.ts"), "utf8");
    expect(store).toMatch(/const MAX_MARKETS = 400;/);
    expect(store).toMatch(/const MAX_EVENTS = 2000;/);
    expect(prose).toContain("about 400 pools");
    expect(prose).toContain("the last 2,000 events");
    const core = readFileSync(join(root, "keeper/core.ts"), "utf8");
    expect(GAS_GRANT_SOL).toBe(0.012);
    expect(core).toMatch(/if \(keeperSol < KEEPER_MIN_SOL\) \{/);
    expect(prose).toContain("sends that burner 0.012 devnet SOL");
    const resolver = readFileSync(join(root, "keeper/resolver.ts"), "utf8");
    expect(resolver).toMatch(/const MEMO_MAX_ATTEMPTS = 8;/);
    expect(prose).toContain("up to eight times in the hour after the pool ends");
    const env = readFileSync(join(root, "keeper/env.ts"), "utf8");
    expect(env).toMatch(/KEEPER_POLL_MS, 2000\)/);
    expect(prose).toContain("Every 2 seconds it samples Phoenix");
  });

  it("versions, addresses and when CI runs", () => {
    expect(pkg.dependencies["@pm-amm/sdk"]).toBe("0.2.0");
    expect(readme).toContain("`@pm-amm/sdk@0.2.0`");
    expect(pkg.dependencies.next).toMatch(/^\^?15\./);
    expect(readme).toContain("Next.js 15 App Router");
    expect(readme).toContain(`pm-AMM program \`${PM_AMM_PROGRAM_ID_DEFAULT}\``);
    expect(prose).toContain(`mUSDC mint \`${DEVNET_USDC_MINT}\``);
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8").replace(/\r\n/g, "\n");
    expect(ci).toMatch(/on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:/);
    expect(prose).toContain("on every push to `main` and on every pull request");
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

  it("the footer, .env.example and the README all carry it, and the README says why CI checks are missing", () => {
    const footer = readFileSync(join(root, "src/components/Footer.tsx"), "utf8");
    expect(footer).toContain("const source = config.sourceUrl;");
    expect(footer).toContain("{source && (");
    const config = readFileSync(join(root, "src/lib/config.ts"), "utf8");
    expect(config).toContain("sourceUrl: process.env.NEXT_PUBLIC_SOURCE_URL,");
    expect(config).toContain("sourceUrl: sourceLink(env.sourceUrl),");
    expect(readFileSync(join(root, ".env.example"), "utf8")).toMatch(/^NEXT_PUBLIC_SOURCE_URL=$/m);
    expect(prose).toContain("| `NEXT_PUBLIC_SOURCE_URL` | the public repository's URL;");
    expect(prose).toContain("GitHub stopped starting those runs on this repository");
  });
});

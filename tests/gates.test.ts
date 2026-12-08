/**
 * Gate tests for the build brief's Phase 2 list: one real assertion for every
 * rule the product must never break. Pure functions and recorded fixtures only.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estimateSwapOutput } from "@pm-amm/sdk/math";
import { parseTraderState, ui, type PhoenixTraderState } from "@/lib/adapters/phoenix";
import {
  assertDevnet,
  DEVNET_USDC_MINT,
  EARN_YIELD_SUBTITLE,
  GET_COVERED_SUBTITLE,
  MAINNET_USDC_MINT,
  CLUSTER_LABEL,
  FUNDS_DISCLOSURE,
  RELEASE_LABEL,
  RELEASE_NOTE,
  SETTLEMENT_LINE,
  TAGLINE,
} from "@/lib/config";
import { checkTouch } from "@/lib/engine/barrier";
import { fundsBlocker, isSolanaAddress, isStale, PRICE_STALE_MS } from "@/lib/engine/guards";
import { quoteCover, SEARCH_STEPS, SLIPPAGE_BPS, solvePremium, syntheticMarket } from "@/lib/engine/quote";
import { chooseStrike, LIQ_BUFFER } from "@/lib/engine/strikes";
import { marketState, minOutput, quoteSwap } from "@/lib/pmamm-kit/pm-amm-helpers";
import { applySample } from "@keeper/watcher";
import type { StoredMarket } from "@keeper/store";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
  });

const NOW = 2_000_000_000;
const pool = (seedUsdc = 5000, priceBps = 300, durationSecs = 300) =>
  syntheticMarket({ seedUsdc, priceBps, durationSecs, now: NOW });

// ---------------------------------------------------------------------------
describe("Phoenix {value, decimals, ui} parser", () => {
  const meta = [{ symbol: "SOL", baseLotsDecimals: 2 }];
  const prices = { SOL: { mark: 70, oracle: 70.02 } };
  const state = (liquidationPrice: unknown, effectiveCollateral: unknown = { ui: "500" }): PhoenixTraderState => ({
    snapshot: {
      subaccounts: [
        {
          positions: [{ symbol: "SOL", basePositionLots: "17857", entryPriceUsd: "70" }],
          margin: { effectiveCollateral, positions: { SOL: { liquidationPrice } } },
        } as never,
      ],
    },
  });

  it("the ui string wins over value/decimals when both are present", () => {
    expect(ui({ ui: "66.81", value: 1, decimals: 0 })).toBe(66.81);
  });

  it('value === -1 (no ui) means "no boundary", exactly like ui === "-1"', () => {
    expect(parseTraderState("a", state({ value: -1, decimals: 0 }), meta, prices)[0].liqPrice).toBeNull();
    expect(parseTraderState("a", state({ ui: "-1" }), meta, prices)[0].liqPrice).toBeNull();
    expect(parseTraderState("a", state({ ui: "67.2" }), meta, prices)[0].liqPrice).toBe(67.2);
  });

  it("a missing or undefined field parses to NaN and becomes a null liquidation price", () => {
    expect(ui(undefined)).toBeNaN();
    expect(ui(null)).toBeNaN();
    expect(ui({})).toBeNaN();
    const p = parseTraderState("a", state(undefined), meta, prices)[0];
    expect(p.liqPrice).toBeNull();
    expect(p.distanceToLiqPct).toBeNull();
  });

  it("leverage is notional / collateral, and zero collateral gives zero leverage (never Infinity)", () => {
    const p = parseTraderState("a", state({ ui: "67.2" }), meta, prices)[0];
    expect(p.notionalUsd).toBeCloseTo(178.57 * 70, 6);
    expect(p.leverage).toBeCloseTo((178.57 * 70) / 500, 9);
    const broke = parseTraderState("a", state({ ui: "67.2" }, { ui: "0" }), meta, prices)[0];
    expect(broke.leverage).toBe(0);
    expect(Number.isFinite(broke.leverage)).toBe(true);
  });

  it("a subaccount with the positions field omitted yields no rows and does not throw", () => {
    const noField = { snapshot: { subaccounts: [{ margin: {} }, {}] } } as PhoenixTraderState;
    expect(parseTraderState("a", noField, meta, prices)).toEqual([]);
    expect(parseTraderState("a", {}, meta, prices)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe("premium search: quoteSwap + minOutput, 15 bisection steps", () => {
  it("bisects exactly 15 steps", () => {
    expect(SEARCH_STEPS).toBe(15);
    expect(read("src/lib/engine/quote.ts")).toMatch(/for \(let i = 0; i < SEARCH_STEPS; i\+\+\)/);
  });

  it("delivers at least Y* whenever a feasible premium exists, in raw 6-dp units", () => {
    for (const yStar of [50, 250, 400, 500]) {
      const s = solvePremium(pool(), yStar * 1_000_000, NOW)!;
      expect(s.outRaw).toBeGreaterThanOrEqual(yStar * 1_000_000);
      expect(Number.isInteger(s.premiumRaw)).toBe(true);
      expect(s.outRaw).toBe(quoteSwap(pool(), "usdcToYes", s.premiumRaw, NOW).out);
    }
  });

  it("widens the upper bound until the order fills (an expensive pool needs most of the payout)", () => {
    // At 90% odds a YES costs about $0.92: the first guess of Y*/256 is nowhere near enough.
    const yStar = 100_000_000;
    const s = solvePremium(pool(20_000, 9000), yStar, NOW)!;
    expect(s.outRaw).toBeGreaterThanOrEqual(yStar);
    expect(s.premiumRaw).toBeGreaterThan(yStar * 0.85);
    expect(s.premiumRaw).toBeLessThanOrEqual(Math.ceil(yStar * 1.03));
  });

  it("the slippage floor is the kit's minOutput at 1%", () => {
    expect(SLIPPAGE_BPS).toBe(100);
    const s = solvePremium(pool(), 400_000_000, NOW)!;
    const q = quoteSwap(pool(), "usdcToYes", s.premiumRaw, NOW);
    expect(s.minOutRaw).toBe(minOutput(q, 100));
    expect(s.minOutRaw).toBe(Math.floor(q.out * 0.99));
  });

  it("never sizes with the fee-unaware estimateSwapOutput (by source)", () => {
    const code = read("src/lib/engine/quote.ts").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(code).not.toMatch(/estimateSwapOutput/);
    expect(code).toMatch(/quoteSwap\(/);
    expect(code).toMatch(/minOutput\(/);
    for (const f of ["src/lib/use-cover.ts", "src/lib/use-policy.ts", "keeper/core.ts"]) {
      expect(read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")).not.toMatch(/estimateSwapOutput/);
    }
  });

  it("never sizes with the fee-unaware estimateSwapOutput (by behaviour)", () => {
    const m = pool(2000);
    const yStar = 400_000_000;
    const s = solvePremium(m, yStar, NOW)!;
    const st = marketState(m, NOW);
    // The naive estimate promises more YES for the same money than the program delivers...
    const naive = estimateSwapOutput(st.x, st.y, st.lEff, s.premiumRaw, "yes").output;
    expect(naive).toBeGreaterThan(s.outRaw);
    // ...so a premium sized from it under-delivers: this is the SlippageExceeded (6007) trap.
    let lo = 0;
    let hi = s.premiumRaw;
    for (let i = 0; i < 40; i++) {
      const mid = Math.floor((lo + hi) / 2);
      if (estimateSwapOutput(st.x, st.y, st.lEff, mid, "yes").output >= yStar) hi = mid;
      else lo = mid + 1;
    }
    expect(hi).toBeLessThan(s.premiumRaw);
    expect(quoteSwap(m, "usdcToYes", hi, NOW).out).toBeLessThan(yStar);
  });
});

// ---------------------------------------------------------------------------
describe("one-touch barrier", () => {
  const market = (over: Partial<StoredMarket> = {}): StoredMarket => ({
    pda: "Pda1111111111111111111111111111111111111111",
    marketId: 1,
    name: "ABG:SOL:DN:68.0000:2000000300:D",
    symbol: "SOL",
    dir: "DN",
    strike: 68,
    endTs: NOW + 300,
    demo: false,
    createdAt: NOW,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    ...over,
  });
  // Each tick is read at the keeper second it is applied at (ms), so consecutive samples are told apart.
  const tick = (mark: number, atSecs: number, oracle = mark) => ({ symbol: "SOL" as const, mark, oracle, ts: atSecs * 1000 });
  const MS = NOW * 1000;
  const fresh = { pythMs: MS - 1000 };

  // Since REAL_MONEY_TEST_PLAN §1.5 a touch is the Phoenix mark (or two feeds within 0.3% of each other) at or
  // through K in two consecutive samples at least 2 s apart. These gates used to assert that ANY single feed,
  // for a single sample, was a touch; that is exactly the rule §1.5 retired, so they now assert the new one.
  it("an exact touch counts: mark === K qualifies for longs and for shorts", () => {
    expect(checkTouch("DN", 68, { mark: 68, oracle: 68.4 }, MS)!.crossed).toBe(true);
    expect(checkTouch("DN", 68, { mark: 68.01, oracle: 68.01 }, MS)!.crossed).toBe(false);
    expect(checkTouch("UP", 72, { mark: 72, oracle: 71.5 }, MS)!.crossed).toBe(true);
    expect(checkTouch("UP", 72, { mark: 71.99, oracle: 71.99 }, MS)!.crossed).toBe(false);
    // two feeds exactly at K and agreeing count too
    expect(checkTouch("UP", 72, { mark: 71, oracle: 72, pyth: 72, pythConf: 0.01, ...fresh }, MS)!.agree).not.toBeNull();
  });

  it("longs: the mark at or below K qualifies; the oracle or Pyth alone do not, the two together within 0.3% do", () => {
    expect(checkTouch("DN", 68, { mark: 67.9, oracle: 69 }, MS)!.mark).toBe(true);
    expect(checkTouch("DN", 68, { mark: 69, oracle: 67.9 }, MS)!.crossed).toBe(false);
    expect(checkTouch("DN", 68, { mark: 69, oracle: 69, pyth: 67.5, pythConf: 0.01, ...fresh }, MS)!.crossed).toBe(false);
    const both = checkTouch("DN", 68, { mark: 69, oracle: 67.9, pyth: 67.95, pythConf: 0.01, ...fresh }, MS)!;
    expect(both.agree).toEqual({ source: "phoenix-oracle", price: 67.9 });
    expect(checkTouch("DN", 68, { mark: 69, oracle: 67.9, pyth: 67.5, pythConf: 0.01, ...fresh }, MS)!.crossed).toBe(false); // 0.59% apart
  });

  it("shorts: the mark at or above K qualifies; the oracle or Pyth alone do not, the two together within 0.3% do", () => {
    expect(checkTouch("UP", 72, { mark: 72.3, oracle: 70 }, MS)!.mark).toBe(true);
    expect(checkTouch("UP", 72, { mark: 70, oracle: 72.3 }, MS)!.crossed).toBe(false);
    expect(checkTouch("UP", 72, { mark: 70, oracle: 70, pyth: 72.4, pythConf: 0.01, ...fresh }, MS)!.crossed).toBe(false);
    expect(checkTouch("UP", 72, { mark: 70, oracle: 72.3, pyth: 72.4, pythConf: 0.01, ...fresh }, MS)!.agree).toEqual({ source: "pyth", price: 72.4 });
  });

  it("a wick through K that holds two samples and then recovers still pays: the touch and the running low persist", () => {
    const m = market();
    expect(applySample(m, tick(70, NOW + 10), NOW + 10)).toBeNull();
    expect(applySample(m, tick(67.4, NOW + 20), NOW + 20)).toBeNull(); // one sample is not yet a touch
    const proof = applySample(m, tick(67.6, NOW + 22), NOW + 22);
    expect(proof).not.toBeNull();
    // full recovery, well above the strike
    expect(applySample(m, tick(71, NOW + 30), NOW + 30)).toBeNull();
    expect(applySample(m, tick(72, NOW + 40), NOW + 40)).toBeNull();
    expect(m.touch).toBe(proof);
    expect(m.touch!.price).toBe(67.4);
    expect(m.minPx).toBe(67.4);
    expect(m.maxPx).toBe(72);
  });

  it("a one-sample wick through K that recovers does not pay", () => {
    const m = market();
    applySample(m, tick(70, NOW + 10), NOW + 10);
    expect(applySample(m, tick(67.4, NOW + 20), NOW + 20)).toBeNull();
    expect(applySample(m, tick(71, NOW + 22), NOW + 22)).toBeNull();
    expect(applySample(m, tick(67.5, NOW + 24), NOW + 24)).toBeNull(); // a new cross starts over
    expect(m.touch).toBeNull();
    expect(m.minPx).toBe(67.4); // the path still shows the print
  });

  it("a restart loses nothing: the stored market is the whole state, an open cross included", () => {
    const m = market();
    applySample(m, tick(69, NOW + 10), NOW + 10);
    applySample(m, tick(67.9, NOW + 20), NOW + 20);
    expect(m.touch).toBeNull();
    // restart mid-cross: the next sample through K still confirms it
    const mid = JSON.parse(JSON.stringify(m)) as StoredMarket;
    expect(mid.cross?.mark?.price).toBe(67.9);
    expect(applySample(mid, tick(67.8, NOW + 22), NOW + 22)!.price).toBe(67.9);
    const reloaded = JSON.parse(JSON.stringify(mid)) as StoredMarket;
    expect(reloaded.touch!.price).toBe(67.9);
    expect(reloaded.minPx).toBe(67.8);
    expect(reloaded.cross).toBeUndefined();
    // the reloaded keeper does not stamp a second proof
    expect(applySample(reloaded, tick(66, NOW + 30), NOW + 30)).toBeNull();
    expect(reloaded.touch!.price).toBe(67.9);
    expect(reloaded.minPx).toBe(66);
  });

  it("a path that stays strictly on the safe side never touches", () => {
    const dn = market();
    [70, 69.2, 68.5, 68.01, 68.3, 70.4].forEach((px, i) => expect(applySample(dn, tick(px, NOW + 10 + 2 * i), NOW + 10 + 2 * i)).toBeNull());
    expect(dn.touch).toBeNull();
    expect(dn.minPx).toBe(68.01);
    const up = market({ dir: "UP", strike: 72, name: "ABG:SOL:UP:72.0000:2000000300" });
    [70, 71, 71.99, 71.2].forEach((px, i) => expect(applySample(up, tick(px, NOW + 10 + 2 * i), NOW + 10 + 2 * i)).toBeNull());
    expect(up.touch).toBeNull();
  });

  it("an untrustworthy Pyth price (conf/price > 0.5%) is skipped and Phoenix is still used", () => {
    const wide = { mark: 69, oracle: 67.9, pyth: 67.95, pythConf: 0.4, ...fresh }; // 0.59% wide
    expect(checkTouch("DN", 68, wide, MS)!.crossed).toBe(false); // the oracle is left alone
    expect(checkTouch("DN", 68, { ...wide, mark: 67.9 }, MS)!.source).toBe("phoenix-mark");
    expect(checkTouch("DN", 68, { ...wide, pythConf: 0.33975 }, MS)!.agree).not.toBeNull(); // exactly 0.5%
  });
});

// ---------------------------------------------------------------------------
describe("payout and LP estimate copy", () => {
  it("Y* = α·M: 50% / 80% / 100% of a $500 margin pay $250 / $400 / $500", () => {
    const base = { market: pool(20_000), marginUsdc: 500, notionalUsd: 12_500, now: NOW };
    expect(quoteCover({ ...base, alpha: 0.5 })!.payoutUsdc).toBe(250);
    expect(quoteCover({ ...base, alpha: 0.8 })!.payoutUsdc).toBe(400);
    expect(quoteCover({ ...base, alpha: 1.0 })!.payoutUsdc).toBe(500);
    // one YES pays one dollar: the shares ARE the payout
    expect(quoteCover({ ...base, alpha: 0.8 })!.outRaw).toBeGreaterThanOrEqual(400_000_000);
  });

  it("the Earn Yield page calls yield an estimate and never promises fees or premiums", () => {
    const src = read("src/components/UnderwriteView.tsx");
    expect(src).toMatch(/estimate/i);
    expect(src).toMatch(/Earn estimated yield insuring degens\./);
    expect(src).toMatch(/not swap-fee APR/);
    expect(src).toMatch(/estDailyYield|simulateLpDeposit/);
  });

  it('no product file says "fee APR" as a promise or "you keep the premiums"', () => {
    const files = [...walk("src"), ...walk("keeper")].filter((f) => /\.(ts|tsx|css)$/.test(f));
    expect(files.length).toBeGreaterThan(30);
    for (const f of files) {
      const text = read(f);
      expect(text, f).not.toMatch(/you keep the premiums/i);
      // The only permitted mentions are the disclaimers themselves: "not (swap-)fee APR".
      expect(text.replace(/not (swap-)?fee APR/gi, ""), f).not.toMatch(/fee APR/i);
    }
  });

  it("the locked copy is exactly the spec's", () => {
    expect(TAGLINE).toBe("One tap and your liquidation pays you.");
    expect(SETTLEMENT_LINE).toBe("Payout locks in on touch, claimable at settlement.");
    expect(CLUSTER_LABEL).toBe("Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)");
    expect(read("src/components/Hero.tsx")).toMatch(/Try it now — no wallet needed/);
    expect(read("src/components/Footer.tsx")).toMatch(/LIQBACK PROTOCOL v0\.1 · NON-CUSTODIAL SOLANA INSTRUMENT/);
  });

  it("the release is labelled Public Beta · Devnet everywhere, never Demo", () => {
    expect(RELEASE_LABEL).toBe("Public Beta · Devnet");
    expect(RELEASE_NOTE).toBe("Mainnet coming soon");
    expect(RELEASE_NOTE, "no date on the mainnet note").not.toMatch(/\d|q[1-4]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i);
    expect(FUNDS_DISCLOSURE).toBe("Devnet test funds only — no real money.");
    // The label is in the status strip, which the header mounts above its bar on every page.
    const strip = read("src/components/StatusStrip.tsx");
    expect(strip).toMatch(/\{RELEASE_LABEL\}/);
    expect(strip).toMatch(/\{RELEASE_NOTE\}/);
    expect(read("src/components/TopBar.tsx")).toMatch(/<header className="contents">\s+<StatusStrip \/>/);
    expect(read("src/components/Footer.tsx")).toMatch(/\{FUNDS_DISCLOSURE\}/);
    const layout = read("src/app/layout.tsx");
    // Since the rename (Dec 7) the page title is the name and what it is (lib/brand PAGE_TITLE), with no release label
    // in it; the label stays in the status strip, in the link-preview picture and in that picture's alt text.
    expect(layout).toMatch(/const title = PAGE_TITLE;/);
    expect(read("src/app/opengraph-image.tsx")).toMatch(/export const alt = `\$\{PAGE_TITLE\} \(\$\{RELEASE_LABEL\}\)`;/);
    expect(layout).toMatch(/openGraph: \{ title,/);
    expect(layout).toMatch(/twitter: \{ card: "summary_large_image", title,/);
    expect(read("src/app/opengraph-image.tsx")).toMatch(/RELEASE_LABEL/);
    expect(read("src/lib/server/og.tsx")).toMatch(/footerRight=\{RELEASE_LABEL\.toUpperCase\(\)\}/);
    const readme = read("README.md");
    expect(readme).toContain("**Public Beta · Devnet** · *Mainnet coming soon.* Devnet test funds only — no real money.");
    expect(readme).not.toMatch(/live demo/i);
    expect(read("docs/TECHNICAL.md")).not.toMatch(/live demo/i);
    // "Demo" is the name of the wick button's badge and the position preset, never of the product.
    for (const f of [
      "src/app/layout.tsx",
      "src/app/opengraph-image.tsx",
      "src/components/TopBar.tsx",
      "src/components/StatusStrip.tsx",
      "src/components/Footer.tsx",
      "src/lib/config.ts",
    ]) {
      // `demoMode` is the config switch for the wick simulator, not a label.
      const text = read(f).replace(/demoMode|NEXT_PUBLIC_DEMO_MODE/g, "");
      expect(text, f).not.toMatch(/\bdemo\b/i);
    }
  });

  it("the header nav is two links with their subtitles, not tabs (cycle 28)", () => {
    expect(GET_COVERED_SUBTITLE).toBe("Pay a small premium. If you get liquidated, Liqback pays you.");
    expect(EARN_YIELD_SUBTITLE).toBe("Back the payouts and earn the premiums traders pay (estimated yield).");
    // Estimated, never a promise: the subtitle passes the same rule as the rest of the LP copy.
    expect(EARN_YIELD_SUBTITLE).toMatch(/estimated yield/);
    expect(EARN_YIELD_SUBTITLE).not.toMatch(/you keep the premiums|fee APR/i);
    const bar = read("src/components/TopBar.tsx");
    expect(bar).toMatch(/\{ href: "\/", label: "Get Covered" \}/);
    expect(bar).toMatch(/\{ href: "\/earn", label: "Earn Yield" \}/);
    expect(bar).toMatch(/aria-current=\{active \? "page" : undefined\}/);
    expect(bar).toMatch(/decoration-orange/);
    expect(bar, "no pill tabs in the header").not.toMatch(/className="pill|pill-group|aria-pressed|setTab/);
    // Each page shows its own subtitle under its title.
    expect(read("src/components/Hero.tsx")).toMatch(/\{GET_COVERED_SUBTITLE\}/);
    expect(read("src/components/UnderwriteView.tsx")).toMatch(/\{EARN_YIELD_SUBTITLE\}/);
    expect(read("src/app/earn/page.tsx")).toMatch(/<UnderwriteView \/>/);
    // The trader's flow is the home page, with no tab switch, and points to the other side below it.
    const home = read("src/app/page.tsx");
    expect(home).not.toMatch(/useApp|tab ===/);
    expect(home).toMatch(/Want the other side\?<\/span> Earn the premiums/);
    expect(home).toMatch(/href="\/earn"/);
    expect(read("src/lib/app-context.tsx")).not.toMatch(/setTab/);
  });
});

// ---------------------------------------------------------------------------
describe("strike selection safety", () => {
  const req = { symbol: "SOL" as const, spot: 100, duration: "5m" as const, demo: true, now: NOW, pools: [] };

  it("a long's strike is never below 1.005·P_liq; a short's never above 0.995·P_liq", () => {
    for (const liq of [90, 93.3, 96, 97.7, 98.9]) {
      const c = chooseStrike({ ...req, side: "long", liqPrice: liq });
      if (c.kind !== "uninsurable") expect(c.strike).toBeGreaterThanOrEqual(liq * (1 + LIQ_BUFFER) - 1e-9);
    }
    for (const liq of [110, 106.7, 104, 102.3, 101.1]) {
      const c = chooseStrike({ ...req, side: "short", liqPrice: liq });
      if (c.kind !== "uninsurable") expect(c.strike).toBeLessThanOrEqual(liq * (1 - LIQ_BUFFER) + 1e-9);
    }
  });

  it("no liquidation price and no chosen trigger means no cover", () => {
    expect(chooseStrike({ ...req, side: "long", liqPrice: null }).kind).toBe("uninsurable");
  });
});

// ---------------------------------------------------------------------------
describe("edge cases", () => {
  it("a stale or missing price is treated as no price", () => {
    const now = 1_000_000;
    expect(isStale(now - 1000, now)).toBe(false);
    expect(isStale(now - PRICE_STALE_MS - 1, now)).toBe(true);
    expect(isStale(null, now)).toBe(true);
    expect(isStale(undefined, now)).toBe(true);
    expect(isStale(NaN, now)).toBe(true);
    // ...and the engine refuses to place a strike without one
    const req = { symbol: "SOL" as const, duration: "5m" as const, demo: true, now: NOW, pools: [], side: "long" as const, liqPrice: 96 };
    expect(chooseStrike({ ...req, spot: 0 }).kind).toBe("uninsurable");
    expect(chooseStrike({ ...req, spot: NaN }).kind).toBe("uninsurable");
    expect(chooseStrike({ ...req, spot: NaN, movePct: 3 }).kind).toBe("uninsurable");
  });

  it("a wallet with no balance, or too little, is told so before anything is signed", () => {
    expect(fundsBlocker(0, 14.5)).toMatch(/no mUSDC yet/);
    // A balance never read still blocks, as unknown: never as "no mUSDC" (0), and without guessing why it is unread.
    for (const unread of [null, undefined, NaN]) {
      expect(fundsBlocker(unread, 14.5)).toBe("The wallet's balance has not been read yet. Open the wallet pill and refresh balances.");
      expect(fundsBlocker(unread, 14.5)).not.toMatch(/no mUSDC|0\.00/);
    }
    expect(fundsBlocker(9.99, 14.5)).toBe("The wallet has 9.99 mUSDC; this cover costs 14.50.");
    expect(fundsBlocker(14.5, 14.5)).toBeNull();
    expect(fundsBlocker(1000, 14.5)).toBeNull();
    expect(fundsBlocker(1000, 0)).not.toBeNull();
    expect(fundsBlocker(1000, NaN)).not.toBeNull();
  });

  it("rejects empty, garbage and wrong-length wallet addresses; accepts a real one", () => {
    for (const bad of ["", "   ", "hello", "0x52908400098527886E0F7030069857D2E4169EE7", "1".repeat(31), "1".repeat(45), "O0Il".repeat(10), "<script>alert(1)</script>", "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLb"]) {
      expect(isSolanaAddress(bad), JSON.stringify(bad)).toBe(false);
    }
    expect(isSolanaAddress(null)).toBe(false);
    expect(isSolanaAddress(undefined)).toBe(false);
    expect(isSolanaAddress("1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba")).toBe(true);
    expect(isSolanaAddress("  GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y  ")).toBe(true);
    expect(isSolanaAddress(DEVNET_USDC_MINT)).toBe(true);
  });

  it("an expired market is never quoted for a new policy, at or after endTs", () => {
    const m = pool(5000, 300, 300);
    const base = { market: m, marginUsdc: 500, alpha: 1, notionalUsd: 12_500 };
    expect(quoteCover({ ...base, now: NOW + 299 })).not.toBeNull();
    expect(quoteCover({ ...base, now: NOW + 300 })).toBeNull();
    expect(quoteCover({ ...base, now: NOW + 301 })).toBeNull();
    expect(() => quoteSwap(m, "usdcToYes", 1_000_000, NOW + 300)).toThrow(/expired/);
  });

  it("the cluster guard refuses anything but devnet with the devnet mUSDC mint", () => {
    expect(() => assertDevnet("devnet", DEVNET_USDC_MINT)).not.toThrow();
    expect(() => assertDevnet(undefined, undefined)).not.toThrow();
    expect(() => assertDevnet("mainnet-beta", DEVNET_USDC_MINT)).toThrow(/devnet-only/);
    expect(() => assertDevnet("testnet", undefined)).toThrow(/devnet-only/);
    expect(() => assertDevnet("", undefined)).toThrow(/devnet-only/);
    expect(() => assertDevnet("devnet", MAINNET_USDC_MINT)).toThrow(/devnet mUSDC mint/);
    expect(() => assertDevnet("devnet", "So11111111111111111111111111111111111111112")).toThrow(/devnet mUSDC mint/);
  });
});

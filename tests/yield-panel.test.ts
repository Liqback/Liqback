/**
 * The Earn Yield panel (YIELD_SPEC §4, block Y3): the calculator's math against the backtest file, the
 * card figures, the market chips, the house-book read, and the copy rules (§4.3 verbatim; no APY
 * badge, no "guaranteed", "risk-free" or "stable").
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EARN_WINDOW_RETURNS } from "@/app/safety/SafetyView";
import { EARN_COPY, EarnYieldPanel, HouseBookView } from "@/components/EarnYieldPanel";
import { RELEASE_LABEL, RELEASE_NOTE } from "@/lib/config";
import {
  AMOUNT_MAX,
  AMOUNT_MIN,
  FLOW,
  SCENARIO_ROWS,
  clampAmount,
  estimateYear,
  fmtApproxYearly,
  fmtEstimateRange,
  fmtSignedPct,
  fmtYearlyRange,
  parseBacktest,
  regimeChips,
  trancheFigures,
  type Backtest,
  type Scenario,
  type Tranche,
} from "@/lib/yield/backtest";
import { fmtEpochClose, parseYieldState } from "@/lib/yield/house-book";
import { RISK } from "@/lib/risk/config";
import { KAPPA, LP_FEE_SHARE } from "@/lib/yield/params";
import type { YieldState } from "@/lib/yield/state-types";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const RAW = JSON.parse(read("public/yield/backtest.json"));
const BT = parseBacktest(RAW) as Backtest;

type Row = { safeAprPct: number; safeWorstSeedAprPct: number; boostAprPct: number; boostWorstSeedAprPct: number };
/** §4.2 straight off the raw file, written out again so the module is checked against the formula, not itself. */
function byHand(view: string, scenario: Scenario, tranche: Tranche, amount: number) {
  const rows: Row[] = SCENARIO_ROWS[scenario].map((k) => RAW.annual[view][k]);
  const lows = rows.map((r) => (tranche === "safe" ? r.safeWorstSeedAprPct : r.boostWorstSeedAprPct));
  const highs = rows.map((r) => (tranche === "safe" ? r.safeAprPct : r.boostAprPct));
  return { low: (amount * Math.min(...lows)) / 100, high: (amount * Math.max(...highs)) / 100 };
}

describe("backtest file", () => {
  it("public/yield/backtest.json parses: three annual views, nine market regimes", () => {
    expect(BT).not.toBeNull();
    expect(Object.keys(RAW.annual).sort()).toEqual(["afterRent_20k", "afterRent_5k", "gross_1k"]);
    expect(BT.regimes).toHaveLength(9);
    expect(BT.regimes.map((r) => r.key)).toEqual(Object.keys(RAW.regimes));
    expect(RAW.split.safeCouponKappa).toBe(KAPPA);
    expect(RAW.split.lpFeeShare).toBe(LP_FEE_SHARE);
  });

  it("holds window returns only for the regimes: no annualised rate anywhere in them", () => {
    const text = JSON.stringify(RAW.regimes);
    expect(text).not.toMatch(/apr|apy|annual|runrate|run-rate|perYear/i);
  });

  it("a file with a missing row, a missing flow or a non-number is refused, not half-read", () => {
    const clone = () => JSON.parse(JSON.stringify(RAW));
    const noRow = clone();
    delete noRow.annual.gross_1k.full2025_launch_bots;
    expect(parseBacktest(noRow)).toBeNull();
    const text = clone();
    text.annual.afterRent_20k.full2025_launch_honest.safeAprPct = "39.6";
    expect(parseBacktest(text)).toBeNull();
    const nan = clone();
    nan.regimes.ftx.honest.boost.worstSeedPct = Number.NaN;
    expect(parseBacktest(nan)).toBeNull();
    const noBots = clone();
    delete noBots.regimes.aug5[FLOW.bots];
    expect(parseBacktest(noBots)).toBeNull();
    expect(parseBacktest(null)).toBeNull();
    expect(parseBacktest({ annual: {}, regimes: {} })).toBeNull();
  });
});

describe("calculator (§4.2)", () => {
  it("the spec's worked example: Safe, $1,000, Typical (devnet, before rent) is about $378 – $396", () => {
    const e = estimateYear(BT, { amount: 1000, tranche: "safe", scenario: "typical" });
    expect(e.view).toBe("gross_1k");
    expect(e.lowUsd).toBeCloseTo(378, 0);
    expect(e.highUsd).toBeCloseTo(396, 0);
    expect(fmtEstimateRange(e)).toBe("$378 – $396");
  });

  it("…and Stress shows about $34 – $375", () => {
    const e = estimateYear(BT, { amount: 1000, tranche: "safe", scenario: "stress" });
    expect(e.lowUsd).toBeCloseTo(34, 0);
    expect(e.highUsd).toBeCloseTo(375, 0);
    expect(fmtEstimateRange(e)).toBe("$34 – $375");
  });

  it("every tranche, scenario, view and amount matches the formula worked by hand from the raw file", () => {
    for (const view of ["gross_1k", "afterRent_20k", "afterRent_5k"] as const) {
      for (const tranche of ["safe", "boost"] as const) {
        for (const scenario of ["typical", "stress"] as const) {
          for (const amount of [10, 55, 250, 1000, 3333, 10_000]) {
            const e = estimateYear(BT, { amount, tranche, scenario, view });
            const h = byHand(view, scenario, tranche, amount);
            expect(e.lowUsd, `${view} ${tranche} ${scenario} $${amount} low`).toBeCloseTo(Math.max(-amount, h.low), 9);
            expect(e.highUsd, `${view} ${tranche} ${scenario} $${amount} high`).toBeCloseTo(Math.max(-amount, h.high), 9);
            expect(e.lowUsd).toBeLessThanOrEqual(e.highUsd);
          }
        }
      }
    }
  });

  it("Boost under fast bots is wiped in both long runs: one figure, the whole deposit, never more", () => {
    const e = estimateYear(BT, { amount: 1000, tranche: "boost", scenario: "stress" });
    expect(e.lowUsd).toBe(-1000);
    expect(e.highUsd).toBe(-1000);
    expect(fmtEstimateRange(e)).toBe("−$1,000");
  });

  it("Boost Typical spans the worse long run's worst seed to the better one's mean", () => {
    const e = estimateYear(BT, { amount: 1000, tranche: "boost", scenario: "typical" });
    expect(e.lowPct).toBe(Math.min(RAW.annual.gross_1k.full2025_launch_honest.boostWorstSeedAprPct, RAW.annual.gross_1k.jan2023_oct2026_launch_honest.boostWorstSeedAprPct));
    expect(e.highPct).toBe(Math.max(RAW.annual.gross_1k.full2025_launch_honest.boostAprPct, RAW.annual.gross_1k.jan2023_oct2026_launch_honest.boostAprPct));
  });

  it("the amount stays on the slider: 10 to 10,000 USDC, whole dollars, unreadable input is the minimum", () => {
    expect([AMOUNT_MIN, AMOUNT_MAX]).toEqual([10, 10_000]);
    expect(clampAmount(5)).toBe(10);
    expect(clampAmount(25_000)).toBe(10_000);
    expect(clampAmount(Number.NaN)).toBe(10);
    expect(clampAmount(123.6)).toBe(124);
    expect(estimateYear(BT, { amount: 50_000, tranche: "safe", scenario: "typical" }).amount).toBe(10_000);
  });

  it("small deposits show cents; from $1,000 up, whole dollars", () => {
    expect(fmtEstimateRange(estimateYear(BT, { amount: 10, tranche: "safe", scenario: "typical" }))).toBe("$3.78 – $3.96");
    expect(fmtEstimateRange(estimateYear(BT, { amount: 10_000, tranche: "safe", scenario: "typical" }))).toBe("$3,780 – $3,960");
  });
});

describe("Safe and Boost cards (§4.1)", () => {
  it("Safe: ~39–40%/yr, range 7–40%/yr, worst test window +1.3% (FTX)", () => {
    const f = trancheFigures(BT, "safe");
    expect(f.headline).toEqual({ lowPct: 39.4, highPct: 39.6 });
    expect(fmtApproxYearly(f.headline)).toBe("~39–40%/yr");
    expect(fmtYearlyRange(f.range)).toBe("7–40%/yr");
    expect(f.worstWindow.pct).toBe(1.3);
    expect(f.worstWindow.regime).toBe(RAW.regimes.ftx.name);
    expect(fmtSignedPct(f.worstWindow.pct)).toBe("+1.3%");
  });

  it("Boost: ~54–83%/yr, range −100% to +85%/yr, worst honest window −50.8% (Aug 5 2024), −100% under bots", () => {
    const f = trancheFigures(BT, "boost");
    expect(fmtApproxYearly(f.headline)).toBe("~54–83%/yr");
    expect(fmtYearlyRange(f.range)).toBe("−100% to +85%/yr");
    expect(f.worstWindow).toEqual({ pct: -50.8, regime: RAW.regimes.aug5.name, flow: FLOW.honest });
    expect(fmtSignedPct(f.worstWindow.pct)).toBe("−50.8%");
    expect(f.worstBotWindow.pct).toBe(-100);
  });

  it("the worst windows are the true minima of the file", () => {
    const all = Object.values(RAW.regimes as Record<string, Record<string, { safe: { worstSeedPct: number } }>>).flatMap((r) =>
      [FLOW.honest, FLOW.bots, FLOW.botsLag].map((f) => r[f].safe.worstSeedPct),
    );
    expect(trancheFigures(BT, "safe").worstWindow.pct).toBe(Math.min(...all));
  });
});

describe("market chips (§1.3): window returns, exactly as the file has them", () => {
  it("nine chips per flow, each the file's own mean and worst seed, never annualised", () => {
    for (const [scenario, flow] of [
      ["typical", FLOW.honest],
      ["stress", FLOW.bots],
    ] as const) {
      const chips = regimeChips(BT, scenario);
      expect(chips).toHaveLength(9);
      for (const c of chips) {
        const src = RAW.regimes[c.key];
        expect(c.name).toBe(src.name);
        expect(c.days).toBe(src.days);
        expect(c.flow).toBe(flow);
        expect(c.safe).toEqual(src[flow].safe);
        expect(c.boost).toEqual(src[flow].boost);
      }
    }
  });

  it("signed percentages: a plus for gains, a true minus for losses, plain zero", () => {
    expect(fmtSignedPct(1.8)).toBe("+1.8%");
    expect(fmtSignedPct(-4.5)).toBe("−4.5%");
    expect(fmtSignedPct(0)).toBe("0.0%");
    expect(fmtSignedPct(-0.01)).toBe("0.0%");
  });
});

// ---------------------------------------------------------------------------
const STATE: YieldState = {
  mode: "house-book",
  asOf: 1_796_000_000,
  safe: { nav: 667.12, principal: 666.67, shares: 666.67, sharePrice: 1.0007 },
  boost: { nav: 333.5, principal: 333.33, shares: 333.33, sharePrice: 1.0005 },
  reserve: 0,
  safeDebt: 0,
  capacity: { capacityUsdc: 1000, deployedUsdc: 250, usedFrac: 0.25, basis: "open-seed" },
  safeDepositsOpen: true,
  params: { kappa: 0.4, boostFloor: 0.25, boostTarget: 1 / 3, lpFeeShare: 0.8, rentPayer: "project" },
  epochs: [
    { closeTs: 1_795_996_800, pools: 3, inc: 1.5, owe: 0, coupon: 0.4, boostNet: 1.1, rent: 6.6, reserveIn: 0, hash: "ab".repeat(32), memoSig: "5".repeat(88) },
    { closeTs: 1_795_910_400, pools: 1, inc: 0.2, owe: 5, coupon: 0.05, boostNet: -4.85, rent: 2.2, reserveIn: 0, hash: "cd".repeat(32), memoSig: null },
  ],
  nextCloseTs: 1_796_083_200,
};

describe("house book read (/api/yield/state)", () => {
  it("a well-formed answer passes through; epochs newest first, at most seven", () => {
    const s = parseYieldState(JSON.parse(JSON.stringify(STATE)));
    expect(s).toEqual(STATE);
    const many = { ...STATE, epochs: Array.from({ length: 9 }, (_, i) => ({ ...STATE.epochs[0], closeTs: 1_790_000_000 + i * 86_400 })) };
    const parsed = parseYieldState(many)!;
    expect(parsed.epochs).toHaveLength(7);
    expect(parsed.epochs[0].closeTs).toBe(1_790_000_000 + 8 * 86_400);
  });

  it("anything else is unavailable: wrong mode, a missing figure, a string where a number belongs, an error body", () => {
    expect(parseYieldState({ ...STATE, mode: "vault" })).toBeNull();
    expect(parseYieldState({ ...STATE, reserve: undefined })).toBeNull();
    expect(parseYieldState({ ...STATE, safe: { ...STATE.safe, nav: "667.12" } })).toBeNull();
    expect(parseYieldState({ ...STATE, capacity: { capacityUsdc: 1000, deployedUsdc: 250 } })).toBeNull();
    expect(parseYieldState({ ...STATE, epochs: [{ ...STATE.epochs[0], inc: Number.NaN }] })).toBeNull();
    expect(parseYieldState({ ok: false, error: "not found" })).toBeNull();
    expect(parseYieldState(null)).toBeNull();
  });

  it("figures render as read; a zero reserve shows as $0.00; memo links go to Solscan devnet", () => {
    const html = renderToStaticMarkup(createElement(HouseBookView, { state: STATE }));
    expect(html).toContain("$667.12");
    expect(html).toContain("share price 1.0007");
    expect(html).toContain("$333.50");
    expect(html).toContain("25.0%");
    expect(html).toMatch(/data-part="hb-reserve"[^]*?\$0\.00/);
    expect(html).toContain(`https://solscan.io/tx/${"5".repeat(88)}?cluster=devnet`);
    expect(html).toContain("pending");
    expect(html).toContain("−$4.85");
    expect(html).toContain(fmtEpochClose(STATE.epochs[0].closeTs));
    expect(fmtEpochClose(STATE.epochs[0].closeTs)).toMatch(/^[A-Z][a-z]{2} \d{1,2}, 6 PM C[SD]T$/);
  });

  it("the deployed figure says which it is: the open seed (/safety's), or an older keeper's at-cost one", () => {
    const capacity = (s: YieldState) =>
      renderToStaticMarkup(createElement(HouseBookView, { state: s }))
        .split('data-part="hb-capacity"')[1]
        .split("</div>")[0]
        .replace(/<[^>]+>/g, "|");
    expect(capacity(STATE)).toContain("$250 seed in open pools, of $1,000");
    // An older keeper's answer has no basis: its figure counts pulled pools at cost until they settle.
    const older = parseYieldState({ ...STATE, capacity: { capacityUsdc: 1000, deployedUsdc: 250, usedFrac: 0.25 } })!;
    expect(older.capacity.basis).toBe("at-cost");
    expect(capacity(older)).toContain("$250 at cost until settled, of $1,000");
    expect(parseYieldState({ ...STATE, capacity: { ...STATE.capacity, basis: "anything" } })!.capacity.basis).toBe("at-cost");
  });

  it("before the first close it says so, with the close time, not an empty table", () => {
    const html = renderToStaticMarkup(createElement(HouseBookView, { state: { ...STATE, epochs: [] } }));
    expect(html).toContain("No epoch has closed yet");
    expect(html).not.toContain("<table");
  });

  it("a failed read says unavailable and draws no figure at all", () => {
    const html = renderToStaticMarkup(createElement(HouseBookView, { state: "unavailable" }));
    expect(html).toContain("unavailable");
    expect(html).not.toMatch(/\$\d|\d%|share price/);
    const loading = renderToStaticMarkup(createElement(HouseBookView, { state: "loading" }));
    expect(loading).not.toMatch(/\$\d|\d%/);
  });
});

describe("panel copy (§4.3)", () => {
  const html = renderToStaticMarkup(createElement(EarnYieldPanel));
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

  it("the spec's copy, word for word", () => {
    expect(EARN_COPY.safe).toBe(
      "Paid first, loses last. Safe gets 40% of its share of income before anyone else, and only loses money if Boost is wiped out.",
    );
    expect(EARN_COPY.boost).toBe("Paid more, loses first. Boost earns the rest of the income and pays every claim first. It can lose everything.");
    // FINAL_SWEEP B10: the range includes FTX (Nov 2022), which the chips and the worst case cite.
    expect(EARN_COPY.disclaimer).toBe(
      "Backtest estimate on real SOL prices (Nov 2022 – Dec 2026) and assumed demand, after our risk fixes. Not a promise. Past backtests don't predict future returns. You can lose your deposit.",
    );
    expect(EARN_COPY.withdrawals).toBe(
      "Withdrawals pay at the next 6 PM CST close after the pools you're backing expire, usually within 1–2 days. You can't step out of pools that are already open.",
    );
    // MASTER_DEV_HANDOFF §0: no token until after the hackathon results, and the only token copy anywhere
    // is "Token boost: not live" (the footer's "NO TOKEN" stays).
    expect(EARN_COPY.token).toBe("Token boost: not live.");
    expect(EARN_COPY.tokenNotLive).toBe("Not live");
    const tokenSentences = Object.values(EARN_COPY)
      .flatMap((s) => s.split(/(?<=\.)\s+/))
      .filter((s) => /token/i.test(s));
    expect(tokenSentences).toEqual(["Token boost: not live."]);
    expect(read("src/components/EarnYieldPanel.tsx")).not.toMatch(/no token today|if one launches/i);
    expect(read("src/components/EarnYieldPanel.tsx")).not.toMatch(/\$AIRBAG|token launch/i);
    expect(EARN_COPY.devnet).toBe("Public Beta · Devnet: test mUSDC only. Mainnet coming soon.");
    expect(`${RELEASE_LABEL}|${RELEASE_NOTE}`).toBe("Public Beta · Devnet|Mainnet coming soon");
    expect(EARN_COPY.split).toBe(
      "Safe is paid first: 40% of what its share of the book would earn. Boost gets everything else and pays every claim. If Boost runs out, Safe pays, and Boost's future income repays Safe before Boost earns again.",
    );
    expect(EARN_COPY.heading).toBe("Earn Yield");
    // The copy's 40% is the coupon the waterfall pays.
    expect(`${KAPPA * 100}%`).toBe("40%");
  });

  it("Safe's max-loss line says what the backtest file says: every run ended above principal, with a dip of up to 3.1% within a run", () => {
    expect(EARN_COPY.maxLossSafe).toBe(
      "Up to your whole deposit, but only after Boost is wiped. Safe ended every simulated run above principal; it dipped up to 3.1% within a run.",
    );
    type Cell = { safe: { worstSeedPct: number }; safeMaxDDPct: number };
    const windows = Object.values(RAW.regimes as Record<string, Record<string, Cell | string | number>>).flatMap((r) =>
      Object.values(r).filter((v): v is Cell => typeof v === "object"),
    );
    const longRuns = Object.values(RAW.annual as Record<string, Record<string, { safeWorstSeedAprPct: number; safeMaxDDPct: number }>>).flatMap((v) =>
      Object.values(v),
    );
    expect(windows).toHaveLength(27);
    expect(longRuns).toHaveLength(24);
    // "ended every simulated run above principal": the worst seed of every window and of every long run is a gain.
    expect(Math.min(...windows.map((w) => w.safe.worstSeedPct))).toBe(1.3);
    expect(Math.min(...longRuns.map((r) => r.safeWorstSeedAprPct))).toBeGreaterThan(0);
    // "dipped up to 3.1% within a run": the largest Safe drawdown anywhere in the file.
    const dips = [...windows, ...longRuns].map((r) => r.safeMaxDDPct);
    expect(Math.max(...dips)).toBe(3.1);
    expect(RAW.regimes.oct23["bots + 2m oracle lag"].safeMaxDDPct).toBe(3.1);
    expect(EARN_COPY.maxLossSafe).toContain(`dipped up to ${Math.max(...dips)}% within a run`);
    // So "never below principal" (and "never happened") is not said anywhere on the panel or in its source.
    const wrong = /never\s+(went\s+|dipped\s+)?below\s+(its\s+)?principal|never\s+happened/i;
    expect(text).not.toMatch(wrong);
    for (const f of ["src/components/EarnYieldPanel.tsx", "src/lib/yield/backtest.ts", "src/lib/yield/params.ts", "src/app/guide/guideContent.ts", "README.md", "docs/YIELD_SPEC.md"]) {
      expect(read(f).replace(/\*\(Corrected Dec 6:[^)]*\)\*/g, ""), f).not.toMatch(wrong);
    }
  });

  it("what the backtest assumes is said once beside the disclaimer: 582 runs of a fixed book, and an older crisis rule than the live one", () => {
    expect(RISK.CRISIS_MOVE_5M_PCT).toBe(1.5);
    expect(EARN_COPY.backtestBasis).toBe(
      "The yield backtest is 582 simulated runs of a fixed book: no deposits or withdrawals during a run. It used an older crisis rule (cover pulled on a 2.5% move in 5 minutes). The live rule is stricter (1.5% in 5 minutes), and the figures have not been re-run on it.",
    );
    // 582, from the report the figures come from: the chosen design's row in each of the six tables counts the runs
    // where Safe lost money, 0/162 in the three window views and 0/32 in the three long-run views.
    const rows = read("docs/yield/tranche.md")
      .split(/\r?\n/)
      .filter((l) => l.startsWith("| Boost 33% / Safe coupon 40% |"))
      .map((l) => l.split("|")[4].trim());
    expect(rows).toEqual(["0/162", "0/162", "0/162", "0/32", "0/32", "0/32"]);
    const runs = rows.reduce((n, r) => n + Number(r.split("/")[1]), 0);
    expect(runs).toBe(582);
    expect(EARN_COPY.backtestBasis).toContain(`${runs} simulated runs`);
    // A fixed book: the engine has no deposit and no withdrawal anywhere, and sets Safe and Boost once at the start.
    const engine = read("docs/yield/tranche_waterfall.cjs");
    expect(engine).not.toMatch(/deposit|withdraw/i);
    expect(engine).toContain("let S = C0 * (1 - P.b), J = C0 * P.b");
    // The backtest's own rule set, as YIELD_SPEC §1.1 and the data file name it.
    expect(RAW.source).toContain("FIX_ALL rules");
    expect(read("docs/YIELD_SPEC.md")).toMatch(/`FIX_ALL`\s+=[^\n]*crisis\s+pull\s+\(2\.5%\s+move\s+in\s+5\s+min/);
    expect(html).toMatch(/data-part="backtest-disclaimer"[\s\S]*data-part="backtest-basis"[\s\S]*data-part="withdrawals"/);
  });

  it("every piece of that copy is on the rendered panel", () => {
    // Boost's max-loss line shows once Boost is picked in the calculator (the e2e suite clicks it).
    for (const [k, v] of Object.entries(EARN_COPY)) if (k !== "maxLossBoost") expect(text, k).toContain(v);
    expect(read("src/components/EarnYieldPanel.tsx")).toContain("safe ? EARN_COPY.maxLossSafe : EARN_COPY.maxLossBoost");
  });

  it("the calculator opens on the worked example and labels it before pool rent", () => {
    expect(text).toContain("$378 – $396");
    expect(text).toContain("in a year (backtest estimate), before pool rent");
    expect(text).toContain("Estimated USDC in 12 months");
  });

  it('no APY, no "guaranteed", "risk-free" or "stable", in the markup or the source', () => {
    const banned = /guarantee|risk[- ]free|stable|\bAPY\b/i;
    expect(text).not.toMatch(banned);
    // Source too, comments aside (a list "stable between ticks" is about React keys, not money).
    const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
    for (const f of ["src/components/EarnYieldPanel.tsx", "src/lib/yield/backtest.ts", "src/lib/yield/house-book.ts", "src/components/UnderwriteView.tsx"]) {
      expect(code(f), f).not.toMatch(banned);
    }
    // The yearly estimates are lines of text, never a badge.
    const badges = html.match(/class="badge[^"]*"[^>]*>[^<]*</g) ?? [];
    for (const b of badges) expect(b, b).not.toMatch(/%|\/yr/);
  });

  it("each card puts the calculator's Stress answer on $1,000 beside its headline (§2.2.7)", () => {
    const line = (t: Tranche) => {
      const card = html.slice(html.indexOf(`data-part="tranche-${t}"`));
      const at = card.indexOf('data-part="tranche-stress"');
      return card.slice(card.indexOf(">", at) + 1, card.indexOf("</p>", at)).replace(/<[^>]+>/g, "");
    };
    for (const t of ["safe", "boost"] as const) {
      const e = estimateYear(BT, { amount: 1000, tranche: t, scenario: "stress" });
      expect(line(t)).toBe(`Stress (fast bots): ${fmtEstimateRange(e)} in a year on $1,000`);
    }
    expect(line("safe")).toBe("Stress (fast bots): $34 – $375 in a year on $1,000");
  });

  it("/safety's whole-book line links to the window returns, and they are where it points", () => {
    expect(EARN_WINDOW_RETURNS).toBe("/earn#window-returns");
    expect(html).toMatch(/<section id="window-returns"[^>]*data-part="regimes"/);
  });

  it("no window return is shown as a yearly rate: '/yr' appears only on the long-run figures", () => {
    const chips = html.split('data-part="regime-chip"').slice(1);
    expect(chips).toHaveLength(9);
    for (const c of chips) expect(c.slice(0, c.indexOf("</li>"))).not.toMatch(/\/yr|per year|annual/i);
  });

  it("the house book starts out reading, never as zeros", () => {
    expect(html).toContain('data-part="house-book-loading"');
    expect(html).not.toContain('data-part="house-book-figures"');
  });
});

describe("the direct pool deposit (§2.6)", () => {
  const src = read("src/components/UnderwriteView.tsx");

  it('sits under a collapsed "Advanced" section, closed by default', () => {
    expect(src).toMatch(/<details className="[^"]*" data-part="direct-pools">/);
    expect(src).not.toMatch(/<details[^>]*\bopen\b/);
    expect(src).toContain("Advanced: back one pool directly (no tranche, pro-rata)");
    expect(src.indexOf("<EarnYieldPanel />")).toBeLessThan(src.indexOf('data-part="direct-pools"'));
    expect(src.indexOf('data-part="direct-pools"')).toBeLessThan(src.indexOf('<Pills label="Deposit size"'));
  });

  it("says direct pool LPs get no creator-fee share, and no longer that swap fees just skip LPs", () => {
    expect(src).toMatch(/Direct pool LPs get no creator-fee\s+share/);
    expect(src).toMatch(/reaches only Safe and Boost, through the book/);
    expect(src).not.toMatch(/Swap fees go to the\s+protocol and the market creator, not LPs/);
  });
});

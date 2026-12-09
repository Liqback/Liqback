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
import {
  BOOST_PRICE_NOTE,
  EARN_COPY,
  EarnYieldPanel,
  HouseBookView,
  STRESS_COPY,
  boostPriceNote,
  firstSentence,
  fmtBookUsd,
  houseBookSummary,
  scenarioLine,
} from "@/components/EarnYieldPanel";
import { EARN_TRANCHE_DEPOSITS, RELEASE_LABEL, RELEASE_NOTE } from "@/lib/config";
import { fundsBlocker } from "@/lib/engine/guards";
import { LOW } from "@/lib/pmamm-kit/burner";
import {
  AMOUNT_MIN,
  FLOW,
  SCENARIO_ROWS,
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
import {
  BALANCE_UNREAD_TEXT,
  MAX_CHIP_TITLE,
  NO_FUNDS_TEXT,
  SAFE_FULL_FACE,
  SAFE_FULL_PICK,
  SAFE_FULL_TEXT,
  SOL_FEE_RESERVE,
  amountText,
  checkPoolAmount,
  checkTrancheAmount,
  directPoolMax,
  dropExtraDecimals,
  floorCents,
  fmtAmountUsd,
  fmtSharePct,
  parseAmount,
  safeIsFull,
  safeRoomFromState,
  shownMessage,
  trancheKeyLabel,
  trancheMax,
  trancheSharePct,
  type ParsedAmount,
} from "@/lib/yield/deposit-amount";
import { SWRConfig } from "swr";
import { YIELD_STATE_PATH, fmtEpochClose, parseYieldState } from "@/lib/yield/house-book";
import { RISK } from "@/lib/risk/config";
import { KAPPA, LP_FEE_SHARE, MIN_DEPOSIT_USDC, SAFE_DEPOSIT_MIN_BOOST_RATIO } from "@/lib/yield/params";
import { initialBook, safeDepositRoom } from "@/lib/yield/waterfall";
import type { YieldState } from "@/lib/yield/state-types";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const RAW = JSON.parse(read("public/yield/backtest.json"));
const BT = parseBacktest(RAW) as Backtest;
/** Each `<InfoTip …>…</InfoTip>` in the panel's source: a tip's words render only while it is open, so they are read here. */
const infoTips = () =>
  read("src/components/EarnYieldPanel.tsx")
    .split("<InfoTip ")
    .slice(1)
    .map((t) => t.slice(0, t.indexOf("</InfoTip>")));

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

  // DECLUTTER_SPEC §8.3 reverses the old slider rule (10 to 10,000, whole dollars): the amount is estimated as typed.
  it("any amount is estimated as typed: $10.50 stays $10.50, $25,000 is $25,000, nothing is clamped or rounded", () => {
    expect(AMOUNT_MIN).toBe(MIN_DEPOSIT_USDC);
    expect(AMOUNT_MIN).toBe(10);
    const cents = estimateYear(BT, { amount: 10.5, tranche: "safe", scenario: "typical" });
    expect(cents.amount).toBe(10.5);
    expect(cents.lowUsd).toBeCloseTo((10.5 * cents.lowPct) / 100, 12);
    const big = estimateYear(BT, { amount: 25_000, tranche: "safe", scenario: "typical" });
    expect(big.amount).toBe(25_000);
    expect(big.highUsd).toBeCloseTo((25_000 * big.highPct) / 100, 9);
    expect(fmtEstimateRange(big)).toBe("$9,450 – $9,900");
    expect(estimateYear(BT, { amount: 123.6, tranche: "boost", scenario: "typical" }).amount).toBe(123.6);
    // Only a value that is not a positive number counts as nothing.
    for (const bad of [Number.NaN, -5, 0]) expect(estimateYear(BT, { amount: bad, tranche: "safe", scenario: "typical" }).amount).toBe(0);
    // No clamp is left to rewrite the field on blur.
    const src = read("src/components/EarnYieldPanel.tsx") + read("src/lib/yield/backtest.ts");
    expect(src).not.toMatch(/clampAmount|AMOUNT_MAX|type="range"/);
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
    expect(EARN_COPY.depositsClosed).toBe("Deposits are not open in this beta. You can still try an amount to see the estimate.");
    const tokenSentences = Object.values(EARN_COPY)
      .flatMap((s) => s.split(/(?<=\.)\s+/))
      .filter((s) => /token/i.test(s));
    expect(tokenSentences).toEqual(["Token boost: not live."]);
    expect(read("src/components/EarnYieldPanel.tsx")).not.toMatch(/no token today|if one launches/i);
    expect(read("src/components/EarnYieldPanel.tsx")).not.toMatch(/\$LIQBACK|token launch/i);
    // DECLUTTER_SPEC §2.4 E2: the beta banner said what the header's release pill says, and is gone from the panel.
    expect(EARN_COPY).not.toHaveProperty("devnet");
    expect(html).not.toContain('data-part="devnet-banner"');
    expect(text).not.toContain("test mUSDC only");
    expect(`${RELEASE_LABEL}|${RELEASE_NOTE}`).toBe("Public Beta · Devnet|Mainnet coming soon");
    expect(EARN_COPY.faceLine).toBe("Estimates from a backtest, not a promise. You can lose your deposit.");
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
    for (const f of ["src/components/EarnYieldPanel.tsx", "src/lib/yield/backtest.ts", "src/lib/yield/params.ts", "src/app/guide/guideContent.ts", "README.md", "docs/TECHNICAL.md", "docs/YIELD_SPEC.md"]) {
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
    // §2.4 E6: beside the disclaimer, behind "How these numbers work" (an info tap's words are in the page only while it is open).
    const tip = infoTips().find((t) => t.includes('title="How these numbers work"')) ?? "";
    expect(tip).toMatch(/data-part="backtest-disclaimer"[\s\S]*data-part="backtest-basis"[\s\S]*data-part="withdrawals"/);
  });

  it("every piece of that copy is on the panel: on its face, or behind the info tap that holds it", () => {
    // Boost's max-loss line shows once Boost is picked in the form (the e2e suite clicks it).
    // DECLUTTER_SPEC §2.4 E6 and E8 put the disclaimer, the basis, withdrawals and the split behind two info taps.
    const behindTaps: Record<string, string> = {
      disclaimer: "How these numbers work",
      backtestBasis: "How these numbers work",
      withdrawals: "How these numbers work",
      split: "How Safe and Boost share",
    };
    for (const [k, v] of Object.entries(EARN_COPY)) {
      if (k === "maxLossBoost") continue;
      if (k in behindTaps) {
        const tip = infoTips().find((t) => t.includes(`title="${behindTaps[k]}"`)) ?? "";
        expect(tip, k).toContain(`{EARN_COPY.${k}}`);
        expect(text, `${k} is not on the face`).not.toContain(v);
      } else {
        expect(text, k).toContain(v);
      }
    }
    expect(read("src/components/EarnYieldPanel.tsx")).toContain("safe ? EARN_COPY.maxLossSafe : EARN_COPY.maxLossBoost");
  });

  // DECLUTTER_SPEC §8.3 words the estimate "Est. $378 – $396 in 12 months (backtest)": before an amount is typed it is a
  // muted example on $1,000, still labelled before pool rent.
  it("the form opens on the worked example, labelled an example and before pool rent", () => {
    expect(text).toContain("Example: $1,000 in Safe");
    expect(text).toContain("Est. $378 – $396 in 12 months (backtest, before pool rent)");
    expect(html).toContain('data-example="true"');
  });

  it('no APY, no "guaranteed", "risk-free" or "stable", in the markup or the source', () => {
    const banned = /guarantee|risk[- ]free|stable|\bAPY\b/i;
    expect(text).not.toMatch(banned);
    // Source too, comments aside (a list "stable between ticks" is about React keys, not money).
    const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
    for (const f of [
      "src/components/EarnYieldPanel.tsx",
      "src/lib/yield/backtest.ts",
      "src/lib/yield/deposit-amount.ts",
      "src/lib/yield/house-book.ts",
      "src/components/UnderwriteView.tsx",
    ]) {
      expect(code(f), f).not.toMatch(banned);
    }
    // The yearly estimates are lines of text, never a badge.
    const badges = html.match(/class="badge[^"]*"[^>]*>[^<]*</g) ?? [];
    for (const b of badges) expect(b, b).not.toMatch(/%|\/yr/);
  });

  it("each card keeps the form's Stress answer on $1,000 under its Details (§2.2.7, DECLUTTER_SPEC §2.4 E3)", () => {
    const line = (t: Tranche) => {
      const card = html.slice(html.indexOf(`data-part="tranche-${t}"`));
      const at = card.indexOf('data-part="tranche-stress"');
      return card.slice(card.indexOf(">", at) + 1, card.indexOf("</p>", at)).replace(/<[^>]+>/g, "");
    };
    for (const t of ["safe", "boost"] as const) {
      const e = estimateYear(BT, { amount: 1000, tranche: t, scenario: "stress" });
      expect(line(t)).toBe(`Stress (fast bots, worst seed to mean): ${fmtEstimateRange(e)} in a year on $1,000`);
    }
    expect(line("safe")).toBe("Stress (fast bots, worst seed to mean): $34 – $375 in a year on $1,000");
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

// ---------------------------------------------------------------------------
// DECLUTTER_SPEC §8: any amount, never rewritten; one message at a time; the ledger's own limits.
const num = (text: string) => parseAmount(text);
const check = (text: string, o: Partial<{ tranche: Tranche; balanceUsdc: number | null; balanceSol: number | null; safeRoomUsdc: number | null }> = {}) =>
  checkTrancheAmount({ parsed: num(text), tranche: "boost", balanceUsdc: 1000, balanceSol: 0.05, safeRoomUsdc: 50_000, ...o });
const first = (text: string, o: Parameters<typeof check>[1] = {}) => check(text, o).messages[0]?.text ?? null;
/** The live book read at 9:50 AM CST Dec 6 (DECLUTTER_SPEC §8.1): Safe exactly twice Boost. */
const LIVE: YieldState = {
  ...STATE,
  safe: { nav: 43_237.52, principal: 43_237.52, shares: 43_237.52, sharePrice: 1 },
  boost: { nav: 21_618.76, principal: 21_618.76, shares: 21_618.76, sharePrice: 1 },
};

describe("the amount field reads what was typed (§8.2)", () => {
  it("digits, one point, commas ignored; a minus, an e or letters are not a number; empty is empty", () => {
    expect(num("1,000")).toEqual({ kind: "number", value: 1000, extraDecimals: false });
    expect(num("25.5")).toEqual({ kind: "number", value: 25.5, extraDecimals: false });
    expect(num("25.555")).toEqual({ kind: "number", value: 25.55, extraDecimals: true });
    expect(num("$25")).toEqual({ kind: "number", value: 25, extraDecimals: false });
    expect(num(" 10.50 ")).toEqual({ kind: "number", value: 10.5, extraDecimals: false });
    expect(num("0")).toEqual({ kind: "number", value: 0, extraDecimals: false });
    for (const bad of ["abc", "-5", "1e3", "e", ".", "$", "1.2.3", "5 000"]) expect(num(bad), bad).toEqual({ kind: "invalid" });
    expect(num("")).toEqual({ kind: "empty" });
    expect(num("   ")).toEqual({ kind: "empty" });
  });

  it("digits past the second decimal are the one thing the field drops, and it says so", () => {
    expect(dropExtraDecimals("25.555")).toBe("25.55");
    expect(dropExtraDecimals("1,000.129")).toBe("1,000.12");
    for (const kept of ["25.55", "25.5", "25", "abc", "", "-5.555"]) expect(dropExtraDecimals(kept), kept).toBeNull();
    expect(first("25.555")).toBe("Up to 2 decimals.");
    // The note does not block: 25.55 is still a deposit.
    expect(check("25.555").ok).toBe(true);
  });

  it("$10.50 stays $10.50 and $25,000 stays $25,000: chips, Max and keys say the amount as typed", () => {
    expect(amountText(10.5)).toBe("10.50");
    expect(amountText(25_000)).toBe("25000");
    expect(fmtAmountUsd(10.5)).toBe("$10.50");
    expect(fmtAmountUsd(25_000)).toBe("$25,000");
    expect(fmtAmountUsd(12.5)).toBe("$12.50");
    expect((num(amountText(10.5)) as { value: number }).value).toBe(10.5);
    expect(check("25,000", { balanceUsdc: 30_000 }).ok).toBe(true);
  });
});

describe("one message at a time, in the spec's order (§8.4)", () => {
  it("each row says its words", () => {
    expect(check("").messages).toEqual([]);
    expect(check("").empty).toBe(true);
    expect(check("").ok).toBe(false);
    expect(first("abc")).toBe("Enter a number, like 25 or 25.50.");
    expect(first("-5")).toBe("Enter a number, like 25 or 25.50.");
    expect(first("0")).toBe("Enter more than $0.");
    expect(first("7")).toBe(`The minimum deposit is $${MIN_DEPOSIT_USDC}.`);
    expect(first("9.99")).toBe("The minimum deposit is $10.");
    expect(first("5000")).toBe("You have 1,000.00 mUSDC. Enter that or less.");
    expect(check("5000").messages[0].action).toBe("use-max");
    expect(first("100", { balanceUsdc: 0 })).toBe(NO_FUNDS_TEXT);
    expect(check("100", { balanceUsdc: 0 }).messages[0].action).toBe("get-test-funds");
    expect(first("100", { balanceUsdc: null })).toBe(BALANCE_UNREAD_TEXT);
    expect(first("100", { balanceSol: 0.002 })).toBe("Not enough SOL for network fees.");
    expect(first("100", { tranche: "safe", safeRoomUsdc: 0 })).toBe(SAFE_FULL_TEXT);
    expect(check("100", { tranche: "safe", safeRoomUsdc: 0 }).messages[0].action).toBe("switch-boost");
    expect(first("900", { tranche: "safe", safeRoomUsdc: 16_762.48, balanceUsdc: 20_000 })).toBe(null);
    expect(first("17000", { tranche: "safe", safeRoomUsdc: 16_762.48, balanceUsdc: 20_000 })).toBe(
      "Safe has room for $16,762.48 right now. Enter that or less, or add Boost.",
    );
    expect(first("100")).toBe(null);
    expect(check("100").ok).toBe(true);
  });

  it("the top row wins when several apply", () => {
    const all = { tranche: "safe" as const, balanceUsdc: 50, balanceSol: 0.001, safeRoomUsdc: 0 };
    expect(check("abc", all).messages.map((m) => m.issue)).toEqual(["invalid"]);
    expect(check("7", all).messages.map((m) => m.issue)).toEqual(["below-min", "low-sol", "safe-full"]);
    expect(check("5000", all).messages.map((m) => m.issue)).toEqual(["over-balance", "low-sol", "safe-full"]);
    expect(check("25", all).messages.map((m) => m.issue)).toEqual(["low-sol", "safe-full"]);
    expect(check("25.555", all).messages.map((m) => m.issue)).toEqual(["extra-decimals", "low-sol", "safe-full"]);
    expect(check("0", { ...all, balanceUsdc: 0 }).messages.map((m) => m.issue)).toEqual(["not-positive", "no-funds", "low-sol", "safe-full"]);
    // An empty wallet says so, not "You have 0.00 mUSDC" (the spec's table would let the balance row win).
    expect(check("100", { balanceUsdc: 0 }).messages.map((m) => m.issue)).toEqual(["no-funds"]);
    // Boost has no room check: the same amount Safe refuses is fine for Boost.
    expect(check("25", { ...all, tranche: "boost", balanceSol: 0.05 }).ok).toBe(true);
  });

  it("zero and under the minimum wait for the field to be left; the others show while typing", () => {
    expect(shownMessage(check("7"), false)).toBeNull();
    expect(shownMessage(check("7"), true)?.text).toBe("The minimum deposit is $10.");
    expect(shownMessage(check("0"), false)).toBeNull();
    expect(shownMessage(check("abc"), false)?.issue).toBe("invalid");
    expect(shownMessage(check("5000"), false)?.issue).toBe("over-balance");
    expect(shownMessage(check(""), true)).toBeNull();
  });

  it("errors are red-barred; a wallet waiting on funds and the decimals note are calm", () => {
    const tone = (text: string, o: Parameters<typeof check>[1] = {}) => check(text, o).messages[0].tone;
    for (const t of ["abc", "0", "7", "5000"]) expect(tone(t), t).toBe("error");
    expect(tone("100", { balanceUsdc: 0 })).toBe("note");
    expect(tone("100", { balanceUsdc: null })).toBe("note");
    expect(tone("25.555")).toBe("note");
  });

  it("an unread balance is said in fundsBlocker's words, never as 0; an empty wallet never as 'Not enough mUSDC in the burner'", () => {
    expect(BALANCE_UNREAD_TEXT).toBe(fundsBlocker(null, 1));
    expect(BALANCE_UNREAD_TEXT).toBe("The wallet's balance has not been read yet. Open the wallet pill and refresh balances.");
    expect(NO_FUNDS_TEXT).toBe("Your test wallet has no mUSDC yet.");
    const words = [...check("100", { balanceUsdc: 0 }).messages, ...check("100", { balanceUsdc: null }).messages].map((m) => m.text).join(" ");
    expect(words).not.toMatch(/0\.00|burner|retrying|one claim per wallet/i);
    expect(read("src/lib/yield/deposit-amount.ts")).not.toMatch(/Not enough mUSDC in the burner|Funding is retrying/);
  });

  it("the SOL kept for fees is the wallet's own top-up level, 0.003", () => {
    expect(SOL_FEE_RESERVE).toBe(LOW.sol);
    expect(SOL_FEE_RESERVE).toBe(0.003);
    expect(first("100", { balanceSol: 0.003 })).toBeNull();
    expect(first("100", { balanceSol: 0.00299 })).toBe("Not enough SOL for network fees.");
  });

  it("the key: 'Enter an amount' until there is a number, then 'Deposit (not open yet)' while deposits are off", () => {
    expect(EARN_TRANCHE_DEPOSITS).toBe(false);
    const p = (t: string): ParsedAmount => num(t);
    expect(trancheKeyLabel(p(""), false)).toBe("Enter an amount");
    expect(trancheKeyLabel(p("abc"), false)).toBe("Enter an amount");
    expect(trancheKeyLabel(p("1000"), false)).toBe("Deposit (not open yet)");
    expect(trancheKeyLabel(p("7"), false)).toBe("Deposit (not open yet)");
    expect(trancheKeyLabel(p("1000"), true)).toBe("Deposit $1,000");
    expect(trancheKeyLabel(p("12.5"), true)).toBe("Deposit $12.50");
  });
});

describe("Safe's room and Max come from the ledger (§8.1)", () => {
  it("Safe's room is the waterfall's safeDepositRoom: the live 2:1 book has none; Boost $30,000 on Safe $43,237.52 leaves $16,762.48", () => {
    expect(SAFE_DEPOSIT_MIN_BOOST_RATIO).toBe(0.5);
    expect(safeRoomFromState(LIVE)).toBe(0);
    expect(first("100", { tranche: "safe", safeRoomUsdc: safeRoomFromState(LIVE) })).toBe(SAFE_FULL_TEXT);
    const more = { ...LIVE, boost: { ...LIVE.boost, nav: 30_000, principal: 30_000, shares: 30_000 } };
    expect(30_000 / 0.5 - 43_237.52).toBeCloseTo(16_762.48, 6);
    expect(safeRoomFromState(more)).toBe(16_762.48);
    // The same answer as the waterfall's own function on a book it built.
    const book = initialBook({ safeUsdc: 43_237.52, boostUsdc: 30_000, owner: "house" });
    expect(floorCents(safeDepositRoom(book))).toBe(16_762.48);
    // A book that says Safe deposits are shut has no room, whatever the NAVs.
    expect(safeRoomFromState({ ...more, safeDepositsOpen: false })).toBe(0);
  });

  it("FINDINGS #17: a full Safe says so on its card before any amount, and its key goes to Boost", () => {
    // The same test as the form's safe-full message; an unread book is not full.
    expect(safeIsFull(0)).toBe(true);
    expect(safeIsFull(-1)).toBe(true);
    expect(safeIsFull(0.01)).toBe(false);
    expect(safeIsFull(null)).toBe(false);
    expect(SAFE_FULL_FACE).toBe("Full right now · $0 room");
    expect(SAFE_FULL_PICK).toBe("Safe is full — see Boost");
    expect(MAX_CHIP_TITLE).toBe("Max is your balance or the room left, whichever is smaller.");

    const render = (state: YieldState) =>
      renderToStaticMarkup(createElement(SWRConfig, { value: { fallback: { [YIELD_STATE_PATH]: state }, provider: () => new Map() } }, createElement(EarnYieldPanel)));
    const card = (html: string, t: Tranche) => {
      const from = html.indexOf(`data-part="tranche-${t}"`);
      return html.slice(from, html.indexOf('data-part="tranche-pick"', from) + 400);
    };

    // The live 2:1 book: Safe has no room.
    const full = render(LIVE);
    const safe = card(full, "safe");
    expect(safe).toContain(`data-part="tranche-full">${SAFE_FULL_FACE}<`);
    expect(safe).toMatch(new RegExp(`<button type="button" class="key key-outline[^"]*" data-part="tranche-pick" data-full="true">${SAFE_FULL_PICK}<`));
    expect(safe).not.toContain(">Deposit in Safe<");
    // Boost is untouched: its orange key, no full line.
    const boost = card(full, "boost");
    expect(boost).toContain(">Deposit in Boost<");
    expect(boost).not.toContain('data-part="tranche-full"');

    // Room in Safe: the card is as it was.
    const open = render({ ...LIVE, boost: { ...LIVE.boost, nav: 30_000, principal: 30_000, shares: 30_000 } });
    expect(card(open, "safe")).toContain(">Deposit in Safe<");
    expect(open).not.toContain('data-part="tranche-full"');
  });

  it("the Max chip says what Max is, on hover and to a screen reader, even while it is shut", () => {
    const src = read("src/components/EarnYieldPanel.tsx");
    expect(src).toContain("? MAX_CHIP_TITLE");
    expect(src).toMatch(/title: maxTitle,\s+description: maxTitle,/);
    // On the page (no wallet read here): the chip is shut, and its title and its description say why.
    const html = renderToStaticMarkup(createElement(EarnYieldPanel));
    const max = html.match(/<button[^>]*>Max<\/button>/)?.[0] ?? "";
    expect(max).toContain("disabled");
    expect(max).toContain(`title="The wallet&#x27;s balance has not been read yet"`);
    const id = max.match(/aria-describedby="([^"]+)"/)?.[1] ?? "none";
    expect(html).toContain(`<span id="${id}" hidden="">The wallet&#x27;s balance has not been read yet</span>`);
  });

  it("Max is the balance (and for Safe its room), down to the cent; no dollar held back for a tranche", () => {
    expect(trancheMax({ tranche: "boost", balanceUsdc: 1000, safeRoomUsdc: 0 })).toBe(1000);
    expect(trancheMax({ tranche: "boost", balanceUsdc: 999.999, safeRoomUsdc: null })).toBe(999.99);
    expect(trancheMax({ tranche: "safe", balanceUsdc: 20_000, safeRoomUsdc: 16_762.48 })).toBe(16_762.48);
    expect(trancheMax({ tranche: "safe", balanceUsdc: 1000, safeRoomUsdc: 16_762.48 })).toBe(1000);
    expect(trancheMax({ tranche: "safe", balanceUsdc: 1000, safeRoomUsdc: 0 })).toBe(0);
    expect(trancheMax({ tranche: "safe", balanceUsdc: 1000, safeRoomUsdc: null })).toBeNull();
    expect(trancheMax({ tranche: "boost", balanceUsdc: null, safeRoomUsdc: 10 })).toBeNull();
    expect(floorCents(16_762.479999999996)).toBe(16_762.48);
    expect(floorCents(0.019)).toBe(0.01);
    // The balance in a message is never rounded up past what a deposit could match.
    expect(first("1000", { balanceUsdc: 999.996 })).toBe("You have 999.99 mUSDC. Enter that or less.");
  });

  it("a direct pool's Max keeps its dollar back, as since v0.1", () => {
    expect(directPoolMax(1000)).toBe(999);
    expect(directPoolMax(100.75)).toBe(99);
    expect(directPoolMax(0.5)).toBe(0);
    expect(directPoolMax(null)).toBeNull();
  });

  it("your share of a tranche and the shares at today's price", () => {
    expect(trancheSharePct(1000, 43_237.52)).toBeCloseTo((1000 / 44_237.52) * 100, 12);
    expect(fmtSharePct(trancheSharePct(1000, 43_237.52)!)).toBe("2.26%");
    expect(fmtSharePct(trancheSharePct(10, 43_237.52)!)).toBe("0.02%");
    expect(fmtSharePct(trancheSharePct(1, 43_237.52)!)).toBe("under 0.01%");
    expect(fmtSharePct(50)).toBe("50.0%");
    expect(trancheSharePct(0, 100)).toBeNull();
  });

  it("a direct pool checks only the amount and the balance; the pool's own state is said on its card", () => {
    const pool = (text: string, balanceUsdc: number | null = 1000) => checkPoolAmount({ parsed: num(text), balanceUsdc }).messages[0]?.text ?? null;
    expect(pool("")).toBeNull();
    expect(pool("0")).toBe("Enter more than $0.");
    expect(pool("abc")).toBe("Enter a number, like 25 or 25.50.");
    expect(pool("5")).toBeNull();
    expect(pool("0.01")).toBeNull();
    expect(pool("5000")).toBe("You have 1,000.00 mUSDC. Enter that or less.");
    expect(pool("50", 0)).toBe(NO_FUNDS_TEXT);
    expect(pool("50", null)).toBe(BALANCE_UNREAD_TEXT);
  });
});

describe("the deposit form on the page (§8.2–8.4)", () => {
  const html = renderToStaticMarkup(createElement(EarnYieldPanel));
  const form = html.slice(html.indexOf('data-part="deposit-form"'));
  const formText = form.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("one text field for any amount: decimal keypad, $ and mUSDC around it, empty, described by its message line", () => {
    const input = form.match(/<input[^>]*id="deposit-amount"[^>]*>/)?.[0] ?? "";
    expect(input).toContain('type="text"');
    expect(input).toContain('inputMode="decimal"');
    expect(input).toContain('value=""');
    expect(input).toContain('placeholder="e.g. 1,000"');
    expect(input).toContain('aria-describedby="deposit-hint"');
    expect(form).toMatch(/id="deposit-hint"[^>]*role="status"/);
    expect(formText).toContain("mUSDC");
    // No wallet read yet (no provider here): the hint says the minimum and the SOL for fees, and no balance.
    expect(formText).toContain(`Min $10 · keep ${SOL_FEE_RESERVE} SOL for fees`);
    expect(formText).not.toMatch(/Wallet: \d/);
  });

  it("quick amounts $50 $100 $250 and Max, none picked; Safe is the tranche until another is chosen", () => {
    const group = form.match(/aria-label="Amount shortcuts"[\s\S]*?<\/div>/)?.[0] ?? "";
    for (const l of [">$50<", ">$100<", ">$250<", ">Max<"]) expect(group, l).toContain(l);
    expect(group).not.toContain('aria-pressed="true"');
    const tranches = form.match(/aria-label="Tranche"[\s\S]*?<\/div>/)?.[0] ?? "";
    expect(tranches).toMatch(/aria-pressed="true"[^>]*>Safe</);
  });

  it("no slider, no lock pills: the calculator is the field", () => {
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('aria-label="Lock"');
    expect(html).not.toMatch(/No lock|Coming with token launch/);
  });

  it("the key stays shut while deposits are off, and says why under it", () => {
    const key = form.match(/<button[^>]*data-part="deposit-key"[^>]*>[^<]*</)?.[0] ?? "";
    expect(key).toContain("disabled");
    expect(key).toContain(">Enter an amount<");
    expect(formText).toContain("Deposits are not open in this beta. You can still try an amount to see the estimate.");
  });

  it("each card's Deposit key picks its tranche in the form; it deposits nothing", () => {
    for (const t of ["Safe", "Boost"]) expect(html).toMatch(new RegExp(`data-part="tranche-pick"[^>]*>Deposit in ${t}<`));
    // Both are the orange primary key, the class of "Try it now" and "Activate Liqback"; never shut.
    const picks = [...html.matchAll(/<button type="button" class="([^"]*)" data-part="tranche-pick">/g)].map((m) => m[1]);
    expect(picks).toEqual(["key key-primary w-full py-3 text-[14px]", "key key-primary w-full py-3 text-[14px]"]);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*data-part="tranche-pick"/);
    expect(html).not.toContain("Deposit (devnet)");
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

describe("the direct pool deposit takes any amount (§8.5)", () => {
  const src = read("src/components/UnderwriteView.tsx");

  it("is the same field as Safe and Boost: typed, empty to start, quick amounts with none picked", () => {
    expect(src).toContain("const field = useAmountField();");
    expect(src).toMatch(/<AmountInput id="pool-amount" part="pool" describedBy="pool-amount-hint"/);
    expect(src).toMatch(/<AmountLine\s+id="pool-amount-hint"/);
    expect(src).toContain("checkPoolAmount({ parsed: field.parsed, balanceUsdc: balance })");
    // The $100 that used to be picked before anyone chose it is gone.
    expect(src).not.toMatch(/useState<Chip>\(100\)|type Chip = 50 \| 100 \| 250/);
    expect(src).toContain('hint="Any amount above $0. Max keeps $1 in the wallet."');
  });

  it("Max keeps the balance less $1 in whole dollars, and the chip says so", () => {
    expect(src).toContain("const max = directPoolMax(balance);");
    expect(src).toContain('const POOL_MAX_TITLE = "Your balance less $1, in whole dollars";');
    expect(directPoolMax(1000)).toBe(999);
    expect(directPoolMax(60.4)).toBe(59);
  });

  it("the key names the typed amount, with cents when it has cents, and asks for one while the field is empty", () => {
    expect(src).toContain('amountTyped ? `Deposit ${fmtAmountUsd(amount)} USDC` : "Enter an amount"');
    expect(src).not.toContain("Deposit ${fmtUsd(amount, 0)} USDC");
    expect(`Deposit ${fmtAmountUsd(12.5)} USDC`).toBe("Deposit $12.50 USDC");
    expect(`Deposit ${fmtAmountUsd(50)} USDC`).toBe("Deposit $50 USDC");
    expect(src).toContain('`on ${fmtAmountUsd(amount)} · ${est.daily ? "next 24h" : "this window"}`');
  });

  it("a touched pool still takes a deposit (the judge path backs one), and only the field's checks and the clock shut the key", () => {
    expect(src).toContain("disabled={!ready || busy !== null || tooLate || !amountOk || amount <= 0}");
  });

  it("a closed or touched pool says its own reason; no card says 'Not enough mUSDC in the burner'", () => {
    expect(src).not.toContain("Not enough mUSDC in the burner");
    expect(src).toMatch(/data-part="pool-closed">\s+\{poolClosedText\(m\)\}/);
    expect(src).toMatch(/This pool&apos;s barrier has been touched/);
    expect(src).toContain("Closing — too late to deposit.");
  });

  it("an untouched, open pool says the share of it the deposit would be", () => {
    expect(src).toMatch(/\{est && !touched && !closed && \(\s+<p[^>]*data-part="pool-share">\s+Your share of this pool: \{fmtSharePct\(est\.sharePct\)\}/);
    expect(fmtSharePct(0.4)).toBe("0.40%");
    expect(fmtSharePct(12.34)).toBe("12.3%");
    expect(fmtSharePct(0.004)).toBe("under 0.01%");
  });
});

// ---------------------------------------------------------------------------
// DECLUTTER_SPEC §2.4 E1–E11: the Earn page says one thing at a time; what it no longer shows on its face is one tap away.
describe("the Earn declutter (§2.4 E1–E11)", () => {
  const html = renderToStaticMarkup(createElement(EarnYieldPanel));
  const text = html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const src = read("src/components/EarnYieldPanel.tsx");
  const page = read("src/components/UnderwriteView.tsx");
  const card = (t: Tranche) => {
    const from = html.indexOf(`data-part="tranche-${t}"`);
    return html.slice(from, html.indexOf("</section>", from));
  };

  it("E1, E2: no eyebrow over the page title and no beta banner; the guide's tranche link stays", () => {
    expect(page).not.toMatch(/<span className="label">Earn Yield<\/span>/);
    expect(page).toContain("Earn estimated yield covering degens.");
    expect(html).not.toContain('data-part="devnet-banner"');
    const link = html.match(/<a[^>]*data-part="guide-earn-link"[^>]*>[^<]*</)?.[0] ?? "";
    expect(link).toContain('href="/guide#earn"');
    expect(link).toContain(">New to yield? How the tranches work →<");
  });

  it("E3: each card shows its name, one line, the backtest estimate and max loss; the rest is under Details", () => {
    for (const t of ["safe", "boost"] as const) {
      const c = card(t);
      const from = c.indexOf('data-part="tranche-details"');
      const to = c.indexOf("</details>", from) + "</details>".length;
      const face = c.slice(0, from) + c.slice(to);
      const details = c.slice(from, to);
      const copy = t === "safe" ? EARN_COPY.safe : EARN_COPY.boost;
      expect(face).toContain(`data-part="tranche-line">${firstSentence(copy)}<`);
      expect(face).toContain('data-part="tranche-headline"');
      expect(face).toMatch(/Max loss[\s\S]*Your deposit/);
      expect(face).toContain(`>Deposit in ${t === "safe" ? "Safe" : "Boost"}<`);
      expect(face).not.toMatch(/data-part="tranche-stress"|>Range<|Worst (test|honest) window/);
      expect(details).toMatch(/<summary[^>]*>Details/);
      expect(details).toContain(copy.replace(/'/g, "&#x27;"));
      expect(details).toMatch(/data-part="tranche-stress"[\s\S]*>Range<[\s\S]*Worst (test|honest) window/);
    }
    expect(firstSentence(EARN_COPY.safe)).toBe("Paid first, loses last.");
    expect(firstSentence(EARN_COPY.boost)).toBe("Paid more, loses first.");
  });

  it("E4: both cards weigh the same: no orange badge and no hatched estimate on Boost", () => {
    for (const t of ["safe", "boost"] as const) {
      expect(card(t)).not.toContain("badge-orange");
      expect(card(t)).not.toMatch(/repeating-linear-gradient|--hatch/);
    }
    expect(src).not.toContain("var(--hatch)");
  });

  it("E5: 'Token boost: not live.' is a muted line at the foot of the form, with no info tap; no dashed row with a lock", () => {
    const form = html.slice(html.indexOf('data-part="deposit-form"'));
    expect(form).toMatch(/data-part="token-boost"[^>]*>Token boost: not live\.</);
    expect(infoTips().some((t) => /token/i.test(t))).toBe(false);
    expect(src).not.toMatch(/border-dashed[^"]*"[^>]*\n?[^>]*data-part="token-boost"|<Lock /);
  });

  it("E6: one muted line on the face; the rest, with the data file, behind 'How these numbers work'", () => {
    const form = html.slice(html.indexOf('data-part="deposit-form"'));
    expect(form).toContain(`data-part="estimates-line">${EARN_COPY.faceLine}<`);
    expect(html).toContain('aria-label="More about how these numbers work"');
    const tip = infoTips().find((t) => t.includes('title="How these numbers work"')) ?? "";
    expect(tip).toContain('href="/yield/backtest.json"');
    expect(tip).toContain("{EARN_COPY.disclaimer}");
    expect(html).not.toContain('data-part="backtest-disclaimer"');
  });

  it("E8: the split card is gone; its rule is behind 'How Safe and Boost share', with the guide's link", () => {
    expect(html).not.toContain('data-part="split"');
    expect(html).not.toContain("Paid in order, lost in reverse");
    expect(html).toContain('aria-label="More about how Safe and Boost share"');
    const tip = infoTips().find((t) => t.includes('title="How Safe and Boost share"')) ?? "";
    expect(tip).toMatch(/data-part="split-rule">\s+\{EARN_COPY\.split\}/);
    expect(tip).toContain('href="/guide#earn"');
  });

  it("E9: the nine backtests are one row that /earn#window-returns opens", () => {
    const section = html.slice(html.indexOf('<section id="window-returns"'));
    expect(section).toMatch(/^<section id="window-returns"[^>]*data-part="regimes"/);
    expect(section).toMatch(/<details[^>]*data-part="regimes-row"[^>]*>\s*<summary/);
    expect(section).not.toMatch(/<details[^>]*\bopen\b[^>]*data-part="regimes-row"/);
    expect(text).toContain("See the 9 backtests");
    expect(src).toContain('const WINDOW_RETURNS_HASH = "#window-returns";');
    expect(src).toMatch(/window\.location\.hash !== WINDOW_RETURNS_HASH\) return;\s+d\.open = true;/);
    expect(src).toContain('window.addEventListener("hashchange", openIfAsked);');
  });

  it("E10: the house book is one summary row that opens to its figures and epochs", () => {
    const row = renderToStaticMarkup(createElement(HouseBookView, { state: STATE }));
    expect(row).toMatch(/^<details[^>]*data-part="house-book"/);
    expect(row).toMatch(/House book \(test capital\):[\s\S]*data-part="house-book-summary">Safe \$667 · Boost \$334 · reserve \$0</);
    expect(row.indexOf("</summary>")).toBeLessThan(row.indexOf('data-part="house-book-figures"'));
    // The live book's size, as the spec writes it.
    expect(houseBookSummary({ ...STATE, safe: { ...STATE.safe, nav: 43_237.52 }, boost: { ...STATE.boost, nav: 21_618.76 }, reserve: 0 })).toBe(
      "Safe $43.2k · Boost $21.6k · reserve $0",
    );
    expect(fmtBookUsd(1_250_000)).toBe("$1.3M");
    // Reading, or not read: the row says so, with no figure.
    expect(houseBookSummary("loading")).toBe("reading…");
    expect(houseBookSummary("unavailable")).toBe("unavailable");
  });

  it("E11: the risks are one row next to the form, their five lines word for word", () => {
    const risks = html.slice(html.indexOf('data-part="yield-caveats"'));
    expect(html).toMatch(/<details[^>]*data-part="yield-caveats"/);
    expect(risks).toMatch(/<summary[\s\S]*>Risks<[\s\S]*Read before you back a tranche/);
    expect(risks.match(/<li>/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(risks).toContain("Not modelled: smart-contract risk (pm-AMM is unaudited and upgradeable), keeper key compromise, legal risk.");
    // Next to the form: the first row after it.
    expect(html.indexOf('data-part="deposit-form"')).toBeLessThan(html.indexOf('data-part="yield-caveats"'));
    expect(html.indexOf('data-part="yield-caveats"')).toBeLessThan(html.indexOf('data-part="house-book"'));
    expect(html.indexOf('data-part="house-book"')).toBeLessThan(html.indexOf('data-part="regimes"'));
  });
});

// Dec 7 (the owner, "Yes, add both"): in Stress the form's figures read as a forecast, and the house book's Boost share
// price under $1 came with no reason. Copy only: no figure changes, and the ledger counts what it counted.
describe("Stress said as a worst case, and Boost's share price under $1 said why", () => {
  const src = read("src/components/EarnYieldPanel.tsx");
  const lastSentence = (s: string) => s.slice(s.lastIndexOf(". ", s.length - 2) + 2);

  it("the form's Stress line: a worst case, not a forecast; a bot on every pool a minute ahead; the tranche's own max-loss sentence", () => {
    expect(STRESS_COPY.safe).toBe(
      "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Safe ended every simulated run above principal.",
    );
    expect(STRESS_COPY.boost).toBe(
      "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Boost was wiped in 15 of 16 year-long fast-bot tests.",
    );
    // Each ends on its tranche's approved max-loss words, word for word: nothing stronger.
    expect(lastSentence(STRESS_COPY.safe)).toBe("Safe ended every simulated run above principal.");
    expect(EARN_COPY.maxLossSafe).toContain("Safe ended every simulated run above principal;");
    expect(lastSentence(STRESS_COPY.boost)).toBe("Boost was wiped in 15 of 16 year-long fast-bot tests.");
    expect(EARN_COPY.maxLossBoost).toContain(lastSentence(STRESS_COPY.boost));
    for (const t of ["safe", "boost"] as const) {
      expect(scenarioLine("stress", t)).toBe(STRESS_COPY[t]);
      expect(scenarioLine("typical", t)).toBe("Typical: honest buyers at launch pace, about 5 covers a day.");
    }
    expect(src).toContain('<span data-part="deposit-scenario-line">{scenarioLine(scenario, tranche)}</span>');
    // The estimate beside it is unchanged: Boost under bots is still the whole deposit.
    const boost = estimateYear(BT, { amount: 500, tranche: "boost", scenario: "stress" });
    expect([boost.lowUsd, boost.highUsd]).toEqual([-500, -500]);
  });

  it("the backtests' With bots line says the same, and no line says the attack cannot happen", () => {
    expect(STRESS_COPY.regimes).toBe(
      "With bots: a worst case, not a forecast. A bot that knows the price a minute ahead buys before a touch, and a sniper buys right after it.",
    );
    expect(src).toMatch(/\{flow\s+===\s+"stress"\s+\?\s+STRESS_COPY\.regimes\s+:\s+""\}/);
    for (const line of Object.values(STRESS_COPY)) {
      expect(line).toContain("a worst case, not a forecast");
      expect(line).toContain("knows the price a minute ahead");
      expect(line).not.toMatch(/impossible|cannot\s+happen|can't\s+happen|no\s+bot|never/i);
    }
    expect(src).not.toContain("an upper bound.\"");
    expect(src).not.toContain("plus a post-touch sniper.");
  });

  it("Boost's share price under $1 carries one line saying why; at $1 or over, or for Safe, nothing", () => {
    expect(BOOST_PRICE_NOTE).toBe(
      "Boost's share price is under $1: this is test capital, and the book counts sandbox pools, where a simulated wick pays out on purpose.",
    );
    expect(boostPriceNote("boost", 0.17714620231040398)).toBe(BOOST_PRICE_NOTE);
    expect(boostPriceNote("boost", 0)).toBe(BOOST_PRICE_NOTE);
    for (const p of [1, 1.0005, undefined, null]) expect(boostPriceNote("boost", p), String(p)).toBeNull();
    expect(boostPriceNote("safe", 0.5)).toBeNull();
  });

  it("the house book draws it under the figures, full width, only while Boost's price is under $1", () => {
    const book = (s: YieldState) => renderToStaticMarkup(createElement(HouseBookView, { state: s })).replace(/&#x27;|&#39;/g, "'");
    // The book as /api/yield/state answered on Dec 7.
    const low = book({ ...STATE, boost: { nav: 33_800.57, principal: 50_635.91, shares: 190_806.05, sharePrice: 0.17714620231040398 } });
    expect(low).toContain("share price 0.1771");
    expect(low).toMatch(/<\/dl><p[^>]*data-part="hb-boost-price-note"[^>]*>Boost's share price is under \$1: this is test capital/);
    expect(low.indexOf('data-part="hb-boost-price-note"')).toBeGreaterThan(low.indexOf("</dl>"));
    expect(book(STATE)).not.toContain("hb-boost-price-note");
    expect(book({ ...STATE, safe: { ...STATE.safe, sharePrice: 0.99 } })).not.toContain("hb-boost-price-note");
  });

  it("the form puts it under the shares line, only for Boost under $1", () => {
    expect(src).toContain("const priceNote = boostPriceNote(tranche, price);");
    expect(src).toMatch(
      /shares\s+at\s+\$\{price\.toFixed\(4\)\}\s+<\/span>\s+\)\}\s+\{typeof\s+price\s+===\s+"number"\s+&&\s+price\s+>\s+0\s+&&\s+priceNote\s+&&\s+<span\s+data-part="deposit-price-note">\{priceNote\}<\/span>\}/,
    );
  });

  it("what the line says is what the code does: the ledger books every pool, sandbox ones too, and a simulated wick pays from the keeper's seed", () => {
    // The ledger knows every pool in the keeper's store and settles each one; nothing in it singles out a sandbox pool.
    const epoch = read("keeper/yield/epoch.ts");
    expect(epoch).toContain("for (const m of Object.values(loadStore().markets)) known[m.pda] = m.name;");
    for (const f of ["keeper/yield/epoch.ts", "keeper/yield/ledger.ts"]) expect(read(f), f).not.toMatch(/demo|sandbox/i);
    expect(read("keeper/wick-guard.ts")).toMatch(/The\s+simulated\s+wick\s+makes\s+every\s+YES\s+holder\s+\*?\s*of\s+a\s+demo\s+pool\s+a\s+winner,\s+paid\s+from\s+the\s+keeper's\s+seed/);
  });
});

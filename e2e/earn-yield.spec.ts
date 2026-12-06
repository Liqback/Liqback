import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  estimateYear,
  fmtApproxYearly,
  fmtEstimateRange,
  fmtSignedPct,
  fmtYearlyRange,
  parseBacktest,
  regimeChips,
  trancheFigures,
  type Backtest,
} from "../src/lib/yield/backtest";
import {
  contrastReport,
  directPools,
  expectChrome,
  expectDarkTheme,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectOptionD,
  openDirectPools,
  pills,
  shot,
  trackPageErrors,
} from "./helpers";

/**
 * The Earn Yield panel (YIELD_SPEC §4, block Y3) on the production build: the spec's copy, figures
 * drawn from the backtest file the site serves, the calculator, the direct-pool deposit collapsed
 * under Advanced, and the live house book, which says "unavailable" when it cannot be read.
 * Nothing here spends: no deposit, no pool opened.
 */

const BT = parseBacktest(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "yield", "backtest.json"), "utf8"))) as Backtest;

/** BUILD_REVIEW_02671a5 decision (e): the token row, which is also the calculator's lock tooltip. */
const TOKEN_ROW =
  "Token boost: not live. Airbag has no token today. If one launches, any reward will be shown separately and never added to your USDC yield.";
/** §4.3 and §2.3, spelled out here from the spec (not imported from the page) so the page is held to the spec. */
const SPEC_COPY = [
  "Public Beta · Devnet: test mUSDC only. Mainnet coming soon.",
  "Paid first, loses last. Safe gets 40% of its share of income before anyone else, and only loses money if Boost is wiped out.",
  "Paid more, loses first. Boost earns the rest of the income and pays every claim first. It can lose everything.",
  "Backtest estimate on real SOL prices (2023–2026) and assumed demand, after our risk fixes. Not a promise. Past backtests don't predict future returns. You can lose your deposit.",
  "Withdrawals pay at the next 6 PM CST close after the pools you're backing expire, usually within 1–2 days. You can't step out of pools that are already open.",
  TOKEN_ROW,
  "Safe is paid first: 40% of what its share of the book would earn. Boost gets everything else and pays every claim. If Boost runs out, Safe pays, and Boost's future income repays Safe before Boost earns again.",
];
const BANNED = /guarantee|risk[- ]free|stable|\bAPY\b/i;

const panel = (page: Page) => page.locator("[data-part='yield-panel']");
const estimate = (page: Page) => page.locator("[data-part='calc-estimate']");
const houseBook = (page: Page) => page.locator("[data-part='house-book']");
const houseBookSettled = (page: Page) =>
  houseBook(page).locator("[data-part='house-book-unavailable'], [data-part='house-book-figures']").first();

test.describe("Earn Yield panel (Safe and Boost)", () => {
  test("spec copy, figures from the backtest file, a working calculator, Advanced closed, nothing too wide", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/earn");

    // Nathan's page title and subtitle stay, and say the promise once: the panel's spec heading is for the
    // outline and screen readers only, with no second subtitle under it.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield insuring degens.");
    await expect(page.locator("[data-part='page-subtitle']")).toHaveText("Back the payouts and earn the premiums traders pay (estimated yield).");
    await expect(panel(page).getByRole("heading", { level: 2, name: "Earn Yield" })).toHaveCount(1);
    await expect(page.getByText(/Back the payouts/)).toHaveCount(1);
    for (const line of SPEC_COPY) await expect(panel(page).getByText(line, { exact: true }), line).toBeVisible();
    await expectChrome(page);

    // The cards: every figure computed from the file, and the file says what the spec says.
    for (const t of ["safe", "boost"] as const) {
      const card = page.locator(`[data-part='tranche-${t}']`);
      const f = trancheFigures(BT, t);
      await expect(card.locator("[data-part='tranche-headline']")).toHaveText(fmtApproxYearly(f.headline));
      await expect(card).toContainText(fmtYearlyRange(f.range));
      await expect(card).toContainText(fmtSignedPct(f.worstWindow.pct));
      await expect(card.getByRole("button", { name: "Deposit (devnet)" })).toBeDisabled();
    }
    // The Stress answer sits beside each headline (BUILD_REVIEW_02671a5 §2.2.7), computed like the calculator's.
    for (const t of ["safe", "boost"] as const) {
      const e = estimateYear(BT, { amount: 1000, tranche: t, scenario: "stress" });
      await expect(page.locator(`[data-part='tranche-${t}'] [data-part='tranche-stress']`)).toHaveText(
        `Stress (fast bots): ${fmtEstimateRange(e)} in a year on $1,000`,
      );
    }
    await expect(page.locator("[data-part='tranche-safe'] [data-part='tranche-stress']")).toContainText("$34 – $375");
    await expect(page.locator("[data-part='tranche-safe'] [data-part='tranche-headline']")).toHaveText("~39–40%/yr");
    await expect(page.locator("[data-part='tranche-boost'] [data-part='tranche-headline']")).toHaveText("~54–83%/yr");
    await expect(page.locator("[data-part='tranche-safe']")).toContainText("7–40%/yr");
    await expect(page.locator("[data-part='tranche-boost']")).toContainText("−100% to +85%/yr");
    await expect(page.locator("[data-part='token-boost']")).toHaveAttribute("aria-disabled", "true");

    // No APY badge, none of the banned words anywhere on the page (collapsed sections included).
    const all = (await page.locator("body").textContent()) ?? "";
    expect(all).not.toMatch(BANNED);
    for (const b of await page.locator(".badge").allTextContents()) expect(b, `badge "${b}"`).not.toMatch(/%|\/yr/);
    // The data behind the figures is served for anyone to check.
    const data = await page.request.get("/yield/backtest.json");
    expect(data.status()).toBe(200);
    expect(parseBacktest(await data.json())).toEqual(BT);

    // Calculator: opens on the spec's worked example (Safe, $1,000, Typical, before pool rent).
    const calc = page.locator("[data-part='calculator']");
    const expectEstimate = async (amount: number, tranche: "safe" | "boost", scenario: "typical" | "stress") =>
      expect(estimate(page)).toHaveText(fmtEstimateRange(estimateYear(BT, { amount, tranche, scenario })));
    await expect(estimate(page)).toHaveText("$378 – $396");
    await expect(calc.locator("[data-part='calc-basis']")).toContainText("in a year (backtest estimate), before pool rent");
    await pills(page, "Scenario").getByRole("button", { name: "Stress" }).click();
    await expect(estimate(page)).toHaveText("$34 – $375");
    await pills(page, "Tranche").getByRole("button", { name: "Boost" }).click();
    await expectEstimate(1000, "boost", "stress");
    await expect(estimate(page)).toHaveText("−$1,000");
    await expect(calc.locator("[data-part='calc-max-loss']")).toHaveText(
      "Up to your whole deposit. Boost was wiped in 15 of 16 year-long fast-bot tests.",
    );
    await expect(calc.locator("[data-part='calc-worst']")).toContainText("−50.8%");
    await pills(page, "Scenario").getByRole("button", { name: "Typical" }).click();
    await expectEstimate(1000, "boost", "typical");
    await pills(page, "Tranche").getByRole("button", { name: "Safe" }).click();
    await expect(calc.locator("[data-part='calc-max-loss']")).toHaveText(
      "Up to your whole deposit, but only after Boost is wiped. Never happened in 582 backtest runs.",
    );
    // The amount: typed, and on the slider (to its top end by keyboard).
    const typed = calc.getByRole("spinbutton");
    await typed.fill("2500");
    await typed.blur();
    await expectEstimate(2500, "safe", "typical");
    await typed.fill("3");
    await typed.blur();
    await expect(typed).toHaveValue("10");
    await expectEstimate(10, "safe", "typical");
    const slider = calc.getByRole("slider", { name: "Amount in USDC" });
    await slider.focus();
    await page.keyboard.press("End");
    await expect(slider).toHaveValue("10000");
    await expectEstimate(10_000, "safe", "typical");
    await expect(estimate(page)).toHaveText("$3,780 – $3,960");
    // Lock: not yet, and it says why.
    for (const b of await pills(page, "Lock").getByRole("button").all()) await expect(b).toBeDisabled();
    // The lock section and its four pills, plus the Token boost row, carry the token row as their tooltip.
    await expect(calc.locator(`[title="${TOKEN_ROW}"]`)).toHaveCount(6);
    await expect(calc.getByText("Not live", { exact: true }).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/\$AIRBAG|token launch/i);

    // How the split works: the rule and three steps.
    const split = page.locator("[data-part='split']");
    await expect(split.getByRole("listitem")).toHaveCount(3);

    // Nine markets, window returns only: the file's own numbers, never a yearly rate.
    const chips = page.locator("[data-part='regime-chip']");
    await expect(chips).toHaveCount(9);
    const honest = regimeChips(BT, "typical");
    for (let i = 0; i < honest.length; i++) {
      await expect(chips.nth(i)).toContainText(honest[i].name);
      await expect(chips.nth(i)).toContainText(`${honest[i].days} days`);
      await expect(chips.nth(i)).toContainText(fmtSignedPct(honest[i].safe.meanPct));
      await expect(chips.nth(i)).toContainText(fmtSignedPct(honest[i].boost.meanPct));
    }
    await pills(page, "Buyer flow").getByRole("button", { name: "With bots" }).click();
    const bots = regimeChips(BT, "stress");
    await expect(chips.first()).toContainText(fmtSignedPct(bots[0].boost.meanPct));
    for (const c of await chips.allTextContents()) expect(c).not.toMatch(/\/yr|per year|annual/i);

    // The live house book settles to figures or "unavailable", never to stand-in zeros.
    await expect(houseBookSettled(page)).toBeVisible({ timeout: 30_000 });
    const read = (await houseBook(page).locator("[data-part='house-book-unavailable']").count()) > 0 ? "unavailable" : "figures";
    info.annotations.push({ type: "house book", description: read });

    // The direct per-pool deposit: closed by default, its fee copy fixed once opened.
    const advanced = directPools(page);
    await expect(advanced).not.toHaveAttribute("open");
    await expect(advanced.locator("summary")).toContainText("Advanced: back one pool directly (no tranche, pro-rata)");
    await expect(pills(page, "Deposit size")).toBeHidden();
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await expectMonoNumerals(page);
    const contrast = await contrastReport(page);
    expect(contrast.body.worst, "text below 4.5:1").toEqual([]);
    expect(contrast.accent.worst.filter((w) => w.ratio < 2.9), "accent text below 2.9:1").toEqual([]);
    await shot(page, info, "earn-yield-panel");

    await openDirectPools(page);
    await expect(advanced.getByText(/Direct pool LPs get no creator-fee share/)).toBeVisible();
    await expect(advanced.getByText(/reaches only Safe and Boost, through the book/)).toBeVisible();
    expect((await advanced.textContent()) ?? "").not.toMatch(/Swap fees go to the protocol and the market creator, not LPs/);
    await expectNoHorizontalOverflow(page);
    await advanced.locator("summary").click();
    await expect(advanced).not.toHaveAttribute("open");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the house book says unavailable when its read fails, and draws no figure", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    // Fault injection only: the endpoint answers 500, then a body that is not the contract.
    let mode: "500" | "garbage" = "500";
    await page.route("**/api/yield/state", (route) =>
      mode === "500"
        ? route.fulfill({ status: 500, json: { ok: false, error: "injected failure" } })
        : route.fulfill({ status: 200, json: { ok: true, safe: { nav: 0 }, boost: { nav: 0 } } }),
    );
    await page.goto("/earn");
    const unavailable = houseBook(page).locator("[data-part='house-book-unavailable']");
    await expect(unavailable).toBeVisible({ timeout: 30_000 });
    await expect(unavailable).toContainText("unavailable");
    const text = (await houseBook(page).textContent()) ?? "";
    expect(text, "no dollar figure, percentage or share price in a book that was not read").not.toMatch(/\$\d|\d%|share price/);
    await expect(houseBook(page).locator("[data-part='house-book-figures']")).toHaveCount(0);

    mode = "garbage";
    await page.reload();
    await expect(unavailable).toBeVisible({ timeout: 30_000 });
    expect((await houseBook(page).textContent()) ?? "").not.toMatch(/\$\d|\d%|share price/);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "earn-house-book-unavailable");
    expect(errors, "uncaught page errors").toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("dark theme: the panel and the opened Advanced section stay readable and inside the screen", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.addInitScript(() => localStorage.setItem("airbag-theme", "dark"));
    await page.goto("/earn");
    await expect(panel(page).getByRole("heading", { level: 2, name: "Earn Yield" })).toHaveCount(1);
    await expect(houseBookSettled(page)).toBeVisible({ timeout: 30_000 });
    await expectDarkTheme(page);
    await openDirectPools(page);
    const contrast = await contrastReport(page);
    info.annotations.push({ type: "contrast (dark)", description: `${contrast.body.checked} text runs, ${contrast.body.worst.length} below 4.5:1` });
    expect(contrast.body.worst, "text below 4.5:1 in the dark theme").toEqual([]);
    expect(contrast.accent.worst.filter((w) => w.ratio < 2.9), "accent text below 2.9:1 in the dark theme").toEqual([]);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "earn-yield-panel-dark");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

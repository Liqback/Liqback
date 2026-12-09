import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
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
import { amountText, directPoolMax, safeIsFull, safeRoomFromState } from "../src/lib/yield/deposit-amount";
import { parseYieldState } from "../src/lib/yield/house-book";
import {
  INK,
  ORANGE,
  contrastReport,
  directPools,
  expectChrome,
  expectDarkTheme,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectDefaultTheme,
  openDirectPools,
  pills,
  shot,
  trackPageErrors,
  waitForFundedWallet,
} from "./helpers";

/**
 * The Earn Yield panel (YIELD_SPEC §4, block Y3) on the production build: the spec's copy, figures
 * drawn from the backtest file the site serves, the deposit form (DECLUTTER_SPEC §8: any amount, one
 * message at a time, the key shut while deposits are off), the direct-pool deposit collapsed under
 * Advanced, and the live house book, which says "unavailable" when it cannot be read.
 * Nothing here spends: no deposit, no pool opened, no test funds asked for.
 */

const BT = parseBacktest(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "yield", "backtest.json"), "utf8"))) as Backtest;

/** MASTER_DEV_HANDOFF §0: the only token copy anywhere. */
const TOKEN_ROW = "Token boost: not live.";
/** §4.3 and §2.3, spelled out here from the spec (not imported from the page) so the page is held to the spec. */
const SAFE_COPY = "Paid first, loses last. Safe gets 40% of its share of income before anyone else, and only loses money if Boost is wiped out.";
const BOOST_COPY = "Paid more, loses first. Boost earns the rest of the income and pays every claim first. It can lose everything.";
const DISCLAIMER =
  "Backtest estimate on real SOL prices (Nov 2022 – Dec 2026) and assumed demand, after our risk fixes. Not a promise. Past backtests don't predict future returns. You can lose your deposit.";
const WITHDRAWALS =
  "Withdrawals pay at the next 6 PM CST close after the pools you're backing expire, usually within 1–2 days. You can't step out of pools that are already open.";
const SPLIT =
  "Safe is paid first: 40% of what its share of the book would earn. Boost gets everything else and pays every claim. If Boost runs out, Safe pays, and Boost's future income repays Safe before Boost earns again.";
/** DECLUTTER_SPEC §2.4: what the panel says on its face. The rest is under Details, an info tap or a row that opens. */
const FACE_COPY = ["Paid first, loses last.", "Paid more, loses first.", "Estimates from a backtest, not a promise. You can lose your deposit.", TOKEN_ROW];
/** §2.4 E2: the beta banner is gone (the header's release pill says it). */
const BANNER = "Public Beta · Devnet: test mUSDC only. Mainnet coming soon.";
const BANNED = /guarantee|risk[- ]free|stable|\bAPY\b/i;

const panel = (page: Page) => page.locator("[data-part='yield-panel']");
const estimate = (page: Page) => page.locator("[data-part='calc-estimate']");
const depositForm = (page: Page) => page.locator("[data-part='deposit-form']");
const expectEstimate = async (page: Page, amount: number, tranche: "safe" | "boost", scenario: "typical" | "stress") =>
  expect(estimate(page)).toHaveText(fmtEstimateRange(estimateYear(BT, { amount, tranche, scenario })));
const MAX_LOSS_SAFE =
  "Up to your whole deposit, but only after Boost is wiped. Safe ended every simulated run above principal; it dipped up to 3.1% within a run.";
const MAX_LOSS_BOOST = "Up to your whole deposit. Boost was wiped in 15 of 16 year-long fast-bot tests.";
// Dec 7: Stress said as a worst case, not a forecast (tests/yield-panel.test.ts pins the same words on STRESS_COPY).
const STRESS_LINE_SAFE =
  "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Safe ended every simulated run above principal.";
const STRESS_LINE_BOOST =
  "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Boost was wiped in 15 of 16 year-long fast-bot tests.";
const WITH_BOTS_LINE =
  "With bots: a worst case, not a forecast. A bot that knows the price a minute ahead buys before a touch, and a sniper buys right after it.";
const houseBook = (page: Page) => page.locator("[data-part='house-book']");
const houseBookSettled = (page: Page) =>
  houseBook(page).locator("[data-part='house-book-unavailable'], [data-part='house-book-figures']").first();
/** A row that opens (a <details>): opened once, whatever state it was in. */
const openRow = async (row: Locator) => {
  if (!(await row.evaluate((d) => (d as HTMLDetailsElement).open))) await row.locator("summary").first().click();
  await expect(row).toHaveAttribute("open", "");
};
// A tip key with words of its own is named by them ("How these numbers work"); getByRole's name ignores case.
const tipKey = (page: Page, topic: string) => page.getByRole("button", { name: topic });
const tipPanel = (page: Page) => page.locator("[data-part='info-tip-panel']");
/** §2.4 E10's summary figures, $43.2k: written out here so the row is held to the spec, not to itself. */
const bookUsd = (v: number) =>
  Math.abs(v) >= 1_000_000
    ? `${v < 0 ? "−" : ""}$${(Math.abs(v) / 1_000_000).toFixed(1)}M`
    : Math.abs(v) >= 1_000
      ? `${v < 0 ? "−" : ""}$${(Math.abs(v) / 1_000).toFixed(1)}k`
      : `${v < 0 ? "−" : ""}$${Math.round(Math.abs(v)).toLocaleString("en-US")}`;

test.describe("Earn Yield panel (Safe and Boost)", () => {
  test("spec copy, figures from the backtest file, a working calculator, Advanced closed, nothing too wide", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/earn");

    // The owner's page title and subtitle stay, and say the promise once: the panel's spec heading is for the
    // outline and screen readers only, with no second subtitle under it.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
    // Its last words in the orange, like "pays you." on Get Covered.
    await expect(page.getByRole("heading", { level: 1 }).locator("span")).toHaveText("covering degens.");
    await expect(page.getByRole("heading", { level: 1 }).locator("span")).toHaveCSS("color", ORANGE);
    await expect(page.locator("[data-part='page-subtitle']")).toHaveText("Back the payouts and earn the premiums traders pay (estimated yield).");
    await expect(panel(page).getByRole("heading", { level: 2, name: "Earn Yield" })).toHaveCount(1);
    await expect(page.getByText(/Back the payouts/)).toHaveCount(1);
    // DECLUTTER_SPEC §2.4 E1, E2: no eyebrow over the title and no beta banner; the guide's tranche link stays.
    await expect(page.locator("span.label", { hasText: /^Earn Yield$/ })).toHaveCount(0);
    await expect(page.locator("[data-part='devnet-banner']")).toHaveCount(0);
    await expect(page.getByText(BANNER)).toHaveCount(0);
    await expect(panel(page).getByRole("link", { name: "New to yield? How the tranches work →" })).toHaveAttribute("href", "/guide#earn");
    for (const line of FACE_COPY) await expect(panel(page).getByText(line, { exact: true }).first(), line).toBeVisible();
    // Every row that opens starts closed.
    for (const part of ["tranche-details", "yield-caveats", "house-book", "regimes-row"]) {
      for (const row of await page.locator(`details[data-part='${part}']`).all()) await expect(row, part).not.toHaveAttribute("open");
    }
    await expectChrome(page);
    await shot(page, info, "earn-declutter-first-screen", { viewport: true });

    // Finding 17 (claude/trader-fixes): a full Safe says so on its face, and its key is the outline one that
    // points to Boost. Full or not is the live house book's, read here from the endpoint the page reads.
    const bookRes = await page.request.get("/api/yield/state");
    const bookNow = bookRes.ok() ? parseYieldState(await bookRes.json()) : null;
    const safeFull = bookNow != null && safeIsFull(safeRoomFromState(bookNow));
    info.annotations.push({ type: "safe full", description: bookNow ? String(safeFull) : `house book unavailable (HTTP ${bookRes.status()})` });

    // The cards: every figure computed from the file, and the file says what the spec says.
    for (const t of ["safe", "boost"] as const) {
      const card = page.locator(`[data-part='tranche-${t}']`);
      const f = trancheFigures(BT, t);
      await expect(card.locator("[data-part='tranche-headline']")).toHaveText(fmtApproxYearly(f.headline));
      // §2.4 E3: max loss sits on the face beside the estimate; the full copy, Stress, Range and the worst window under Details.
      await expect(card.getByText("Max loss", { exact: true })).toBeVisible();
      await expect(card.locator("[data-part='tranche-stress']")).toBeHidden();
      await openRow(card.locator("[data-part='tranche-details']"));
      await expect(card.locator("[data-part='tranche-copy']")).toHaveText(t === "safe" ? SAFE_COPY : BOOST_COPY);
      await expect(card.locator("[data-part='tranche-stress']")).toBeVisible();
      // §2.4 E4: both cards weigh the same: no orange badge, no hatched estimate.
      await expect(card.locator(".badge-orange")).toHaveCount(0);
      await expect(card.locator("[data-part='tranche-estimate']")).not.toHaveAttribute("style", /.+/);
      await expect(card).toContainText(fmtYearlyRange(f.range));
      await expect(card).toContainText(fmtSignedPct(f.worstWindow.pct));
      if (t === "safe" && safeFull) {
        // A full Safe: the face says it, and the key picks Boost instead (a deposit in Safe would go nowhere).
        await expect(card.locator("[data-part='tranche-full']")).toHaveText("Full right now · $0 room");
        const toBoost = card.getByRole("button", { name: "Safe is full — see Boost" });
        await expect(toBoost).toBeEnabled();
        await expect(toBoost).toHaveAttribute("data-full", "true");
        await expect(card.getByRole("button", { name: "Deposit in Safe" })).toHaveCount(0);
        continue;
      }
      await expect(card.locator("[data-part='tranche-full']")).toHaveCount(0);
      // A card's key picks its tranche in the form below; it deposits nothing.
      const pick = card.getByRole("button", { name: t === "safe" ? "Deposit in Safe" : "Deposit in Boost" });
      await expect(pick).toBeEnabled();
      // The orange primary key, jet ink on it, like "Try it now".
      await expect(pick).toHaveCSS("background-color", ORANGE);
      await expect(pick).toHaveCSS("color", INK);
    }
    // The Stress answer sits beside each headline (BUILD_REVIEW_02671a5 §2.2.7), computed like the calculator's.
    for (const t of ["safe", "boost"] as const) {
      const e = estimateYear(BT, { amount: 1000, tranche: t, scenario: "stress" });
      await expect(page.locator(`[data-part='tranche-${t}'] [data-part='tranche-stress']`)).toHaveText(
        `Stress (fast bots, worst seed to mean): ${fmtEstimateRange(e)} in a year on $1,000`,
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

    // The deposit form opens on the spec's worked example (Safe, $1,000, Typical, before pool rent), as an example.
    await expect(estimate(page)).toHaveText("$378 – $396");
    await expect(depositForm(page).locator("[data-part='deposit-estimate']")).toContainText("in 12 months (backtest, before pool rent)");
    // No slider and no lock pills (DECLUTTER_SPEC §2.4 E7): the field is the calculator.
    await expect(page.getByRole("slider")).toHaveCount(0);
    await expect(pills(page, "Lock")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/\$LIQBACK|token launch|no token today|if one launches/i);

    // §2.4 E8: the split card is gone; its rule is one info tap, with the guide's walk-through.
    await expect(page.locator("[data-part='split']")).toHaveCount(0);
    await tipKey(page, "how Safe and Boost share").click();
    await expect(tipPanel(page)).toContainText(SPLIT);
    await expect(tipPanel(page).getByRole("link", { name: "How the tranches work →" })).toHaveAttribute("href", "/guide#earn");
    await page.keyboard.press("Escape");
    await expect(tipPanel(page)).toHaveCount(0);
    // §2.4 E6: the disclaimer, what the backtest assumes and how withdrawals pay are one info tap, with the data file.
    await expect(page.getByText(DISCLAIMER)).toHaveCount(0);
    await tipKey(page, "how these numbers work").click();
    await expect(tipPanel(page)).toContainText(DISCLAIMER);
    await expect(tipPanel(page)).toContainText(WITHDRAWALS);
    await expect(tipPanel(page).getByRole("link", { name: "backtest data" })).toHaveAttribute("href", "/yield/backtest.json");
    await page.keyboard.press("Escape");
    await expect(tipPanel(page)).toHaveCount(0);

    // §2.4 E11: the risks are one row next to the form, word for word once opened.
    const risks = page.locator("[data-part='yield-caveats']");
    await expect(risks.locator("summary")).toContainText("Risks");
    await openRow(risks);
    await expect(risks.getByRole("listitem")).toHaveCount(5);
    await expect(risks).toContainText("Not modelled: smart-contract risk (pm-AMM is unaudited and upgradeable), keeper key compromise, legal risk.");

    // §2.4 E9: nine markets, window returns only, in one row that opens: the file's own numbers, never a yearly rate.
    const regimes = page.locator("[data-part='regimes-row']");
    await expect(regimes.locator("summary")).toContainText("See the 9 backtests");
    await openRow(regimes);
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
    await expect(regimes.getByText(WITH_BOTS_LINE)).toBeVisible();
    await expect(chips.first()).toContainText(fmtSignedPct(bots[0].boost.meanPct));
    for (const c of await chips.allTextContents()) expect(c).not.toMatch(/\/yr|per year|annual/i);

    // §2.4 E10: the live house book is one summary row, and it settles to the endpoint's figures or "unavailable",
    // never to stand-in zeros.
    const summary = houseBook(page).locator("[data-part='house-book-summary']");
    await expect(summary).toHaveText(/^(Safe \$[\d,.]+[kM]? · Boost \$[\d,.]+[kM]? · reserve −?\$[\d,.]+[kM]?|unavailable)$/, { timeout: 30_000 });
    await openRow(houseBook(page));
    await expect(houseBookSettled(page)).toBeVisible({ timeout: 30_000 });
    const read = (await houseBook(page).locator("[data-part='house-book-unavailable']").count()) > 0 ? "unavailable" : "figures";
    info.annotations.push({ type: "house book", description: read });
    if (read === "figures") {
      const res = await page.request.get("/api/yield/state");
      const live = res.ok() ? parseYieldState(await res.json()) : null;
      if (live) {
        await expect(summary).toHaveText(`Safe ${bookUsd(live.safe.nav)} · Boost ${bookUsd(live.boost.nav)} · reserve ${bookUsd(live.reserve)}`);
      }
    }

    // The direct per-pool deposit: closed by default, its fee copy fixed once opened.
    const advanced = directPools(page);
    await expect(advanced).not.toHaveAttribute("open");
    await expect(advanced.locator("summary")).toContainText("Advanced: back one pool directly (no tranche, pro-rata)");
    await expect(pills(page, "Deposit size")).toBeHidden();
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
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

  test("the deposit form takes any amount as typed, says one thing at a time, and stays shut while deposits are off", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/earn");
    const form = depositForm(page);
    const field = form.locator("#deposit-amount");
    const line = form.locator("[data-part='amount-line']");
    const key = form.locator("[data-part='deposit-key']");
    const shortcuts = pills(page, "Amount shortcuts");
    const tranche = (name: "Safe" | "Boost") => pills(page, "Tranche").getByRole("button", { name, exact: true });

    // Empty: a muted example on $1,000, no quick amount picked, and a key that asks for an amount and says why it is shut.
    await expect(field).toHaveValue("");
    await expect(field).toHaveAttribute("inputmode", "decimal");
    await expect(form.locator("[data-part='deposit-preview']")).toHaveAttribute("data-example", "true");
    await expect(estimate(page)).toHaveText("$378 – $396");
    await expect(key).toBeDisabled();
    await expect(key).toHaveText("Enter an amount");
    await expect(form.locator("[data-part='deposit-closed-note']")).toHaveText(
      "Deposits are not open in this beta. You can still try an amount to see the estimate.",
    );
    for (const b of await shortcuts.getByRole("button").all()) await expect(b).toHaveAttribute("aria-pressed", "false");
    await expect(tranche("Safe")).toHaveAttribute("aria-pressed", "true");

    // Typical / Stress and the tranche move the estimate; max loss sits beside it.
    const scenario = form.getByRole("combobox", { name: "Scenario" });
    await scenario.selectOption("stress");
    await expect(estimate(page)).toHaveText("$34 – $375");
    await expect(form.locator("[data-part='deposit-scenario-line']")).toHaveText(STRESS_LINE_SAFE);
    await tranche("Boost").click();
    await expect(estimate(page)).toHaveText("−$1,000");
    await expect(form.locator("[data-part='deposit-scenario-line']")).toHaveText(STRESS_LINE_BOOST);
    await expect(form.locator("[data-part='calc-max-loss']")).toHaveText(MAX_LOSS_BOOST);
    await scenario.selectOption("typical");
    await expectEstimate(page, 1000, "boost", "typical");
    await tranche("Safe").click();
    await expect(form.locator("[data-part='calc-max-loss']")).toHaveText(MAX_LOSS_SAFE);

    // A card's Deposit key picks its tranche and lands in the field.
    await page.locator("[data-part='tranche-boost']").getByRole("button", { name: "Deposit in Boost" }).click();
    await expect(tranche("Boost")).toHaveAttribute("aria-pressed", "true");
    await expect(field).toBeFocused();
    await tranche("Safe").click();

    // Under the minimum: said once the field is left, and the number stays as typed.
    await field.fill("7");
    await field.blur();
    await expect(line).toHaveText("The minimum deposit is $10.");
    await expect(field).toHaveValue("7");
    await expect(key).toHaveText("Deposit (not open yet)");
    await expect(key).toBeDisabled();

    // Cents and large amounts are estimated as typed: no clamp on blur, no rounding.
    await field.fill("10.50");
    await field.blur();
    await expect(field).toHaveValue("10.50");
    await expectEstimate(page, 10.5, "safe", "typical");
    await expect(form.locator("[data-part='deposit-preview'] dt").first()).toHaveText("$10.50 in Safe");
    await field.fill("25000");
    await field.blur();
    await expect(field).toHaveValue("25000");
    await expectEstimate(page, 25_000, "safe", "typical");
    await expect(form.locator("[data-part='deposit-preview'] dt").first()).toHaveText("$25,000 in Safe");

    // A third decimal is dropped, and the line says so; letters are not a number and turn the field red.
    await field.fill("25.555");
    await expect(field).toHaveValue("25.55");
    await expect(line).toHaveText("Up to 2 decimals.");
    await field.fill("abc");
    await expect(line).toHaveText("Enter a number, like 25 or 25.50.");
    await expect(form.locator("[data-part='deposit-field']")).toHaveClass(/border-red/);
    await expect(key).toHaveText("Enter an amount");

    // More than the wallet holds: the line says what it holds, and "Use max" (or Max) puts exactly that in the field.
    const balance = await waitForFundedWallet(page, 10);
    await tranche("Boost").click();
    await field.fill(String(Math.ceil(balance) + 4000));
    await expect(line).toContainText(/You have [\d,]+\.\d{2} mUSDC\. Enter that or less\./);
    const held = Number(((await line.textContent()) ?? "").match(/You have ([\d,]+\.\d{2}) mUSDC/)![1].replace(/,/g, ""));
    expect(Math.abs(held - balance), "the line's balance is the wallet's").toBeLessThan(0.02);
    await line.getByRole("button", { name: "Use max" }).click();
    await expect(field).toHaveValue(amountText(held));
    await field.fill("");
    await shortcuts.getByRole("button", { name: "Max", exact: true }).click();
    await expect(field).toHaveValue(amountText(held));
    await expect(shortcuts.getByRole("button", { name: "Max", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(key).toBeDisabled();
    await shortcuts.getByRole("button", { name: "$50", exact: true }).click();
    await expect(field).toHaveValue("50");
    await expectEstimate(page, 50, "boost", "typical");

    // Safe and the live book: its room is the ledger's (Boost ≥ 0.5 × Safe). With the 2:1 book, Safe is full.
    const res = await page.request.get("/api/yield/state");
    const book = res.ok() ? parseYieldState(await res.json()) : null;
    if (!book) {
      info.annotations.push({ type: "safe room", description: `house book unavailable (HTTP ${res.status()}): Safe's room not checked` });
    } else {
      const room = safeRoomFromState(book);
      info.annotations.push({ type: "safe room", description: `$${room} (Safe ${book.safe.nav}, Boost ${book.boost.nav})` });
      await tranche("Safe").click();
      if (room === 0) {
        await field.fill("10");
        await expect(line).toContainText("Safe is full. Boost is what lets Safe grow.");
        await line.getByRole("button", { name: "Switch to Boost" }).click();
        await expect(tranche("Boost")).toHaveAttribute("aria-pressed", "true");
        await expect(line).not.toContainText("Safe is full");
      } else if (room + 1 <= balance) {
        await field.fill(amountText(Math.floor(room) + 1));
        await expect(line).toContainText(/Safe has room for \$[\d,]+\.\d{2} right now\. Enter that or less, or add Boost\./);
      }
    }
    await expect(key).toBeDisabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "earn-deposit-form");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the direct pool deposit takes any amount too: nothing picked, cents on the key, its own reason on a closed pool", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/earn");
    await openDirectPools(page);
    const advanced = directPools(page);
    const form = advanced.locator("[data-part='pool-amount-form']");
    const field = form.locator("#pool-amount");
    const line = form.locator("[data-part='amount-line']");
    const chips = pills(page, "Deposit size");
    const keys = advanced.locator("section.card").getByRole("button", { name: /^(Deposit|Enter an amount)/ });
    // Pools open and close while the test runs: every key on screen at the moment of each check, however many there are.
    const keyTexts = () => keys.allTextContents();
    const allKeysShut = () => keys.evaluateAll((bs) => bs.every((b) => (b as HTMLButtonElement).disabled));

    // Empty, no quick amount picked (the old $100 default is gone), and every pool key asks for an amount.
    await expect(field).toHaveValue("");
    await expect(field).toHaveAttribute("inputmode", "decimal");
    await expect(line).toHaveText("Any amount above $0. Max keeps $1 in the wallet.");
    for (const label of ["$50", "$100", "$250", "Max"]) {
      await expect(chips.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "false");
    }
    await expect(chips.getByRole("button", { name: "Max", exact: true })).toHaveAttribute("title", "Your balance less $1, in whole dollars");
    info.annotations.push({ type: "open pools", description: String(await keys.count()) });
    await expect.poll(async () => (await keyTexts()).every((t) => t === "Enter an amount")).toBe(true);
    await expect.poll(allKeysShut).toBe(true);

    // Zero is said once the field is left; letters at once, with a red border.
    await field.fill("0");
    await field.blur();
    await expect(line).toHaveText("Enter more than $0.");
    await field.fill("abc");
    await expect(line).toHaveText("Enter a number, like 25 or 25.50.");
    await expect(form.locator("[data-part='pool-field']")).toHaveClass(/border-red/);

    // Cents stay cents: the key names them, and an untouched pool estimates on them and says the share it would be.
    const balance = await waitForFundedWallet(page);
    await field.fill("12.5");
    await expect(field).toHaveValue("12.5");
    await expect.poll(async () => (await keyTexts()).every((t) => t === "Deposit $12.50 USDC")).toBe(true);
    const estimated = advanced.locator("section.card").filter({ hasText: /on \$12\.50 · (next 24h|this window)/ });
    if ((await estimated.count()) > 0) {
      await expect(estimated.first().locator("[data-part='pool-share']")).toHaveText(/^Your share of this pool: (\d+(\.\d+)?%|under 0\.01%)$/);
    } else {
      info.annotations.push({ type: "pool share", description: "no untouched pool with an estimate: the share line was not seen" });
    }

    // A touched or closed pool says its own reason and nothing about the balance; no card ever says "Not enough mUSDC in the burner".
    for (const card of await advanced.locator("section.card").filter({ hasText: /touched · no estimate|closed · no estimate/ }).all()) {
      await expect(card.locator("[data-part='pool-share']")).toHaveCount(0);
      await expect(card.getByText(/barrier has been touched|withdr(ew|awing) its liquidity|Closing — too late to deposit\./).first()).toBeVisible();
    }

    // More than the wallet holds: the line says what it holds; "Use max" and Max put the balance less $1, in whole dollars.
    await field.fill(String(Math.ceil(balance) + 4000));
    await expect(line).toContainText(/You have [\d,]+\.\d{2} mUSDC\. Enter that or less\./);
    await expect(advanced).not.toContainText("Not enough mUSDC in the burner");
    await expect.poll(allKeysShut).toBe(true);
    const held = Number(((await line.textContent()) ?? "").match(/You have ([\d,]+\.\d{2}) mUSDC/)![1].replace(/,/g, ""));
    const max = directPoolMax(held)!;
    await line.getByRole("button", { name: "Use max" }).click();
    await expect(field).toHaveValue(amountText(max));
    await field.fill("");
    await chips.getByRole("button", { name: "Max", exact: true }).click();
    await expect(field).toHaveValue(amountText(max));
    await expect(chips.getByRole("button", { name: "Max", exact: true })).toHaveAttribute("aria-pressed", "true");
    await chips.getByRole("button", { name: "$50", exact: true }).click();
    await expect(field).toHaveValue("50");
    await expect(chips.getByRole("button", { name: "$50", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await keyTexts()).every((t) => t === "Deposit $50 USDC")).toBe(true);

    await expectNoHorizontalOverflow(page);
    await shot(page, info, "earn-pool-amount");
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
    // The row says it before it is opened (§2.4 E10), with no figure.
    await expect(houseBook(page).locator("[data-part='house-book-summary']")).toHaveText("unavailable", { timeout: 30_000 });
    await openRow(houseBook(page));
    await expect(unavailable).toBeVisible({ timeout: 30_000 });
    await expect(unavailable).toContainText("unavailable");
    const text = (await houseBook(page).textContent()) ?? "";
    expect(text, "no dollar figure, percentage or share price in a book that was not read").not.toMatch(/\$\d|\d%|share price/);
    await expect(houseBook(page).locator("[data-part='house-book-figures']")).toHaveCount(0);

    mode = "garbage";
    await page.reload();
    await expect(houseBook(page).locator("[data-part='house-book-summary']")).toHaveText("unavailable", { timeout: 30_000 });
    await openRow(houseBook(page));
    await expect(unavailable).toBeVisible({ timeout: 30_000 });
    expect((await houseBook(page).textContent()) ?? "").not.toMatch(/\$\d|\d%|share price/);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "earn-house-book-unavailable");
    expect(errors, "uncaught page errors").toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("/earn#window-returns, /safety's link, opens the nine backtests where it lands", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/earn#window-returns");
    const regimes = page.locator("[data-part='regimes-row']");
    await expect(regimes).toHaveAttribute("open", "");
    await expect(page.locator("[data-part='regime-chip']").first()).toBeVisible();
    await expect(page.locator("#window-returns")).toBeInViewport();
    // Any other visit finds it closed.
    await page.goto("/earn");
    await expect(regimes).not.toHaveAttribute("open");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "earn-window-returns-open", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("dark theme: the panel and the opened Advanced section stay readable and inside the screen", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.addInitScript(() => localStorage.setItem("airbag-theme", "dark"));
    await page.goto("/earn");
    await expect(panel(page).getByRole("heading", { level: 2, name: "Earn Yield" })).toHaveCount(1);
    for (const part of ["yield-caveats", "house-book", "regimes-row"]) await openRow(page.locator(`details[data-part='${part}']`));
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

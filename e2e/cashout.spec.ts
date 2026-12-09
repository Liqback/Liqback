import path from "node:path";
import { expect, test } from "@playwright/test";
import { SCREENSHOT_DIR } from "./paths";
import {
  activate,
  expectDarkTheme,
  expectDefaultTheme,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectOptionD,
  themeToggle,
  openDemoInstrument,
  pickCheapestCover,
  shot,
  trackPageErrors,
  walletBalance,
} from "./helpers";

const money = (s: string | null) => Number((s ?? "").replace(/[^0-9.]/g, ""));
const MONEY = String.raw`\$\d[\d,]*\.\d{2}`;

// F2 Cash-Out Now, parts (a) and (b), on real devnet policies: what the pool would pay for the cover
// right now, selling it back from the cover card, and no sell-back once the pool is touched. Desktop only:
// the phone run already sells a policy back from the policy page.
test.describe("cash out: cover value meter and sell back", () => {
  test("an armed policy shows what the pool would pay today, and sells back for the quoted amount @desktop-only", async ({ page }, info) => {
    test.setTimeout(6 * 60_000);
    const errors = trackPageErrors(page);
    await openDemoInstrument(page);
    const { payout } = await pickCheapestCover(page);
    const funded = (await walletBalance(page)) ?? 0;
    await activate(page);

    // (a) The meter: a dollar figure to the cent, below the payout, with the pool's touch chance.
    const panel = page.getByRole("region", { name: "Cover value" });
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Cover value now", { exact: true })).toBeVisible();
    await expect(panel.getByText("What the pool would pay you today.", { exact: true })).toBeVisible();
    const value = panel.locator("[data-part='cover-value']");
    await expect(value).toHaveText(new RegExp(`^${MONEY}$`), { timeout: 60_000 });
    const first = money(await value.textContent());
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(payout);
    await expect(panel.locator("[data-part='cover-value-detail']")).toHaveText(
      new RegExp(`^You paid ${MONEY}\\. Selling now returns ${MONEY} \\((\u2212|\\+)?${MONEY}\\): the pool prices the \\d+\\.\\d% chance SOL still touches ${MONEY} before \\d{1,2}:\\d{2} [AP]M \\w+, less a 2% fee\\.$`),
    );
    // Keeping the cover is said plainly, as the payout it is (finding 8).
    await expect(panel.locator("[data-part='cashout-keep']")).toHaveText(new RegExp(`^Or keep it: it pays ${MONEY} if SOL touches ${MONEY} before the window closes\\.$`));
    await expect(panel).not.toContainText(/instant|guarantee|risk-free/i);

    // It is live: the quote moves as the window runs down (and the pool is re-read every 15 s).
    await expect.poll(async () => money(await value.textContent()), { timeout: 90_000, intervals: [2000] }).not.toBe(first);

    // (b) Sell back: the exact quote and the slippage floor are shown before anything is sent.
    await expect(panel.getByText("Changed your mind? Sell this cover back to the pool.", { exact: true })).toBeVisible();
    const sell = panel.getByRole("button", { name: new RegExp(`^Sell back for ${MONEY}$`) });
    await sell.click();
    const quote = panel.locator("[data-part='sell-quote']");
    await expect(quote).toHaveText(
      new RegExp(
        `^Sell back for ${MONEY}\\? You get at least ${MONEY} \\(the price can move 1% before it lands\\)\\. This cannot be undone\\.$`,
      ),
    );
    const [q, floor] = ((await quote.textContent()) ?? "").match(/\$[\d,]+\.\d{2}/g)!.map(money);
    expect(floor).toBeLessThanOrEqual(q);
    expect(Math.abs(floor - q * 0.99)).toBeLessThanOrEqual(0.011);
    await panel.getByRole("button", { name: "Keep it" }).click();
    await expect(panel.getByRole("button", { name: "Sell back now" })).toHaveCount(0);

    await expectNoHorizontalOverflow(page);
    await expectMonoNumerals(page);
    await expectDefaultTheme(page);
    await panel.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: path.join(SCREENSHOT_DIR, `${info.project.name}-cashout-meter.png`), animations: "disabled" });

    // Both themes: the same panel on paper (the light theme, picked from the header), then back to the dark default.
    const toggle = themeToggle(page);
    await toggle.click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await expectOptionD(page);
    await panel.screenshot({ path: path.join(SCREENSHOT_DIR, `${info.project.name}-light-cashout-meter.png`), animations: "disabled" });
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expectDarkTheme(page);

    // The premium has left the wallet before the sale is measured.
    await expect.poll(async () => (await walletBalance(page)) ?? funded, { timeout: 60_000 }).toBeLessThan(funded);
    const before = (await walletBalance(page)) ?? 0;
    await sell.click();
    await expect(quote).toBeVisible();
    await panel.getByRole("button", { name: "Sell back now" }).click();
    await expect(page.getByText("EXITED EARLY", { exact: true })).toBeVisible({ timeout: 150_000 });
    await expect(panel).toHaveCount(0);
    // Finding 10: the figure is what landed in the wallet, not the quote; an exited cover shows no window countdown.
    await expect(page.getByText(new RegExp(`^You sold this cover back for ${MONEY}\\. It no longer pays out\\.$`))).toBeVisible();
    await expect(page.getByText("Window closes in", { exact: true })).toHaveCount(0);
    // Part of the premium comes back to the wallet.
    await expect.poll(async () => (await walletBalance(page)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(before);
    await shot(page, info, "cashout-exited");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("after a touch there is no sell back: the panel says the payout is claimable at expiry @desktop-only", async ({ page }, info) => {
    test.setTimeout(5 * 60_000);
    const errors = trackPageErrors(page);
    await openDemoInstrument(page);
    await pickCheapestCover(page);
    await activate(page);
    const panel = page.getByRole("region", { name: "Cover value" });
    await expect(panel.locator("[data-part='cover-value']")).toHaveText(new RegExp(`^${MONEY}$`), { timeout: 60_000 });

    // The keeper withdraws a touched pool's liquidity, so a sale would fail: the offer goes away.
    await page.getByRole("button", { name: /Simulate -4% Scam Wick/ }).click();
    await expect(page.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED").first()).toBeVisible({ timeout: 60_000 });
    const closed = page.locator("[data-part='cashout-closed']");
    await expect(closed).toHaveText(
      new RegExp(
        `^After a touch the pool stops trading, so it does not buy cover back\\. \\$1\\.00 per YES is claimable at expiry\\. Claim ${MONEY} at expiry in \\d+:\\d{2}\\.$`,
      ),
    );
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Sell back/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Claim in \d+:\d{2}$/ })).toBeDisabled();
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await closed.scrollIntoViewIfNeeded();
    await shot(page, info, "cashout-touched", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

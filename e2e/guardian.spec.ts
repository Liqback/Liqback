import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { guardianMaxPremiumUsdDay } from "../src/config/guardian";
import { GUARDIAN_DEMO_KEY } from "../src/lib/policy-face";
import { SCREENSHOT_DIR } from "./paths";
import {
  SOLSCAN_DEVNET_TX,
  contrastReport,
  expectDarkTheme,
  expectDefaultTheme,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectOptionD,
  themeToggle,
  openDemoInstrument,
  openFold,
  trackPageErrors,
  walletBalance,
} from "./helpers";
import { calmState, editKeeperState } from "./fixtures";

const money = (s: string | null) => Number((s ?? "").replace(/[^0-9.]/g, ""));
const MONEY = String.raw`\$\d[\d,]*\.\d{2}`;
/** Guardian looks every 15 s (src/config/guardian.ts POLL_MS). */
const POLL_MS = 15_000;

const guardian = (page: Page) => page.getByRole("region", { name: "Guardian", exact: true });
const statusOf = async (page: Page) => (await guardian(page).locator("[data-part='guardian-status']").allTextContents()).join(" ");

// F5 Guardian on real devnet, in two tabs of one browser: switched on, a new simulated 25x SOL long is
// armed by exactly one tab, logged with its devnet transaction in both; Stop turns it off in both, and
// after that a new simulated position is only watched, never bought. Desktop only: one real buy is enough.
test.describe("Guardian: automatic cover", () => {
  test("on, one of two tabs arms a new simulated position once and logs it; after Stop nothing is bought @desktop-only", async ({ page, context }, info) => {
    test.setTimeout(6 * 60_000);
    const errors = trackPageErrors(page);
    // Guardian buys only while new cover is on sale (it holds during a circuit breaker): the pages are told
    // every asset is NORMAL (./fixtures), so this runs whatever the market does. Its buy still goes to the
    // live devnet keeper and lands on chain.
    await editKeeperState(page, calmState);
    await openDemoInstrument(page);
    const g = guardian(page);
    await g.scrollIntoViewIfNeeded();
    // DECLUTTER_SPEC G1: Guardian is a row that opens on a tap; the panel and its switch are inside.
    await openFold(g);

    // Off by default; what it would do and its caps are on the page before it is turned on.
    const sw = g.getByRole("switch", { name: "Guardian" });
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(sw).toHaveText("Off");
    await expect(g.getByRole("heading", { name: "Automatic cover for every position" })).toBeVisible();
    await expect(g).toContainText("It works only while this tab stays open.");
    // The daily premium cap is the devnet profile's (decision a), read from the keeper's own PROFILE.
    await expect(g.locator("[data-part='guardian-caps']")).toHaveText(
      `Caps: ≤ 3 covers an hour · ≤ 5 a day · ≤ $${guardianMaxPremiumUsdDay("devnet")} of premium a day · ≤ 1.5× a position's first premium · holds under $5 mUSDC or while new cover is paused. On for 24 hours at most.`,
    );
    await expect(g.locator("[data-part='guardian-caps']")).toContainText("≤ $60 of premium a day");
    await expect(g).not.toContainText(/guarantee|risk-free|profit/i);
    await expect(g.locator("[data-part='guardian-strip']")).toHaveCount(0);

    // A second tab of the same browser: it shares Guardian's state (localStorage). Both are visible.
    const page2 = await context.newPage();
    const errors2 = trackPageErrors(page2);
    await editKeeperState(page2, calmState);
    await openDemoInstrument(page2);
    const g2 = guardian(page2);
    await openFold(g2);
    await expect(g2.getByRole("switch", { name: "Guardian" })).toHaveAttribute("aria-checked", "false");
    for (const p of [page, page2]) expect(await p.evaluate(() => document.visibilityState)).toBe("visible");

    // On: the strip says what it does and that the tab must stay open, in both tabs.
    await page.bringToFront();
    const funded = (await walletBalance(page)) ?? 0;
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await expect(sw).toHaveText("On");
    for (const x of [g, g2]) {
      await expect(x.locator("[data-part='guardian-strip']")).toHaveText("GUARDIAN ARMED · watching 0 positions · tab must stay open");
      await expect(x.getByRole("button", { name: "Stop Guardian" })).toBeVisible();
    }
    // The one control that stops automatic spending can be read on the orange strip (it was 1.1:1 in the dark theme).
    for (const p of [page, page2]) {
      const c = await contrastReport(p);
      expect([...c.body.worst, ...c.accent.worst].filter((w) => w.text === "Stop Guardian"), "Stop Guardian under 4.5:1").toEqual([]);
    }
    await expect(g.locator("[data-part='guardian-empty']")).toHaveText("No simulated positions yet: open one with the demo tool below.");

    // DEMO TOOL: a new simulated 25x SOL long, 4% from liquidation, in both tabs.
    const opened = Date.now();
    await g.getByRole("button", { name: GUARDIAN_DEMO_KEY, exact: true }).click();
    for (const x of [g, g2]) {
      const rows = x.getByRole("list", { name: "Watched positions" }).getByRole("listitem");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("25x Long SOL");
      await expect(rows.first().getByText("SIMULATED · DEMO", { exact: true })).toBeVisible();
      await expect(rows.first()).toContainText(/liq \d+\.\d% away/);
      await expect(x.locator("[data-part='guardian-strip']")).toHaveText("GUARDIAN ARMED · watching 1 position · tab must stay open");
    }

    // Within 20 s one tab is covering it.
    const started = async () =>
      (await statusOf(page)).includes("Covering 25x Long SOL") ||
      (await statusOf(page2)).includes("Covering 25x Long SOL") ||
      (await g.locator("[data-part='guardian-log-entry']").count()) > 0;
    await expect.poll(started, { timeout: 20_000, intervals: [250] }).toBe(true);
    const startedSecs = (Date.now() - opened) / 1000;

    // The log: the premium and the devnet transaction, the same in both tabs.
    const entry = g.locator("[data-part='guardian-log-entry']");
    await expect(entry).toHaveCount(1, { timeout: 120_000 });
    const armedSecs = (Date.now() - opened) / 1000;
    info.annotations.push({ type: "guardian", description: `covering after ${startedSecs.toFixed(1)} s, armed after ${armedSecs.toFixed(1)} s` });
    console.log(`    guardian: covering after ${startedSecs.toFixed(1)} s, armed after ${armedSecs.toFixed(1)} s`);
    await expect(entry).toContainText(
      new RegExp(`25x Long SOL \\(simulated\\) · Guardian armed it: ${MONEY} premium · window ends in \\d{1,2}:\\d{2}(:\\d{2})? · guardian tx [1-9A-HJ-NP-Za-km-z]{6}…$`),
    );
    const premium = money((await entry.textContent())?.match(new RegExp(MONEY))?.[0] ?? null);
    expect(premium).toBeGreaterThan(0);
    // Within the daily premium cap the panel prints above (the devnet keeper's: decision (a), $60).
    expect(premium).toBeLessThanOrEqual(guardianMaxPremiumUsdDay("devnet"));
    await expect(entry.getByRole("link", { name: /^guardian tx / })).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    await expect(g2.locator("[data-part='guardian-log-entry']")).toHaveCount(1);
    for (const x of [g, g2]) {
      await expect(x.getByRole("alert")).toHaveText(new RegExp(`^Guardian armed cover on 25x Long SOL \\(simulated\\): ${MONEY} premium\\.$`));
      await expect(x.getByRole("list", { name: "Watched positions" }).getByRole("listitem").first().getByText("covered", { exact: true })).toBeVisible();
    }

    // Exactly one buy across both tabs: the other tab only watched, and the next poll buys nothing more.
    await expect
      .poll(async () => [await statusOf(page), await statusOf(page2)].filter((t) => t.includes("Running in another tab: this tab only watches.")).length)
      .toBe(1);
    await page.waitForTimeout(POLL_MS + 3000);
    await expect(entry).toHaveCount(1);
    await expect(g2.locator("[data-part='guardian-log-entry']")).toHaveCount(1);
    // The premium left the wallet once.
    await expect.poll(async () => (await walletBalance(page)) ?? funded, { timeout: 60_000 }).toBeLessThan(funded);
    expect(funded - ((await walletBalance(page)) ?? 0)).toBeCloseTo(premium, 1);

    await expectNoHorizontalOverflow(page);
    await expectMonoNumerals(page);
    await expectDefaultTheme(page);
    await g.scrollIntoViewIfNeeded();
    await g.screenshot({ path: path.join(SCREENSHOT_DIR, `${info.project.name}-guardian-armed.png`), animations: "disabled" });
    // The same panel on paper (the light theme), then back to the dark default.
    const toggle = themeToggle(page);
    await toggle.click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await expectOptionD(page);
    await g.screenshot({ path: path.join(SCREENSHOT_DIR, `${info.project.name}-light-guardian-armed.png`), animations: "disabled" });
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expectDarkTheme(page);

    // Stop: off in both tabs; the log stays so the trader can see what it did.
    await g.getByRole("button", { name: "Stop Guardian" }).click();
    for (const x of [g, g2]) {
      await expect(x.getByRole("switch", { name: "Guardian" })).toHaveAttribute("aria-checked", "false");
      await expect(x.locator("[data-part='guardian-strip']")).toHaveCount(0);
      await expect(x.locator("[data-part='guardian-log-entry']")).toHaveCount(1);
    }

    // Off, a new simulated position is watched and never bought, through a full poll in both tabs.
    const spent = (await walletBalance(page)) ?? 0;
    await g.getByRole("button", { name: GUARDIAN_DEMO_KEY, exact: true }).click();
    const rows = g.getByRole("list", { name: "Watched positions" }).getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1).getByText("not covered", { exact: true })).toBeVisible();
    await page.waitForTimeout(POLL_MS + 3000);
    for (const x of [g, g2]) await expect(x.locator("[data-part='guardian-log-entry']")).toHaveCount(1);
    await expect(rows.nth(1).getByText("not covered", { exact: true })).toBeVisible();
    expect((await walletBalance(page)) ?? 0).toBeGreaterThanOrEqual(spent);

    await page2.close();
    expect(errors, "uncaught page errors").toEqual([]);
    expect(errors2, "uncaught page errors in the second tab").toEqual([]);
  });
});

import { expect, test, type Page } from "@playwright/test";
import { DECLUTTER_N2, DECLUTTER_V2 } from "../src/lib/config";
import { adjust, expectNoHorizontalOverflow, openAdjust, pills, shot, trackPageErrors } from "./helpers";
import { blockFunding, calmState, editKeeperState } from "./fixtures";

/**
 * DECLUTTER_SPEC N2, rank 1 (what was left of §1.1), for the desktop and the phone project: the demo
 * position's side is the fifth row of Adjust, and a choice that is not on offer says why under its control.
 *
 * Nothing here buys cover: the shared test wallet is funded already, so the faucet and the fee grant are refused.
 */

const DEFAULT_SUMMARY = "5 min · pays at liquidation · covers 100% of margin · no auto-renew";
const MONEY = /^\$\d[\d,]*\.\d{2}$/;
const ON = DECLUTTER_V2 && DECLUTTER_N2;
const OFF_NOTE = "DECLUTTER_N2 (or DECLUTTER_V2) is off: the demo side is a row under the position and a reason is a tooltip only";

/** The tooltip of a trigger past the liquidation line (written out: the spec's words, not the code's). */
const PAST_LIQ = "Past your liquidation line: use Liquidation instead.";
/** "−5%", "−5% and −8%", "−3%, −5% and −8%". */
const andList = (xs: readonly string[]): string => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

const pay = (page: Page) => page.getByText("You pay", { exact: true }).locator("xpath=following-sibling::div[1]");
/** A pill group of the cover card by its name, in the page whether or not it is on screen. */
const group = (page: Page, name: string) => page.locator(`#cover-quote [role='group'][aria-label='${name}']`);

/** Get Covered with the demo position and a live quote on the cover card, every asset open. */
async function openHome(page: Page) {
  await blockFunding(page);
  await editKeeperState(page, calmState);
  await page.goto("/?tour=0");
  await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
  await expect(pay(page)).toHaveText(MONEY, { timeout: 90_000 });
}

test.describe("DECLUTTER_SPEC N2 rank 1: the rest of Adjust", () => {
  test("the demo's side is Adjust's fifth row: in the page while closed, Long by default, and Short changes the position", async ({ page }, info) => {
    test.skip(!ON, OFF_NOTE);
    const errors = trackPageErrors(page);
    await openHome(page);
    const instrument = page.locator("#instrument");
    const details = adjust(page);
    await expect(details).toHaveJSProperty("open", false);
    // One "Practice position" group on the page, and it is the cover card's: in the page, not on screen, Long pressed.
    await expect(page.locator("[role='group'][aria-label='Practice position']")).toHaveCount(1);
    await expect(instrument.locator("[role='group'][aria-label='Practice position']"), "no longer a row under the position").toHaveCount(0);
    await expect(group(page, "Practice position")).toBeHidden();
    await expect(group(page, "Practice position").locator("button[aria-pressed='true']")).toHaveText("25x Long SOL");
    // The position card keeps its three source buttons, names unchanged.
    for (const name of ["Demo position", "Try a real trader", "Paste Phoenix wallet"]) {
      await expect(instrument.getByRole("button", { name, exact: true }), name).toBeVisible();
    }

    await openAdjust(page);
    const sides = pills(page, "Practice position");
    await expect(sides).toBeVisible();
    // The fifth and last row: under Auto-renew.
    const rows = details.locator("[data-part='adjust-choices'] > div");
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(4)).toHaveAttribute("data-part", "adjust-demo-side");
    await expect(rows.nth(4).locator(".label")).toHaveText("Practice position");
    await expect(sides.getByRole("button")).toHaveText(["25x Long SOL", "25x Short SOL"]);

    // Short: the position, its headline and the quote follow; Adjust stays open and the four choices are untouched.
    await sides.getByRole("button", { name: "25x Short SOL" }).click();
    await expect(instrument.getByRole("heading", { name: "25x Short SOL" })).toBeVisible();
    await expect(sides.getByRole("button", { name: "25x Short SOL" })).toHaveAttribute("aria-pressed", "true");
    await expect(details).toHaveJSProperty("open", true);
    await expect(pay(page)).toHaveText(MONEY, { timeout: 90_000 });
    const card = page.locator("#cover-quote");
    await expect(card.locator("[data-part='trigger-sentence']")).toHaveText(/^Pays if SOL touches \$\d+\.\d{2} by \d{2}:\d{2}\.$/, { timeout: 60_000 });
    // A short's price-move triggers are rises.
    await expect(pills(page, "Cover trigger").getByRole("button").nth(1)).toHaveText("+1%");
    // The side is the position's, said by its headline: the line above Adjust speaks for the four choices only.
    await expect(card.locator("[data-part='adjust-summary']")).toHaveText(DEFAULT_SUMMARY);
    await expect(details.locator("summary [data-part='adjust-label']")).toHaveText("Adjust");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "n2-adjust-demo-side");

    // Back to Long.
    await sides.getByRole("button", { name: "25x Long SOL" }).click();
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
    await expect(pills(page, "Cover trigger").getByRole("button").nth(1)).toHaveText("−1%");

    // The row is the demo's: with another source picked it is not in Adjust, and it returns with the demo.
    await instrument.getByRole("button", { name: "Paste Phoenix wallet", exact: true }).click();
    await expect(page.locator("[role='group'][aria-label='Practice position']")).toHaveCount(0);
    await expect(details.locator("[data-part='adjust-choices'] > div")).toHaveCount(4);
    await instrument.getByRole("button", { name: "Demo position", exact: true }).click();
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    await expect(group(page, "Practice position")).toHaveCount(1);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a choice that is not on offer says why under its control, in the words of its tooltip", async ({ page }, info) => {
    test.skip(!ON, OFF_NOTE);
    const errors = trackPageErrors(page);
    await openHome(page);
    await openAdjust(page);
    const trigger = pills(page, "Cover trigger");
    // At 25x the liquidation line is about 4% away, so an 8% move is always past it.
    const far = trigger.getByRole("button", { name: "−8%", exact: true });
    await expect(far).toBeDisabled();
    await expect(far).toHaveAttribute("title", "Past your liquidation line: use Liquidation instead.");

    // Every disabled choice of the two controls that can refuse one is named in a line under that control.
    for (const name of ["Cover window", "Cover trigger"]) {
      const row = page.locator("#cover-quote [data-part='adjust-choices'] > div").filter({ has: page.locator(`[role='group'][aria-label='${name}']`) });
      const off = await row.locator(".pill:disabled").evaluateAll((els) => els.map((el) => ({ label: el.textContent ?? "", why: el.getAttribute("title") })));
      const reasons = [...new Set(off.map((o) => o.why).filter((w): w is string => Boolean(w)))];
      const lines = row.locator("[data-part='choice-why']");
      await expect(lines, `${name}: one line per reason`).toHaveCount(reasons.length);
      for (const why of reasons) {
        const labels = off.filter((o) => o.why === why).map((o) => o.label);
        // Finding 15 (claude/trader-fixes): past the liquidation line is said as a sentence about the pills
        // themselves, "Not offered: −5% and −8% are past your liquidation price."; every other reason keeps the
        // tooltip's own words.
        const past = why === PAST_LIQ;
        const said = past
          ? `Not offered: ${andList(labels)} ${labels.length === 1 ? "is" : "are"} past your liquidation price.`
          : `Not on offer: ${labels.join(", ")}. ${why}`;
        const line = lines.filter({ hasText: past ? "past your liquidation price." : why });
        await expect(line, why).toHaveText(said);
        await expect(line).toBeVisible();
      }
    }
    await expect(page.locator("#cover-quote [data-part='choice-why']").filter({ hasText: "−8%" })).toHaveCount(1);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "n2-adjust-why-not");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

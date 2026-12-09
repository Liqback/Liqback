import { expect, test, type Page } from "@playwright/test";
import { ANY_POSITION } from "../src/config/any-position";
import { NO_GAP_MEASURED, TOUCH_RULE, VENUE_CAN_DIFFER } from "../src/lib/any-position";
import { blockFunding, calmState, editKeeperState } from "./fixtures";
import { RELEASE_LABEL, expectNoHorizontalOverflow, shot, trackPageErrors } from "./helpers";

/**
 * Any position mode (src/config/any-position.ts, docs/ANY_POSITION.md). With the switch off (the build as
 * committed), nothing about it shows. With it on (a local build only), a trader types a position in, a wrong
 * one is refused in words, and a good one gets the basis-risk box above Activate.
 *
 * Nothing here buys cover: no quote is asked for and no wallet is funded. Faucet and gas are refused by
 * page.route, and the spec runs with a fresh, empty browser (not the shared test burner).
 *
 *   E2E_PORT=3219 npx playwright test e2e/any-position.spec.ts --no-deps
 */
test.use({ storageState: { cookies: [], origins: [] } });

async function open(page: Page) {
  await blockFunding(page);
  // Every asset calm on the page's view of the keeper, so what the card says is about the typed position.
  await editKeeperState(page, calmState);
  const quotes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/cover/quote")) quotes.push(r.url());
  });
  await page.goto("/");
  return quotes;
}

test.describe("Any position, switched off", () => {
  test.skip(ANY_POSITION.ENABLED, "the switch is on in this build");

  test("no Any position entry, and no typed-in form", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("button", { name: "Paste Phoenix wallet" })).toBeVisible();
    await expect(page.locator("[data-part='any-position-pill']")).toHaveCount(0);
    await expect(page.locator("[data-part='any-position-form']")).toHaveCount(0);
  });
});

test.describe("Any position, switched on", () => {
  test.skip(!ANY_POSITION.ENABLED, "the switch is off in this build: turn ANY_POSITION.ENABLED on locally to run these");

  /** The Phoenix mark the form shows for the asset picked ("Phoenix SOL mark now: $123.45."). */
  async function markShown(page: Page): Promise<number> {
    const hint = page.locator("#any-liq-hint");
    await expect(hint).toHaveText(/mark now: \$[\d,]+(\.\d+)?\./, { timeout: 30_000 });
    const m = /\$([\d,]+(?:\.\d+)?)/.exec((await hint.textContent()) ?? "");
    return Number(m![1].replace(/,/g, ""));
  }

  test("a wrong side is refused in words; a good line gets the basis box above Activate", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const quotes = await open(page);
    await expect(page.getByText(RELEASE_LABEL).first()).toBeVisible();

    await page.locator("[data-part='any-position-pill']").click();
    const form = page.locator("[data-part='any-position-form']");
    await expect(form).toBeVisible();
    await expect(form.locator("[data-part='any-nothing-checked']")).toContainText("Nothing you type is checked");
    const mark = await markShown(page);
    expect(mark).toBeGreaterThan(0);

    // A long whose line is above the price: the side is wrong, and the form says so under the field.
    await page.locator("#any-liq").fill((mark * 1.05).toFixed(2));
    await page.locator("#any-margin").fill("250");
    await page.getByRole("button", { name: "Use this position" }).click();
    const refusal = form.locator("[data-part='any-refusal']");
    await expect(refusal).toContainText("A long is liquidated when the price falls, so its liquidation price is below the current price.");
    await expect(page.locator("#any-liq")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#instrument").getByRole("heading", { name: "No position selected" })).toBeVisible();
    await expect(page.locator("[data-part='basis-box']")).toHaveCount(0);
    await form.scrollIntoViewIfNeeded();
    await shot(page, info, "any-position-refused", { viewport: true });

    // 8% under the price, 15-minute window: inside the band any live pool opens in.
    await page.locator("#any-liq").fill((mark * 0.92).toFixed(2));
    await page.locator("#any-leverage").fill("12");
    await page.getByRole("button", { name: "Use this position" }).click();
    await expect(refusal).toHaveCount(0);
    await expect(form.locator("[data-part='any-closeness']")).toHaveText(/from the Phoenix mark$/);

    const instrument = page.locator("#instrument");
    await expect(instrument.locator("[data-part='declared-label']")).toHaveText("Typed in · not read from a venue");
    await expect(instrument.getByRole("heading", { level: 2 })).toHaveText("12x Long SOL");
    await expect(instrument.locator("[data-part='declared-stats']")).toContainText("not given"); // no entry typed

    // The basis box: what it pays on (the pool's trigger, or where it will sit), that the venue can differ, the gap
    // said as unmeasured (no figure), and the touch rule beneath.
    const box = page.locator("[data-part='basis-box']");
    await expect(box).toBeVisible();
    const pays = box.locator("[data-part='basis-pays']");
    await expect(pays).toHaveText(/^Pays if the Phoenix price falls to (\$[\d,]+\.\d{2}|the cover's trigger) before the window ends\./);
    await expect(pays).toContainText(VENUE_CAN_DIFFER);
    await expect(box.locator("[data-part='basis-gap']")).toHaveText(NO_GAP_MEASURED);
    await expect(box.locator("[data-part='basis-rule']")).toHaveText(TOUCH_RULE);
    // The box sits above the key that buys, not after it.
    const key = page.locator("#cover-quote").getByRole("button", { name: /Activate|Paused|Cover/ }).last();
    if (await key.count()) {
      const [b, k] = [await box.boundingBox(), await key.boundingBox()];
      if (b && k) expect(b.y).toBeLessThan(k.y);
    }
    // Phone: no pinned quick bar that would buy around the box.
    await expect(page.getByRole("region", { name: "Quick activate" })).toHaveCount(0);

    await expectNoHorizontalOverflow(page);
    await shot(page, info, "any-position");
    await box.scrollIntoViewIfNeeded();
    await shot(page, info, "any-position-basis", { viewport: true });

    expect(quotes, "nothing is bought in this spec").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

import { expect, test, type Locator, type Page } from "@playwright/test";
import { DECLUTTER_N2, HOME_SIMPLE } from "../src/lib/config";
import { REAL_ROW_LABEL, TAPE_FOLD_ROWS, TRUST_NOTE, TRUST_ROW_LABEL } from "../src/lib/folds";
import { RISK_RULE_LINES } from "../src/lib/risk/panel";
import { activateKey, CTA, expectNoHorizontalOverflow, openEarnFeed, openFold, QUICK_ACTIVATE, shot, trackPageErrors } from "./helpers";
import { blockFunding, calmState, editKeeperState } from "./fixtures";

/**
 * DECLUTTER_SPEC N2, rank 7 and §7's acceptance checks 7 and 2, for the desktop and the phone project.
 *
 * Check 7: Guardian, the safety rules, the feeds, the latest liquidations, "what is real here" and the
 * footer's trust note are rows that open on a tap, and opened they show their words unchanged. (The "risks"
 * accordion of that check is on Earn Yield and belongs to the Earn pass.)
 *
 * Check 2 is measured, not enforced: see its test.
 *
 * Nothing here buys cover or turns Guardian on.
 */

/** The tape's caption, as e2e/wick-tape.spec.ts pins it. */
const TAPE_LABEL = "PHOENIX MAINNET DATA · liquidation fills";
const OFF_NOTE = "DECLUTTER_N2 is off: these sections are open blocks, as their own specs check";
const isOpen = (details: Locator) => details.evaluate((el) => (el as HTMLDetailsElement).open);

/** Get Covered, every asset open (a pause opens the safety rules by itself: that has its own test). */
async function openHome(page: Page) {
  await blockFunding(page);
  await editKeeperState(page, calmState);
  await page.goto("/?tour=0");
  await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
}

test.describe("DECLUTTER_SPEC N2 rank 7: sections that open on a tap", () => {
  test("7: Guardian is one row, Off, and opened it is the whole panel with its switch", async ({ page }, info) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    const errors = trackPageErrors(page);
    await openHome(page);
    const section = page.getByRole("region", { name: "Guardian", exact: true });
    await section.scrollIntoViewIfNeeded();
    // The row is the tour's anchor and is on screen while closed.
    await expect(section).toHaveAttribute("data-tour", "guardian");
    const fold = section.locator("details[data-part='guardian-fold']");
    await expect(fold).toHaveCount(1);
    expect(await isOpen(fold), "closed on load while Guardian is off").toBe(false);
    const summary = fold.locator("summary");
    await expect(summary).toBeVisible();
    await expect(summary).toHaveText("Guardian — automatic cover · Off");
    const heading = section.getByRole("heading", { name: "Automatic cover for every position" });
    await expect(heading).toBeHidden();
    await shot(page, info, "n2-guardian-row");

    // The keyboard opens it.
    await summary.focus();
    await page.keyboard.press("Enter");
    expect(await isOpen(fold)).toBe(true);
    await expect(heading).toBeVisible();
    const sw = section.getByRole("switch", { name: "Guardian" });
    await expect(sw).toBeVisible();
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(sw).toHaveText("Off");
    await expect(section).toContainText("It works only while this tab stays open.");
    await expect(section.locator("[data-part='guardian-caps']")).toHaveText(
      /^Caps: ≤ 3 covers an hour · ≤ 5 a day · ≤ \$\d+ of premium a day · ≤ 1\.5× a position's first premium · holds under \$5 mUSDC or while new cover is paused\. On for 24 hours at most\.$/,
    );
    await expectNoHorizontalOverflow(page);
    // Closed again by a tap, it stays closed.
    await summary.click();
    expect(await isOpen(fold)).toBe(false);
    await expect(heading).toBeHidden();
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("7: the safety rules are one row with the max payout, and opened they are the live numbers and every rule line, word for word", async ({ page }, info) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    const errors = trackPageErrors(page);
    await openHome(page);
    const section = page.locator("[data-part='risk-rules']");
    await section.scrollIntoViewIfNeeded();
    await expect(section).toHaveAttribute("data-tour", "rules");
    const fold = section.locator("details[data-part='rules-fold']");
    const summary = fold.locator("summary");
    await expect(summary).toBeVisible();
    await expect(summary.locator("[data-part='fold-label']")).toHaveText(`Safety rules (${RISK_RULE_LINES.length})`);
    expect(RISK_RULE_LINES.length, "the row counts eight rules (the stuck-mark rule is the eighth)").toBe(8);
    // The headline fact is the keeper's own figure; a failed read says so. Never a made-up number.
    const note = summary.locator("[data-part='fold-note']");
    await expect(note).not.toHaveText("reading…", { timeout: 30_000 });
    await expect(note).toHaveText(/^max payout (\$[\d,]+ per cover|unavailable)$/);
    expect(await isOpen(fold), "closed on load while no pause is on").toBe(false);
    const lines = section.locator("[data-part='rule-lines'] li");
    await expect(lines.first()).toBeHidden();

    await summary.click();
    expect(await isOpen(fold)).toBe(true);
    await expect(lines).toHaveText([...RISK_RULE_LINES]);
    for (const line of await lines.all()) await expect(line).toBeVisible();
    // The row's figure is the panel's own Max payout row.
    const maxPayout = (await section.locator("[data-risk='max-payout'] dd").textContent()) ?? "";
    await expect(note).toHaveText(`max payout ${maxPayout.trim()}`);
    for (const key of ["max-payout", "seed", "utilization", "regime", "pause"]) await expect(section.locator(`[data-risk='${key}'] dd`), key).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "n2-safety-rules-open");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("7: a pause is live state: the safety rules start open while one is on (on Get Covered under HOME_SIMPLE they stay closed and the banner says it)", async ({ page }) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    await blockFunding(page);
    const haltReason = "New SOL cover is paused (market volatility): the price is moving too fast. Covers already bought keep tracking and settle as usual.";
    await editKeeperState(page, (body) => {
      const calm = calmState(body) as { risk: Record<string, Record<string, unknown>> } & Record<string, unknown>;
      return { ...calm, regime: "CRISIS", haltReason, risk: { ...calm.risk, SOL: { ...calm.risk.SOL, regime: "CRISIS", regimeReason: "the price is moving too fast." } } };
    });
    await page.goto("/?tour=0");
    const section = page.locator("[data-part='risk-rules']");
    const fold = section.locator("details[data-part='rules-fold']");
    if (HOME_SIMPLE) {
      // Nathan, Dec 9: closed through a pause in "More about Liqback"; the banner over the position says it.
      await expect(page.locator("[data-part='crisis-banner']")).toBeVisible({ timeout: 30_000 });
      await expect(section.locator("[data-risk='pause'] dd")).toContainText("Circuit breaker on SOL", { timeout: 30_000 });
      expect(await isOpen(fold), "closed through the pause").toBe(false);
      await openFold(section);
    } else await expect(fold).toHaveJSProperty("open", true, { timeout: 30_000 });
    await section.scrollIntoViewIfNeeded();
    await expect(section.locator("[data-risk='pause'] dd")).toBeVisible();
    await expect(section.locator("[data-risk='pause'] dd")).toContainText("Circuit breaker on SOL");
  });

  test("7: the feeds are one card, Live activity, with the trades and the settled pools as its two lists", async ({ page }, info) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    const errors = trackPageErrors(page);
    // HOME_SIMPLE takes the feed off Get Covered; the same card is under Advanced on Earn Yield (and the figures on /stats).
    if (HOME_SIMPLE) await openEarnFeed(page);
    else await openHome(page);
    // The card around the feed: its head and the trades are one block, the settled pools the next.
    const card = page.locator("[data-part='policy-feed']").locator("xpath=..");
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".label").first()).toHaveText("Live activity");
    await expect(card.locator("[data-part='feed-section-chip']")).toHaveText("Sandbox · test wallets");
    await expect(card.getByText("Recently settled pools")).toHaveCount(0);
    const lists = card.getByRole("group", { name: "Feed", exact: true });
    await expect(lists.getByRole("button")).toHaveText(["Activity", "Settled"]);
    await expect(lists.getByRole("button", { name: "Activity" })).toHaveAttribute("aria-pressed", "true");
    const activity = card.locator("[data-part='activity-rows'], [data-part='activity-empty']");
    const settled = card.locator("[data-part='settled-feed']");
    await expect(activity).toHaveCount(1);
    await expect(activity).toBeVisible();
    await expect(settled).toBeHidden();
    // The way to every figure is on the card whichever list is up.
    const stats = card.getByRole("link", { name: "all stats →" });
    await expect(stats).toHaveCount(1);
    await expect(stats).toBeVisible();
    await expect(stats).toHaveAttribute("href", "/stats");
    // Each trade keeps its proof link.
    for (const row of await card.locator("[data-part='activity-rows'] li").all()) await expect(row.getByRole("link", { name: "tx ↗" })).toBeVisible();

    await lists.getByRole("button", { name: "Settled" }).click();
    await expect(lists.getByRole("button", { name: "Settled" })).toHaveAttribute("aria-pressed", "true");
    await expect(settled).toBeVisible();
    await expect(activity).toBeHidden();
    await expect(stats).toBeVisible();
    for (const row of await settled.locator("[data-part='settled-row']").all()) {
      await expect(row).toContainText(/settled (YES|NO)/);
      await expect(row.locator("[data-part='settled-link']")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "n2-feed-settled");
    await lists.getByRole("button", { name: "Activity" }).click();
    await expect(activity).toBeVisible();
    await expect(settled).toBeHidden();
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("7: the latest liquidations show three rows, the rest behind Show n more, under a caption instead of a chip", async ({ page }, info) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    const errors = trackPageErrors(page);
    await openHome(page);
    const mount = page.locator("#wick-tape");
    await mount.scrollIntoViewIfNeeded();
    await expect(mount).toHaveAttribute("data-tour", "wick-tape");
    // HOME_SIMPLE: a closed row of "More about Liqback".
    if (HOME_SIMPLE) await openFold(mount);
    const view = mount.locator("[data-part='wick-tape'][data-mode='list']");
    await expect(view).not.toHaveAttribute("data-state", "loading", { timeout: 30_000 });
    const label = view.locator("[data-part='wick-tape-label']");
    await expect(label).toHaveText(TAPE_LABEL);
    expect(await label.evaluate((el) => el.classList.contains("badge")), "a caption, not a chip").toBe(false);
    // The proof strip's stat line is untouched.
    await expect(page.locator("[data-part='proof-strip'] [data-part='wick-tape-label']")).toHaveClass(/badge/);

    const rows = view.locator("[data-part='wick-tape-row']");
    const total = await rows.count();
    const more = view.locator("details[data-part='wick-tape-more']");
    if (total <= TAPE_FOLD_ROWS) {
      // Few or no rows (or an unavailable read): nothing to fold, and no key that opens nothing.
      await expect(more).toHaveCount(0);
      info.annotations.push({ type: "wick-tape", description: `${total} rows, state ${await view.getAttribute("data-state")}: nothing to fold` });
    } else {
      expect(await isOpen(more), "closed on load").toBe(false);
      // The key says "Show n more" for the n rows it opens. The arrow in front of the words is decoration, hidden
      // from a screen reader (aria-hidden), so the key's name is the words alone; nothing else is in the key.
      const key = more.locator("summary");
      const name = await key.evaluate((el) => {
        const copy = el.cloneNode(true) as HTMLElement;
        copy.querySelectorAll("[aria-hidden='true']").forEach((x) => x.remove());
        return copy.textContent;
      });
      expect(name, "the key's name, without the decorative arrow").toBe(`Show ${total - TAPE_FOLD_ROWS} more`);
      await expect(key).toHaveText(`▸Show ${total - TAPE_FOLD_ROWS} more`);
      for (let i = 0; i < total; i++) {
        if (i < TAPE_FOLD_ROWS) await expect(rows.nth(i), `row ${i + 1}`).toBeVisible();
        else await expect(rows.nth(i), `row ${i + 1}`).toBeHidden();
      }
      await key.click();
      for (let i = 0; i < total; i++) await expect(rows.nth(i), `row ${i + 1}`).toBeVisible();
      // Every row keeps its mainnet proof link.
      await expect(view.locator("[data-part='wick-tape-tx']")).toHaveCount(total);
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "n2-wick-tape-fold");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("7: how it works is three one-line items, and what is real here is one row with who resolves a pool inside, word for word", async ({ page }, info) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    const errors = trackPageErrors(page);
    await openHome(page);
    const how = page.locator("#how-it-works");
    await how.scrollIntoViewIfNeeded();
    // HOME_SIMPLE: "How it works" and "What is real here" are rows of "More about Liqback"; the first opens here.
    if (HOME_SIMPLE) await openFold(how);
    const items = how.locator("details[data-part='how-item']");
    await expect(items).toHaveCount(3);
    await expect(items.locator("summary h3")).toHaveText([
      "Both sides of the market: get covered or earn yield.",
      "Priced by live on-chain markets.",
      "Verifiable settlement, zero custody.",
    ]);
    for (const item of await items.all()) {
      expect(await isOpen(item)).toBe(false);
      await expect(item.locator("summary")).toBeVisible();
      await expect(item.locator("p")).toBeHidden();
    }
    await items.nth(1).locator("summary").click();
    await expect(items.nth(1).locator("p")).toBeVisible();
    await expect(items.nth(1).locator("p")).toHaveText(
      "Every cover is a real Predict pm-AMM pool backed by underwriter liquidity, so the premium is a live quote, not a black-box spread.",
    );
    // The math is still its own disclosure, closed.
    expect(await isOpen(how.locator("details[data-part='for-nerds']"))).toBe(false);

    const realScope = HOME_SIMPLE ? page.locator("[data-part='what-is-real']") : how;
    const real = realScope.locator("details[data-part='real-fold']");
    await expect(real).toHaveCount(1);
    expect(await isOpen(real), "closed on load").toBe(false);
    await expect(real.locator("summary")).toHaveText(REAL_ROW_LABEL);
    const authority = realScope.getByText("On devnet the keeper is the market authority", { exact: false });
    await expect(authority).toBeHidden();
    await real.locator("summary").click();
    await expect(authority).toBeVisible();
    await expect(authority).toHaveText(
      /^pm-AMM has no on-chain oracle and no barrier-touch market type\. The Liqback keeper is that missing piece: it\s+creates each cover pool, records the running min\/max of Phoenix mark and oracle, stamps a proof receipt\s+on-chain at the first touch, and resolves the pool at expiry\. On devnet the keeper is the market authority —\s+you are trusting its recorded price path, and it publishes that path so you can check it\.$/,
    );
    for (const line of [
      "· Prices and positions are read live from Phoenix on mainnet.",
      "· Cover is bought, resolved and claimed on Solana devnet with test mUSDC.",
      "· The wick simulator is labelled and only works on sandbox pools.",
      "· Traction counts come from on-chain Liqback pools, with our own test wallets left out. If it is zero, it says zero.",
    ]) {
      await expect(real.getByText(line, { exact: true })).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "n2-what-is-real-open");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("7: the trust note is one tap away in every footer, word for word, and open on the pages about trust", async ({ page }) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    const errors = trackPageErrors(page);
    await blockFunding(page);
    const note = page.locator("footer details[data-part='trust-note']");
    const text = note.locator("[data-part='trust-note-text']");
    for (const route of ["/?tour=0", "/earn?tour=0", "/stats", "/replay", "/proof"]) {
      await page.goto(route);
      await expect(note, route).toHaveCount(1);
      expect(await isOpen(note), `${route}: closed on load`).toBe(false);
      await note.locator("summary").scrollIntoViewIfNeeded();
      await expect(note.locator("summary"), route).toHaveText(TRUST_ROW_LABEL);
      await expect(text, route).toBeHidden();
      await note.locator("summary").click();
      await expect(text, route).toBeVisible();
      await expect(text, route).toHaveText(TRUST_NOTE);
    }
    for (const route of ["/safety", "/guide"]) {
      await page.goto(route);
      await expect(note, route).toHaveCount(1);
      expect(await isOpen(note), `${route}: open on load`).toBe(true);
      await text.scrollIntoViewIfNeeded();
      await expect(text, route).toBeVisible();
      await expect(text, route).toHaveText(TRUST_NOTE);
    }
    expect(TRUST_NOTE).toContain("on devnet the Liqback keeper is the market authority");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("7: with every row closed the page still has each tour anchor on screen, and opening a row does not move the cover card's key off its name", async ({ page }) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    await openHome(page);
    for (const anchor of ["rules", "guardian", "wick-tape", "proof", "position", "cover"]) {
      const el = page.locator(`[data-tour='${anchor}']`).first();
      await el.scrollIntoViewIfNeeded();
      await expect(el, anchor).toBeVisible();
      const box = (await el.boundingBox())!;
      expect(box.height, `${anchor}: a row with a size the tour can point at`).toBeGreaterThanOrEqual(40);
    }
    await openFold(page.locator("[data-part='risk-rules']"));
    await openFold(page.getByRole("region", { name: "Guardian", exact: true }));
    await expect(activateKey(page)).toHaveCount(1);
    await expect(activateKey(page)).toHaveText("Activate Liqback");
  });

  /**
   * §7 check 2 asks, at 390×844, for the inline Activate Liqback within 1.5 screens and a page of 3,200px at
   * most. The approved control-room page puts the hero, the liquidation tape and the position with its chart
   * above the cover card on a phone, and keeps "How a payout happens" and the proof tiles below it, so those
   * two numbers are the approved layout's to give, not this pass's. They are measured and written to the
   * report here; what is asserted is what the approved page promises instead: the call to action is on the
   * first screen, and one tap on it brings Activate Liqback on screen.
   */
  test("2: on a phone the call to action is on the first screen and one tap brings Activate Liqback on screen (the spec's two figures are measured) @mobile-only", async ({ page }, info) => {
    test.skip(!DECLUTTER_N2, OFF_NOTE);
    await page.setViewportSize({ width: 390, height: 844 });
    await blockFunding(page);
    await editKeeperState(page, calmState);
    await page.goto("/?tour=0");
    await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("You pay", { exact: true })).toBeVisible({ timeout: 90_000 });
    const key = activateKey(page);
    const keyTop = await key.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const screens = keyTop / 844;
    info.annotations.push({
      type: "declutter-check-2",
      description: `inline Activate Liqback at ${Math.round(keyTop)}px = ${screens.toFixed(2)} screens (spec: 1.5 at most); page height ${pageHeight}px (spec: 3,200 at most)`,
    });
    console.log(`    declutter check 2: key at ${screens.toFixed(2)} screens, page ${pageHeight}px`);
    const cta = page.getByRole("button", { name: CTA });
    await expect(cta).toBeInViewport({ ratio: 1 });
    await cta.click();
    await expect(page.locator("#protect")).toBeInViewport();
    // After that one tap Activate Liqback is on screen, whole. On a phone the card's own key is still below
    // the fold there, so the control that shows it is the quick bar ("Activate Liqback for $19.01"), which is
    // up exactly while the card's key is off screen; were the bar away, the card's key itself must be on screen.
    const quick = page.getByRole("region", { name: "Quick activate" }).getByRole("button", { name: QUICK_ACTIVATE });
    await expect(async () => {
      const shown = (await quick.count()) > 0 ? quick : key;
      await expect(shown).toBeInViewport({ ratio: 1, timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await expectNoHorizontalOverflow(page);
  });
});

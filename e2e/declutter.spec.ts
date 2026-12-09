import { expect, test, type Page } from "@playwright/test";
import { TOUR_STEPS } from "../src/components/tour/steps";
import { DECLUTTER_V2 } from "../src/lib/config";
import { SURGE_CHIP } from "../src/lib/risk/modes";
import {
  activateKey,
  adjust,
  CTA,
  expectNoHorizontalOverflow,
  HONEST_LINE,
  infoTip,
  openAdjust,
  ORANGE,
  pills,
  SETTLEMENT_LINE,
  shot,
  themeToggle,
  trackPageErrors,
  YOU_GET,
} from "./helpers";
import { blockFunding, calmState, CRISIS_TRIGGERS, editKeeperState } from "./fixtures";

/**
 * DECLUTTER_SPEC §7 (Session 3, Dec 6): the acceptance checks 1, 3, 4, 5, 6 and 8, for the desktop and the
 * phone project, on the control-room home page. Check 1's "no scroll" is a 1440×900 fact (on a phone the
 * cover card is under the position card, by design); the other checks run on both.
 *
 * Nothing here buys cover. The shared test wallet is funded already, so the faucet and the fee grant are
 * refused; check 8 uses a wallet of its own that is never funded.
 */

const DEFAULT_SUMMARY = "5 min · pays at liquidation · covers 100% of margin · no auto-renew";
const MONEY = /^\$\d[\d,]*\.\d{2}$/;
const GROUPS = ["Cover window", "Cover trigger", "Cover size", "Auto-renew"];
const ASSETS = ["SOL", "BTC", "ETH"] as const;

const pay = (page: Page) => page.getByText("You pay", { exact: true }).locator("xpath=following-sibling::div[1]");
const get = (page: Page) => page.getByText(YOU_GET, { exact: true }).locator("xpath=following-sibling::div[1]");
/** A pill group by its name, in the page whether or not it is on screen (a closed Adjust keeps its pills in the page). */
const group = (page: Page, name: string) => page.locator(`#cover-quote [role='group'][aria-label='${name}']`);

/** Get Covered with the demo position and a live quote on the cover card; the tour hint is not part of these checks. */
async function openHome(page: Page) {
  await blockFunding(page);
  // Every asset open, whatever the market does while the gate runs: a pause has its own test below.
  await editKeeperState(page, calmState);
  await page.goto("/?tour=0");
  await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
  await expect(pay(page)).toHaveText(MONEY, { timeout: 90_000 });
}

test.describe("DECLUTTER_SPEC §7: acceptance on the control-room page", () => {
  test("1: at 1440×900 the price, the payout and Activate Liqback are on the first screen, with no scroll @desktop-only", async ({ page }, info) => {
    test.skip(!DECLUTTER_V2, "DECLUTTER_V2 is off: the old layout's card is taller than a 900px screen, as its own test says");
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    expect(await page.evaluate(() => window.scrollY), "the page has not been scrolled").toBe(0);
    await expect(pay(page)).toBeInViewport({ ratio: 1 });
    await expect(get(page)).toHaveText(MONEY);
    await expect(get(page)).toBeInViewport({ ratio: 1 });
    const key = activateKey(page);
    await expect(key).toHaveCount(1);
    await expect(key).toBeInViewport({ ratio: 1 });
    // One price, one payout, one key: the trigger sentence, the line that says the choices, and nothing else to pick.
    const card = page.locator("#cover-quote");
    await expect(card.locator("[data-part='trigger-sentence']")).toHaveText(/^Pays if SOL touches \$\d+\.\d{2} by \d{2}:\d{2}\.$/);
    await expect(card.locator("[data-part='adjust-summary']")).toHaveText(DEFAULT_SUMMARY);
    await expect(card.locator("[data-part='adjust-summary']")).toBeInViewport({ ratio: 1 });
    await expect(card.locator("[data-part='under-key']")).toHaveText(HONEST_LINE);
    await expect(card.getByText("Activate Liqback", { exact: true }), "the label over the title is gone: only the key says it").toHaveCount(1);
    await expect(card.locator(".pill:visible"), "no choice is on the card's face").toHaveCount(0);
    await expect(card).not.toContainText(/pool price|avg fill|x payout|of margin \(|parametric|A stop-loss closes/);
    // No hole above the key. Beside the hero the card is as tall as the hero; what it does not need is under
    // the card's name, so the key follows the Adjust row, and the card still ends where the hero's row ends.
    const adjustBox = (await card.locator("[data-part='adjust-block']").boundingBox())!;
    const keyBox = (await key.boundingBox())!;
    const gap = keyBox.y - (adjustBox.y + adjustBox.height);
    expect(gap, "the key follows the Adjust row").toBeGreaterThanOrEqual(0);
    expect(gap, "the key follows the Adjust row").toBeLessThanOrEqual(16);
    const cardBox = (await card.boundingBox())!;
    const heroBox = (await page.locator("[data-part='hero']").boundingBox())!;
    expect(cardBox.y + cardBox.height, "the card is at least as tall as the hero beside it").toBeGreaterThanOrEqual(heroBox.y + heroBox.height - 1);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "declutter-first-screen", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("1: Adjust is closed on load with every choice still in the page; opened, the choices work and the line above says them", async ({ page }, info) => {
    test.skip(!DECLUTTER_V2, "DECLUTTER_V2 is off: the old layout has no Adjust");
    const errors = trackPageErrors(page);
    await openHome(page);
    const details = adjust(page);
    await expect(details).toHaveCount(1);
    await expect(details).toHaveJSProperty("open", false);
    // The four groups keep their names and are in the page, not on screen.
    for (const name of GROUPS) {
      await expect(group(page, name), name).toHaveCount(1);
      await expect(group(page, name), name).toBeHidden();
    }
    await expect(group(page, "Cover window").locator("button[aria-pressed='true']")).toHaveText("5m Fast");
    await expect(group(page, "Cover trigger").locator("button[aria-pressed='true']")).toHaveText("Liquidation");
    await expect(group(page, "Cover size").locator("button[aria-pressed='true']")).toHaveText("100%");
    await expect(group(page, "Auto-renew").locator("button[aria-pressed='true']")).toHaveText("Off");
    const summary = page.locator("#cover-quote [data-part='adjust-summary']");
    const label = details.locator("summary [data-part='adjust-label']");
    await expect(summary).toHaveText(DEFAULT_SUMMARY);
    await expect(label).toHaveText("Adjust");
    expect(Number(await summary.evaluate((el) => getComputedStyle(el).fontWeight)), "the default choice is not bold").toBeLessThan(600);

    // The keyboard opens it: the summary is a control of its own.
    await details.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(details).toHaveJSProperty("open", true);
    for (const name of GROUPS) await expect(pills(page, name), name).toBeVisible();
    // Each choice has its own info tap, named for what it explains.
    for (const topic of ["the window", "when it pays", "cover size", "auto-renew"]) {
      await expect(details.getByRole("button", { name: `More about ${topic}`, exact: true }), topic).toHaveCount(1);
    }

    // A choice off its default: the price follows, the line says it in bold, and the key says "changed".
    const before = await pay(page).textContent();
    await pills(page, "Cover size").getByRole("button", { name: "50%" }).click();
    await expect(summary).toHaveText("5 min · pays at liquidation · covers 50% of margin · no auto-renew");
    await expect(label).toHaveText("Adjust (changed)");
    expect(Number(await summary.evaluate((el) => getComputedStyle(el).fontWeight)), "a changed choice is bold").toBeGreaterThanOrEqual(600);
    await expect(pay(page)).toHaveText(MONEY, { timeout: 60_000 });
    await expect.poll(async () => pay(page).textContent(), { timeout: 60_000, message: "half the cover costs less" }).not.toBe(before);
    await pills(page, "Cover window").getByRole("button", { name: "1h", exact: true }).click();
    await expect(summary).toHaveText("1 hour · pays at liquidation · covers 50% of margin · no auto-renew");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "declutter-adjust-open");

    // Back to the defaults: the line is the default line again, and Adjust says nothing changed.
    await pills(page, "Cover window").getByRole("button", { name: "5m Fast" }).click();
    await pills(page, "Cover size").getByRole("button", { name: "100%" }).click();
    await expect(summary).toHaveText(DEFAULT_SUMMARY);
    await expect(label).toHaveText("Adjust");
    // Closed again by its own key; a new load starts closed.
    await details.locator("summary").click();
    await expect(details).toHaveJSProperty("open", false);
    await openAdjust(page);
    await expect(details).toHaveJSProperty("open", true);
    await page.reload();
    await expect(pay(page)).toHaveText(MONEY, { timeout: 90_000 });
    await expect(adjust(page)).toHaveJSProperty("open", false);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("1: what left the card's face is one tap away: the price's share, the math line, the parametric and settlement lines, the stop-loss note", async ({ page }, info) => {
    test.skip(!DECLUTTER_V2, "DECLUTTER_V2 is off: the old layout has these lines on its face");
    const errors = trackPageErrors(page);
    await openHome(page);
    const card = page.locator("#cover-quote");
    // Closed, a tip adds no words to the page.
    await expect(page.locator("[data-part='info-tip-panel']")).toHaveCount(0);

    const price = infoTip(page, "tip-price");
    await expect(price.key).toHaveAccessibleName("More about the price");
    await price.key.click();
    await expect(price.panel).toBeVisible();
    await expect(price.panel.locator("[data-part='info-tip-title']")).toHaveText("What you pay");
    await expect(price.panel).toContainText("The price comes from a live market on Predict's pm-AMM, so it moves with price and time. You see the exact amount before you tap.");
    await expect(price.panel.locator("[data-part='price-share']")).toHaveText(/^\d+\.\d% of margin · \d+\.\dx payout$/);
    await expect(price.panel).toBeInViewport({ ratio: 1 });
    await shot(page, info, "declutter-info-tip", { viewport: true });

    // Opening another closes the first: one tip at a time.
    const math = infoTip(page, "tip-math");
    await expect(math.key).toContainText("See the math");
    await expect(math.key).toHaveAccessibleName("More about the math");
    // From the keyboard, so the tap outside is not what closed the first one.
    await math.key.focus();
    await page.keyboard.press("Enter");
    await expect(math.panel).toBeVisible();
    await expect(price.panel).toHaveCount(0);
    await expect(page.locator("[data-part='info-tip-panel']")).toHaveCount(1);
    await expect(math.panel.locator("[data-part='info-tip-title']")).toHaveText("The math, short");
    await expect(math.panel.locator("[data-part='math-line']")).toHaveText(/^pool price \d+\.\d% · avg fill \d+\.\d% · eff\. leverage \d+\.\dx/);
    await expect(math.panel.getByRole("link", { name: "How the price is set →" })).toHaveAttribute("href", "/guide#get-covered");
    // The same key closes it.
    await math.key.click();
    await expect(math.panel).toHaveCount(0);

    const trigger = infoTip(page, "tip-trigger");
    await trigger.key.click();
    await expect(trigger.panel.locator("[data-part='parametric-line']")).toHaveText("Liqback pays when price touches the line. It does not check your account or your liquidation.");
    await expect(trigger.panel).toContainText(SETTLEMENT_LINE);
    // The demo's line is not its liquidation price (the strike rule keeps it 0.5% to 1.5% on the safe side): the tap says why.
    await expect(trigger.panel.locator("[data-part='info-tip-title']")).toHaveText(/^Why \$\d+\.\d{2} and not \$\d+\.\d{2}\?$/);
    await expect(trigger.panel).toContainText("is where this practice position would be liquidated.");
    await expect(trigger.panel.locator("[data-part='trigger-far']")).toHaveText(/^\$\d+\.\d{2} is −\d+\.\d{2}% from the price right now\.$/);
    await page.keyboard.press("Escape");
    await expect(trigger.panel).toHaveCount(0);

    const stop = infoTip(page, "tip-stop-loss");
    await stop.key.scrollIntoViewIfNeeded();
    await stop.key.click();
    await expect(stop.panel.locator("[data-part='stop-loss-line']")).toHaveText(
      "A stop-loss closes your perp on the wick. Liqback pays the margin instead, priced by a pm-AMM whose liquidity decays to expiry so underwriters are not wiped at the bell.",
    );
    // A tap outside closes it. No tip opens the tour, and the tour's key closes a tip.
    await card.locator("h2").click();
    await expect(stop.panel).toHaveCount(0);
    await stop.key.click();
    await expect(stop.panel).toBeVisible();
    await page.locator("header [data-part='tour-button']:visible").click();
    await expect(page.locator("[data-part='tour-card']")).toBeVisible();
    await expect(page.locator("[data-part='info-tip-panel']")).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("3: with the demo selected the page says SIMULATED at most 3 times, and the position says it once", async ({ page }) => {
    const errors = trackPageErrors(page);
    await openHome(page);
    // What a reader sees: the rendered text, with a badge's capitals as drawn. A closed info tap or a closed
    // Adjust adds nothing to it.
    const text = await page.locator("body").innerText();
    const said = text.match(/SIMULATED|Simulated/g) ?? [];
    expect(said.length, `"Simulated" on Get Covered: ${said.length} times`).toBeLessThanOrEqual(3);
    await expect(page.locator("#instrument [data-part='simulated-label']")).toHaveText("Simulated");
    expect(((await page.locator("#instrument").innerText()).match(/SIMULATED|Simulated/g) ?? []).length, "the position card says it once").toBe(1);
    expect(((await page.locator("#cover-quote").innerText()).match(/SIMULATED|Simulated/g) ?? []).length, "the cover card does not repeat it").toBe(DECLUTTER_V2 ? 0 : 1);
    // The feeds say it on the section, once, in other words.
    await expect(page.locator("[data-part='feed-section-chip']")).toHaveCount(1);
    await expect(page.locator("[data-part='feed-section-chip']")).toHaveText("Sandbox · test wallets");
    await expect(page.locator("[data-part='proof-strip'] [data-part='demo-tag']")).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("4: nothing is named Arm now, and at most one Activate Liqback key is on screen at a time", async ({ page }) => {
    const errors = trackPageErrors(page);
    await openHome(page);
    await expect(page.getByRole("button", { name: /Arm now|Arm cover now/ })).toHaveCount(0);
    await expect(page.locator("[aria-label*='Arm now' i], [aria-label*='Arm cover' i], [title*='Arm now' i]")).toHaveCount(0);
    await expect(page.getByText(/\bArm now\b/)).toHaveCount(0);
    // The key on the card has exactly this name; the phone's quick bar adds the price to its own.
    await expect(activateKey(page)).toHaveCount(1);
    await expect(page.locator("#activate-key")).toHaveText("Activate Liqback");

    /** Keys named "Activate Liqback…" that are on screen right now. */
    const onScreen = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("button"))
          .filter((b) => /^Activate Liqback/.test((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()))
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
          })
          .map((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim()),
      );
    const settle = () => page.waitForTimeout(1300); // the quick bar re-checks once a second
    // Down the page: the top, the position card, the key itself, the foot of the page.
    const stops: [string, () => Promise<unknown>][] = [
      ["the top of the page", () => page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }))],
      ["the position card", () => page.locator("#instrument").evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }))],
      ["the key on the card", () => page.locator("#activate-key").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }))],
      ["the foot of the page", () => page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }))],
    ];
    for (const [where, go] of stops) {
      await go();
      await settle();
      const keys = await onScreen();
      expect(keys.length, `${where}: ${JSON.stringify(keys)}`).toBeLessThanOrEqual(1);
      if (where === "the key on the card") expect(keys, where).toEqual(["Activate Liqback"]);
    }
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("5: every accent is rgb(255, 77, 0), both themes hover #E04300, and the retired #FF6A26 is nowhere", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await openHome(page);
    const cta = page.getByRole("button", { name: CTA });
    const tokens = () =>
      page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        return { theme: document.documentElement.dataset.theme, orange: cs.getPropertyValue("--orange").trim().toLowerCase(), hover: cs.getPropertyValue("--orange-hover").trim().toLowerCase() };
      });
    /** Every colour any element on the page is drawn with (text, fill, edges, underline), as computed. */
    const drawn = () =>
      page.evaluate(() => {
        const seen = new Set<string>();
        for (const el of Array.from(document.querySelectorAll("body *"))) {
          const cs = getComputedStyle(el);
          for (const v of [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderBottomColor, cs.textDecorationColor, cs.outlineColor, cs.fill, cs.stroke]) seen.add(v);
        }
        return Array.from(seen);
      });
    /** The stylesheets the page loaded, as text. */
    const sheets = () =>
      page.evaluate(() =>
        Array.from(document.styleSheets)
          .map((s) => {
            try {
              return Array.from(s.cssRules, (r) => r.cssText).join("\n");
            } catch {
              return "";
            }
          })
          .join("\n")
          .toLowerCase(),
      );

    for (const pass of ["the default (dark) theme", "the other theme"]) {
      const t = await tokens();
      expect(t.orange, `${pass} (${t.theme}): --orange`).toBe("#ff4d00");
      expect(t.hover, `${pass} (${t.theme}): --orange-hover`).toBe("#e04300");
      // The accent's roles: what to do (the two keys), where you are (the nav's underline).
      await expect(cta).toHaveCSS("background-color", ORANGE);
      await expect(page.locator("#activate-key")).toHaveCSS("background-color", ORANGE);
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Get Covered" })).toHaveCSS("text-decoration-color", ORANGE);
      await expect(page.getByRole("heading", { level: 1 }).locator("span")).toHaveCSS("color", ORANGE);
      // What is not the accent's job: the release label is an outline.
      const badge = page.locator("[data-part='release-badge']");
      await expect(badge).not.toHaveCSS("background-color", ORANGE);
      const colours = await drawn();
      expect(colours, `${pass}: the retired hover colour is drawn nowhere`).not.toContain("rgb(255, 106, 38)");
      // Any orange drawn is the one accent: nothing a few shades off it at rest.
      const oranges = colours.filter((c) => /^rgb\((2[0-9]{2}), (6[0-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9]), ([0-9]|[1-3][0-9])\)$/.test(c));
      expect(oranges.filter((c) => c !== ORANGE), `${pass}: orange that is not #FF4D00`).toEqual([]);
      if (pass.startsWith("the default")) {
        await themeToggle(page).click();
        await expect.poll(async () => (await tokens()).theme, { message: "the theme changed" }).not.toBe(t.theme);
        await page.waitForTimeout(400); // colour transitions end before the next reading
      }
    }
    const css = await sheets();
    expect(css.length, "the stylesheets were read").toBeGreaterThan(1000);
    expect(css).not.toContain("ff6a26");
    expect(css).not.toContain("255, 106, 38");

    // A pointer on the call to action: the one hover colour (a phone has no hover).
    if (info.project.name !== "mobile") {
      await cta.hover();
      await expect(cta).toHaveCSS("background-color", "rgb(224, 67, 0)");
    }
    // Back to the default theme for whatever runs next in this browser state.
    await themeToggle(page).click();
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("6: every anchor the tour points at is on the page", async ({ page }) => {
    const errors = trackPageErrors(page);
    await openHome(page);
    const anchors = ["wallet", "beta", "position", "cover", "rules", "proof", "guardian", "wick-tape", "nav"];
    // The list is the tour's own.
    expect([...new Set(TOUR_STEPS.flatMap((s) => s.anchors))].sort()).toEqual([...anchors].sort());
    for (const a of anchors) expect(await page.locator(`[data-tour='${a}']`).count(), `data-tour="${a}"`).toBeGreaterThanOrEqual(1);
    // The cover step still lands on the price and the key, whatever Adjust holds.
    const cover = page.locator("[data-tour='cover']");
    await expect(cover.locator("[data-part='quote-rows']")).toBeVisible();
    await expect(cover.locator("#activate-key")).toBeVisible();
    // The ids and names tests and links rely on (DECLUTTER_SPEC §0.3).
    for (const id of ["protect", "instrument", "wick-stage", "cover-quote", "activate-key", "how", "how-it-works"]) await expect(page.locator(`#${id}`), `#${id}`).toHaveCount(1);
    for (const name of [CTA, "How it works", "Demo position", "Try a real trader", "Paste Phoenix wallet"]) {
      expect(await page.getByRole("button", { name, exact: true }).count(), name).toBeGreaterThanOrEqual(1);
    }
    await expect(themeToggle(page)).toHaveCount(1);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("8: Predict's faucet answers 429: the key reads Get test funds to activate, the page says why it waits, and never 'one claim per wallet per hour'", async ({ browser, baseURL }, info) => {
    test.setTimeout(3 * 60_000);
    // A wallet of its own, never funded: a fresh browser state mints one. Nothing reaches the keeper for it.
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
    const context = await browser.newContext({ baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    const errors = trackPageErrors(page);
    let claims = 0;
    await page.route(/pm-amm-devnet\.vercel\.app\/api\/faucet/, (route) => {
      if (route.request().method() !== "POST") {
        return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
      }
      claims += 1;
      return route.fulfill({ status: 429, headers: { "retry-after": "2400", "access-control-allow-origin": "*", "access-control-expose-headers": "retry-after" }, json: { error: "Rate limit exceeded" } });
    });
    await page.route("**/api/cover/faucet", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Not part of this spec." } }));
    await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Not part of this spec." } }));
    await editKeeperState(page, calmState);

    await page.goto("/?tour=0");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    expect(claims, "the page load asked Predict's faucet").toBe(0);
    await page.getByRole("button", { name: CTA }).click();
    const notice = page.locator("[data-part='wallet-funding']");
    await expect(notice).toBeVisible({ timeout: 90_000 });
    await expect(notice).toContainText("Predict's test-money faucet is busy.");
    expect(claims).toBeGreaterThanOrEqual(1);
    // Finding 6: while the wallet holds less than the cover costs, the one key gets the test funds, and says so.
    await expect(page.locator("#activate-key")).toHaveText("Get test funds to activate");
    // §7.8 / §4.6: and it stays enabled; its tap uses Liqback's own test funds (e2e/faucet-fallback.spec.ts).
    // Only once a quote is on the card (`!q` holds the key): the quote gets 90 s, as everywhere in this file.
    await expect(page.locator("#activate-key")).toBeEnabled({ timeout: 90_000 });
    // One orange key at a time: the notice says why, and has no key of its own.
    await expect(notice.getByRole("button", { name: "Get test funds from Liqback" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Arm now|Funding wallet|Funding…/ })).toHaveCount(0);
    // Waiting is said calmly: no red dot on the wallet, and the old wrong sentence is nowhere.
    await expect(page.locator("header button[aria-haspopup='dialog'] span.rounded-full").first()).not.toHaveClass(/bg-red/);
    await expect(page.locator("body")).not.toContainText(/one claim per wallet per hour/i);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "declutter-faucet-429");
    expect(errors, "uncaught page errors").toEqual([]);
    await context.close();
  });
});

test.describe("DECLUTTER_SPEC B1 / RR2: a pause on another asset is a chip, not a banner", () => {
  test("BTC alone is paused: no banner over the SOL demo, the cover card's BTC chip says Paused, and the other pages keep the banner", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    const now = Math.floor(Date.now() / 1000);
    await editKeeperState(page, (body) => {
      const calm = calmState(body);
      const risk = (calm.risk ?? {}) as Record<string, Record<string, unknown> | undefined>;
      const crisis = { since: now - 10 * 60, trigger: CRISIS_TRIGGERS.BTC, poolsPulled: 3, pullLatencySecs: 28, earliestResumeTs: now + 20 * 60 };
      return {
        ...calm,
        risk: { ...risk, BTC: { ...(risk.BTC ?? {}), regime: "CRISIS", regimeReason: "BTC moved too fast.", feedAgeSecs: 1, crisis } },
        crisis: { SOL: null, BTC: crisis, ETH: null },
      };
    });
    await page.goto("/?tour=0");
    await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    // Said once, small, in the cover card: each asset's cover right now.
    const chips = page.locator("#cover-quote [data-part='cover-asset-chips']");
    await expect(chips.locator("[data-regime='BTC']")).toHaveAttribute("data-tier", "paused", { timeout: 45_000 });
    await expect(chips.locator("[data-regime='BTC']")).toHaveText(/^BTC ■ Paused$/);
    await expect(chips.locator("[data-regime='BTC']")).toHaveAttribute("title", /^BTC: Paused · price move · resumes ~\d{1,2}:\d{2} .+ if calm$/);
    await expect(chips.locator("[data-regime='SOL']")).toHaveText(/^SOL ● Open$/);
    await expect(chips.locator("[data-regime='ETH']")).toHaveText(/^ETH ● Open$/);
    // An outline, not the accent's fill.
    await expect(chips.locator("[data-regime='BTC']")).not.toHaveCSS("background-color", ORANGE);
    // The position on screen is SOL, which is open: no page-wide banner, and its cover is for sale.
    await expect(page.locator("[data-part='crisis-banner']")).toHaveCount(0);
    await expect(pay(page)).toHaveText(MONEY, { timeout: 90_000 });
    await expect(page.locator("#activate-key")).toHaveText("Activate Liqback");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "declutter-btc-paused-chip");
    // A page with no position on it still says a breaker is on, in the banner's own words.
    await page.goto("/earn?tour=0");
    const banner = page.locator("[data-part='crisis-banner']");
    await expect(banner).toBeVisible({ timeout: 45_000 });
    await expect(banner).toContainText("BTC");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  /**
   * The chips are `.badge`s, which are one line. A chip that keeps its whole text (surge terms) is wider than
   * a phone's cover card, so in the card a chip may wrap; the short calm chips must not be moved by that.
   */
  test("the cover card's chips stay inside the card on a phone: calm, the three sit on one row at 390; on surge terms each keeps its whole text and wraps inside the card, at 390 and at 320 @mobile-only", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    let surge = false;
    await editKeeperState(page, (body) => {
      const calm = calmState(body);
      if (!surge) return calm;
      // Every asset on surge terms, as the keeper publishes it with RISK_MODES_V2 on (see risk-modes.spec.ts).
      const now = Math.floor(Date.now() / 1000);
      const risk = (calm.risk ?? {}) as Record<string, Record<string, unknown> | undefined>;
      const out: Record<string, unknown> = {};
      for (const s of ASSETS) {
        const reason = `A ${s} price feed moved 1.7% within 5 minutes.`;
        const mode = { mode: "SURGE", trigger: "move5", since: now - 60, calmAt: now + 10 * 60, crashGuard: false, dayRangePct: 3.1, reason, movePct: 1.7, windowMins: 5 };
        out[s] = { ...(risk[s] ?? {}), regime: "ELEVATED", regimeReason: reason, feedAgeSecs: 1, mode };
      }
      return { ...calm, regime: "ELEVATED", risk: { ...risk, ...out } };
    });
    const heading = page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" });
    const row = page.locator("#cover-quote [data-part='cover-asset-chips']");
    const chips = row.locator("[data-regime]");
    /** At this width: the row is inside the card, every chip is inside the row with its words inside it, and the page does not scroll sideways. */
    const inside = async (what: string, width: number) => {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForFunction((w) => window.innerWidth === w, width);
      await row.scrollIntoViewIfNeeded();
      const m = await row.evaluate((el) => {
        const box = (x: Element) => {
          const r = x.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, height: r.height };
        };
        return {
          card: box(document.getElementById("cover-quote")!),
          row: box(el),
          chips: Array.from(el.querySelectorAll<HTMLElement>("[data-regime]")).map((c) => ({ ...box(c), spill: c.scrollWidth - c.clientWidth })),
        };
      });
      expect(m.chips, what).toHaveLength(3);
      expect(m.row.left, `${what}: the row starts inside the card`).toBeGreaterThanOrEqual(m.card.left - 0.5);
      expect(m.row.right, `${what}: the row ends inside the card`).toBeLessThanOrEqual(m.card.right + 0.5);
      expect(m.card.right, `${what}: the card ends on the screen`).toBeLessThanOrEqual(width + 0.5);
      for (const [i, c] of m.chips.entries()) {
        expect(c.left, `${what}: ${ASSETS[i]} chip starts inside its row`).toBeGreaterThanOrEqual(m.row.left - 0.5);
        expect(c.right, `${what}: ${ASSETS[i]} chip ends inside its row`).toBeLessThanOrEqual(m.row.right + 0.5);
        expect(c.spill, `${what}: ${ASSETS[i]} chip's words are inside the chip`).toBeLessThanOrEqual(1);
      }
      await expectNoHorizontalOverflow(page);
      return m.chips;
    };

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?tour=0");
    await expect(heading).toBeVisible({ timeout: 60_000 });
    await expect(chips).toHaveText([/^SOL ● Open$/, /^BTC ● Open$/, /^ETH ● Open$/], { timeout: 45_000 });
    const calm = await inside("calm, 390 wide", 390);
    expect(new Set(calm.map((c) => Math.round(c.top))).size, "calm, 390 wide: SOL, BTC and ETH on one row").toBe(1);
    expect(new Set(calm.map((c) => Math.round(c.height))).size, "calm, 390 wide: three chips of one line").toBe(1);
    await shot(page, info, "declutter-chips-calm-390", { viewport: true });

    surge = true;
    await page.reload();
    await expect(heading).toBeVisible({ timeout: 60_000 });
    // The whole text, not its first words: cut, a surge chip would not say what the terms are.
    await expect(chips).toHaveText(ASSETS.map((s) => `${s} ◐ ${SURGE_CHIP}`), { timeout: 45_000 });
    for (const width of [390, 320]) {
      await inside(`surge terms, ${width} wide`, width);
      await shot(page, info, `declutter-chips-surge-${width}`, { viewport: true });
    }
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

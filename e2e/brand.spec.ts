import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PRIVATE_ROBOTS, SEARCH_INDEXING } from "../src/config/launch";
import { HOME_SIMPLE } from "../src/lib/config";
import {
  CTA,
  HEADLINE,
  ORANGE,
  RELEASE_LABEL,
  expectNoHorizontalOverflow,
  openFold,
  pngPixels,
  pngSize,
  positionStat,
  themeToggle,
  trackPageErrors,
} from "./helpers";
import { SCREENSHOT_DIR } from "./paths";

/** DEV_POLISH_ROUND P0-7: the "Liqback for Phoenix" brand, the first screen, and the private posture until launch. */
const BRAND = "Liqback for Phoenix";
/** The page title since the rename (src/lib/brand.ts PAGE_TITLE): the name and what it is. */
const TITLE = "Liqback — liquidation cover for Phoenix perps";
const X_HANDLE = "@LiqbackTrade";
const GET_COVERED_SUBTITLE = "Pay a small premium. If you get liquidated, Liqback pays you.";
const DIFFERENTIATORS = [
  "Payout locks the second it's touched.",
  "Cover at your exact liquidation price.",
  "Both sides of the market: get covered or earn yield.",
];

const meta = (page: Page, selector: string) => page.locator(selector).getAttribute("content");

test.describe("P0-7: Liqback for Phoenix, the first screen, private until launch", () => {
  test("the title, link previews, Twitter card and manifest say Liqback for Phoenix; the H1 stays the tagline", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(TITLE);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    expect(await meta(page, "meta[name='description']")).toMatch(/^Liqback for Phoenix: one-tap liquidation cover/);
    expect(await meta(page, "meta[name='application-name']")).toBe(BRAND);
    expect(await meta(page, "meta[property='og:title']")).toBe(TITLE);
    expect(await meta(page, "meta[property='og:site_name']")).toBe(BRAND);
    expect(await meta(page, "meta[property='og:description']")).toMatch(/^Liqback for Phoenix: /);
    expect(await meta(page, "meta[name='twitter:card']")).toBe("summary_large_image");
    expect(await meta(page, "meta[name='twitter:title']")).toBe(TITLE);
    expect(await meta(page, "meta[name='twitter:description']")).toMatch(/^Liqback for Phoenix: /);
    expect(await meta(page, "meta[name='twitter:site']")).toBe(X_HANDLE);
    // One address per page: the canonical link and og:url are the page's own path. Their host is the site's one
    // address in production (src/app/layout.tsx) and this server's own here, so only the path is checked.
    expect(new URL((await page.locator("link[rel='canonical']").getAttribute("href"))!).pathname).toBe("/");
    expect(new URL((await meta(page, "meta[property='og:url']"))!).pathname).toBe("/");
    // Nothing a visitor or a crawler reads on the first page still carries the old name.
    // (Whole words: the storage keys and ids that keep the old name on purpose are lower case, e.g. `airbag-theme`.)
    const seen = await page.evaluate(() => ({ head: document.head.innerHTML, text: document.body.innerText }));
    expect(seen.head).not.toMatch(/\bAirbag\b|\bAIRBAG\b/);
    expect(seen.text).not.toMatch(/\bAirbag\b|\bAIRBAG\b/);

    // The preview picture still renders on brand: a 1200×630 PNG on bone paper, the orange logo, ink type.
    expect(await meta(page, "meta[property='og:image:alt']")).toBe(`${TITLE} (${RELEASE_LABEL})`);
    const ogUrl = new URL((await meta(page, "meta[property='og:image']"))!);
    expect(ogUrl.pathname).toBe("/opengraph-image");
    const og = await page.request.get(ogUrl.pathname + ogUrl.search);
    expect(og.status()).toBe(200);
    expect(og.headers()["content-type"]).toBe("image/png");
    const bytes = await og.body();
    expect(pngSize(bytes)).toEqual({ width: 1200, height: 630 });
    const px = await pngPixels(page, bytes);
    expect(px.corner, "bone paper at the corner").toEqual([244, 241, 234]);
    expect(px.brightness, "a light card, not a dark one").toBeGreaterThan(0.75);
    expect(px.orangeShare, "the rescue-orange logo is drawn").toBeGreaterThan(0.002);
    expect(px.darkShare, "ink type is drawn").toBeGreaterThan(0.02);

    // The name a phone shows when the site is added to the home screen.
    const href = await page.locator("link[rel='manifest']").getAttribute("href");
    expect(href).toBe("/manifest.webmanifest");
    const manifest = await page.request.get(href!);
    expect(manifest.status()).toBe(200);
    expect((await manifest.json()).name).toBe(BRAND);

    // The footer names it too, and frames "no custom program" as a strength.
    const brandLine = page.getByRole("contentinfo").locator("[data-part='brand']");
    await brandLine.scrollIntoViewIfNeeded();
    await expect(brandLine).toHaveText("Liqback for Phoenix · Built on Predict's pm-AMM — no new on-chain program.");
    await expect(page.getByText(/no custom program/i)).toHaveCount(0);
  });

  test("first screen: the headline, the plain sentence and the call to action; Arm → Wick → Paid is the story panel; each differentiator once", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const wide = info.project.name !== "mobile";
    await page.goto("/");

    // Who it is for, the headline (its last words in orange), the plain sentence, then the keys: in that order down the page.
    const hero = page.locator("[data-part='hero']");
    await expect(hero.getByText("LIQBACK FOR PHOENIX", { exact: true })).toBeVisible();
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveText(HEADLINE);
    await expect(h1.locator("span")).toHaveText("pays you.");
    await expect(h1.locator("span")).toHaveCSS("color", ORANGE);
    await expect(page.locator("[data-part='page-subtitle']")).toHaveText(GET_COVERED_SUBTITLE);
    const cta = page.getByRole("button", { name: CTA });
    const y = async (l: Locator) => (await l.first().boundingBox())!.y;
    expect(await y(hero.getByText("LIQBACK FOR PHOENIX", { exact: true }))).toBeLessThan(await y(h1));
    expect(await y(h1)).toBeLessThan(await y(page.locator("[data-part='page-subtitle']")));
    expect(await y(page.locator("[data-part='page-subtitle']"))).toBeLessThan(await y(cta));
    await expect(cta, "the call to action is on the first screen").toBeInViewport({ ratio: 1 });
    // Three facts at a glance, under the keys; HOME_SIMPLE (Nathan, Dec 9) leaves them out.
    const facts = hero.getByRole("list", { name: "At a glance" }).getByRole("listitem");
    if (HOME_SIMPLE) await expect(facts).toHaveCount(0);
    else {
      await expect(facts).toHaveText(["No wallet to connect", "Settles on-chain", "Pays in minutes"]);
      expect(await y(cta)).toBeLessThan(await y(facts));
    }
    // The hero no longer carries the strip: the story panel says it, once.
    await expect(page.locator("[data-part='arm-wick-paid']")).toHaveCount(0);
    // On a wide screen the real cover card is beside the hero, on the first screen.
    if (wide) {
      const card = page.locator("#cover-quote");
      await expect(card).toBeInViewport();
      const [h, c] = [(await hero.boundingBox())!, (await card.boundingBox())!];
      expect(c.x, "the cover card is to the right of the hero").toBeGreaterThanOrEqual(h.x + h.width);
      expect(c.y < h.y + h.height && h.y < c.y + c.height, "the hero and the cover card share a row").toBe(true);
    }

    // Arm → Wick → Paid: three steps, in order, in the "How a payout happens" panel after the hero.
    const story = page.locator("[data-part='payout-story']");
    await expect(story).toHaveAttribute("aria-label", "How a payout happens");
    expect(await y(cta)).toBeLessThan(await y(story));
    await story.scrollIntoViewIfNeeded();
    const steps = story.getByRole("group", { name: "Step" }).getByRole("button");
    await expect(steps).toHaveText(["01 ARM", "02 WICK", "03 PAID"]);
    expect(await steps.evaluateAll((els) => els.map((el) => el.getAttribute("data-step")))).toEqual(["arm", "wick", "paid"]);
    const tops = await steps.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size, "the three step buttons sit on one row").toBe(1);
    const card = (step: string) => story.locator(`[data-part='story-card'][data-step='${step}']`);
    // The fast payout keeps its honest qualifier: locked at the touch, cash at expiry.
    await steps.nth(1).click();
    await expect(card("wick")).toBeVisible();
    await expect(card("wick")).toContainText("Price touches your line.");
    await steps.nth(2).click();
    await expect(card("paid")).toBeVisible();
    await expect(card("paid")).toContainText("Payout locks the second it's touched.");
    await expect(card("paid")).toContainText(/Cash at expiry, from 5\s+minutes\./);
    expect(await story.evaluate((el) => el.textContent ?? ""), "the story, hidden steps included").not.toMatch(/not tomorrow|cash out now/i);

    // Each differentiator line is on the page exactly once, hidden copies included. Two of them are the story's
    // captions, shown on their own step; the third is under "How it works".
    const counts = await page.evaluate(
      (lines) => lines.map((line) => (document.body.textContent ?? "").split(line).length - 1),
      DIFFERENTIATORS,
    );
    expect(counts, DIFFERENTIATORS.join(" | ")).toEqual([1, 1, 1]);
    const stepOf: (number | null)[] = [2, 0, null];
    // HOME_SIMPLE: "How it works" is a closed row of the "More about Liqback" card; open it to read its lines.
    if (HOME_SIMPLE) await openFold(page.locator("#how-it-works"));
    for (const [i, line] of DIFFERENTIATORS.entries()) {
      const el = page.getByText(line, { exact: true });
      await expect(el, line).toHaveCount(1);
      if (stepOf[i] != null) await steps.nth(stepOf[i]!).click();
      await el.scrollIntoViewIfNeeded();
      await expect(el, line).toBeVisible();
    }

    // One revenue line, marked planned.
    const revenue = page.locator("[data-part='revenue-line']");
    await expect(revenue).toHaveCount(1);
    await revenue.scrollIntoViewIfNeeded();
    await expect(revenue).toBeVisible();
    await expect(revenue.locator(".badge")).toHaveText("Planned");
    await expect(revenue).toContainText("Revenue: a protocol fee on each cover, not charged during the beta. LPs earn the premium.");

    await expectNoHorizontalOverflow(page);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the L·√(T−t) math waits in a For nerds disclosure, collapsed by default and drawn once", async ({ page }) => {
    await page.goto("/");
    const nerds = page.locator("[data-part='for-nerds']");
    await expect(nerds).toHaveCount(1);
    expect(await nerds.evaluate((el) => (el as HTMLDetailsElement).open), "collapsed by default").toBe(false);
    const summary = nerds.locator("summary");
    await expect(summary).toHaveText("For nerds: pm-AMM vs a stop-loss, an order book and a CPMM");
    // HOME_SIMPLE: inside the closed "How it works" row.
    if (HOME_SIMPLE) await openFold(page.locator("#how-it-works"));
    const math = page.getByText(/L·√\(T−t\)/);
    await expect(math, "one copy of the math, not a phone and a desktop one").toHaveCount(1);
    await summary.scrollIntoViewIfNeeded();
    await expect(summary).toBeVisible();
    await expect(math).toBeHidden();
    await expect(page.getByText(/LVR/)).toBeHidden();

    await summary.click();
    await expect(math).toBeVisible();
    for (const alt of ["Stop-loss", "Options / order book", "CPMM (Uniswap-style)", "pm-AMM"]) {
      await expect(nerds.locator("dt", { hasText: alt })).toHaveCount(1);
    }
    await expectNoHorizontalOverflow(page);
    await summary.click();
    await expect(math).toBeHidden();
  });

  test("private until launch: noindex on every page and response, robots.txt closed", async ({ page }) => {
    for (const route of ["/", "/earn"]) {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      const robots = page.locator("meta[name='robots']");
      if (SEARCH_INDEXING) {
        await expect(robots).toHaveAttribute("content", "index, follow");
        expect(res?.headers()["x-robots-tag"], route).toBeUndefined();
      } else {
        await expect(robots).toHaveAttribute("content", PRIVATE_ROBOTS);
        await expect(page.locator("meta[name='googlebot']")).toHaveAttribute("content", PRIVATE_ROBOTS);
        expect(res?.headers()["x-robots-tag"], route).toBe(PRIVATE_ROBOTS);
      }
    }
    // Not only pages: the link-preview image and the icon answer with the same header.
    for (const route of ["/opengraph-image", "/icon"]) {
      const res = await page.request.get(route);
      expect(res.headers()["x-robots-tag"], route).toBe(SEARCH_INDEXING ? undefined : PRIVATE_ROBOTS);
    }
    const txt = await page.request.get("/robots.txt");
    expect(txt.status()).toBe(200);
    const body = (await txt.text()).replace(/\r\n/g, "\n");
    if (SEARCH_INDEXING) expect(body).toMatch(/^User-Agent: \*\nAllow: \/\n/);
    else expect(body).toMatch(/^User-Agent: \*\nDisallow: \/\n/);
  });

  test("screenshots of the first screen, dark (the default) and light", async ({ page }, info) => {
    const device = info.project.name === "mobile" ? "phone" : "desktop";
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.goto("/");
    await expect(page.locator("[data-part='hero']")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // The live price drawn, so the instrument is not a row of dashes on a wide screen.
    await expect(positionStat(page, "Mark")).toHaveText(/\d/, { timeout: 60_000 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `brand-${device}-dark.png`), animations: "disabled" });

    await themeToggle(page).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await expectNoHorizontalOverflow(page);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `brand-${device}-light.png`), animations: "disabled" });
  });

  test("the footer links the X account: black-and-white logo and @LiqbackTrade, a new tab, a 44px tap target on a phone", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const device = info.project.name === "mobile" ? "phone" : "desktop";
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.goto("/guide");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const footer = page.getByRole("contentinfo");
    const x = footer.locator("[data-part='x-link']");
    await x.scrollIntoViewIfNeeded();
    await expect(x).toBeVisible();
    await expect(x).toHaveAttribute("href", "https://x.com/LiqbackTrade");
    await expect(x).toHaveAttribute("target", "_blank");
    await expect(x).toHaveAttribute("rel", "noopener noreferrer");
    await expect(x).toHaveAttribute("aria-label", `Liqback on X: ${X_HANDLE}`);
    await expect(footer.getByRole("link", { name: `Liqback on X: ${X_HANDLE}` })).toHaveCount(1);
    await expect(x).toHaveText(X_HANDLE);
    const logo = x.locator("[data-part='x-logo']");
    const box = (await logo.boundingBox())!;
    expect(Math.round(box.width)).toBe(16);
    expect(Math.round(box.height)).toBe(16);
    // A full tap target on a phone.
    if (device === "phone") expect((await x.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalOverflow(page);

    // The logo is ink in both themes, never the accent, and the strip is captured for a look in each.
    const strip = footer.locator("> div").last();
    for (const theme of ["dark", "light"] as const) {
      if (theme === "light") {
        await themeToggle(page).click();
        await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
        await x.scrollIntoViewIfNeeded();
      }
      const logoColor = await logo.evaluate((el) => getComputedStyle(el).color);
      const inkColor = await footer.locator("[data-part='brand'] b").evaluate((el) => getComputedStyle(el).color);
      expect(logoColor, theme).not.toBe(ORANGE);
      expect(logoColor, theme).toBe(inkColor);
      await page.waitForTimeout(200);
      await strip.screenshot({ path: path.join(SCREENSHOT_DIR, `brand-footer-x-${device}-${theme}.png`), animations: "disabled" });
    }
    expect(errors).toEqual([]);
  });
});

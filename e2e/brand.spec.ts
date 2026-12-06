import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PRIVATE_ROBOTS, SEARCH_INDEXING } from "../src/config/launch";
import {
  CTA,
  HEADLINE,
  RELEASE_LABEL,
  expectNoHorizontalOverflow,
  pngPixels,
  pngSize,
  positionStat,
  trackPageErrors,
} from "./helpers";
import { SCREENSHOT_DIR } from "./paths";

/** DEV_POLISH_ROUND P0-7: the "Airbag for Phoenix" brand, the first screen, and the private posture until launch. */
const BRAND = "Airbag for Phoenix";
const TITLE = `${BRAND} (${RELEASE_LABEL}) — liquidation cover priced by pm-AMM`;
const GET_COVERED_SUBTITLE = "Pay a small premium. If you get liquidated, Airbag pays you.";
const DIFFERENTIATORS = [
  "Payout locks the second it's touched.",
  "Cover at your exact liquidation price.",
  "Both sides of the market: get covered or earn yield.",
];

const meta = (page: Page, selector: string) => page.locator(selector).getAttribute("content");

test.describe("P0-7: Airbag for Phoenix, the first screen, private until launch", () => {
  test("the title, link previews, Twitter card and manifest say Airbag for Phoenix; the H1 stays the tagline", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(TITLE);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    expect(await meta(page, "meta[name='description']")).toMatch(/^Airbag for Phoenix: one-click liquidation cover/);
    expect(await meta(page, "meta[name='application-name']")).toBe(BRAND);
    expect(await meta(page, "meta[property='og:title']")).toBe(TITLE);
    expect(await meta(page, "meta[property='og:site_name']")).toBe(BRAND);
    expect(await meta(page, "meta[property='og:description']")).toMatch(/^Airbag for Phoenix: /);
    expect(await meta(page, "meta[name='twitter:card']")).toBe("summary_large_image");
    expect(await meta(page, "meta[name='twitter:title']")).toBe(TITLE);
    expect(await meta(page, "meta[name='twitter:description']")).toMatch(/^Airbag for Phoenix: /);

    // The preview picture still renders on brand: a 1200×630 PNG on bone paper, the orange logo, ink type.
    expect(await meta(page, "meta[property='og:image:alt']")).toBe(TITLE);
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
    await expect(brandLine).toHaveText("Airbag for Phoenix · Built on Predict's pm-AMM — no new on-chain trust.");
    await expect(page.getByText(/no custom program/i)).toHaveCount(0);
  });

  test("first screen: the plain sentence, then Arm → Wick → Paid, then the call to action; each differentiator once", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const wide = info.project.name !== "mobile";
    await page.goto("/");

    await expect(page.locator("[data-part='page-subtitle']")).toHaveText(GET_COVERED_SUBTITLE);
    const strip = page.locator("[data-part='arm-wick-paid']");
    await expect(strip).toHaveAttribute("aria-label", "Arm → Wick → Paid");
    await expect(strip, "the whole strip is on the first screen").toBeInViewport({ ratio: 1 });
    const steps = strip.locator("li");
    await expect(steps).toHaveCount(3);
    expect(await steps.evaluateAll((els) => els.map((el) => el.getAttribute("data-step")))).toEqual(["arm", "wick", "paid"]);
    await expect(steps).toContainText(["Arm", "Wick", "Paid"]);
    const tops = await steps.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    if (wide) expect(new Set(tops).size, "one row on a wide screen").toBe(1);
    else expect(tops[0] < tops[1] && tops[1] < tops[2], `stacked on a phone: ${tops.join(", ")}`).toBe(true);
    // The fast payout keeps its honest qualifier: locked at the touch, cash at expiry.
    await expect(strip.locator("[data-step='wick']")).toContainText("Price touches your line.");
    await expect(strip.locator("[data-step='paid']")).toContainText("Payout locks the second it's touched.");
    await expect(strip.locator("[data-step='paid']")).toContainText(/Cash at expiry, from 5\s+minutes\./);
    await expect(strip).not.toContainText(/not tomorrow|cash out now/i);
    // Sentence, strip, button: in that order down the page, and the button within reach.
    const y = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
    expect(await y("[data-part='page-subtitle']")).toBeLessThan(await y("[data-part='arm-wick-paid']"));
    const cta = page.getByRole("button", { name: CTA });
    expect(await y("[data-part='arm-wick-paid']")).toBeLessThan((await cta.boundingBox())!.y);
    await expect(cta, "the call to action is on the first screen").toBeInViewport({ ratio: 1 });

    // Each differentiator line is on the page exactly once, hidden copies included.
    const counts = await page.evaluate(
      (lines) => lines.map((line) => (document.body.textContent ?? "").split(line).length - 1),
      DIFFERENTIATORS,
    );
    expect(counts, DIFFERENTIATORS.join(" | ")).toEqual([1, 1, 1]);
    for (const line of DIFFERENTIATORS) {
      const el = page.getByText(line, { exact: true });
      await expect(el, line).toHaveCount(1);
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

  test("screenshots of the first screen, light and dark", async ({ page }, info) => {
    const device = info.project.name === "mobile" ? "phone" : "desktop";
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.goto("/");
    await expect(page.locator("[data-part='arm-wick-paid']")).toBeVisible();
    // The live price drawn, so the instrument below the hero is not a row of dashes on a wide screen.
    await expect(positionStat(page, "Mark")).toHaveText(/\d/, { timeout: 60_000 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `brand-${device}-light.png`), animations: "disabled" });

    await page.locator("header").getByRole("button", { name: "Dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expectNoHorizontalOverflow(page);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `brand-${device}-dark.png`), animations: "disabled" });
  });
});

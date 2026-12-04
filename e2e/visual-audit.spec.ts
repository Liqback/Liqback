import { expect, test } from "@playwright/test";
import {
  BONE,
  CTA,
  HEADLINE,
  HONEST_LINE,
  ORANGE,
  contrastReport,
  expectChrome,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectOptionD,
  shot,
  trackPageErrors,
} from "./helpers";

test.describe("Option D visual audit", () => {
  test("hero: locked copy, Logo #4, palette, type, no overflow", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const failed: string[] = [];
    page.on("response", (r) => {
      if (r.status() >= 500) failed.push(`${r.status()} ${r.url()}`);
    });
    await page.goto("/");

    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveText(HEADLINE);
    // The web faces come first in each stack (their Arial stand-ins carry the same words, so the
    // name alone proves little), and all three have actually arrived from the site's own files.
    await expect(h1).toHaveCSS("font-family", /^"?spaceGrotesk"?, ?"?Space Grotesk Fallback/);
    await expect(page.locator("body")).toHaveCSS("font-family", /^"?inter"?, ?"?Inter Fallback/);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const loaded = new Set(Array.from(document.fonts).filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, "")));
          return ["spaceGrotesk", "inter", "jetbrainsMono"].filter((name) => !loaded.has(name));
        }),
      )
      .toEqual([]);
    const fontRequests = await page.evaluate(() =>
      performance.getEntriesByType("resource").map((r) => r.name).filter((u) => /\.woff2?(\?|$)/.test(u)),
    );
    expect(fontRequests.length, "the page fetched its fonts").toBeGreaterThanOrEqual(3);
    expect(fontRequests.filter((u) => new URL(u).origin !== new URL(page.url()).origin), "fonts from another site").toEqual([]);
    await expect(page.locator("body")).toHaveCSS("background-color", BONE);

    // Logo #4: rescue-orange tile, white A, circular cushion core.
    const logo = page.locator("main").getByRole("img", { name: "Airbag" }).first();
    await expect(logo).toBeVisible();
    await expect(logo.locator("rect")).toHaveAttribute("fill", "#FF4D00");
    await expect(logo.locator("polygon")).toHaveCount(3);
    await expect(logo.locator("circle")).toHaveCount(2);

    const cta = page.getByRole("button", { name: CTA });
    await expect(cta).toBeVisible();
    await expect(cta).toHaveCSS("background-color", ORANGE);
    await expect(cta).toBeInViewport(); // reachable without hunting, on a phone too
    await expect(page.getByText(HONEST_LINE)).toBeVisible();
    // Sponsor strip: under the hero and again in the footer.
    for (const strip of [page.getByRole("main"), page.getByRole("contentinfo")]) {
      await expect(strip.getByText("Powered by:")).toBeVisible();
      for (const sponsor of ["Phoenix", "Predict Spark", "Pyth", "Helius", "OrbitFlare"]) {
        await expect(strip.locator("b", { hasText: new RegExp(`^${sponsor}$`) }).first()).toBeVisible();
      }
    }
    await expectChrome(page);

    // Wait for the live price so the instrument is fully drawn before auditing it.
    await expect(page.locator("#instrument").getByText("Mark", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });

    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await expectMonoNumerals(page);

    const contrast = await contrastReport(page);
    info.annotations.push({
      type: "contrast",
      description: `${contrast.body.checked} text runs ≥ 4.5:1 checked, ${contrast.body.worst.length} below · accents: ${contrast.accent.checked} checked, lowest ${contrast.accent.worst[0]?.ratio ?? "ok"}`,
    });
    expect(contrast.body.worst, "ink text below 4.5:1 on its background").toEqual([]);
    // The three accents are locked by the design spec; they must still clear 2.9:1 (orange on bone paper).
    expect(contrast.accent.worst.filter((w) => w.ratio < 2.9), "accent text below 2.9:1").toEqual([]);

    await shot(page, info, "hero");
    expect(failed, "5xx responses on a cold load").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a dark-mode system setting changes nothing", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    await expectOptionD(page);
    await expect(page.locator("section.card").first()).toHaveCSS("background-color", "rgb(250, 248, 243)");
  });

  test("keyboard: the demo CTA is reachable by Tab, with an orange focus ring @desktop-only", async ({ page }) => {
    await page.goto("/");
    const cta = page.getByRole("button", { name: CTA });
    await expect(cta).toBeVisible();
    let stops = 0;
    for (; stops < 10; stops++) {
      await page.keyboard.press("Tab");
      if (await cta.evaluate((el) => el === document.activeElement)) break;
    }
    expect(stops, "Tab stops before the CTA").toBeLessThan(10);
    await expect(cta).toHaveCSS("outline-color", ORANGE);
    await expect(cta).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await expect(page.locator("#instrument")).toBeInViewport();
  });

  test("reduced motion: the page still renders and the instrument is complete", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: /Activate Airbag|Funding wallet…/ })).toBeVisible();
  });

  test("policy page for an unknown market fails soft", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const res = await page.goto("/cover/11111111111111111111111111111111");
    expect(res?.status() ?? 0).toBeLessThan(500);
    await expectChrome(page);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "policy-unknown");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

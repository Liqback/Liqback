import { expect, test } from "@playwright/test";
import {
  BONE,
  CLUSTER_LABEL,
  CTA,
  DARK_PAPER,
  HEADLINE,
  HONEST_LINE,
  INK,
  ORANGE,
  contrastReport,
  expectChrome,
  expectDarkTheme,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectOptionD,
  goToEarnYield,
  goToGetCovered,
  mainNav,
  shot,
  trackPageErrors,
} from "./helpers";
import { calmState, editKeeperState } from "./fixtures";

const GET_COVERED_SUBTITLE = "Pay a small premium. If you get liquidated, Airbag pays you.";
const EARN_YIELD_SUBTITLE = "Back the payouts and earn the premiums traders pay (estimated yield).";

test.describe("Option D visual audit", () => {
  // The calm page's look, whatever the market does meanwhile: the page is told every asset is NORMAL
  // (./fixtures). The circuit-breaker banner's own look is checked in crisis.spec.ts.
  test.beforeEach(async ({ page }) => {
    await editKeeperState(page, calmState);
  });

  test("hero: locked copy, logo C, palette, type, no overflow", async ({ page }, info) => {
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

    // Logo C ("Catch"): rescue-orange tile, a white bar falling onto a white dome cushion.
    const logo = page.locator("main").getByRole("img", { name: "Airbag" }).first();
    await expect(logo).toBeVisible();
    await expect(logo.locator("rect").first()).toHaveAttribute("fill", "#FF4D00");
    await expect(logo.locator("rect")).toHaveCount(2);
    await expect(logo.locator("rect").nth(1)).toHaveAttribute("fill", "#FFFFFF");
    await expect(logo.locator("path")).toHaveCount(1);
    await expect(logo.locator("path")).toHaveAttribute("d", "M20 108A44 44 0 0 1 108 108Z");
    await expect(logo.locator("polygon, circle")).toHaveCount(0);

    const cta = page.getByRole("button", { name: CTA });
    await expect(cta).toBeVisible();
    await expect(cta).toHaveCSS("background-color", ORANGE);
    await expect(cta).toBeInViewport(); // reachable without hunting, on a phone too
    await expect(page.getByText(HONEST_LINE)).toBeVisible();
    // Sponsor strip: once, under the hero (the home footer leaves it out), with Phoenix linked.
    await expect(page.getByText("Powered by:")).toHaveCount(1);
    await expect(page.locator("[data-part='sponsors']")).toHaveCount(1);
    const strip = page.getByRole("main").locator("[data-part='sponsors']");
    await expect(strip.getByText("Powered by:")).toBeVisible();
    await expect(page.getByRole("contentinfo").getByText("Powered by:")).toHaveCount(0);
    for (const sponsor of ["Phoenix", "Predict Spark", "Pyth", "Helius", "OrbitFlare"]) {
      await expect(strip.locator("b", { hasText: new RegExp(`^${sponsor}$`) })).toHaveCount(1);
      await expect(strip.locator("b", { hasText: new RegExp(`^${sponsor}$`) })).toBeVisible();
    }
    await expect(strip.getByRole("link", { name: "Phoenix", exact: true })).toHaveAttribute("href", "https://phoenix.trade");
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

  test("the icons a browser or a link preview asks for are there", async ({ page }) => {
    // The page links /icon; link-preview bots and some browsers ask for /favicon.ico without reading it.
    const icon = await page.request.get("/icon");
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toBe("image/png");
    const favicon = await page.request.get("/favicon.ico");
    expect(favicon.status(), "/favicon.ico").toBe(200);
    expect(favicon.headers()["content-type"]).toBe("image/png");
    expect((await favicon.body()).equals(await icon.body()), "/favicon.ico is the same picture as /icon").toBe(true);
    await page.goto("/");
    await expect(page.locator("link[rel='icon']")).toHaveAttribute("href", /^\/icon(\?|$)/);
  });

  test("a dark-mode system setting changes nothing", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    await expectOptionD(page);
    await expect(page.locator("section.card").first()).toHaveCSS("background-color", "rgb(250, 248, 243)");
    // The toggle offers dark, but nothing has picked it.
    await expect(page.locator("header").getByRole("button", { name: "Dark theme" })).toHaveAttribute("aria-pressed", "false");
  });

  test("dark theme: opt-in from the header, kept after a reload, readable, and back to paper", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    const html = page.locator("html");
    const toggle = page.locator("header").getByRole("button", { name: "Dark theme" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(html).not.toHaveAttribute("data-theme", "dark");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", DARK_PAPER);
    await expect(page.locator("meta[name='theme-color']")).toHaveAttribute("content", "#1C1B19");

    // Kept after a reload, and set before the page paints: dark already at DOMContentLoaded, so no light flash.
    await page.reload({ waitUntil: "domcontentloaded" });
    expect(
      await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]),
    ).toEqual(["dark", DARK_PAPER]);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // The whole instrument drawn, then audited: palette, logo, contrast of every text run.
    await expect(page.locator("#instrument").getByText("Mark", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });
    await expectDarkTheme(page);
    await expectNoHorizontalOverflow(page);
    const logo = page.locator("main").getByRole("img", { name: "Airbag" }).first();
    await expect(logo.locator("rect").first()).toHaveAttribute("fill", "#FF4D00");
    await expect(page.locator("section.card").first()).toHaveCSS("background-color", "rgb(37, 36, 32)");
    // Orange keys keep jet ink in the dark (bone on orange would fail contrast).
    await expect(page.getByRole("button", { name: CTA })).toHaveCSS("background-color", ORANGE);
    await expect(page.getByRole("button", { name: CTA })).toHaveCSS("color", INK);
    const contrast = await contrastReport(page);
    info.annotations.push({
      type: "contrast (dark)",
      description: `${contrast.body.checked} text runs checked, ${contrast.body.worst.length} below 4.5:1 · accents lowest ${contrast.accent.worst[0]?.ratio ?? "ok"}`,
    });
    expect(contrast.body.worst, "text below 4.5:1 in the dark theme").toEqual([]);
    expect(contrast.accent.worst.filter((w) => w.ratio < 2.9), "accent text below 2.9:1 in the dark theme").toEqual([]);
    await shot(page, info, "dark-hero");

    // The Earn Yield page follows the choice too.
    await goToEarnYield(page);
    await expectDarkTheme(page);
    expect((await contrastReport(page)).body.worst, "Earn Yield text below 4.5:1 in the dark theme").toEqual([]);
    await shot(page, info, "dark-earn", { viewport: true });

    // Back to paper, and that choice is kept too.
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(html).not.toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield insuring degens.");
    await expectOptionD(page);
    await expect(page.locator("meta[name='theme-color']")).toHaveAttribute("content", "#F4F1EA");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("what follows the scroll leaves the screen to the page", async ({ page }, info) => {
    const phone = info.project.name === "mobile";
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    const bar = page.locator("[data-part='top-bar']");
    const strip = page.locator("[data-part='status-strip']");
    const nav = mainNav(page);
    const label = page.getByText(CLUSTER_LABEL);
    const bottom = async (l: typeof bar) => {
      const box = await l.boundingBox();
      expect(box, "the element is drawn").not.toBeNull();
      return Math.round(box!.y + box!.height);
    };
    const screen = page.viewportSize()!.height;

    // At the top of the page everything is there: logo, wallet, nav, where the cover lives, traction.
    await expect(nav).toBeInViewport();
    await expect(label).toBeInViewport();
    await expect(page.locator("header").getByText("POLICIES")).toBeInViewport();
    // The header's own Solflare key is for wide screens; a phone connects from the wallet menu.
    // (It used to show on phones too, and pushed the wallet onto a row of its own.)
    const headerSolflare = page.locator("header").getByRole("button", { name: "Connect Solflare" });
    if (phone) await expect(headerSolflare).toBeHidden();
    else await expect(headerSolflare).toBeVisible();
    const top = await bottom(strip);
    expect(top / screen, `header at the top of the page: ${top}px of ${screen}px`).toBeLessThan(phone ? 0.22 : 0.13);

    await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
    await expect(nav).toBeInViewport();
    await expect(page.locator("header button[aria-haspopup='dialog']")).toBeInViewport();
    if (phone) {
      // On a phone only the logo, wallet and nav follow: two rows. It was 228px of 844 (27%).
      await expect(label).not.toBeInViewport();
      const pinned = await bottom(bar);
      expect(pinned / screen, `pinned bar on a phone: ${pinned}px of ${screen}px`).toBeLessThan(0.15);
      await shot(page, info, "scrolled-header", { viewport: true });
    } else {
      // On a wide screen the whole header follows, as before.
      await expect(label).toBeInViewport();
      expect((await bottom(strip)) / screen).toBeLessThan(0.13);
    }
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
  });

  test("D9: on a phone the home page's pinned bar carries Jump to: Cover · Replay · Safety · Earn", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    const jumps = page.getByRole("navigation", { name: "Jump to" });
    if (info.project.name !== "mobile") {
      // A wide screen shows the whole page at once: its header stays as it was.
      await expect(jumps).toBeHidden();
      return;
    }
    const links = jumps.getByRole("link");
    await expect(links).toHaveText(["Cover", "Replay", "Safety", "Earn"]);
    expect(await links.evaluateAll((els) => els.map((el) => el.getAttribute("href")))).toEqual(["#protect", "/replay", "/safety", "/earn"]);
    // Far down the page the row is still there, inside the pinned bar.
    await page.evaluate(() => window.scrollTo({ top: 3000, behavior: "instant" }));
    await expect(jumps).toBeInViewport();
    const bar = page.locator("[data-part='top-bar']");
    const barBox = (await bar.boundingBox())!;
    const rowBox = (await jumps.boundingBox())!;
    expect(rowBox.y + rowBox.height, "the row is part of the pinned bar").toBeLessThanOrEqual(barBox.y + barBox.height + 0.5);
    // Cover lands the cover card clear of the bar.
    await jumps.getByRole("link", { name: "Cover" }).click();
    await expect.poll(async () => Math.round((await page.locator("#protect").boundingBox())!.y), { timeout: 10_000 }).toBeGreaterThanOrEqual(
      Math.floor(barBox.y + barBox.height),
    );
    await expect(page.locator("#instrument")).toBeInViewport();
    await shot(page, info, "jump-chips", { viewport: true });
    // The other jumps are pages, and the row is the home page's alone.
    await jumps.getByRole("link", { name: "Safety" }).click();
    await expect(page).toHaveURL(/\/safety$/);
    await expect(page.getByRole("navigation", { name: "Jump to" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("header nav: Get Covered and Earn Yield are links, the current page underlined in orange, no tabs", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const wide = info.project.name !== "mobile";
    await page.goto("/");
    const nav = mainNav(page);
    const covered = nav.getByRole("link", { name: "Get Covered" });
    const earn = nav.getByRole("link", { name: "Earn Yield" });
    await expect(nav.getByRole("link")).toHaveCount(2);
    // Links, not pill tabs: the only toggle in the header is the theme switch, outside the nav.
    await expect(page.locator("header [aria-pressed]")).toHaveCount(1);
    await expect(page.locator("header [aria-pressed]")).toHaveAttribute("data-part", "theme-toggle");
    await expect(nav.locator("[aria-pressed]")).toHaveCount(0);
    await expect(nav.locator(".pill, .pill-group")).toHaveCount(0);
    await expect(covered).toHaveAttribute("aria-current", "page");
    await expect(covered).toHaveCSS("text-decoration-line", "underline");
    await expect(covered).toHaveCSS("text-decoration-color", ORANGE);
    await expect(earn).not.toHaveAttribute("aria-current", "page");
    await expect(earn).toHaveCSS("text-decoration-line", "none");
    // Both links on one row, on a phone too.
    const [a, b] = [await covered.boundingBox(), await earn.boundingBox()];
    expect(Math.abs((a?.y ?? 0) - (b?.y ?? 99)), "the two links sit on one row").toBeLessThan(2);

    const subtitle = page.locator("[data-part='page-subtitle']");
    await expect(subtitle).toHaveText(GET_COVERED_SUBTITLE);
    const oneLine = () =>
      subtitle.evaluate((el) => el.getBoundingClientRect().height < 1.5 * parseFloat(getComputedStyle(el).lineHeight));
    if (wide) expect(await oneLine(), "the subtitle is one line on a wide screen").toBe(true);
    // Below the trader's flow: the way to the other side.
    const other = page.locator("[data-part='other-side']");
    await expect(other).toContainText("Want the other side? Earn the premiums");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "nav-get-covered", { viewport: true });

    await other.getByRole("link", { name: "Earn Yield" }).click();
    await expect(page).toHaveURL(/\/earn$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield insuring degens.");
    await expect(subtitle).toHaveText(EARN_YIELD_SUBTITLE);
    if (wide) expect(await oneLine(), "the subtitle is one line on a wide screen").toBe(true);
    await expect(earn).toHaveAttribute("aria-current", "page");
    await expect(earn).toHaveCSS("text-decoration-color", ORANGE);
    await expect(covered).not.toHaveAttribute("aria-current", "page");
    await expect(nav).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await shot(page, info, "nav-earn-yield", { viewport: true });
    // Earn Yield is a page of its own: a reload stays on it.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield insuring degens.");
    await goToGetCovered(page);
    await expect(covered).toHaveAttribute("aria-current", "page");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("instrument: the two cards end level, no trigger pill alone on a row, chart tags clear and inside the card", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const wide = info.project.name !== "mobile";
    await page.goto("/");
    const instrument = page.locator("#instrument");
    await expect(instrument.locator("svg[role='img']")).toBeVisible({ timeout: 30_000 });
    await instrument.scrollIntoViewIfNeeded();

    // Side by side, the position card ends where the cover card ends: no empty band under it.
    const cover = page.locator("section.card", { has: page.getByRole("heading", { name: "Crash cover" }) });
    const [p, c] = [(await instrument.boundingBox())!, (await cover.boundingBox())!];
    if (wide) {
      expect(Math.abs(p.y + p.height - (c.y + c.height)), "the two cards end level").toBeLessThan(2);
      const chart = (await instrument.locator("svg[role='img']").boundingBox())!;
      expect(chart.height, "the chart takes the spare height").toBeGreaterThanOrEqual(300);
    }

    // Six trigger choices: every row holds at least two, and none spills out of the card.
    const trigger = page.getByRole("group", { name: "Cover trigger" });
    const rows = await trigger.locator("button").evaluateAll((els) => {
      const byTop = new Map<number, number>();
      for (const el of els) {
        const top = Math.round(el.getBoundingClientRect().top);
        byTop.set(top, (byTop.get(top) ?? 0) + 1);
      }
      return [...byTop.values()];
    });
    expect(rows.reduce((a, b) => a + b, 0)).toBe(6);
    expect(rows.every((n) => n >= 2), `pills per row: ${rows.join(" + ")}`).toBe(true);
    const spill = await trigger.locator("button").evaluateAll((els) => {
      const card = els[0].closest("section")!.getBoundingClientRect();
      return els.filter((el) => el.getBoundingClientRect().right > card.right - 16).length;
    });
    expect(spill, "trigger pills inside the card").toBe(0);

    // The K / LIQ tags: no axis price under them, and they end in line with the card's text.
    const clash = await instrument.evaluate((card) => {
      const tags = Array.from(card.querySelectorAll("[data-part='chart-tag'] rect")).map((r) => r.getBoundingClientRect());
      const prices = Array.from(card.querySelectorAll("[data-part='axis-price']")).map((t) => t.getBoundingClientRect());
      const header = card.querySelector("header")!.getBoundingClientRect();
      const textRight = header.right - parseFloat(getComputedStyle(card.querySelector("header")!).paddingRight);
      const overlaps = tags.flatMap((a) =>
        prices.filter((b) => a.left < b.right && b.left < a.right && a.top - 2 < b.bottom && b.top < a.bottom + 2),
      ).length;
      return { tags: tags.length, overlaps, overhang: Math.max(0, ...tags.map((t) => t.right - textRight)) };
    });
    expect(clash.tags, "K and LIQ tags drawn").toBeGreaterThanOrEqual(1);
    expect(clash.overlaps, "axis prices under a tag").toBe(0);
    expect(clash.overhang, "tags past the card's text edge (px)").toBeLessThanOrEqual(1);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "instrument-layout", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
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

import { expect, test } from "@playwright/test";
import {
  BONE,
  CLUSTER_LABEL,
  CTA,
  DARK_PAPER,
  GETTING_FUNDS,
  HEADLINE,
  HONEST_LINE,
  INK,
  ORANGE,
  contrastReport,
  coverBesideHero,
  expectChrome,
  expectDefaultTheme,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectOptionD,
  goToEarnYield,
  goToGetCovered,
  mainNav,
  openAdjust,
  shot,
  themeToggle,
  trackPageErrors,
  tractionBar,
} from "./helpers";
import { calmState, editKeeperState } from "./fixtures";
import { HOME_SIMPLE } from "../src/lib/config";

const GET_COVERED_SUBTITLE = "Pay a small premium. If you get liquidated, Liqback pays you.";
const EARN_YIELD_SUBTITLE = "Back the payouts and earn the premiums traders pay (estimated yield).";

test.describe("visual audit: the control room (dark by default) and Option D (the light theme)", () => {
  // The calm page's look, whatever the market does meanwhile: the page is told every asset is NORMAL
  // (./fixtures). The circuit-breaker banner's own look is checked in crisis.spec.ts.
  test.beforeEach(async ({ page }) => {
    await editKeeperState(page, calmState);
  });
  test("hero: locked copy, the logo's mark, palette, type, no overflow", async ({ page }, info) => {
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
    // Dark by default: the ground is dark-gray paper, with nothing picked.
    await expect(page.locator("body")).toHaveCSS("background-color", DARK_PAPER);
    expect(await page.evaluate(() => localStorage.getItem("airbag-theme")), "no theme was picked").toBeNull();

    // The hero: who it is for, then the headline with its last words in orange.
    const hero = page.locator("[data-part='hero']");
    await expect(hero.getByText("LIQBACK FOR PHOENIX", { exact: true })).toBeVisible();
    await expect(h1.locator("span")).toHaveText("pays you.");
    await expect(h1.locator("span")).toHaveCSS("color", ORANGE);
    await expect(h1).toHaveCSS("color", BONE);

    // The mark ("Return"), in the header: rescue-orange tile, a white Return arrow (down, then back to the left).
    const logo = page.locator("header").getByRole("img", { name: "Liqback" }).first();
    await expect(logo).toBeVisible();
    await expect(logo.locator("rect")).toHaveCount(1);
    await expect(logo.locator("rect")).toHaveAttribute("fill", "#FF4D00");
    await expect(logo.locator("path")).toHaveCount(1);
    await expect(logo.locator("path")).toHaveAttribute("fill", "#FFFFFF");
    await expect(logo.locator("path")).toHaveAttribute("d", "M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z");
    await expect(logo.locator("polygon, circle")).toHaveCount(0);

    const cta = page.getByRole("button", { name: CTA });
    await expect(cta).toBeVisible();
    await expect(cta).toHaveCSS("background-color", ORANGE);
    await expect(cta).toBeInViewport(); // reachable without hunting, on a phone too
    await expect(page.getByText(HONEST_LINE)).toBeVisible();
    // Sponsor strip: once, at the end of the page's own content (the home footer leaves it out), with Phoenix linked.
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
    await expectDefaultTheme(page);
    await expectMonoNumerals(page);

    const contrast = await contrastReport(page);
    info.annotations.push({
      type: "contrast (dark, the default)",
      description: `${contrast.body.checked} text runs ≥ 4.5:1 checked, ${contrast.body.worst.length} below · accents: ${contrast.accent.checked} checked, lowest ${contrast.accent.worst[0]?.ratio ?? "ok"}`,
    });
    expect(contrast.body.worst, "ink text below 4.5:1 on its background").toEqual([]);
    // The three accents are locked by the design spec; they must still clear 2.9:1 (orange on bone paper, in the light theme).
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

  test("the system's colour setting changes nothing: dark by default under a light setting and under a dark one", async ({ page }) => {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
      await expectDefaultTheme(page);
      await expect(page.locator("section.card").first(), colorScheme).toHaveCSS("background-color", "rgb(37, 36, 32)");
      // The switch shows dark as on: the site's default, not the system's, and nothing has picked it.
      await expect(themeToggle(page), colorScheme).toHaveAttribute("aria-pressed", "true");
      expect(await page.evaluate(() => localStorage.getItem("airbag-theme")), colorScheme).toBeNull();
    }
  });

  test("light theme: opt-in from the header, kept after a reload, readable, and back to dark", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    const html = page.locator("html");
    const toggle = themeToggle(page);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", DARK_PAPER);
    // A flat page: no grid lines, no gradient.
    await expect(page.locator("body")).toHaveCSS("background-image", "none");
    await expect(page.locator("meta[name='theme-color']")).toHaveAttribute("content", "#1C1B19");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(html).not.toHaveAttribute("data-theme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", BONE);
    await expect(page.locator("body")).toHaveCSS("background-image", "none");
    await expect(page.locator("meta[name='theme-color']")).toHaveAttribute("content", "#F4F1EA");

    // Kept after a reload, and set before the page paints: paper already at DOMContentLoaded, so no dark flash.
    await page.reload({ waitUntil: "domcontentloaded" });
    expect(
      await page.evaluate(() => [document.documentElement.dataset.theme ?? null, getComputedStyle(document.body).backgroundColor]),
    ).toEqual([null, BONE]);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("meta[name='theme-color']")).toHaveAttribute("content", "#F4F1EA");

    // The whole instrument drawn, then audited: palette, logo, contrast of every text run.
    await expect(page.locator("#instrument").getByText("Mark", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });
    await expectOptionD(page);
    await expectNoHorizontalOverflow(page);
    const logo = page.locator("header").getByRole("img", { name: "Liqback" }).first();
    await expect(logo.locator("rect").first()).toHaveAttribute("fill", "#FF4D00");
    await expect(page.locator("section.card").first()).toHaveCSS("background-color", "rgb(250, 248, 243)");
    // Orange keys keep jet ink in both themes (bone on orange would fail contrast).
    await expect(page.getByRole("button", { name: CTA })).toHaveCSS("background-color", ORANGE);
    await expect(page.getByRole("button", { name: CTA })).toHaveCSS("color", INK);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("color", INK);
    await expect(page.getByRole("heading", { level: 1 }).locator("span")).toHaveCSS("color", ORANGE);
    const contrast = await contrastReport(page);
    info.annotations.push({
      type: "contrast (light)",
      description: `${contrast.body.checked} text runs checked, ${contrast.body.worst.length} below 4.5:1 · accents lowest ${contrast.accent.worst[0]?.ratio ?? "ok"}`,
    });
    expect(contrast.body.worst, "text below 4.5:1 in the light theme").toEqual([]);
    expect(contrast.accent.worst.filter((w) => w.ratio < 2.9), "accent text below 2.9:1 in the light theme").toEqual([]);
    await shot(page, info, "light-hero");

    // The Earn Yield page follows the choice too.
    await goToEarnYield(page);
    await expectOptionD(page);
    expect((await contrastReport(page)).body.worst, "Earn Yield text below 4.5:1 in the light theme").toEqual([]);
    await shot(page, info, "light-earn", { viewport: true });

    // Back to dark, and that choice is kept too.
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
    await expectDefaultTheme(page);
    await expect(page.locator("meta[name='theme-color']")).toHaveAttribute("content", "#1C1B19");
    expect((await contrastReport(page)).body.worst, "Earn Yield text below 4.5:1 in the dark theme").toEqual([]);
    await shot(page, info, "dark-earn", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("what follows the scroll leaves the screen to the page", async ({ page }, info) => {
    const phone = info.project.name === "mobile";
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    const bar = page.locator("[data-part='top-bar']");
    const control = page.locator("[data-part='control-strip']");
    const nav = mainNav(page);
    const header = page.locator("header");
    const bottom = async (l: typeof bar) => {
      const box = await l.boundingBox();
      expect(box, "the element is drawn").not.toBeNull();
      return Math.round(box!.y + box!.height);
    };
    const screen = page.viewportSize()!.height;

    // At the top of the page the header is two rows: the status strip, then the bar (logo, nav, wallet).
    // DECLUTTER_SPEC H7, H8: no third row. Where the cover lives is in the footer; traction is with the proof.
    await expect(control).toBeInViewport();
    expect((await control.boundingBox())!.y, "the status strip is the first thing on the page").toBeLessThanOrEqual(1);
    expect(await bottom(control), "the status strip sits above the bar").toBeLessThanOrEqual((await bar.boundingBox())!.y + 1);
    await expect(control.locator("[data-part='keeper-status']")).toBeVisible();
    await expect(nav).toBeInViewport();
    await expect(page.locator("[data-part='status-strip']")).toHaveCount(0);
    await expect(header.getByText(CLUSTER_LABEL)).toHaveCount(0);
    await expect(page.locator("footer [data-part='cluster-line']")).toHaveText(CLUSTER_LABEL);
    await expect(header.getByText("COVERS", { exact: true })).toHaveCount(0);
    await expect(tractionBar(page).getByText("COVERS", { exact: true })).toBeVisible();
    // The header's own Connect wallet key is for wide screens; a phone connects from the wallet menu.
    // (It used to show on phones too, and pushed the wallet onto a row of its own.)
    const headerConnect = page.locator("header").getByRole("button", { name: "Connect wallet" });
    if (phone) await expect(headerConnect).toBeHidden();
    else {
      await expect(headerConnect).toBeVisible();
      // A drawn wallet icon, 16px, left of the label.
      const mark = headerConnect.locator("svg");
      const [markBox, keyBox] = [(await mark.boundingBox())!, (await headerConnect.boundingBox())!];
      expect([markBox.width, markBox.height], "the icon is 16px").toEqual([16, 16]);
      expect(markBox.x - keyBox.x, "the icon is at the key's left").toBeLessThan(20);
      await expect(headerConnect).toHaveText("Connect wallet");
    }
    // The bar's keys (Connect wallet on a wide screen, Tour, the theme switch, the site colour key of
    // feat/accent-profile-leaderboard on a wide screen, the wallet) are one shape: 36px tall, one radius, one
    // border, their middles on one line, the same gap between each. A phone has no room for the colour key: its
    // panel is in the wallet menu.
    if (phone) await expect(bar.locator("[data-part='accent-key']")).toBeHidden();
    else await expect(bar.locator("[data-part='accent-key']")).toBeVisible();
    const keys = await bar.locator(".bar-key").evaluateAll((els) =>
      els
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return { h: r.height, mid: r.top + r.height / 2, left: r.left, right: r.right, radius: cs.borderTopLeftRadius, border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}` };
        }),
    );
    expect(keys.length, "the bar's keys").toBe(phone ? 3 : 5);
    expect(keys.map((k) => k.h), "each key is 36px tall").toEqual(keys.map(() => 36));
    expect(Math.max(...keys.map((k) => k.mid)) - Math.min(...keys.map((k) => k.mid)), "the keys' middles are on one line").toBeLessThanOrEqual(1);
    expect([...new Set(keys.map((k) => k.radius))], "one radius").toEqual(["10px"]);
    expect(new Set(keys.map((k) => k.border)).size, `one border: ${keys.map((k) => k.border).join(" | ")}`).toBe(1);
    const gaps = keys.slice(1).map((k, i) => Math.round(k.left - keys[i].right));
    expect([...new Set(gaps)], `the same gap between the keys: ${gaps.join(", ")}`).toEqual([phone ? 10 : 8]);
    // On a phone the header ends with the two-tab row under the bar (it was two loose rows inside the bar, 22%).
    const tabs = page.locator("[data-part='nav-tabs']");
    if (phone) await expect(tabs).toBeVisible();
    else await expect(tabs).toBeHidden();
    const top = await bottom(phone ? tabs : bar);
    expect(top / screen, `header at the top of the page: ${top}px of ${screen}px`).toBeLessThan(phone ? 0.16 : 0.13);

    await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
    // The status strip scrolls away with the page: what follows is the bar.
    await expect(control).not.toBeInViewport();
    await expect(page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']")).toBeInViewport();
    if (!phone) await expect(nav).toBeInViewport();
    if (phone) {
      // On a phone one row follows: the logo, the tour key, the theme switch and the wallet. The tab row scrolls
      // away with the page. It was two rows, 96px of 844 (and 228px, 27%, before that).
      await expect(nav).not.toBeInViewport();
      await expect(page.locator("header [data-part='tour-button']:visible")).toBeInViewport();
      const pinned = await bottom(bar);
      expect(pinned / screen, `pinned bar on a phone: ${pinned}px of ${screen}px`).toBeLessThan(0.08);
      await shot(page, info, "scrolled-header", { viewport: true });
    } else {
      // On a wide screen the bar follows too, one row.
      expect((await bottom(bar)) / screen).toBeLessThan(0.13);
    }
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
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
    const lines = () => subtitle.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    const oneLine = async () => (await lines()) === 1;
    // The home hero shares its row with the cover card: its sentence is held to 38 characters a line, two lines at most.
    expect(await lines(), "the home subtitle is at most two lines").toBeLessThanOrEqual(wide ? 2 : 3);
    // Below the trader's flow: the way to the other side. HOME_SIMPLE (Nathan, Dec 9) leaves that card out: the
    // header's Earn Yield link is the way.
    const other = page.locator("[data-part='other-side']");
    if (HOME_SIMPLE) await expect(other).toHaveCount(0);
    else await expect(other).toContainText("Want the other side? Earn the premiums");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "nav-get-covered", { viewport: true });

    await (HOME_SIMPLE ? earn : other.getByRole("link", { name: "Earn Yield" })).click();
    await expect(page).toHaveURL(/\/earn$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
    await expect(subtitle).toHaveText(EARN_YIELD_SUBTITLE);
    if (wide) expect(await oneLine(), "the subtitle is one line on a wide screen").toBe(true);
    await expect(earn).toHaveAttribute("aria-current", "page");
    await expect(earn).toHaveCSS("text-decoration-color", ORANGE);
    await expect(covered).not.toHaveAttribute("aria-current", "page");
    await expect(nav).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await shot(page, info, "nav-earn-yield", { viewport: true });
    // Earn Yield is a page of its own: a reload stays on it.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
    await goToGetCovered(page);
    await expect(covered).toHaveAttribute("aria-current", "page");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("instrument: the cover card beside the hero, the position across the page, no trigger pill alone on a row, chart tags clear and inside the card", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const wide = info.project.name !== "mobile";
    await page.goto("/");
    const instrument = page.locator("#instrument");
    await expect(instrument.locator("svg[role='img']")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });

    // Measured from the top of the page, before anything scrolls.
    const cover = page.locator("section.card", { has: page.getByRole("heading", { name: "Crash cover" }) });
    const box = async (l: typeof cover) => (await l.boundingBox())!;
    const [h, t, p, c, m] = [
      await box(page.locator("[data-part='hero']")),
      await box(page.locator("[data-part='liq-tape']")),
      await box(instrument),
      await box(cover),
      await box(page.locator("#cover-quote")),
    ];
    const content = await page.locator("main").evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { left: r.left + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.paddingRight) };
    });
    expect(coverBesideHero(page), "a wide screen has the cover card beside the hero").toBe(wide);
    if (wide) {
      // One row: the hero on the left, the real cover card on the right. The real card (window, trigger,
      // share, auto-renew, the quote, the key) is taller than a 900px screen leaves under the header, so the
      // first screen holds the hero whole and the card down to its price; "Try it now" brings the key on
      // screen (ctaToInstrument checks that).
      expect(c.x, "the cover card is to the right of the hero").toBeGreaterThanOrEqual(h.x + h.width);
      expect(Math.abs(c.x + c.width - content.right), "the cover card ends at the page's right edge").toBeLessThan(2);
      expect(h.y, "the hero is inside the cover card's row").toBeGreaterThanOrEqual(c.y - 1);
      expect(h.y + h.height, "the hero is inside the cover card's row").toBeLessThanOrEqual(c.y + c.height + 1);
      expect(Math.abs(m.y + m.height - (c.y + c.height)), "the cover card fills its cell: no empty band under it").toBeLessThan(2);
      const screen = page.viewportSize()!.height;
      expect(h.y + h.height, "the hero, with its call to action, is on the first 1440×900 screen").toBeLessThanOrEqual(screen);
      const price = await box(page.locator("#cover-quote [data-part='quote-rows']"));
      expect(price.y + price.height, "the cover card's price is on the first 1440×900 screen").toBeLessThanOrEqual(screen);
      // Then the tape, then the position and its chart across the whole page.
      expect(t.y, "the tape follows the hero's row").toBeGreaterThanOrEqual(c.y + c.height);
      expect(p.y, "the position card follows the tape").toBeGreaterThanOrEqual(t.y + t.height);
      expect(Math.abs(p.x - content.left), "the position card starts at the page's left edge").toBeLessThan(2);
      expect(Math.abs(p.x + p.width - content.right), "the position card ends at the page's right edge").toBeLessThan(2);
      const chart = (await instrument.locator("svg[role='img']").boundingBox())!;
      expect(chart.height, "the chart keeps its height").toBeGreaterThanOrEqual(300);
    } else {
      // One column, in reading order: hero, tape, position, cover; each as wide as the page.
      expect(t.y, "the tape follows the hero").toBeGreaterThanOrEqual(h.y + h.height);
      expect(p.y, "the position card follows the tape").toBeGreaterThanOrEqual(t.y + t.height);
      expect(c.y, "the cover card follows the position card").toBeGreaterThanOrEqual(p.y + p.height);
      for (const [name, b] of [["position", p], ["cover", c]] as const) {
        expect(Math.abs(b.x - content.left), `the ${name} card starts at the page's left edge`).toBeLessThan(2);
        expect(Math.abs(b.x + b.width - content.right), `the ${name} card spans the row`).toBeLessThan(2);
      }
    }
    await instrument.scrollIntoViewIfNeeded();

    // Six trigger choices (behind Adjust): every row holds at least two, and none spills out of the card.
    await openAdjust(page);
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
    // On a wide screen the cover card is beside the hero: focus moves into it, and it stays on screen.
    await expect(page.locator("#cover-quote")).toBeInViewport();
    await expect(page.locator("#cover-quote :focus"), "focus moved into the cover card").toHaveCount(1);
    await expect(page.getByRole("button", { name: CTA }), "the hero stays on screen").toBeInViewport();
  });

  test("keyboard: the first Tab stop is Skip to cover, drawn with the orange ring, and it lands in the cover card @desktop-only", async ({ page }) => {
    // Trader walkthrough #25: 13 stops (the strip, the header, the hero, six liquidation chips) came before the card.
    await page.goto("/");
    await expect(page.locator("#cover-quote")).toBeVisible({ timeout: 60_000 });
    const skip = page.getByRole("link", { name: "Skip to cover" });
    await expect(skip, "out of sight until it has the focus").not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport({ ratio: 1 });
    await expect(skip).toHaveCSS("outline-color", ORANGE);
    await expect(skip).toHaveCSS("outline-width", "2px");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.locator("#cover-quote :focus"), "the next Tab is inside the cover card").toHaveCount(1);
  });

  test("phone: each control drawn under 44px has a 44px place to tap, and keeps its look @mobile-only", async ({ page }) => {
    // Trader walkthrough #19. The place to tap is `.hit`'s ::after (or the link's own min-height), which a bounding
    // box does not show: so a tap is simulated at the four edges of a 44px box centred on each control, 1px inside
    // it, and must land on the control (elementFromPoint gives a pseudo-element's own element).
    await page.goto("/");
    await expect(page.locator("#instrument").getByText("Mark", { exact: true })).toBeVisible({ timeout: 60_000 });
    const groups: [string, string][] = [
      ["the header's Tour key", "header [data-part='tour-button']"],
      ["the theme switch", "header [data-part='theme-toggle']"],
      ["the wallet pill", "header button[aria-haspopup='dialog'][data-tour='wallet']"],
      ["the info keys", "[data-part='info-tip-key']"],
      ["the tx links", "[data-part='proof-link'], [data-part='preview-link'], [data-part='settled-link'], [data-part='wick-tape-tx']"],
      [
        "the footer's links",
        "footer [data-part$='footer-link'], footer [data-part='safety-link'], footer [data-part='source-link'], footer [data-part='x-link']",
      ],
    ];
    for (const [name, sel] of groups) {
      expect(await page.locator(sel).count(), name).toBeGreaterThan(0);
      const misses: string[] = [];
      for (const el of await page.locator(sel).all()) {
        if (!(await el.isVisible())) continue; // folded away, or drawn for another width
        // Centred, clear of the bar that follows the scroll at the top. At once: the page scrolls smoothly
        // (globals.css), so without "instant" the control is measured where it was before the scroll began, and a
        // control that was off the screen then is probed off the screen ("nothing" under the tap).
        await el.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
        const miss = await el.evaluate((node) => {
          const r = node.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          for (const [dx, dy] of [[-21, 0], [21, 0], [0, -21], [0, 21]]) {
            const at = document.elementFromPoint(cx + dx, cy + dy);
            if (!at || !(at === node || node.contains(at))) {
              const label = (node.getAttribute("aria-label") ?? node.textContent ?? "").trim().slice(0, 24);
              return `${label} at (${dx}, ${dy}): ${at ? at.tagName.toLowerCase() + (at.getAttribute("data-part") ? `[${at.getAttribute("data-part")}]` : "") : "nothing"}`;
            }
          }
          return null;
        });
        if (miss) misses.push(miss);
      }
      expect(misses, `${name}: a tap 22px from the centre lands elsewhere`).toEqual([]);
    }
    // The look is unchanged: the "i" is still an 18px ring, the header's keys still 36px.
    const ring = await page.locator("[data-part='info-tip-key'] > span[aria-hidden]").first().boundingBox();
    expect(Math.round(ring!.width)).toBe(18);
    for (const sel of ["header [data-part='tour-button']", "header [data-part='theme-toggle']"]) {
      expect(Math.round((await page.locator(sel).boundingBox())!.height), sel).toBe(36);
    }
  });

  test("reduced motion: the page still renders and the instrument is complete", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("#activate-key")).toBeVisible();
    await expect(page.locator("#activate-key")).toHaveText(new RegExp(`^(Activate Liqback|${GETTING_FUNDS})$`));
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

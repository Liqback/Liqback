import { expect, test, type Page } from "@playwright/test";
import { BANNED_COPY, JUDGE_COVER_PAUSED, JUDGE_STOPS, JUDGES_TITLE, ROADMAP_LINE } from "../src/app/guide/guideContent";
import { RELEASE_LABEL, expectNoHorizontalOverflow, shot, trackPageErrors } from "./helpers";

/**
 * E1 (MASTER_DEV_HANDOFF SESSION E, GUIDE_AND_TOUR_SPEC §5 and §6): /guide#judges, the links into it, the branded
 * 404 and the M1 roadmap line. None of it buys anything, so it passes whether cover is paused or not.
 */

/** The shared test wallet is funded already: a faucet or gas call here would fund a stray wallet. Refuse both. */
async function noFunding(page: Page) {
  await page.route(/pm-amm-devnet\.vercel\.app\/api\/faucet/, (route) => route.abort());
  await page.route("**/api/cover/gas", (route) => route.abort());
}

test.describe("E1: /guide#judges, the 404 and the roadmap line", () => {
  test.beforeEach(async ({ page }) => noFunding(page));

  test("/guide opens on the judge path: six stops, the first four buy nothing, every link resolves", async ({ page, request }, info) => {
    const errors = trackPageErrors(page);
    const res = await page.goto("/guide#judges");
    expect(res!.status()).toBe(200);
    await expect(page).toHaveTitle(/^How Airbag works · /);
    await expect(page.getByRole("heading", { level: 1, name: "How Airbag works" })).toBeVisible();
    await expect(page.locator("[data-part='guide-beta']")).toHaveText(RELEASE_LABEL);

    const card = page.locator("#judges");
    await expect(card.getByRole("heading", { level: 2, name: JUDGES_TITLE })).toBeVisible();
    await expect(card, "the judge card is on screen when the page opens at #judges").toBeInViewport();
    await expect(card).toContainText("no wallet, no test funds and no purchase");

    const stops = card.locator("[data-stop]");
    await expect(stops).toHaveCount(6);
    expect(await stops.evaluateAll((els) => els.map((el) => el.getAttribute("data-stop")))).toEqual(JUDGE_STOPS.map((s) => s.id));
    const links = card.locator("[data-part='judge-stop-link']");
    expect(await links.evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual(JUDGE_STOPS.map((s) => s.href));
    // The first four stops are pages to look at: none of them is the cover purchase.
    expect(JUDGE_STOPS.slice(0, 4).map((s) => s.href)).toEqual(["/", "/replay", "/safety", "/earn"]);

    // The cover stop says what the keeper says: while new SOL cover is paused it shows the pause, never a dead step.
    const cover = card.locator("[data-stop='cover'] [data-part='judge-todo']");
    await expect(cover.locator("[data-part='judge-cover-todo'], [data-part='judge-cover-paused']")).toHaveCount(1);
    const state = await (await page.request.get("/api/keeper/state")).json();
    if (state?.risk?.SOL?.regime === "CRISIS") await expect(cover).toContainText(JUDGE_COVER_PAUSED);

    // Every site link in the card answers 200.
    const hrefs = await card
      .locator("a[href^='/']")
      .evaluateAll((as) => [...new Set(as.map((a) => (a as HTMLAnchorElement).getAttribute("href")!.split("#")[0]))]);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200);

    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(BANNED_COPY);
    expect(text).toMatch(/parametric/i);
    expect(text).toMatch(/test money only/i);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "guide-judges", { viewport: true });
    expect(errors).toEqual([]);
  });

  test("M1: the roadmap line is on /guide once, as plain muted text, and nowhere on Home", async ({ page }) => {
    await page.goto("/guide");
    const line = page.getByText(ROADMAP_LINE, { exact: true });
    await expect(line).toHaveCount(1);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    await expect(line).toHaveText("Multi-venue next: Drift, Jupiter Perps, Hyperliquid.");
    // Plain text: no link, no image, no badge, and the muted ink the footer uses.
    expect(await line.evaluate((el) => el.tagName)).toBe("P");
    await expect(line.locator("a, img, svg, .badge")).toHaveCount(0);
    const [color, muted] = await line.evaluate((el) => {
      const probe = document.createElement("span");
      probe.className = "text-ink-3";
      document.body.appendChild(probe);
      const m = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, m];
    });
    expect(color).toBe(muted);
    // No token copy anywhere on the guide beyond the allowed line.
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/\$AIRBAG/);
    for (const m of text.match(/[^.\n]*token[^.\n]*/gi) ?? []) expect(m.trim()).toMatch(/^“?Token boost: not live$/);

    await page.goto("/");
    await expect(page.getByText(/Multi-venue|Hyperliquid/)).toHaveCount(0);
  });

  test("Home and the footer link the judge path", async ({ page }) => {
    await page.goto("/");
    const judges = page.getByRole("link", { name: "Judges: 60-second tour →" });
    await expect(judges).toHaveAttribute("href", "/guide#judges");
    await expect(judges, "beside the hero's buttons, on the first screen").toBeInViewport();
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("link", { name: "GUIDE", exact: true })).toHaveAttribute("href", "/guide");
    await expect(footer.getByRole("link", { name: "JUDGING? START HERE" })).toHaveAttribute("href", "/guide#judges");
    // The hero's own "How it works" button stays the only control with that name (GUIDE_AND_TOUR_SPEC §0).
    await expect(page.getByRole("button", { name: "How it works", exact: true })).toHaveCount(1);

    await judges.click();
    await expect(page).toHaveURL(/\/guide#judges$/);
    await expect(page.locator("#judges")).toBeInViewport();
  });

  test("an unknown address is a branded 404 with the ways back in", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const res = await page.goto("/no-such-page-e1");
    expect(res!.status()).toBe(404);
    await expect(page).toHaveTitle(/^Page not found · /);
    await expect(page.getByRole("heading", { level: 1, name: "This page isn't here." })).toBeVisible();
    // The site's own header and footer, not the framework's bare page.
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeAttached();

    const nav = page.getByRole("navigation", { name: "Where to next" });
    const links = nav.getByRole("link");
    await expect(links).toHaveText(["Get Covered", "Earn Yield", "Safety", "Replay", "Guide"]);
    expect(await links.evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual(["/", "/earn", "/safety", "/replay", "/guide"]);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "not-found", { viewport: true });

    await nav.getByRole("link", { name: "Guide" }).click();
    await expect(page).toHaveURL(/\/guide$/);
    await expect(page.getByRole("heading", { level: 1, name: "How Airbag works" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

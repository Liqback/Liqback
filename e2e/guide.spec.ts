import { expect, test, type Page } from "@playwright/test";
import { BANNED_COPY, JUDGE_COVER_PAUSED, JUDGE_STOPS, JUDGES_TITLE, ROADMAP_LINE, TOC, WHY_DOC } from "../src/app/guide/guideContent";
import { TOUR_STORAGE_KEY } from "../src/components/tour/steps";
import { RELEASE_LABEL, expectNoHorizontalOverflow, shot, trackPageErrors } from "./helpers";

/**
 * MASTER_DEV_HANDOFF SESSION E (GUIDE_AND_TOUR_SPEC §5, §6): /guide and its judge path, the links into it, the
 * branded 404, the M1 roadmap line and the guided tour. Nothing here buys cover, so it passes whether cover is
 * paused or not.
 */

/** The shared test wallet is funded already: a faucet or gas call here would fund a stray wallet. Refuse both. */
async function noFunding(page: Page) {
  await page.route(/pm-amm-devnet\.vercel\.app\/api\/faucet/, (route) => route.abort());
  await page.route("**/api/cover/gas", (route) => route.abort());
}

/**
 * The tour scrolls smoothly to each target: wait until the page has stopped, so what a test measures or
 * photographs is where the step lands, not a frame of the scroll.
 */
async function scrollSettled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((done) => {
            const y = window.scrollY;
            setTimeout(() => done(window.scrollY === y), 250);
          }),
      ),
    )
    .toBe(true);
}

/** The only sentences on /guide that may mention a token (MASTER_DEV_HANDOFF §0). */
const TOKEN_OK = /^(“?Token boost: not live”?|No token|Liqback has no token|Is there a token\?)$/;

test.describe("E1: /guide#judges, the 404 and the roadmap line", () => {
  test.beforeEach(async ({ page }) => noFunding(page));

  test("/guide opens on the judge path: six stops, the first four buy nothing, every link resolves", async ({ page, request }, info) => {
    const errors = trackPageErrors(page);
    const res = await page.goto("/guide#judges");
    expect(res!.status()).toBe(200);
    await expect(page).toHaveTitle(/^Liquidation protection, explained · /);
    await expect(page.getByRole("heading", { level: 1, name: "How Liqback works" })).toBeVisible();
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

    // The written proof: one link under the list, to the document the site serves as text (the loop below reads it).
    await expect(card.getByRole("link", { name: WHY_DOC.label })).toHaveAttribute("href", WHY_DOC.href);

    // Every site link in the card answers 200.
    const hrefs = await card
      .locator("a[href^='/']")
      .evaluateAll((as) => [...new Set(as.map((a) => (a as HTMLAnchorElement).getAttribute("href")!.split("#")[0]))]);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200);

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

    await page.goto("/");
    await expect(page.getByText(/Multi-venue|Hyperliquid/)).toHaveCount(0);
  });

  test("Home and the footer link the judge path", async ({ page, isMobile }) => {
    await page.goto("/?tour=0");
    const judges = page.getByRole("link", { name: "Judges: 60-second tour →" });
    await expect(judges).toHaveAttribute("href", "/guide#judges");
    if (!isMobile) await expect(judges, "beside the hero's buttons, on the first screen").toBeInViewport();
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
    await expect(page.getByRole("heading", { level: 1, name: "How Liqback works" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("T2: /guide", () => {
  test.beforeEach(async ({ page }) => noFunding(page));

  test("renders with the required sections, devnet label, TOC anchors and the tour link", async ({ page }) => {
    const res = await page.goto("/guide?tour=0");
    expect(res!.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: /How Liqback works/i })).toBeVisible();
    await expect(page.locator("[data-part='guide-beta']")).toHaveText(RELEASE_LABEL);
    for (const id of ["judges", "what", "get-covered", "earn", "safety", "why-paused", "faq", "glossary"]) {
      await expect(page.locator(`#${id}`)).toBeAttached();
    }
    expect(TOC.map((t) => t.id)).toEqual(["judges", "what", "get-covered", "earn", "safety", "why-paused", "faq", "glossary"]);
    await expect(page.getByRole("link", { name: /Replay the tour/i })).toHaveAttribute("href", "/?tour=1");
    await expect(page.getByRole("link", { name: /Replay the tour/i })).toBeVisible();
  });

  test("FAQ has 12 questions including the required ones, and Expand all opens them", async ({ page }) => {
    await page.goto("/guide?tour=0");
    const qs = page.locator("#faq details > summary");
    await expect(qs).toHaveCount(12);
    for (const q of [/Is this real money/i, /When is mainnet/i, /Why is cover paused/i, /token/i]) {
      await expect(qs.filter({ hasText: q }).first()).toBeAttached();
    }
    await expect(page.locator("#faq details[open]")).toHaveCount(0);
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(page.locator("#faq details[open]")).toHaveCount(12);
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(page.locator("#faq details[open]")).toHaveCount(0);
  });

  test("copy is honest: no banned claims, says estimate, max loss, no token, parametric, test money", async ({ page }) => {
    await page.goto("/guide?tour=0");
    await page.getByRole("button", { name: "Expand all" }).click();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(BANNED_COPY);
    expect(text).toMatch(/backtest estimate/i);
    expect(text).toMatch(/can lose its whole deposit|You can lose your deposit/);
    expect(text).toMatch(/Liqback has no token/);
    expect(text).toMatch(/parametric/i);
    expect(text).toMatch(/test money only|no real money/i);
    expect(text).toContain("Circuit breaker on — Liqback's safety system is working");
    expect(text).not.toMatch(/\$LIQBACK/);
    for (const m of text.match(/[^.\n]*\btoken\b[^.\n]*/gi) ?? []) expect(m.trim(), m).toMatch(TOKEN_OK);
  });

  test("every internal link in the judge card and the guide resolves", async ({ page, request }) => {
    await page.goto("/guide?tour=0");
    const hrefs = await page
      .locator("main a[href^='/']")
      .evaluateAll((as) => [...new Set(as.map((a) => (a as HTMLAnchorElement).getAttribute("href")!.split(/[#?]/)[0]))]);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200);
  });

  test("a TOC link scrolls to its heading", async ({ page }) => {
    await page.goto("/guide?tour=0");
    await page.getByRole("link", { name: /Why is cover paused/i }).first().click();
    await expect(page).toHaveURL(/#why-paused$/);
    await expect(page.locator("#why-paused")).toBeInViewport();
  });

  test("phone: no horizontal scroll, and the table of contents folds into On this page @mobile-only", async ({ page }) => {
    await page.goto("/guide?tour=0");
    await expectNoHorizontalOverflow(page);
    const toc = page.locator("[data-part='guide-toc-mobile']");
    await expect(toc).toBeVisible();
    await toc.locator("summary").click();
    await toc.getByRole("link", { name: "Glossary" }).click();
    await expect(page).toHaveURL(/#glossary$/);
    await expect(page.locator("#glossary")).toBeInViewport();
  });

  test("guide links: footer GUIDE, Earn Yield's tranche link, the position card's Replay link", async ({ page }) => {
    await page.goto("/?tour=0");
    await expect(page.getByRole("link", { name: "GUIDE", exact: true })).toHaveAttribute("href", "/guide");
    await expect(page.getByRole("link", { name: "Replay a trader's liquidations →" })).toHaveAttribute("href", "/replay");
    // The pause banner (only during a pause) points at #why-paused when it links the guide.
    const why = page.getByRole("link", { name: /Why is cover paused/i });
    if (await why.count()) await expect(why.first()).toHaveAttribute("href", /\/guide#why-paused$/);
    await page.goto("/earn");
    await expect(page.getByRole("link", { name: "New to yield? How the tranches work →" })).toHaveAttribute("href", "/guide#earn");
  });
});

test.describe("T1: the guided tour", () => {
  test.beforeEach(async ({ page }) => noFunding(page));

  // DECLUTTER_SPEC §1.5 (decided Dec 6): the tour is manual. A first visit shows a small hint chip and nothing else.
  const hint = (page: Page) => page.locator("[data-part='tour-hint']");
  /** A first visit: whatever an earlier run stored under the tour's key is gone before the page under test loads. */
  const asFirstVisit = async (page: Page) => {
    await page.goto("/?tour=0");
    await page.evaluate((k) => localStorage.removeItem(k), TOUR_STORAGE_KEY);
  };
  const stored = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null") as { state?: string; hint?: string; at?: number } | null, TOUR_STORAGE_KEY);

  test("never starts by itself: not on a first visit, not with the retired ?tour=auto, not with ?tour=0 or ?judge=1", async ({ page }) => {
    await asFirstVisit(page);
    for (const url of ["/", "/?tour=auto", "/?tour=0", "/?judge=1"]) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForTimeout(3000); // longer than the old 1.2 s start delay
      await expect(page.locator("[data-part='tour-card']"), url).toHaveCount(0);
    }
    // Nothing was stored by looking.
    expect(await stored(page)).toBeNull();
  });

  test("a first visit shows the hint chip on Home only: one quiet chip, two names, covering nothing", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await asFirstVisit(page);
    await page.goto("/");
    const chip = hint(page);
    await expect(chip).toBeVisible();
    // Exactly its two controls, and no other words.
    await expect(chip.getByRole("button")).toHaveCount(2);
    await expect(chip.getByRole("button", { name: "New here? 20-second tour", exact: true })).toBeVisible();
    await expect(chip.getByRole("button", { name: "Dismiss tour hint", exact: true })).toHaveText("×");
    await expect(chip).toHaveText("New here? 20-second tour×");
    // Quiet: an outline, not an orange block; not a dialog.
    expect(await chip.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgb(255, 77, 0)");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // In the hero, under or beside its keys, and over neither the call to action nor the proof row.
    const box = (await chip.boundingBox())!;
    const overlaps = async (sel: string) => {
      const b = await page.locator(sel).first().boundingBox();
      return b != null && box.x < b.x + b.width && b.x < box.x + box.width && box.y < b.y + b.height && b.y < box.y + box.height;
    };
    await expect(page.locator("[data-part='hero'] [data-part='tour-hint']")).toHaveCount(1);
    expect(await overlaps("#activate-key"), "over Activate Liqback").toBe(false);
    expect(await overlaps("[data-part='proof-strip']"), "over the proof row").toBe(false);
    expect(box.y, "below the call to action's top").toBeGreaterThanOrEqual((await page.getByRole("button", { name: "Try it now — no wallet needed" }).boundingBox())!.y);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "tour-hint");
    // Not on the other pages, and not with ?tour=0 or ?tour=1.
    for (const url of ["/guide", "/earn", "/stats", "/?tour=0"]) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(hint(page), url).toHaveCount(0);
    }
    await page.goto("/?tour=1");
    await expect(page.locator("[data-part='tour-card']")).toBeVisible({ timeout: 15_000 });
    await expect(hint(page)).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the chip opens the tour at step 1 and is hidden while it is open; Skip stores skipped and the chip stays away", async ({ page }) => {
    await asFirstVisit(page);
    await page.goto("/");
    await hint(page).getByRole("button", { name: "New here? 20-second tour", exact: true }).click();
    const dlg = page.locator("[data-part='tour-card']");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("STEP 1 OF 7");
    await expect(hint(page)).toBeHidden();
    await dlg.getByRole("button", { name: "Skip tour" }).click();
    await expect(dlg).toHaveCount(0);
    await expect(hint(page)).toHaveCount(0);
    const record = await stored(page);
    expect(record?.state).toBe("skipped");
    expect(typeof record?.at).toBe("number");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(hint(page)).toHaveCount(0);
    await expect(dlg).toHaveCount(0);
  });

  test("× dismisses the hint without opening the tour, stores { hint: dismissed, at }, and it does not return", async ({ page }) => {
    await asFirstVisit(page);
    await page.goto("/");
    await hint(page).getByRole("button", { name: "Dismiss tour hint" }).click();
    await expect(hint(page)).toHaveCount(0);
    await expect(page.locator("[data-part='tour-card']")).toHaveCount(0);
    const record = await stored(page);
    expect(record?.hint).toBe("dismissed");
    expect(record?.state).toBeUndefined();
    expect(typeof record?.at).toBe("number");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(hint(page)).toHaveCount(0);
    // The header's key still opens the tour, and finishing it keeps the hint dismissed.
    await page.locator("header [data-part='tour-button']:visible").click();
    const dlg = page.locator("[data-part='tour-card']");
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Skip tour" }).click();
    expect(await stored(page)).toMatchObject({ state: "skipped", hint: "dismissed" });
  });

  test("the hint is not on screen while the wallet menu is open", async ({ page }) => {
    await asFirstVisit(page);
    await page.goto("/");
    await expect(hint(page)).toBeVisible();
    await page.locator("header button[aria-haspopup='dialog']").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(hint(page)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(hint(page)).toBeVisible();
  });

  test("re-opens from the header button and walks all 7 steps with the target on screen", async ({ page }, info) => {
    await page.goto("/?tour=0");
    await page.getByRole("button", { name: "Take the tour" }).click();
    const dlg = page.getByRole("dialog");
    for (let n = 1; n <= 7; n++) {
      await expect(dlg).toContainText(`STEP ${n} OF 7`);
      expect(await dlg.innerText()).not.toMatch(BANNED_COPY);
      if (n > 1) {
        // The spotlight lands on its target once the page has scrolled (or the step is centred, with none).
        const spot = page.locator("[data-tour-spotlight]");
        await expect
          .poll(async () => {
            if (!(await spot.count())) return true;
            const box = await spot.boundingBox();
            const vp = page.viewportSize()!;
            return box != null && box.y < vp.height && box.y + box.height > 0;
          })
          .toBe(true);
        await scrollSettled(page);
      }
      if (n === 4) await shot(page, info, "tour-step4", { viewport: true });
      if (n < 7) await dlg.getByRole("button", { name: "Next" }).click();
    }
    await expect(dlg.getByRole("link", { name: /Full guide/ })).toHaveAttribute("href", "/guide");
    await dlg.getByRole("button", { name: "Done" }).click();
    await expect(dlg).toBeHidden();
    expect(await page.evaluate((k) => localStorage.getItem(k), TOUR_STORAGE_KEY)).toContain("done");
  });

  test("Back works, the arrow keys step, Esc skips, and focus returns to the button", async ({ page }) => {
    await page.goto("/?tour=1");
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Next" }).click();
    await expect(dlg).toContainText("STEP 2 OF 7");
    await dlg.getByRole("button", { name: "Back" }).click();
    await expect(dlg).toContainText("STEP 1 OF 7");
    await page.keyboard.press("ArrowRight");
    await expect(dlg).toContainText("STEP 2 OF 7");
    await page.keyboard.press("ArrowLeft");
    await expect(dlg).toContainText("STEP 1 OF 7");
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(page.getByRole("button", { name: "Take the tour" })).toBeFocused();
    expect(await page.evaluate((k) => localStorage.getItem(k), TOUR_STORAGE_KEY)).toContain("skipped");
  });

  test("the tour buys nothing: no pool, swap or wick while it runs", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "POST") return;
      const url = r.url();
      const body = r.postData() ?? "";
      // The cover card looks pools up on load ({findOnly: true}); only an open, a wick or a signed transaction writes.
      const opens = /\/api\/cover\/market/.test(url) && !/"findOnly":true/.test(body);
      if (opens || /\/api\/sim\/wick/.test(url) || /sendTransaction/.test(body)) writes.push(url);
    });
    await page.goto("/?tour=1");
    const dlg = page.getByRole("dialog");
    for (let i = 0; i < 6; i++) await dlg.getByRole("button", { name: "Next" }).click();
    await expect(dlg).toContainText("STEP 7 OF 7");
    expect(writes).toEqual([]);
  });

  test("phone: the bottom sheet stays inside the screen with no sideways scroll @mobile-only", async ({ page }, info) => {
    await page.goto("/?tour=1");
    const dlg = page.getByRole("dialog");
    const vp = page.viewportSize()!;
    for (let n = 1; n <= 7; n++) {
      await expect(dlg).toContainText(`STEP ${n} OF 7`);
      const b = (await dlg.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
      expect(b.y + b.height).toBeLessThanOrEqual(vp.height + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (n > 1) {
        // Every phone step after the first has a target on the home page: once the scroll stops, its top
        // shows between the header and the sheet, never hidden under the sheet.
        const spot = page.locator("[data-tour-spotlight]");
        await expect(spot).toHaveCount(1);
        await scrollSettled(page);
        const s = (await spot.boundingBox())!;
        const sheet = (await dlg.boundingBox())!;
        expect(s.y + 24).toBeLessThan(sheet.y);
      }
      if (n === 4) await shot(page, info, "tour-step4-sheet", { viewport: true });
      if (n < 7) await dlg.getByRole("button", { name: "Next" }).click();
    }
  });

  test("the existing How it works button is still unique", async ({ page }) => {
    await page.goto("/?tour=0");
    await expect(page.getByRole("button", { name: "How it works", exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Take the tour" })).toHaveCount(1);
  });
});

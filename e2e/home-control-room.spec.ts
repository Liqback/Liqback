import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { assetStripStatus, tape24h, tapeFeedPaused, tapeRead } from "../src/lib/home/strip";
import { HOME_SIMPLE } from "../src/lib/config";
import { STORY_STEP_MS, STORY_STILL_MS } from "../src/lib/home/story";
import type { TapeRow, TapeSnapshot } from "../src/lib/tape/tape";
import type { KeeperState } from "../src/lib/types";
import {
  CTA,
  HEADLINE,
  RELEASE_LABEL,
  RELEASE_NOTE,
  contrastReport,
  expectDefaultTheme,
  expectNoHorizontalOverflow,
  mainNav,
  ORANGE,
  pills,
  positionPriceText,
  positionStat,
  shot,
  themeToggle,
  trackPageErrors,
} from "./helpers";
import { blockFunding, editKeeperState } from "./fixtures";

/** Red in the light and the dark theme: the colour of a fault, which a hold or "not measured" is not. */
const RED = ["rgb(220, 38, 38)", "rgb(248, 113, 113)"];

/**
 * The control-room home page (draft B): the status strip above the header, the hero with the real cover
 * card beside it, the one-row tape of Phoenix liquidations, "How a payout happens" and the proof tiles.
 * What each shows is compared with what the keeper and /api/stats answer: nothing on the page is a typed-in
 * figure, and the one illustration says it is one. No test here buys anything.
 */
const SYMBOLS = ["SOL", "BTC", "ETH"] as const;
const SOLSCAN_MAINNET_TX = /^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{60,90}$/;

const strip = (page: Page) => page.locator("[data-part='control-strip']");
const tape = (page: Page) => page.locator("[data-part='liq-tape']");
const story = (page: Page) => page.locator("[data-part='payout-story']");
const stepButtons = (page: Page) => story(page).getByRole("group", { name: "Step" }).getByRole("button");
const storyCard = (page: Page, step: "arm" | "wick" | "paid") => story(page).locator(`[data-part='story-card'][data-step='${step}']`);

const keeperState = async (page: Page) => (await (await page.request.get("/api/keeper/state")).json()) as KeeperState & { now?: number };

/** The page's keeper state with its tape replaced: the rest is the live answer. */
async function withTape(page: Page, make: (now: number) => TapeSnapshot | null) {
  await page.route("**/api/keeper/state", async (route: Route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { now?: number };
    const now = typeof body.now === "number" ? body.now : Math.floor(Date.now() / 1000);
    return route.fulfill({ response: res, json: { ...body, tape: make(now) } });
  });
}

const sig = (n: number) => "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".repeat(2).slice(n, n + 88);
const row = (now: number, n: number, over: Partial<TapeRow> = {}): TapeRow => ({
  ts: now - 60 * n - 20,
  asset: "SOL",
  liquidated: "long",
  baseQty: 10,
  notionalUsd: 1234,
  price: 123.4,
  fills: 1,
  sig: sig(n),
  ...over,
});
const snapshot = (now: number, over: Partial<TapeSnapshot> = {}): TapeSnapshot => {
  const stat = (fills: number) => ({ fills, txs: fills, notionalUsd: fills * 100, complete: true, pages: 1 });
  return {
    asOf: now - 20,
    windowStart: now - 86_400,
    windowEnd: now,
    byAsset: { SOL: stat(1000), BTC: stat(150), ETH: stat(54) },
    total: { fills: 1204, txs: 900, notionalUsd: 1_320_000, complete: true },
    latest: Array.from({ length: 8 }, (_, i) => row(now, i + 1, i === 1 ? { asset: "BTC", liquidated: "short", notionalUsd: 250_000 } : {})),
    requests: 9,
    source: "phoenix-mainnet",
    ...over,
  };
};

/** Every item of a one-row strip sits on the same line (to 3px: the items differ in font size). */
async function expectOneRow(items: Locator, what: string) {
  const mids = await items.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)));
  expect(Math.max(...mids) - Math.min(...mids), `${what} is one row: ${mids.join(", ")}`).toBeLessThanOrEqual(3);
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * Several elements' boxes from one read of the page, taken once two reads 250 ms apart agree. The page grows as
 * the keeper's state arrives (a pause adds its banner above the cards), so boxes read one call at a time can
 * straddle a move and compare two different layouts.
 */
async function settledBoxes<K extends string>(page: Page, selectors: Record<K, string>): Promise<Record<K, Box>> {
  const read = () =>
    page.evaluate((sel) => {
      const out: Record<string, { x: number; y: number; width: number; height: number } | null> = {};
      for (const [k, q] of Object.entries(sel)) {
        const r = document.querySelector(q)?.getBoundingClientRect();
        out[k] = r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
      }
      return out;
    }, selectors as Record<string, string>);
  let last = JSON.stringify(await read());
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(250);
        const now = JSON.stringify(await read());
        const still = now === last;
        last = now;
        return still;
      },
      { timeout: 30_000, message: "the layout holds still" },
    )
    .toBe(true);
  const boxes = JSON.parse(last) as Record<string, Box | null>;
  for (const k of Object.keys(selectors)) expect(boxes[k], `${k} (${selectors[k as K]}) is on the page`).not.toBeNull();
  return boxes as Record<K, Box>;
}

/** A row that scrolls sideways inside itself: wider than its box, while the page stays as wide as the screen. */
async function expectScrollsSideways(row: Locator, lastItem: Locator) {
  const m = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, overflowX: getComputedStyle(el).overflowX, wrap: getComputedStyle(el).whiteSpace }));
  expect(m.overflowX).toBe("auto");
  expect(m.wrap).toBe("nowrap");
  expect(m.scroll, "the row is wider than the screen").toBeGreaterThan(m.client);
  // On screen first: a banner above the row (the circuit breaker's, say) can push it below a phone's first screen,
  // and the swipe is checked against the screen.
  await row.scrollIntoViewIfNeeded();
  await row.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
  await expect(lastItem, "its last item is reached by a sideways swipe").toBeInViewport({ ratio: 1 });
  await row.evaluate((el) => el.scrollTo({ left: 0, behavior: "instant" }));
}

test.describe("the control-room home page", () => {
  test("status strip: the keeper, each asset and Phoenix liquidations, read live; the release label; on every page", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const phone = info.project.name === "mobile";
    await page.goto("/");
    const s = strip(page);
    await expect(s).toBeVisible();
    // Above the header's bar, the first thing on the page.
    expect((await s.boundingBox())!.y).toBeLessThanOrEqual(1);
    expect((await s.boundingBox())!.y + (await s.boundingBox())!.height).toBeLessThanOrEqual((await page.locator("[data-part='top-bar']").boundingBox())!.y + 1);

    // The keeper: one of the words the header has always used, never a bare dash.
    const keeperWord = s.locator("[data-part='keeper-status']");
    await expect(keeperWord.locator("[data-part='skeleton']")).toHaveCount(0, { timeout: 30_000 });
    await expect(keeperWord).toHaveText(/^(LIVE|IDLE|LOW ON SOL|OUT OF SOL|RETRYING|OFFLINE)$/);

    // Each asset: exactly what the keeper's state says of it right now (its risk mode, else its regime).
    const assets = s.locator("[data-part='strip-asset']");
    await expect(assets).toHaveCount(3);
    expect(await assets.evaluateAll((els) => els.map((el) => el.getAttribute("data-asset")))).toEqual([...SYMBOLS]);
    await expect
      .poll(
        async () => {
          const state = await keeperState(page);
          const want = SYMBOLS.map((sym) => assetStripStatus(state, false, sym).text);
          const shown = (await assets.locator("dd").allInnerTexts()).map((t) => t.trim());
          // The strip is drawn in capitals; the words are the keeper's.
          return JSON.stringify(shown.map((t) => t.toLowerCase())) === JSON.stringify(want.map((t) => t.toLowerCase()));
        },
        { message: "each asset's status is the keeper's", timeout: 45_000 },
      )
      .toBe(true);
    for (const text of await assets.locator("dd").allInnerTexts()) {
      expect(text.trim().toLowerCase()).toMatch(/^(normal|elevated|surge|hard|crisis|paused|not measured|measuring|unavailable)$/);
    }

    // Phoenix liquidations over 24 hours: the Wick Tape's own snapshot, or the honest word for its state. A feed older
    // than 30 minutes is paused: the item is left out (trader walkthrough #21).
    const liq = s.locator("[data-part='strip-liq24']");
    await expect(liq).not.toHaveAttribute("data-state", "loading", { timeout: 30_000 });
    await expect
      .poll(
        async () => {
          const state = await keeperState(page);
          const now = state.now ?? Math.floor(Date.now() / 1000);
          if (tapeFeedPaused(state.tape, now)) return (await liq.count()) === 0;
          const want = tape24h(state.tape, now, false);
          return (await liq.locator("dd").innerText()).trim().toLowerCase() === want.text.toLowerCase() && (await liq.getAttribute("data-state")) === want.state;
        },
        { message: "the 24h figure is the keeper's tape", timeout: 45_000 },
      )
      .toBe(true);
    if (await liq.count()) await expect(liq.locator("dt")).toHaveText("Phoenix liquidations 24h");

    // The release label: what this is, once on the page.
    const release = page.locator("[data-part='release']:visible");
    await expect(release).toHaveCount(1);
    await expect(s.locator("[data-part='release']")).toContainText(RELEASE_LABEL);
    await expect(s.locator("[data-part='release']")).toContainText(RELEASE_NOTE);
    // The note is drawn from `sm` up; a phone's row leads with the label and the keeper instead.
    if (phone) await expect(s.locator("[data-part='release-note']")).toBeHidden();
    else await expect(s.locator("[data-part='release-note']")).toBeVisible();

    // One row. On a phone it scrolls sideways rather than wrap, the release label first.
    const scroller = s.locator(".scroll-x");
    await expectOneRow(scroller.locator("dt, dd, [data-tour='beta']"), "the status strip");
    if (phone) {
      await expect(s.locator("[data-part='release']")).toBeInViewport({ ratio: 1 });
      await expectScrollsSideways(scroller, liq.locator("dd"));
    } else {
      // On a wide screen everything fits, the release label at the right end.
      const boxes = await Promise.all([liq.boundingBox(), s.locator("[data-part='release']").boundingBox()]);
      expect(boxes[1]!.x, "the release label is at the right end").toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
      await expect(liq).toBeInViewport({ ratio: 1 });
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "control-strip", { viewport: true });

    // The strip is part of the header: it is on the other pages too, with the same live words.
    for (const route of ["/earn", "/stats", "/safety", "/replay", "/guide"]) {
      await page.goto(route);
      await expect(strip(page), route).toBeVisible();
      await expect(strip(page).locator("[data-part='keeper-status']"), route).toHaveText(/^(LIVE|IDLE|LOW ON SOL|OUT OF SOL|RETRYING|OFFLINE)$/, { timeout: 30_000 });
      await expect(strip(page).locator("[data-part='strip-asset']"), route).toHaveCount(3);
      await expect(page.locator("[data-part='release']:visible"), route).toHaveCount(1);
      await expectNoHorizontalOverflow(page);
    }
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("status strip and tape: a failed keeper read says unavailable, never a number", async ({ page }) => {
    await page.route("**/api/keeper/state", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false }) }));
    await page.goto("/");
    const s = strip(page);
    await expect(s.locator("[data-part='strip-asset'] dd")).toHaveText(["unavailable", "unavailable", "unavailable"], { timeout: 45_000, ignoreCase: true });
    await expect(s.locator("[data-part='strip-liq24']")).toHaveAttribute("data-state", "unavailable");
    await expect(s.locator("[data-part='strip-liq24'] dd")).toHaveText("unavailable", { ignoreCase: true });
    await expect(s.locator("[data-part='keeper-status']")).toHaveText(/^(RETRYING|OFFLINE)$/);
    // The strip's readings are two lists (the keeper; cover and liquidations). Both are read, so the check is whole.
    const lists = await s.locator("dl").allInnerTexts();
    expect(lists, "the strip's two lists of readings").toHaveLength(2);
    expect(lists.join(" "), "no figure is shown for a read that failed").not.toMatch(/\d+ fills|\$\d/);
    // The tape on the page says the same, with no row made up.
    const t = tape(page);
    await expect(t).toHaveAttribute("data-state", "unavailable");
    await expect(t.locator("[data-part='liq-tape-state']")).toHaveText("unavailable");
    await expect(t.locator("[data-part='liq-tape-chip']")).toHaveCount(0);
    await expect(t.locator("[data-part='liq-tape-more']")).toBeVisible();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("volatility being measured again after a keeper restart: the strip, the chips and the cover card say so, not Open, not paused, not an error", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    // The page is told what a keeper reports in the minutes after it restarts: no regime measured on any asset,
    // and the time it should be (`measuringUntil`, one time for the whole test). The keeper itself is not touched.
    const until = Math.floor(Date.now() / 1000) + 290;
    await editKeeperState(page, (body) => {
      const risk = (body.risk ?? {}) as Record<string, Record<string, unknown> | undefined>;
      const out: Record<string, unknown> = {};
      for (const sym of SYMBOLS) out[sym] = { ...(risk[sym] ?? { sigmaEff: 0.85 }), realizedSigma: null, regime: null, regimeReason: null, measuringUntil: until, crisis: null, mode: undefined };
      return { ...body, regime: null, haltReason: null, risk: { ...risk, ...out }, crisis: { SOL: null, BTC: null, ETH: null } };
    });
    await page.goto("/");

    // The strip: each asset reads "measuring", in the quiet tone (not the orange of a pause, not red).
    const cells = strip(page).locator("[data-part='strip-asset'] dd");
    await expect(cells).toHaveText(["measuring", "measuring", "measuring"], { timeout: 45_000, ignoreCase: true });
    for (const color of await cells.evaluateAll((els) => els.map((el) => getComputedStyle(el).color))) {
      expect([ORANGE, ...RED], "not measured is neither a pause nor a fault").not.toContain(color);
    }
    // The release label stays on a wide screen however long the row gets.
    if (info.project.name !== "mobile") await expect(strip(page).locator("[data-part='release']")).toBeInViewport({ ratio: 1 });
    // No circuit breaker is claimed: nothing is paused, it is only not measured yet.
    await expect(page.locator("[data-part='crisis-banner']")).toHaveCount(0);
    const chips = page.locator("[data-part='breaker-chips']").first();
    // The Risk rules panel's chips say it at length, with the time; the strip keeps those words as its note.
    for (const [i, sym] of SYMBOLS.entries()) {
      const chip = chips.locator(`[data-regime='${sym}']`);
      await expect(chip).toHaveText(new RegExp(`^${sym} ○ Measuring volatility · live cover ~\\d{1,2}:\\d{2} [AP]M CST$`));
      const words = ((await chip.textContent()) ?? "").replace(`${sym} ○ `, "");
      await expect(cells.nth(i)).toHaveAttribute("title", `${sym}: ${words}`);
    }

    // The sandbox is not priced off the live regime: the simulated position is still offered, with no hold.
    const instrument = page.locator("#instrument");
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    const quote = page.locator("#cover-quote");
    await expect(quote.getByText(/still measuring/)).toHaveCount(0);

    // A live position: its cover waits, in plain words, and the key cannot be pressed.
    const answered = page.waitForResponse((r) => r.url().includes("/api/phoenix/real-trader"), { timeout: 90_000 });
    await pills(page, "Position source").getByRole("button", { name: "Try a real trader" }).click();
    const body = (await (await answered).json()) as { ok: boolean; authority?: string | null; reason?: string };
    if (body.ok && body.authority) {
      await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible({ timeout: 60_000 });
      await expect(positionStat(page, "Liq price")).toHaveText(await positionPriceText(page));
      const hold = quote.locator("[data-part='cover-blocker']");
      await expect(hold).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("#activate-key")).toBeDisabled();
      await expect(quote.locator("[data-part='breaker-paused']")).toHaveCount(0);
      const words = (await hold.textContent()) ?? "";
      if (/still measuring/.test(words)) {
        expect(words).toMatch(
          /^The keeper is still measuring (SOL|BTC|ETH) volatility, which takes about 6 minutes after it restarts \((about \d min left|under a minute left)\)\. Live \1 cover opens as soon as it is measured\. Covers already bought keep tracking and settle as usual\.$/,
        );
      } else {
        // The position's own refusal (Phoenix's margin check, a stale price) is said first: it is still true afterwards.
        expect(words).not.toMatch(/circuit breaker|paused \(market volatility\)/);
      }
      expect(RED, "a hold is not an error").not.toContain(await hold.evaluate((el) => getComputedStyle(el).color));
      info.annotations.push({ type: "live position", description: `${body.authority}: ${words}` });
    } else {
      // Nothing open on the list right now: the sandbox stays.
      await expect(instrument.locator("[data-part='real-trader-note']")).toBeVisible();
      info.annotations.push({ type: "live position", description: `none picked (${body.reason ?? "no answer"}): the sandbox stayed` });
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "not-measured", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("tape: the latest Phoenix liquidations under the hero, each chip its Solscan mainnet transaction, linking to the Wick Tape", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const phone = info.project.name === "mobile";
    // First the live page: the tape's state is the keeper's, whatever it is right now.
    await page.goto("/");
    const t = tape(page);
    await expect(t).toBeVisible();
    await expect(t).not.toHaveAttribute("data-state", "loading", { timeout: 30_000 });
    await expect
      .poll(async () => {
        const state = await keeperState(page);
        return (await t.getAttribute("data-state")) === tapeRead(state.tape, state.now ?? Math.floor(Date.now() / 1000), false);
      }, { timeout: 45_000 })
      .toBe(true);
    for (const href of await t.locator("[data-part='liq-tape-chip']").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) {
      expect(href).toMatch(SOLSCAN_MAINNET_TX);
    }
    if ((await t.getAttribute("data-state")) === "stale") {
      // A feed older than 30 minutes: one line, and the way to the Wick Tape (trader walkthrough #21).
      await expect(t).toHaveText("Phoenix liquidations: feed paused · see Wick Tape");
    } else {
      await expect(t).toContainText("LATEST PHOENIX LIQUIDATIONS");
      await expect(t).toContainText("MAINNET");
    }
    // It sits between the hero and the position card.
    const [hero, tapeBox, position] = [
      (await page.locator("[data-part='hero']").boundingBox())!,
      (await t.boundingBox())!,
      (await page.locator("#instrument").boundingBox())!,
    ];
    expect(tapeBox.y, "the tape follows the hero").toBeGreaterThanOrEqual(hero.y + hero.height);
    expect(position.y, "the position card follows the tape").toBeGreaterThanOrEqual(tapeBox.y + tapeBox.height);

    // Then a known snapshot (eight liquidations): six chips, newest first, each to its own transaction.
    await withTape(page, (now) => snapshot(now));
    await page.reload();
    await expect(t).toHaveAttribute("data-state", "fresh", { timeout: 30_000 });
    const chips = t.locator("[data-part='liq-tape-chip']");
    await expect(chips).toHaveCount(6);
    await expect(chips.first()).toHaveText(/^SOL · LONG · \$1\.2K · 1m ago$/);
    await expect(chips.nth(1)).toHaveText(/^BTC · SHORT · \$250\.0K · 2m ago$/);
    expect(await chips.evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual([1, 2, 3, 4, 5, 6].map((n) => `https://solscan.io/tx/${sig(n)}`));
    for (const chip of await chips.all()) {
      await expect(chip).toHaveAttribute("target", "_blank");
      await expect(chip).toHaveAttribute("rel", "noreferrer");
    }
    // One Tab stop for the six (trader walkthrough #25): the arrow keys move between them, End and Home to the ends.
    expect(await chips.evaluateAll((as) => as.map((a) => a.getAttribute("tabindex")))).toEqual(["0", "-1", "-1", "-1", "-1", "-1"]);
    await chips.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(chips.nth(1)).toBeFocused();
    await expect(chips.nth(1)).toHaveAttribute("tabindex", "0");
    await expect(chips.first()).toHaveAttribute("tabindex", "-1");
    await page.keyboard.press("End");
    await expect(chips.nth(5)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(chips.first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(t.locator("[data-part='liq-tape-more']"), "Tab leaves the chips for the Wick Tape link").toBeFocused();
    // The status strip counts the same snapshot.
    await expect(strip(page).locator("[data-part='strip-liq24'] dd")).toHaveText("1,204 fills · $1.32M", { ignoreCase: true });
    // One row; on a phone it scrolls sideways inside itself.
    await expectOneRow(t.locator("[data-part='liq-tape-chip'], [data-part='liq-tape-more']"), "the tape");
    const more = t.locator("[data-part='liq-tape-more']");
    if (phone) await expectScrollsSideways(t, more);
    await expectNoHorizontalOverflow(page);
    await t.scrollIntoViewIfNeeded();
    await shot(page, info, "liq-tape", { viewport: true });

    // "Wick Tape →": to the full list lower on the page.
    await expect(more).toHaveAttribute("href", "#wick-tape");
    await expect(more).toHaveText(/^Wick Tape\s*→$/);
    if (phone) await t.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
    await more.click();
    await expect(page).toHaveURL(/#wick-tape$/);
    const list = page.locator("#wick-tape");
    await expect(list).toHaveAttribute("data-part", "wick-tape-mount");
    await expect(list).toBeInViewport();
    // HOME_SIMPLE: the list is a row of "More about Liqback"; arriving by the link opens it.
    if (HOME_SIMPLE) await expect(list.locator("details[data-part='tape-fold']")).toHaveJSProperty("open", true);
    // Let the scroll come to rest before measuring where it stopped.
    let lastY = Number.NaN;
    await expect
      .poll(async () => {
        const y = (await list.boundingBox())!.y;
        const rested = y === lastY;
        lastY = y;
        return rested;
      })
      .toBe(true);
    // Not hidden under the header that follows the scroll.
    const pinned = (await page.locator("[data-part='top-bar']").boundingBox())!;
    expect((await list.boundingBox())!.y, "the list's top is below the pinned header").toBeGreaterThanOrEqual(pinned.y + pinned.height - 1);
    await page.unrouteAll({ behavior: "ignoreErrors" });

    // A snapshot older than 30 minutes collapses the tape to one line pointing at the Wick Tape, and the status strip
    // leaves its 24h item out (trader walkthrough #21); an empty window says so in a sentence.
    await withTape(page, (now) => snapshot(now, { asOf: now - 3 * 3600 }));
    await page.goto("/");
    await expect(t).toHaveAttribute("data-state", "stale", { timeout: 30_000 });
    await expect(t).toHaveText("Phoenix liquidations: feed paused · see Wick Tape");
    await expect(t.locator("[data-part='liq-tape-chip']")).toHaveCount(0);
    await expect(t.getByRole("link", { name: "Wick Tape" })).toHaveAttribute("href", "#wick-tape");
    await expect(strip(page).locator("[data-part='strip-liq24']")).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await withTape(page, (now) => snapshot(now, { latest: [], total: { fills: 0, txs: 0, notionalUsd: 0, complete: true } }));
    await page.goto("/");
    await expect(t.locator("[data-part='liq-tape-empty']")).toHaveText("No SOL, BTC or ETH liquidations in the window.", { timeout: 30_000 });
    await expect(t.locator("[data-part='liq-tape-chip']")).toHaveCount(0);
    // Zero is zero.
    await expect(strip(page).locator("[data-part='strip-liq24'] dd")).toHaveText("0 fills · $0", { ignoreCase: true });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("story panel: an illustration that says so, three steps that loop, a tap stops it, one height throughout", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const phone = info.project.name === "mobile";
    const stats = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/stats" && r.status() === 200, { timeout: 60_000 });
    await page.goto("/");
    const panel = story(page);
    await expect(panel).toHaveAttribute("id", "how");
    await expect(panel).toHaveAttribute("data-motion", "full");
    // Off screen it waits: the complete chart, the finished story's card.
    await expect(panel).toHaveAttribute("data-phase", "0");
    await expect(panel).toHaveAttribute("data-auto", "false");

    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(panel.getByRole("heading", { level: 2, name: "How a payout happens" })).toBeVisible();
    // Labelled so nobody reads its figures as live.
    await expect(panel.locator("[data-part='story-example']")).toHaveText("Illustration · example values");
    await expect(panel.locator("[data-part='story-example']")).toBeVisible();
    await expect(panel.locator("[data-part='story-example-note']")).toHaveText("An example cover: $400 payout, 1-hour window. Not live data.");
    await expect(panel.locator("[data-part='story-example-note']")).toBeVisible();
    const steps = stepButtons(page);
    await expect(steps).toHaveText(["01 ARM", "02 WICK", "03 PAID"]);

    // The loop: the still chart, then Arm, Wick, Paid, and round again.
    const loop = STORY_STILL_MS + 2_500;
    await expect(panel, "the loop starts at step 1 once the panel is on screen").toHaveAttribute("data-phase", "1", { timeout: loop });
    await expect(panel).toHaveAttribute("data-auto", "true");
    await expect(steps.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(storyCard(page, "arm")).toBeVisible();
    await expect(storyCard(page, "arm")).toContainText("Cover ticket");
    await expect(panel.locator("[data-part='story-progress'] [data-state='running']")).toHaveCount(1);
    await expect(panel, "then the wick").toHaveAttribute("data-phase", "2", { timeout: STORY_STEP_MS[1] + 2_500 });
    await expect(storyCard(page, "wick")).toBeVisible();
    await expect(storyCard(page, "wick")).toContainText("Touch recorded");
    await expect(storyCard(page, "arm")).toBeHidden();
    await expect(panel, "then the payout").toHaveAttribute("data-phase", "3", { timeout: STORY_STEP_MS[2] + 2_500 });
    await expect(storyCard(page, "paid")).toBeVisible();
    await expect(storyCard(page, "paid")).toContainText("Payout receipt");
    await expect(panel, "and round again").toHaveAttribute("data-phase", "1", { timeout: STORY_STEP_MS[3] + 2_500 });
    // The later candles are faded out while the story starts over.
    await expect(panel.locator("[data-part='story-candles'][data-step='3']:visible").first()).toHaveAttribute("data-state", "off");
    await expect(panel.locator("[data-part='story-candles'][data-step='3']:visible .cdl").first()).toHaveCSS("opacity", "0");

    // A tap on a step stops the loop, there.
    await steps.nth(1).click();
    await expect(panel).toHaveAttribute("data-phase", "2");
    await expect(panel).toHaveAttribute("data-auto", "false");
    expect(await steps.evaluateAll((els) => els.map((el) => el.getAttribute("aria-pressed")))).toEqual(["false", "true", "false"]);
    await expect(panel.locator("[data-part='story-progress'] [data-state='running']")).toHaveCount(0);
    // Longer than the wick step lasts in the loop: it has not moved on.
    await page.waitForTimeout(STORY_STEP_MS[2] + 1_500);
    await expect(panel).toHaveAttribute("data-phase", "2");
    await expect(storyCard(page, "wick")).toBeVisible();
    // The touch: a ring where the wick meets the line.
    await expect(panel.locator("[data-part='story-candles'][data-step='2']:visible [data-part='story-mark'] circle")).toHaveCount(3);

    // One height through all three steps, and one card showing at a time.
    const heights: number[] = [];
    for (const [i, step] of (["arm", "wick", "paid"] as const).entries()) {
      await steps.nth(i).click();
      await expect(storyCard(page, step)).toBeVisible();
      await expect(panel.locator("[data-part='story-card']:visible")).toHaveCount(1);
      await expect(storyCard(page, step)).toHaveAttribute("aria-hidden", "false");
      heights.push(Math.round((await panel.boundingBox())!.height));
    }
    expect(Math.max(...heights) - Math.min(...heights), `panel heights by step: ${heights.join(", ")}`).toBeLessThanOrEqual(1);

    // One drawing shows: the wide one, or on a phone the small-screen one with larger labels.
    const chart = panel.locator("[data-part='story-chart']:visible");
    await expect(chart).toHaveCount(1);
    await expect(chart).toHaveAttribute("data-chart", phone ? "small" : "wide");
    const label = await chart.evaluate((svg) => {
      const text = svg.querySelector("text")!;
      const scale = svg.getBoundingClientRect().width / (svg as SVGSVGElement).viewBox.baseVal.width;
      return parseFloat(getComputedStyle(text).fontSize) * scale;
    });
    expect(label, "chart labels are readable (px on screen)").toBeGreaterThanOrEqual(phone ? 11.5 : 10);
    const box = (await chart.boundingBox())!;
    const inside = (await panel.boundingBox())!;
    expect(box.x >= inside.x && box.x + box.width <= inside.x + inside.width + 1, "the chart is inside the panel").toBe(true);

    // The example has no transaction of its own: its one link goes to a real page (a pool the keeper settled, or /stats).
    const api = (await (await stats).json()) as { proof: { pda: string } | null };
    const real = panel.locator("[data-part='story-real-link']");
    await expect(real).toBeVisible();
    await expect(real).toHaveAttribute("href", api.proof ? `/cover/${api.proof.pda}` : "/stats");
    expect((await page.request.get((await real.getAttribute("href"))!)).status(), "the link's page exists").toBe(200);
    await expect(panel.locator("a")).toHaveCount(1);
    expect(await panel.innerText(), "no made-up signature in the illustration").not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,}/);

    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await shot(page, info, "payout-story", { viewport: true });

    // "How it works" in the hero opens the panel.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.getByRole("button", { name: "How it works", exact: true }).click();
    await expect(panel).toBeInViewport();
    // The light theme draws it too.
    await themeToggle(page).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await expect(panel.getByRole("heading", { level: 2 })).toBeVisible();
    await shot(page, info, "payout-story-light", { viewport: true });
    await themeToggle(page).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("story panel with reduced motion: the complete chart, nothing moving, the steps still switch the card", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const panel = story(page);
    await panel.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(panel).toHaveAttribute("data-motion", "reduced");
    // Well past when the loop would have started and taken its first step.
    await page.waitForTimeout(STORY_STILL_MS + STORY_STEP_MS[1] + 1_000);
    await expect(panel).toHaveAttribute("data-phase", "0");
    await expect(panel).toHaveAttribute("data-auto", "false");
    const groups = panel.locator("[data-part='story-chart']:visible [data-part='story-candles']");
    await expect(groups).toHaveCount(3);
    const still = async () => {
      expect(await groups.evaluateAll((els) => els.map((el) => el.getAttribute("data-state")))).toEqual(["still", "still", "still"]);
      const moving = await panel.evaluate((el) =>
        Array.from(el.querySelectorAll("*")).filter((n) => {
          const cs = getComputedStyle(n);
          return cs.animationName !== "none" || parseFloat(cs.transitionDuration) > 0;
        }).length,
      );
      expect(moving, "elements with an animation or a transition").toBe(0);
      expect(await groups.locator(".cdl").evaluateAll((els) => els.every((el) => getComputedStyle(el).opacity === "1")), "every candle is drawn").toBe(true);
    };
    await still();
    await expect(storyCard(page, "paid")).toBeVisible();
    await expect(panel.locator("[data-part='story-progress'] [data-state='full']")).toHaveCount(3);

    // The steps still work, and the chart stays complete.
    const steps = stepButtons(page);
    await steps.nth(0).click();
    await expect(storyCard(page, "arm")).toBeVisible();
    await expect(storyCard(page, "paid")).toBeHidden();
    await expect(steps.nth(0)).toHaveAttribute("aria-pressed", "true");
    await still();
    await steps.nth(1).click();
    await expect(storyCard(page, "wick")).toBeVisible();
    await still();
    // The rest of the page is complete too.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
    await expect(page.getByRole("button", { name: CTA })).toBeVisible();
  });

  test("320, 375, 390, 768 and 1440 wide: no sideways overflow, the headline sized to the screen, the layout for each @desktop-only", async ({ page }, info) => {
    test.setTimeout(240_000);
    const errors = trackPageErrors(page);
    for (const width of [320, 375, 390, 768, 1440]) {
      const at = `at ${width}px`;
      await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
      await page.goto("/");
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1, at).toHaveText(HEADLINE);
      await expect(page.locator("#instrument").getByText("Mark", { exact: true }), at).toBeVisible({ timeout: 60_000 });
      await expect(story(page), at).toBeVisible();
      await expectNoHorizontalOverflow(page);

      // The headline: clamp(44px, 11.5vw, 80px) while the page is one column (HOME_SIMPLE: clamp(36px, 9.6vw, 80px),
      // so a phone's first screen reaches the cover card); beside the cover card it is sized to its own column,
      // inside the same floor to 80px.
      const [floor, vw] = HOME_SIMPLE ? [36, 0.096] : [44, 0.115];
      const size = parseFloat(await h1.evaluate((el) => getComputedStyle(el).fontSize));
      if (width < 1024) expect(Math.abs(size - Math.min(80, Math.max(floor, width * vw))), `headline ${size}px ${at}`).toBeLessThan(0.6);
      else expect(size >= floor && size <= 80, `headline ${size}px ${at}`).toBe(true);
      const hero = (await page.locator("[data-part='hero']").boundingBox())!;
      const fits = await h1.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits, `no word of the headline is wider than its column ${at}`).toBe(true);

      // The two keys: the full width of a phone, side by side from 640px.
      const cta = (await page.getByRole("button", { name: CTA }).boundingBox())!;
      const how = (await page.getByRole("button", { name: "How it works", exact: true }).boundingBox())!;
      if (width < 640) {
        expect(Math.abs(cta.width - hero.width), `the call to action is full width ${at}`).toBeLessThan(2);
        expect(Math.abs(how.width - hero.width), `"How it works" is full width ${at}`).toBeLessThan(2);
      } else {
        expect(Math.abs(cta.y - how.y), `the two keys share a row ${at}`).toBeLessThan(2);
      }

      // The cover card: beside the hero from 1024px, else under the position card and as wide as the page. The three
      // boxes come from one read once the layout holds still (settledBoxes).
      const laid = await settledBoxes(page, { cover: "#cover-quote", position: "#instrument", hero: "[data-part='hero']" });
      const { cover, position } = laid;
      if (width >= 1024) expect(cover.x, `the cover card is beside the hero ${at}`).toBeGreaterThanOrEqual(laid.hero.x + laid.hero.width);
      else {
        expect(cover.y, `the cover card follows the position card ${at}`).toBeGreaterThanOrEqual(position.y + position.height);
        expect(Math.abs(cover.width - laid.hero.width), `the cover card spans the row ${at}`).toBeLessThan(2);
      }

      // The status strip and the tape stay one row each, whatever the width.
      await expectOneRow(strip(page).locator(".scroll-x").locator("dt, dd, [data-tour='beta']"), `the status strip ${at}`);
      const strips = await page.locator(".scroll-x").evaluateAll((els) => els.map((el) => ({ w: el.getBoundingClientRect().width, vw: document.documentElement.clientWidth })));
      for (const m of strips) expect(m.w, `a scrolling row is no wider than the screen ${at}`).toBeLessThanOrEqual(m.vw + 1);

      // The proof tiles: two per row below 1024px, four in a row from there.
      const tiles = page.locator("[data-part='proof-tile']");
      await tiles.first().scrollIntoViewIfNeeded();
      const tops = await tiles.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      const perRow = [...new Set(tops)].map((t) => tops.filter((x) => x === t).length);
      expect(perRow, `proof tiles per row ${at}`).toEqual(width >= 1024 ? [4] : [2, 2]);
      const tileOverflow = await tiles.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).length);
      expect(tileOverflow, `a figure wider than its tile ${at}`).toBe(0);

      // The story panel: its own small-screen drawing below 640px, and one height through the steps.
      const panel = story(page);
      await panel.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await expect(panel.locator("[data-part='story-chart']:visible"), at).toHaveAttribute("data-chart", width < 640 ? "small" : "wide");
      const heights: number[] = [];
      for (let i = 0; i < 3; i++) {
        await stepButtons(page).nth(i).click();
        heights.push(Math.round((await panel.boundingBox())!.height));
      }
      expect(Math.max(...heights) - Math.min(...heights), `story panel heights ${at}: ${heights.join(", ")}`).toBeLessThanOrEqual(1);
      const stepTops = await stepButtons(page).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      expect(new Set(stepTops).size, `the three step buttons share a row ${at}`).toBe(1);
      await expectNoHorizontalOverflow(page);

      // Down the whole page, nothing sticks out sideways.
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      await expectNoHorizontalOverflow(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.waitForTimeout(200);
      await shot(page, info, `home-${width}`, width >= 768 ? {} : { viewport: true });
    }
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("on a phone every key is at least 44px to the finger @mobile-only", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#instrument").getByText("Mark", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });

    // Controls drawn at their full size: the hero's keys, the step buttons, the tape, the cards' pills and key.
    const drawn: [string, Locator][] = [
      ["the call to action", page.getByRole("button", { name: CTA })],
      ["How it works", page.getByRole("button", { name: "How it works", exact: true })],
      ["the tape's chips and its link", tape(page).locator("a")],
      ["the story's step buttons", stepButtons(page)],
      ["the story's link", story(page).locator("a")],
      ["the position card's pills", page.locator("#instrument .pill")],
      ["the cover card's pills", page.locator("#cover-quote .pill")],
      ["the cover card's key", page.locator("#activate-key")],
      ["the proof strip's page links", page.locator("[data-part='proof-strip'] [data-part='safety-strip-link'], [data-part='proof-strip'] [data-part='stats-link']")],
    ];
    for (const [name, group] of drawn) {
      expect(await group.count(), name).toBeGreaterThan(0);
      const short = await group.evaluateAll((els) =>
        els
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => ({ text: (el.textContent ?? "").trim().slice(0, 30), h: el.getBoundingClientRect().height }))
          .filter((m) => m.h < 43.5),
      );
      expect(short, `${name}: under 44px tall`).toEqual([]);
    }

    // The header's keys keep their drawn size and get a 44px place to tap around them: a tap 21px off the
    // middle, up, down, left or right, still lands on the key.
    const header: [string, Locator][] = [
      ["the logo", page.locator("header").getByRole("link", { name: "Liqback home" })],
      ["the wallet", page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']")],
      ["the theme switch", themeToggle(page)],
      ["the tour key", page.locator("header [data-part='tour-button']:visible")],
      ["Get Covered", mainNav(page).getByRole("link", { name: "Get Covered" })],
      ["Earn Yield", mainNav(page).getByRole("link", { name: "Earn Yield" })],
    ];
    for (const [name, key] of header) {
      await expect(key, name).toHaveCount(1);
      const missed = await key.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
        const probes: [string, number, number][] = [
          ["up", cx, cy - 21],
          ["down", cx, cy + 21],
          ["left", cx - Math.max(21, r.width / 2 - 1), cy],
          ["right", cx + Math.max(21, r.width / 2 - 1), cy],
        ];
        return probes.filter(([, x, y]) => !el.contains(document.elementFromPoint(x, y))).map(([dir]) => dir);
      });
      expect(missed, `${name}: a tap 21px off its middle misses it`).toEqual([]);
    }
  });

  test("phones 360, 390 and 430 wide: no sideways scroll, a one-row bar over two tabs, a strip that is not cut, the chart edge to edge @mobile-only", async ({ page }, info) => {
    test.setTimeout(300_000);
    const errors = trackPageErrors(page);
    for (const width of [360, 390, 430]) {
      const at = `at ${width}px`;
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 }), at).toHaveText(HEADLINE);
      await expect(page.locator("#instrument").getByText("Mark", { exact: true }), at).toBeVisible({ timeout: 60_000 });
      // The page is exactly as wide as the screen.
      const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      expect(doc.scroll, `no sideways scroll ${at}`).toBe(doc.client);

      // Status strip: the release label at the left and the keeper's word at the right, both whole; the mainnet
      // note is for wider screens. No word is cut by the edge: each is wholly on screen, or starts in the fade
      // (the row's last 48px) or beyond it.
      const s = strip(page);
      await expect(s.locator("[data-part='keeper-status'] [data-part='skeleton']"), at).toHaveCount(0, { timeout: 30_000 });
      await expect(s.locator("[data-part='release-badge']"), at).toBeInViewport({ ratio: 1 });
      await expect(s.locator("[data-part='keeper-status']"), at).toBeInViewport({ ratio: 1 });
      await expect(s.locator("[data-part='release-note']"), at).toBeHidden();
      const cut = await s.locator(".scroll-x").evaluate((row) => {
        const edge = row.getBoundingClientRect().right;
        return Array.from(row.querySelectorAll("dt, dd"))
          .map((el) => ({ text: el.textContent, r: el.getBoundingClientRect() }))
          .filter((m) => m.r.left < edge - 48 && m.r.right > edge)
          .map((m) => m.text);
      });
      expect(cut, `strip words cut by the edge ${at}`).toEqual([]);

      // The bar: one row (logo, tour key, theme switch, wallet), then two tabs, each half the screen and 44px tall.
      const row = await page.evaluate(() => {
        const bar = document.querySelector("[data-part='top-bar']")!;
        const mid = (sel: string) => {
          const r = bar.querySelector(sel)!.getBoundingClientRect();
          return Math.round(r.top + r.height / 2);
        };
        return {
          mids: ["a[aria-label='Liqback home']", "[data-part='tour-button']", "[data-part='theme-toggle']", "button[aria-haspopup='dialog'][data-tour='wallet']"].map(mid),
          height: Math.round(bar.getBoundingClientRect().height),
        };
      });
      expect(Math.max(...row.mids) - Math.min(...row.mids), `the bar is one row ${at}: ${row.mids.join(", ")}`).toBeLessThanOrEqual(2);
      expect(row.height, `the bar's height ${at}`).toBeLessThanOrEqual(56);
      // Whatever the wallet pill says (a balance, "Creating wallet…"), the logo keeps at least its 36px mark and the
      // tour key's 44px place to tap (6px wider than the key on each side) stays clear of it.
      const [logoBox, tourBox] = [(await page.locator("header a[aria-label='Liqback home']").boundingBox())!, (await page.locator("header [data-part='tour-button']:visible").boundingBox())!];
      expect(logoBox.width, `the logo's width ${at}`).toBeGreaterThanOrEqual(36);
      expect(tourBox.x - (logoBox.x + logoBox.width), `the gap between the logo and the tour key ${at}`).toBeGreaterThanOrEqual(6);
      // The pill always carries its unit ("0.00 mUSDC", trader walkthrough #20); on a phone the unit takes the chevron's
      // room. With a balance of up to three figures there is room from 390 up: the wordmark is beside the mark.
      const pillText = (await page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']").innerText()).trim();
      if (/^[\d,.]+$/.test(pillText.split(" ")[0])) expect(pillText, `the pill's unit ${at}`).toMatch(/ mUSDC$/);
      if (width >= 390 && /^[\d.]{1,6} mUSDC$/.test(pillText)) {
        const word = await page.locator("header a[aria-label='Liqback home']").evaluate((a) => {
          const lockup = a.firstElementChild!;
          const w = lockup.lastElementChild!.getBoundingClientRect();
          return { top: w.top, width: w.width, lockupBottom: lockup.getBoundingClientRect().bottom };
        });
        expect(word.width, `the wordmark is drawn ${at}`).toBeGreaterThan(40);
        expect(word.top, `the wordmark is on the mark's line ${at}`).toBeLessThan(word.lockupBottom - 10);
      }
      const tabs = await mainNav(page)
        .getByRole("link")
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) };
          }),
        );
      expect(tabs, `the two tabs ${at}`).toEqual([
        { x: 0, w: width / 2, h: 44 },
        { x: width / 2, w: width / 2, h: 44 },
      ]);
      await expect(mainNav(page).getByRole("link", { name: "Get Covered" }), at).toHaveCSS("text-decoration-color", ORANGE);
      // Scrolled, the bar follows and the tabs do not.
      await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
      await expect(page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']"), at).toBeInViewport();
      await expect(mainNav(page), at).not.toBeInViewport();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

      // Hero: the three facts one under another (HOME_SIMPLE, Nathan Dec 9: none).
      const facts = await page.locator("[data-part='at-a-glance'] li").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
      expect(facts, at).toHaveLength(HOME_SIMPLE ? 0 : 3);
      if (!HOME_SIMPLE) expect(new Set(facts).size, `the facts are one column ${at}: ${facts.join(", ")}`).toBe(1);

      // The liquidation tape under the hero: its label is two lines, so what follows it (the first liquidation, or
      // "unavailable") starts on screen, well clear of the edge; what the edge still cuts fades out. A paused feed
      // (older than 30 minutes) is one line that wraps instead, wholly on screen (trader walkthrough #21).
      if ((await tape(page).getAttribute("data-state")) === "stale") {
        await expect(tape(page).locator("[data-part='liq-tape-paused']"), at).toBeInViewport({ ratio: 1 });
      } else {
        const tapeRow = await tape(page).evaluate((row) => {
          const r = row.getBoundingClientRect();
          const label = row.children[0].getBoundingClientRect();
          const next = row.children[1].getBoundingClientRect();
          const cs = getComputedStyle(row);
          return { width: r.width, label: label.width, labelHeight: label.height, nextLeft: next.left - r.left, fade: cs.maskImage || cs.webkitMaskImage };
        });
        expect(tapeRow.labelHeight, `the tape's label is two lines ${at}: ${tapeRow.labelHeight}px tall`).toBeGreaterThan(24);
        expect(tapeRow.label, `the tape's label ${at}: ${tapeRow.label}px of ${tapeRow.width}px`).toBeLessThan(tapeRow.width * 0.6);
        expect(tapeRow.nextLeft, `what follows the tape's label starts on screen ${at}: at ${tapeRow.nextLeft}px of ${tapeRow.width}px`).toBeLessThan(tapeRow.width - 68);
        expect(tapeRow.fade, `the tape fades out at the edge ${at}`).toContain("linear-gradient");
      }

      // The position card: text 16 to 22px from the card's edge, no corner marks, and the chart's plot running that
      // text column edge to edge with the K / LIQ tags and the axis prices inside it.
      const instrument = page.locator("#instrument");
      await instrument.scrollIntoViewIfNeeded();
      await expect(instrument.locator("[data-part='chart-tag']").first(), at).toBeVisible({ timeout: 60_000 });
      const chart = await instrument.evaluate((card) => {
        const header = card.querySelector("header")!;
        const h = header.getBoundingClientRect();
        const cs = getComputedStyle(header);
        const text = { left: h.left + parseFloat(cs.paddingLeft), right: h.right - parseFloat(cs.paddingRight) };
        const plot = card.querySelector("#wick-stage svg > rect")!.getBoundingClientRect();
        const outside = (sel: string) =>
          Array.from(card.querySelectorAll(sel))
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.left < plot.left - 1 || r.right > plot.right + 1).length;
        const mark = card.querySelector(".crosshair");
        return {
          left: plot.left - text.left,
          right: plot.right - text.right,
          tagsOut: outside("[data-part='chart-tag'] rect"),
          tags: card.querySelectorAll("[data-part='chart-tag']").length,
          pricesOut: outside("[data-part='axis-price']"),
          marks: mark ? getComputedStyle(mark).display : "none",
          side: text.left - card.getBoundingClientRect().left,
        };
      });
      expect(Math.abs(chart.left), `the plot starts at the text column ${at}: ${chart.left}px off`).toBeLessThanOrEqual(1);
      expect(Math.abs(chart.right), `the plot ends at the text column ${at}: ${chart.right}px off`).toBeLessThanOrEqual(1);
      expect(chart.tags, `K and LIQ tags drawn ${at}`).toBeGreaterThanOrEqual(1);
      expect(chart.tagsOut, `tags outside the plot ${at}`).toBe(0);
      expect(chart.pricesOut, `axis prices outside the plot ${at}`).toBe(0);
      expect(chart.marks, `corner marks ${at}`).toBe("none");
      expect(chart.side >= 16 && chart.side <= 22, `card side padding ${at}: ${chart.side}px`).toBe(true);

      // Where the position comes from: two keys side by side, the third the full row.
      const keys = await pills(page, "Position source")
        .getByRole("button")
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { top: Math.round(r.top), w: Math.round(r.width) };
          }),
        );
      expect(keys, at).toHaveLength(3);
      expect(keys[0].top, `the first two keys share a row ${at}`).toBe(keys[1].top);
      expect(Math.abs(keys[0].w - keys[1].w), `the first two keys are the same width ${at}`).toBeLessThanOrEqual(1);
      expect(keys[2].top, `the third key is on its own row ${at}`).toBeGreaterThan(keys[0].top);
      expect(keys[2].w, `the third key is the full row ${at}`).toBeGreaterThanOrEqual(keys[0].w + keys[1].w);
      await expectNoHorizontalOverflow(page);
      await shot(page, info, `phone-${width}-instrument`, { viewport: true });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await shot(page, info, `phone-${width}-top`, { viewport: true });
    }
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the other pages in the dark default: readable, no light panel left behind", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    /** Painted backgrounds lighter than the dark theme allows (its lightest surface is the card, #252420), bar the accents. */
    const lightPanels = () =>
      page.evaluate(() => {
        const lum = (c: string) => {
          const m = c.match(/rgba?\(([^)]+)\)/);
          if (!m) return null;
          const p = m[1].split(/[,/ ]+/).filter(Boolean).map(Number);
          if ((p[3] ?? 1) < 0.5) return null;
          const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
          return { l: 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]), rgb: p.slice(0, 3) };
        };
        const out: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
          const r = el.getBoundingClientRect();
          // A panel: at least 160 × 48px, and not a control. Light marks (a pressed pill, a key, a badge, the logo
          // tile) are by design.
          if (r.width < 160 || r.height < 48 || el.closest(".pill, .step-pill, .key, .badge")) continue;
          const bg = lum(getComputedStyle(el).backgroundColor);
          if (!bg) continue;
          const [red, green, blue] = bg.rgb;
          const orange = red > 200 && green < 140 && blue < 80;
          if (bg.l > 0.2 && !orange && out.length < 6) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${getComputedStyle(el).backgroundColor}`);
        }
        return out;
      });
    for (const route of ["/guide", "/safety", "/stats", "/replay", "/earn", "/this-page-does-not-exist"]) {
      const res = await page.goto(route);
      if (route === "/this-page-does-not-exist") expect(res?.status()).toBe(404);
      await expect(page.getByRole("heading", { level: 1 }).first(), route).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("footer, [role='contentinfo']").first(), route).toBeVisible();
      await page.waitForTimeout(1_500); // live figures in: skeletons are not text
      await expectDefaultTheme(page);
      expect(await lightPanels(), `${route}: light panels in the dark theme`).toEqual([]);
      const contrast = await contrastReport(page);
      info.annotations.push({ type: `contrast ${route}`, description: `${contrast.body.checked} text runs, ${contrast.body.worst.length} below 4.5:1` });
      expect(contrast.body.worst, `${route}: text below 4.5:1 in the dark theme`).toEqual([]);
      expect(contrast.accent.worst.filter((w) => w.ratio < 2.9), `${route}: accent text below 2.9:1`).toEqual([]);
      await expectNoHorizontalOverflow(page);
      await shot(page, info, `dark${route === "/this-page-does-not-exist" ? "-404" : route.replace("/", "-")}`, { viewport: true });
    }
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

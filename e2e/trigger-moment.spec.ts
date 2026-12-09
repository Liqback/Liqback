import { expect, test, type Page } from "@playwright/test";
import { blockFunding, fetchUnlessEnded } from "./fixtures";
import { shot, trackPageErrors } from "./helpers";

/**
 * The trigger moment (src/lib/trigger/moment.ts): your cover's payout locking, and touches on other covers.
 *
 * Every touch here is a fixture: `/api/keeper/state` is fetched from the build's own test keeper and the fixture
 * pools and trades are added to its answer, so the page reads them exactly where it reads the keeper's own. No wick
 * is sent and nothing is bought: the faucet and the keeper's gas grant are blocked, and the fixture receipt names a
 * pool that only exists in the page's view.
 *
 *   TRIGGER_VIDEO=1 records each test (test-results/…/video.webm) for the hand-back GIF.
 */
type Json = Record<string, unknown>;

test.use({ video: process.env.TRIGGER_VIDEO ? "on" : "off" });

// Fixture pools: valid addresses that are not cover pools (system program and sysvars).
const OWN = "11111111111111111111111111111111";
const LIVE_A = "SysvarC1ock11111111111111111111111111111111";
const SANDBOX_OUT = "SysvarRent111111111111111111111111111111111";
const SANDBOX = "Stake11111111111111111111111111111111111111";
const MEMO = `FixtureMemo${"1".repeat(77)}`;
const STRANGER = "Vote111111111111111111111111111111111111111";
const TEST_WALLET = "Config1111111111111111111111111111111111111";

const nowSecs = () => Math.floor(Date.now() / 1000);

function fixtureMarket(pda: string, over: Json = {}): Json {
  const now = nowSecs();
  return {
    pda,
    marketId: 990_001,
    name: "ABG:SOL:DN:140.12",
    symbol: "SOL",
    dir: "DN",
    strike: 140.12,
    endTs: now + 252,
    demo: false,
    createdAt: now - 48,
    minPx: 140.12,
    maxPx: 146.3,
    samples: 20,
    touch: null,
    resolved: null,
    ...over,
  };
}

const fixtureTouch = (ts: number, over: Json = {}): Json => ({
  price: 140.12,
  source: "phoenix-mark",
  ts,
  mark: 140.12,
  oracle: 140.18,
  min: 140.12,
  max: 146.3,
  simulated: false,
  memoSig: MEMO,
  rule: "mark",
  ...over,
});

const buy = (market: string, wallet: string, yes: number, over: Json = {}): Json => ({
  sig: `FixtureBuy${market.slice(0, 6)}${"1".repeat(70)}`,
  market,
  wallet,
  ts: nowSecs() - 40,
  kind: "buy",
  yes,
  usdc: yes * 0.05,
  ...over,
});

/** Add fixture pools and trades to the build keeper's own `/state`. */
async function withFixtures(page: Page, extra: () => { markets: Json[]; events: Json[] }): Promise<void> {
  await page.route("**/api/keeper/state", async (route) => {
    const res = await fetchUnlessEnded(route);
    if (!res) return;
    const body = (await res.json().catch(() => null)) as Json | null;
    if (!res.ok() || !body) return route.fulfill({ response: res });
    const x = extra();
    return route.fulfill({
      response: res,
      json: { ...body, markets: [...x.markets, ...((body.markets as Json[]) ?? [])], events: [...x.events, ...((body.events as Json[]) ?? [])] },
    });
  });
}

/** Counts the oscillators the page starts: the lock sound's voices (src/lib/trigger/sound.ts). */
async function countSound(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __lockVoices: number; AudioContext?: typeof AudioContext };
    w.__lockVoices = 0;
    const C = w.AudioContext;
    if (!C) return;
    const make = C.prototype.createOscillator;
    C.prototype.createOscillator = function (this: AudioContext) {
      w.__lockVoices++;
      return make.call(this);
    };
  });
}
const voices = (page: Page) => page.evaluate(() => (window as unknown as { __lockVoices: number }).__lockVoices);

/** The burner's public address, from its wallet menu (never from storage). */
async function burnerAddress(page: Page): Promise<string> {
  const pill = page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']");
  await expect(pill).toBeVisible();
  await pill.click();
  const dialog = page.getByRole("dialog", { name: "Burner wallet" });
  const addr = (await dialog.locator("p.break-all").innerText()).trim();
  expect(addr).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  await pill.click();
  await expect(dialog).toHaveCount(0);
  return addr;
}

/**
 * A fixture cover of this burner's on the OWN pool, untouched until `touch()` is called. Returns that switch.
 * The receipt is added to this browser's receipts before the page loads.
 */
async function ownCover(page: Page, more: () => { markets: Json[]; events: Json[] } = () => ({ markets: [], events: [] })): Promise<{ touch: () => number }> {
  let touchedAt: number | null = null;
  let endTs = 0;
  await withFixtures(page, () => {
    const x = more();
    return { markets: [fixtureMarket(OWN, { endTs, touch: touchedAt == null ? null : fixtureTouch(touchedAt) }), ...x.markets], events: x.events };
  });
  await page.goto("/?tour=0");
  const wallet = await burnerAddress(page);
  endTs = nowSecs() + 252;
  await page.addInitScript(
    ([wallet, market, endTs]) => {
      const key = "airbag.policies.v1";
      const now = Math.floor(Date.now() / 1000);
      const list = JSON.parse(localStorage.getItem(key) ?? "[]") as { id: string }[];
      const receipt = {
        id: "trigger-fixture",
        market,
        marketId: 990_001,
        wallet,
        symbol: "SOL",
        side: "long",
        strike: 140.12,
        endTs,
        demo: false,
        positionSource: "simulated",
        leverage: 25,
        collateralUsd: 40,
        coverPct: 100,
        yesRaw: 40_000_000,
        premiumRaw: 2_100_000,
        buySig: "FixtureBuySig",
        createdAt: now - 60,
      };
      localStorage.setItem(key, JSON.stringify([...list.filter((p) => p.id !== receipt.id), receipt]));
      // The cover card shows a new cover (with its Activate key), not a policy this wallet opened before.
      localStorage.removeItem("airbag.current-policy.v1");
    },
    [wallet, OWN, endTs] as const,
  );
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return {
    touch: () => {
      touchedAt = nowSecs() - 1;
      return touchedAt;
    },
  };
}

test.describe("trigger moment", () => {
  test("your cover's payout locks: the centred moment with the lock sound, gone on Esc, then the toast until the claim", async ({ page }, info) => {
    test.setTimeout(150_000);
    const startedAt = Date.now();
    const errors = trackPageErrors(page);
    await blockFunding(page);
    await countSound(page);
    // An outside wallet's live-pool cover, touched later on: for the shot with both toasts.
    let liveA: number | null = null;
    const cover = await ownCover(page, () => ({
      markets: liveA ? [fixtureMarket(LIVE_A, { touch: fixtureTouch(liveA) })] : [],
      events: [buy(LIVE_A, STRANGER, 40)],
    }));
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    const moment = page.getByRole("alertdialog", { name: "Payout locked" });
    // Untouched: nothing.
    await page.waitForTimeout(3500);
    await expect(moment).toHaveCount(0);
    // A tap on the page first: browsers allow sound only after one.
    await page.getByRole("heading", { level: 1 }).click();

    cover.touch();
    await expect(moment).toBeVisible({ timeout: 15_000 });
    // Where the moment starts in this test's recording (TRIGGER_VIDEO=1), for cutting the hand-back GIF.
    if (process.env.TRIGGER_VIDEO) console.log(`TRIGGER_AT_MS ${info.project.name} ${Date.now() - startedAt}`);
    await expect(moment.locator("[data-part='trigger-amount']")).toHaveText("+$40.00");
    await expect(moment.locator("[data-part='trigger-kind']")).toHaveText("SOL long cover · Phoenix touch · live rule");
    // A narrow card wraps at the dots, never inside a phrase ("RULE" or "CST" alone on a line).
    const split = await moment.evaluate((card) =>
      [...card.querySelectorAll("[data-part='trigger-kind'] .whitespace-nowrap, [data-part='trigger-claim'] .whitespace-nowrap")]
        .filter((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size > 1)
        .map((el) => el.textContent),
    );
    expect(split, "phrases broken across lines").toEqual([]);
    await expect(moment.locator("[data-part='trigger-claim']")).toHaveText(/^Claim opens in 0[34]:\d{2} · window ends \d{1,2}:\d{2} [AP]M C[SD]T$/);
    await expect(moment.getByRole("link", { name: "On-chain proof memo ↗" })).toHaveAttribute("href", `https://solscan.io/tx/${MEMO}?cluster=devnet`);
    await expect(moment.getByText("mUSDC · devnet test funds")).toBeVisible();
    await expect.poll(() => voices(page), { message: "the lock sound played" }).toBeGreaterThanOrEqual(3);
    // Under 2 s of motion: the card's entrance, the stamp and its ring.
    const motion = await moment.evaluate((card) => {
      const ms = (v: string) => Math.max(...v.split(",").map((s) => parseFloat(s) * (s.trim().endsWith("ms") ? 1 : 1000)));
      const parts = [card, card.querySelector(".trigger-stamp")!].map((el) => getComputedStyle(el));
      return Math.max(...parts.map((s) => ms(s.animationDelay) + ms(s.animationDuration)));
    });
    expect(motion).toBeGreaterThan(0);
    expect(motion).toBeLessThanOrEqual(1000);
    await page.waitForTimeout(700);
    await shot(page, info, "trigger-moment", { viewport: true });

    await page.keyboard.press("Escape");
    await expect(moment).toHaveCount(0);
    const toast = page.locator("[data-part='own-toast']");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Payout locked · +$40.00");
    await expect(toast.locator("[data-part='own-toast-claim']")).toHaveText(/^Claim opens in 0[34]:\d{2}( · \d+ more locked)?$/);
    // A phone's page tabs stay clear of it while they are on screen.
    const tabsClear = await page.evaluate(() => {
      const tabs = document.querySelector("[data-part='nav-tabs']")?.getBoundingClientRect();
      const s = document.querySelector("[data-part='toast-stack']")!.getBoundingClientRect();
      return !tabs || tabs.height === 0 || s.top >= tabs.bottom;
    });
    expect(tabsClear, "the toast covers the page tabs").toBe(true);
    const stack = page.locator("[data-part='toast-stack']");
    // From 1024px up it sits bottom-right, 24px in; a phone keeps it under the tabs.
    await expect(stack).toHaveAttribute("data-place", wide ? "bottom" : "top");
    if (wide) {
      // Polled: the toast slides in from 14px to the right.
      const inset = () =>
        toast.evaluate((t) => {
          const r = t.getBoundingClientRect();
          return { right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) };
        });
      await expect.poll(inset).toEqual({ right: 24, bottom: 24 });
    }
    // The shot once the cover card has its price.
    await expect(page.locator("#cover-quote")).toContainText("You pay", { timeout: 45_000 });
    await shot(page, info, "trigger-toast", { viewport: true });

    // It never covers the Activate key: with the key brought under it, a phone's toast steps aside; from 1024px up
    // the payout toast stays on screen and moves up past the key instead.
    const key = page.locator("#activate-key");
    await expect(key).toBeVisible();
    await page.evaluate(() => {
      const k = document.getElementById("activate-key")!.getBoundingClientRect();
      const s = document.querySelector("[data-part='own-toast']")!.getBoundingClientRect();
      window.scrollBy({ top: k.top - s.top - 6, behavior: "instant" });
    });
    const keyClear = () =>
      page.evaluate(() => {
        const s = document.querySelector("[data-part='toast-stack']")!;
        const a = document.querySelector("[data-part='own-toast']")!.getBoundingClientRect();
        const b = document.getElementById("activate-key")!.getBoundingClientRect();
        const over = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        return !over || getComputedStyle(s).opacity === "0";
      });
    if (wide) {
      await expect.poll(keyClear, { message: "the payout toast is drawn over the Activate key" }).toBe(true);
      await expect(toast).toBeVisible();
      await expect(stack).toHaveCSS("opacity", "1");
    } else {
      await expect(stack).toHaveAttribute("data-avoiding", "true");
      await expect(stack).toHaveCSS("opacity", "0");
      await expect(stack).toHaveCSS("pointer-events", "none");
    }
    await key.scrollIntoViewIfNeeded();
    await expect.poll(keyClear, { message: "the toast is drawn over the Activate key" }).toBe(true);

    // Muted from the toast, and the choice is kept.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(stack).not.toHaveAttribute("data-avoiding", "true");
    const sound = toast.getByRole("button", { name: "Trigger sound" });
    await expect(sound).toHaveAttribute("aria-pressed", "true");
    await sound.click();
    await expect(sound).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => localStorage.getItem("liqback.alerts.v1"))).toBe('{"muted":true,"feed":true}');

    // After a reload: the moment does not come back, the toast stays until the claim, the sound stays off.
    await page.reload();
    await expect(toast).toBeVisible({ timeout: 15_000 });
    await expect(toast.getByRole("button", { name: "Trigger sound" })).toHaveAttribute("aria-pressed", "false");
    await page.waitForTimeout(3500);
    await expect(moment).toHaveCount(0);

    // Another cover's touch on top: the payout toast stays the lowest, the touch toast above it, clear of the card.
    await expect(page.locator("#cover-quote")).toContainText("You pay", { timeout: 45_000 });
    if (wide) {
      // Scrolled just enough that the card ends above where the touch toast will sit (it hides while it would cover it).
      await page.evaluate(() => {
        const card = document.getElementById("cover-quote")!.getBoundingClientRect();
        const own = document.querySelector("[data-part='own-toast']")!.getBoundingClientRect();
        const room = own.top - 10 - 130;
        if (card.bottom > room) window.scrollBy({ top: card.bottom - room, behavior: "instant" });
      });
    }
    liveA = nowSecs() - 2;
    const feed = page.locator("[data-part='feed-toast']");
    await expect(feed).toBeVisible({ timeout: 15_000 });
    await expect(toast).toBeVisible();
    if (wide) {
      await expect(page.locator("[data-part='feed-slot']")).not.toHaveAttribute("data-avoiding", "true");
      const layout = await page.evaluate(() => {
        const f = document.querySelector("[data-part='feed-toast']")!.getBoundingClientRect();
        const o = document.querySelector("[data-part='own-toast']")!.getBoundingClientRect();
        const c = document.getElementById("cover-quote")!.getBoundingClientRect();
        return { gap: Math.round(o.top - f.bottom), ownBottom: Math.round(innerHeight - o.bottom), overCard: f.left < c.right && c.left < f.right && f.top < c.bottom && c.top < f.bottom };
      });
      expect(layout.gap).toBeGreaterThanOrEqual(8);
      expect(layout.gap).toBeLessThanOrEqual(12);
      expect(layout.ownBottom).toBe(24);
      expect(layout.overCard, "the touch toast covers the cover card").toBe(false);
    }
    await shot(page, info, "trigger-toast-both", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("reduced motion: the moment appears with no animation, and closes on a click", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await blockFunding(page);
    const cover = await ownCover(page);
    cover.touch();
    const moment = page.getByRole("alertdialog", { name: "Payout locked" });
    await expect(moment).toBeVisible({ timeout: 15_000 });
    expect(await moment.evaluate((card) => [getComputedStyle(card).animationName, getComputedStyle(card.querySelector(".trigger-stamp")!).animationName])).toEqual([
      "none",
      "none",
    ]);
    await page.locator("[data-part='trigger-moment']").click({ position: { x: 8, y: 8 } });
    await expect(moment).toHaveCount(0);
    await expect(page.locator("[data-part='own-toast']")).toBeVisible();
  });

  test("other covers: outside wallets' touches toast, live or sandbox and labelled, at most one every 20 s; a test wallet's never does", async ({ page }, info) => {
    test.setTimeout(150_000);
    const errors = trackPageErrors(page);
    await blockFunding(page);
    let liveA: number | null = null;
    let sandboxB: number | null = null;
    const sandboxAt = nowSecs() - 4;
    await withFixtures(page, () => ({
      markets: [
        // Liqback's own test wallet on a sandbox pool, simulated wick: listed as such in the footer count only.
        fixtureMarket(SANDBOX, { name: "ABG:SOL:DN:140.12:D", demo: true, touch: fixtureTouch(sandboxAt, { simulated: true, source: "demo-sim" }) }),
        ...(liveA ? [fixtureMarket(LIVE_A, { touch: fixtureTouch(liveA) })] : []),
        // An outside wallet's simulated wick on a sandbox pool (a judge trying the demo): it toasts, labelled sandbox.
        ...(sandboxB
          ? [
              fixtureMarket(SANDBOX_OUT, {
                symbol: "BTC",
                dir: "UP",
                strike: 101_250,
                name: "ABG:BTC:UP:101250:D",
                demo: true,
                touch: fixtureTouch(sandboxB, { price: 101_250, simulated: true, source: "demo-sim" }),
              }),
            ]
          : []),
      ],
      events: [buy(SANDBOX, TEST_WALLET, 40, { test: true }), buy(LIVE_A, STRANGER, 40), buy(SANDBOX_OUT, STRANGER, 25, { excluded: "demo" })],
    }));
    await page.goto("/?tour=0");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const toasts = page.locator("[data-part='feed-toast']");
    await page.waitForTimeout(6500);
    await expect(toasts, "a sandbox touch by a test wallet never toasts").toHaveCount(0);

    liveA = nowSecs() - 2;
    await expect(toasts).toHaveCount(1, { timeout: 15_000 });
    const shownAt = Date.now();
    await expect(toasts).toHaveAttribute("data-kind", "live");
    await expect(toasts.locator("[data-part='feed-line']")).toHaveText(/^SOL long cover touched · \$40\.00 payout locked · (just now|\d+s ago)$/);
    await expect(toasts.locator("[data-part='feed-labels']")).toHaveText("Live pool · Live rule · Outside wallet · Devnet test funds");
    await expect(toasts.getByRole("link", { name: "Proof memo ↗" })).toHaveAttribute("href", `https://solscan.io/tx/${MEMO}?cluster=devnet`);
    // Where it sits: from 1024px up bottom-right, 24px in, clear of the cover card and its chips; a phone keeps it under the tabs.
    const feedStack = page.locator("[data-part='toast-stack']", { has: toasts });
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    await expect(feedStack).toHaveAttribute("data-place", wide ? "bottom" : "top");
    await expect(wide ? page.locator("[data-part='feed-slot']") : feedStack).not.toHaveAttribute("data-avoiding", "true");
    const where = await feedStack.evaluate((s) => {
      const a = s.getBoundingClientRect();
      const card = document.getElementById("cover-quote")?.getBoundingClientRect();
      const tabs = document.querySelector("[data-part='nav-tabs']")?.getBoundingClientRect();
      const over = (b?: DOMRect) => !!b && b.height > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return { right: innerWidth - a.right, bottom: innerHeight - a.bottom, overCard: over(card), belowTabs: !tabs || tabs.height === 0 || a.top >= tabs.bottom };
    });
    if (wide) {
      expect(Math.round(where.right)).toBe(24);
      expect(Math.round(where.bottom)).toBeGreaterThanOrEqual(24);
      expect(where.overCard, "the touch toast covers the cover card").toBe(false);
    } else {
      expect(where.belowTabs, "the touch toast covers the page tabs").toBe(true);
    }
    await shot(page, info, "trigger-feed-toast", { viewport: true });

    // A second touch right after, a sandbox one: it waits for the 20 s gap.
    sandboxB = nowSecs() - 1;
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
    await page.waitForTimeout(Math.max(0, shownAt + 15_000 - Date.now()));
    await expect(toasts, "no second toast inside 20 s").toHaveCount(0);
    await expect(toasts).toHaveCount(1, { timeout: 15_000 });
    expect(Date.now() - shownAt, "the second toast came at least 20 s after the first").toBeGreaterThanOrEqual(18_000);
    await expect(toasts).toHaveAttribute("data-kind", "sandbox");
    await expect(toasts.locator("[data-part='feed-line']")).toHaveText(/^Sandbox: BTC short cover touched · \$25\.00 payout locked · \d+s ago$/);
    await expect(toasts.locator("[data-part='feed-labels']")).toHaveText("Sandbox pool · Simulated wick · Outside wallet · Devnet test funds");
    await shot(page, info, "trigger-feed-toast-sandbox", { viewport: true });

    // Turned off from the toast; the footer row says so and lists the touches, labelled, without the test wallet's.
    await toasts.getByRole("button", { name: "Turn off these toasts" }).click();
    await expect(toasts).toHaveCount(0);
    const row = page.locator("footer details[data-part='touch-alerts']");
    await row.locator("summary").scrollIntoViewIfNeeded();
    await row.locator("summary").click();
    const feedSwitch = row.getByRole("button", { name: "Touch toasts from other covers" });
    await expect(feedSwitch).toHaveAttribute("aria-pressed", "false");
    await expect(feedSwitch).toHaveText("Touch toasts off");
    const list = row.locator("[data-part='touch-alerts-list'] li");
    await expect(list.filter({ hasText: "Sandbox: BTC short cover touched" })).toContainText("Sandbox pool · Simulated wick · Outside wallet · Devnet test funds");
    await expect(list.filter({ hasText: "SOL long cover touched · $40.00" })).toHaveCount(1);
    await expect(row.locator("[data-part='touch-alerts-count']")).toHaveText(/^[1-9]\d* live-pool touch(es)? from outside wallets\.$/);
    await expect(row.locator("[data-part='touch-alerts-test']")).toHaveText(/^\d+ touch(es)? on pools held only by Liqback's own test wallets: not listed\.$/);
    await shot(page, info, "trigger-touch-alerts", { viewport: true });
    await feedSwitch.click();
    await expect(feedSwitch).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => localStorage.getItem("liqback.alerts.v1"))).toBe('{"muted":false,"feed":true}');
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

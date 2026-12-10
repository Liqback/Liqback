import { expect, test, type Page, type Request } from "@playwright/test";
import { HOME_SIMPLE } from "../src/lib/config";
import {
  ACCEPT_REQUOTE,
  GETTING_FUNDS,
  activateKey,
  expectNoHorizontalOverflow,
  openAdjust,
  goToEarnYield,
  goToGetCovered,
  openDirectPools,
  openEarnFeed,
  pills,
  shot,
  trackPageErrors,
  tractionBar,
  waitForFundedWallet,
  walletBalance,
  YOU_GET,
} from "./helpers";
import { PHOENIX_FIXTURE_AUTHORITY } from "./paths";

/**
 * Resilience: this is the only suite that injects faults. It breaks one
 * dependency at a time at the browser's network edge (price feed, Solana RPC,
 * faucet) and checks the app stays honest and recovers. Everything that is not
 * deliberately broken is still the real thing.
 */

const isRpc = (r: Request) => r.method() === "POST" && (r.postData() ?? "").includes('"jsonrpc"');
const rpcMethod = (r: Request, method: string) => isRpc(r) && (r.postData() ?? "").includes(`"method":"${method}"`);

async function openQuote(page: Page) {
  await page.goto("/");
  await waitForFundedWallet(page);
  // DECLUTTER_SPEC §1.1: the choices sit behind Adjust, which stays open for the rest of the test.
  await openAdjust(page);
  await pills(page, "Cover window").getByRole("button", { name: "5 min" }).click();
  await pills(page, "Cover size").getByRole("button", { name: "50%" }).click();
  await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });
}

test.describe("resilience", () => {
  test("Phoenix stops answering: the price is marked delayed, nothing is quoted or armed, and it recovers", async ({ page }, info) => {
    test.setTimeout(4 * 60_000);
    const errors = trackPageErrors(page);
    let stalledAt = 0;
    let freshAt = 0; // when the real endpoint last answered with a fresh SOL price
    let last: { now: number; ticks?: Record<string, { ts?: number }>; ok: boolean } | null = null;
    await page.route("**/api/price?symbols=SOL,BTC,ETH", async (route) => {
      if (!stalledAt || !last) {
        const res = await route.fetch();
        last = await res.json();
        const solTs = last?.ticks?.SOL?.ts;
        // Fresh by the page's own rule (PRICE_STALE_MS, 20 s, in src/lib/engine/guards.ts).
        if (last && typeof solTs === "number" && last.now - solTs < 20_000) freshAt = Date.now();
        return route.fulfill({ response: res, json: last });
      }
      // Exactly what the server does when Phoenix stops: its last good tick, original timestamp, a clock that moves on.
      return route.fulfill({ json: { ...last, now: last.now + 45_000 + (Date.now() - stalledAt) } });
    });

    await openQuote(page);
    const activate = activateKey(page);
    await expect(activate).toBeEnabled();

    stalledAt = Date.now();
    const notice = page.locator("#instrument").getByRole("status");
    await expect(notice).toHaveText(/^Price delayed · Phoenix last answered \d+s ago\. Nothing is priced or armed until it is live again\.$/, { timeout: 15_000 });
    await expect(page.getByText(/^The SOL price is \d+s old: Phoenix has stopped answering\./)).toBeVisible();
    await expect(page.getByText("You pay")).toHaveCount(0);
    await expect(activate).toBeDisabled();
    // A key to ask again now. Asking a stalled Phoenix again changes nothing: still delayed, still nothing armed.
    const retry = page.locator("#instrument [data-part='feed-notice']").getByRole("button", { name: "Retry now" });
    await expect(retry).toBeEnabled();
    const asked = page.waitForRequest("**/api/price?symbols=SOL,BTC,ETH");
    await retry.click();
    await asked;
    await expect(notice).toHaveText(/^Price delayed · Phoenix last answered \d+s ago\./);
    await expect(activate).toBeDisabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "resilience-price-delayed");

    stalledAt = 0;
    const resumedAt = Date.now();
    // Phoenix is real from here. When it is slow the server waits on it (up to 8 s a read) and the page is
    // right to keep saying the price is delayed: in cycle 25's mobile run no answer came back for over 15 s.
    // What the page owes is the next step: once the server has a fresh price, the notice goes and pricing returns.
    await expect
      .poll(() => freshAt > resumedAt, { timeout: 120_000, message: "the real price endpoint answered with a fresh SOL price again" })
      .toBe(true);
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 30_000 });
    await expect(activate).toBeEnabled();
    expect(errors, "uncaught page errors").toEqual([]);
    // The page keeps polling the price, and the server can hold a poll up to 8 s on a slow Phoenix, so one can
    // still be inside this route when the test closes the page. Closing then waits on it and fails the test
    // from the handler (Dec 6, phone: every assertion above passed, then tearing down the context outlasted
    // the test timeout and the handler reported "Response has been disposed"; desktop the same day: "read
    // ECONNRESET" from this route's fetch). Playwright's own remedy:
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("no price at all on a cold load: says so, does not crash, then recovers", async ({ page }) => {
    const errors = trackPageErrors(page);
    let down = true;
    await page.route("**/api/price?**", async (route) => {
      if (!down) return route.continue();
      return route.fulfill({ status: 502, json: { ok: false, ticks: {}, pyth: false, source: "phoenix", now: Date.now() } });
    });
    await page.goto("/");
    await expect(page.locator("#instrument").getByText(/^Phoenix is not answering\. Retrying every 2 seconds/)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#instrument [data-part='feed-notice']").getByRole("button", { name: "Retry now" })).toBeEnabled();
    await expect(page.locator("#activate-key")).toHaveText(new RegExp(`^(Activate Liqback|Get test funds to activate|${GETTING_FUNDS})$`));
    await expect(page.locator("#activate-key")).toBeDisabled();
    await expect(page.getByText("You pay")).toHaveCount(0);

    down = false;
    await expect(page.locator("#instrument").getByText("Mark", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("rapid pill scrubbing settles on the last selection with a sane quote", async ({ page }) => {
    const errors = trackPageErrors(page);
    await openQuote(page);
    const win = pills(page, "Cover window");
    const size = pills(page, "Cover size");
    const trig = pills(page, "Cover trigger");
    // Hammer every control without waiting for any quote to land.
    for (let i = 0; i < 4; i++) {
      for (const w of ["15m", "1h", "24h", "5 min"]) await win.getByRole("button", { name: w, exact: true }).click({ noWaitAfter: true });
      for (const c of ["80%", "100%", "50%"]) await size.getByRole("button", { name: c }).click({ noWaitAfter: true });
      for (const t of ["−1%", "−2%", "Liquidation"]) {
        const pill = trig.getByRole("button", { name: t, exact: true });
        if (await pill.isEnabled()) await pill.click({ noWaitAfter: true });
      }
    }
    await win.getByRole("button", { name: "1h", exact: true }).click();
    await trig.getByRole("button", { name: "Liquidation" }).click();
    await size.getByRole("button", { name: "100%" }).click();

    for (const [group, label] of [
      [win, "1h"],
      [trig, "Liquidation"],
      [size, "100%"],
    ] as const) {
      await expect(group.getByRole("button", { pressed: true })).toHaveCount(1);
      await expect(group.getByRole("button", { pressed: true })).toHaveText(label);
    }

    const pay = page.getByText("You pay").locator("xpath=following-sibling::div[1]");
    const receive = page.getByText(YOU_GET).locator("xpath=following-sibling::div[1]");
    await expect(pay).toHaveText(/^\$\d[\d,]*\.\d{2}$/, { timeout: 60_000 });
    const margin = Number(((await page.locator("#instrument").getByText("Margin", { exact: true }).locator("xpath=following-sibling::div[1]").textContent()) ?? "").replace(/[$,]/g, ""));
    expect(margin).toBeGreaterThan(0);

    // 100% of the margin, unless the card says in words why it sells less.
    await expect
      .poll(
        async () => {
          const payout = Number(((await receive.textContent()) ?? "").replace(/[$,]/g, ""));
          const capped = (await page.getByText(/This pool is shallow|Cover is capped at/).count()) > 0;
          return capped ? payout > 0 && payout < margin : Math.abs(payout - margin) < 1.5;
        },
        { timeout: 60_000, message: "the quote must match the final selection (100% of margin) or explain its cap" },
      )
      .toBe(true);
    const card = page.locator("section.card").filter({ hasText: "Crash cover" });
    await expect(card).not.toContainText(/NaN|Infinity|undefined|null/);
    // The window's end, on the trigger sentence ("by 09:26"; "before 09:26:19" in the old layout).
    await expect(card.getByText(/(by|before) \d{1,2}:\d{2}/)).toBeVisible();
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a hidden tab stops polling the API and the RPC, and resumes when shown @desktop-only", async ({ page }) => {
    const api: string[] = [];
    let rpc = 0;
    page.on("request", (r) => {
      if (/\/api\/(price|keeper\/state|cover\/market|phoenix)/.test(r.url())) api.push(r.url());
      if (isRpc(r)) rpc++;
    });
    await openQuote(page);

    const setHidden = (hidden: boolean) =>
      page.evaluate((h) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);

    await setHidden(true);
    await page.waitForTimeout(2500); // let requests that were already in flight finish
    const apiBefore = api.length;
    const rpcBefore = rpc;
    await page.waitForTimeout(12_000); // six price intervals, four keeper intervals, one lookup interval
    expect(api.length - apiBefore, `API calls from a hidden tab: ${api.slice(apiBefore).join(", ")}`).toBe(0);
    expect(rpc - rpcBefore, "Solana RPC calls from a hidden tab").toBe(0);

    await setHidden(false);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => api.length - apiBefore, { timeout: 10_000 }).toBeGreaterThan(0);
  });

  test("RPC rate limit during Activate: retryable error, never a false ARMED; then a double-click sends exactly one swap @desktop-only", async ({ page }, info) => {
    test.setTimeout(6 * 60_000);
    const errors = trackPageErrors(page);
    await openQuote(page);
    const mine = page.getByRole("region", { name: "My policies" });
    const rowsBefore = await mine.getByRole("listitem").count();

    // 1. Solana RPC answers 429 to everything.
    let limited = true;
    await page.route(
      (url) => !url.pathname.startsWith("/api/") && url.origin !== new URL(page.url()).origin,
      async (route) => {
        if (limited && isRpc(route.request())) {
          return route.fulfill({ status: 429, headers: { "retry-after": "1" }, json: { jsonrpc: "2.0", error: { code: 429, message: "Too many requests" } } });
        }
        return route.continue();
      },
    );
    const activate = activateKey(page);
    await activate.click();
    const alert = page.locator("section.card").filter({ hasText: "Crash cover" }).getByRole("alert");
    await expect(alert).toHaveText(/Devnet RPC is rate-limiting\. Wait a few seconds and tap again\.|not visible on devnet yet|Devnet was slow to confirm/, { timeout: 120_000 });
    await expect(page.getByText("LIQBACK ARMED", { exact: true })).toHaveCount(0);
    // Said calmly, with the tap again as a key of its own beside the words.
    await expect(page.locator("section.card [data-part='activate-retry']").getByRole("button", { name: "Try again" })).toBeVisible();
    // Not stuck on "Arming…": the key is back on its idle label (the locator above only matches that label).
    // It is tappable again, with one honest exception: when no 5-minute pool was open, the tap itself opened
    // one. The card keeps the price that pool opened at while it reads it, for its first minute; a pool still
    // unread after that (the RPC is rate-limited) cannot be priced, so the card says so and the key waits.
    // (Which case a run gets depends on whether an earlier test's pool is still open.)
    const pricing = page.locator("section.card").filter({ hasText: "Crash cover" }).getByText("Pricing on pm-AMM…");
    await expect(activate).toBeVisible();
    await expect
      .poll(async () => (await activate.isEnabled()) || (await pricing.isVisible()), {
        message: "after a rate-limited attempt the key is either tappable or the card says it is still pricing",
      })
      .toBe(true);
    expect(await mine.getByRole("listitem").count()).toBe(rowsBefore);
    await shot(page, info, "resilience-rpc-limited");

    // 2. RPC is back. In both cases the quote returns and the key is tappable again without a reload.
    //    A double-click must send one transaction, and the wallet cannot be swapped under it.
    //    (Cycle 25: the next lookup found the pool the first tap opened and the card dropped its quote to
    //    read it; the key went dark for that moment and this double-click landed in it. It keeps the price now.)
    limited = false;
    await expect(activate).toBeEnabled({ timeout: 90_000 });
    const swaps: string[] = [];
    page.on("request", (r) => {
      if (rpcMethod(r, "sendTransaction")) swaps.push(r.url());
    });
    await activate.dblclick();
    await page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']").click();
    const wallet = page.getByRole("dialog", { name: "Burner wallet" });
    await expect(wallet.getByText("A transaction is in flight. Wallet changes unlock when it lands.")).toBeVisible({ timeout: 20_000 });
    await expect(wallet.getByRole("button", { name: "Reset wallet" })).toBeDisabled();
    await expect(wallet.getByRole("button", { name: "Connect wallet" })).toBeDisabled();

    const armed = page.getByText("LIQBACK ARMED", { exact: true });
    const accept = page.getByRole("button", { name: ACCEPT_REQUOTE }).first();
    await expect(armed.or(accept).first()).toBeVisible({ timeout: 150_000 });
    if (await accept.isVisible()) {
      await page.keyboard.press("Escape");
      await accept.dblclick();
    }
    await expect(armed).toBeVisible({ timeout: 150_000 });
    expect(swaps.length, "sendTransaction calls for one double-clicked Activate").toBe(1);
    await expect.poll(() => mine.getByRole("listitem").count()).toBe(Math.min(4, rowsBefore + 1));
    await expect(alert).toHaveCount(0);

    // The lock releases once the transaction has landed.
    if (!(await wallet.isVisible())) await page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']").click();
    await expect(wallet.getByRole("button", { name: "Reset wallet" })).toBeEnabled();
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("RPC rate limit while the balance refreshes: nothing is thrown at the page, and the balance comes back @desktop-only", async ({ page }) => {
    test.setTimeout(3 * 60_000);
    const errors = trackPageErrors(page);
    await page.goto("/");
    const before = await waitForFundedWallet(page);

    let limited = true;
    await page.route(
      (url) => !url.pathname.startsWith("/api/") && url.origin !== new URL(page.url()).origin,
      async (route) => {
        if (limited && isRpc(route.request())) {
          return route.fulfill({ status: 429, headers: { "retry-after": "1" }, json: { jsonrpc: "2.0", error: { code: 429, message: "Connection rate limits exceeded" } } });
        }
        return route.continue();
      },
    );
    await page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']").click();
    const wallet = page.getByRole("dialog", { name: "Burner wallet" });
    // The same un-awaited refresh that follows every buy, claim, exit and deposit.
    await wallet.getByRole("button", { name: "Refresh balances" }).click();
    // The RPC client retries a 429 for about 8 s before it gives up; the app waits 4 s and tries once more.
    // Wait past both, so a rejection from either attempt would have reached the page by now.
    await page.waitForTimeout(24_000);
    expect(errors, "a rate-limited balance refresh must not throw at the page").toEqual([]);
    // The last known balance stays on screen: a failed read is not shown as an empty wallet.
    expect(await walletBalance(page)).toBe(before);

    limited = false;
    await wallet.getByRole("button", { name: "Refresh balances" }).click();
    await expect.poll(() => walletBalance(page), { timeout: 30_000 }).toBe(before);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("faucet rate limit: a funded wallet keeps working; a new one is funded lazily and gets calm copy, Liqback's test funds and a retry @desktop-only", async ({ page, browser, baseURL }, info) => {
    const refuse = (p: Page) =>
      p.route(/\/api\/faucet/, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 429, headers: { "retry-after": "2400", "access-control-allow-origin": "*" }, json: { error: "Rate limit exceeded" } })
          : route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } }),
      );

    // Funded wallet: the faucet being closed changes nothing.
    await refuse(page);
    await openQuote(page);
    await expect(activateKey(page)).toBeEnabled();

    // Brand-new wallet in a clean browser. Funding is lazy (FINAL_SWEEP P2-3): the page load asks the faucet nothing.
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, storageState: { cookies: [], origins: [] } });
    const fresh = await context.newPage();
    const errors = trackPageErrors(fresh);
    await refuse(fresh);
    let faucetPosts = 0;
    fresh.on("request", (r) => {
      if (/\/api\/faucet/.test(r.url()) && r.method() === "POST") faucetPosts += 1;
    });
    // Liqback's own test funds are e2e/faucet-fallback.spec.ts; this fresh wallet must never be funded by a keeper.
    await fresh.route("**/api/cover/faucet", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Not part of this spec." } }));
    await fresh.goto("/");
    await expect(fresh.getByText("You pay")).toBeVisible({ timeout: 90_000 });
    expect(faucetPosts, "a page load asked Predict's faucet").toBe(0);

    // The first tap asks; the faucet refuses; the card says why, with the way past it beside the key.
    await fresh.getByRole("button", { name: /Try it now/ }).click();
    const notice = fresh.locator("[data-part='wallet-funding']");
    await expect(notice).toContainText("Predict's test-money faucet is busy.", { timeout: 90_000 });
    expect(faucetPosts).toBe(1);
    // Finding 6: the card's one key gets Liqback's test funds (not part of this spec); the notice only says why.
    await expect(fresh.locator("#activate-key")).toHaveText("Get test funds to activate");
    await expect(fresh.locator("#activate-key")).toBeEnabled();
    // The rest of the page is alive: live price, chart, quote.
    await expect(fresh.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
    await expect(fresh.getByText("You pay")).toBeVisible();

    // The wallet menu: waiting (not "Not funded"), Liqback's test funds, and a retry that really asks the faucet again.
    await fresh.locator("header button[aria-haspopup='dialog'][data-tour='wallet']").click();
    const wallet = fresh.getByRole("dialog", { name: "Burner wallet" });
    await expect(wallet.getByText("Waiting for faucet")).toBeVisible();
    await expect(wallet.getByRole("button", { name: "Get test funds from Liqback" })).toBeVisible();
    const askedAgain = fresh.waitForRequest((r) => /\/api\/faucet/.test(r.url()) && r.method() === "POST", { timeout: 30_000 });
    await wallet.getByRole("button", { name: "Retry funding" }).click();
    await askedAgain;
    // Refused again, as it would be for an hour: still calm, still offering the way past it.
    await expect(notice).toContainText("Predict's test-money faucet is busy.", { timeout: 30_000 });
    await expect(fresh.locator("#activate-key")).toBeEnabled();
    await shot(fresh, info, "resilience-faucet-limited");
    expect(errors, "uncaught page errors").toEqual([]);
    await context.close();
  });

  test("three keeper ticks at once: all answer, none resolves a pool twice @desktop-only", async ({ request }) => {
    const hit = async () => {
      const r = await request.post("/api/keeper/tick", { timeout: 60_000 });
      return { status: r.status(), body: (await r.json()) as { ok: boolean; resolved?: string[] } };
    };
    const first = await Promise.all([hit(), hit(), hit()]);
    for (const r of first) {
      expect(r.status).toBe(200);
      expect(r.body.ok).toBe(true);
    }
    const resolvedOnce = new Set(first.flatMap((r) => r.body.resolved ?? []));
    const again = await hit();
    expect(again.status).toBe(200);
    for (const name of again.body.resolved ?? []) expect(resolvedOnce.has(name), `${name} resolved twice`).toBe(false);

    const state = await request.get("/api/keeper/state");
    expect(state.status()).toBe(200);
    const price = await request.get("/api/price?symbols=SOL");
    expect(price.status()).toBe(200);
    expect(((await price.json()) as { ok: boolean }).ok).toBe(true);
  });

  // Found by a real run: the hosted keeper was unreachable for a few seconds, the state route answered
  // 502 `{ ok: false, error }`, and the page used that body as state and crashed to "Application error".
  test("the keeper drops out mid-session: the page keeps its last state, says it is retrying, and recovers", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    let down = false;
    let refused = 0;
    await page.route("**/api/keeper/state", (route) => {
      if (!down) return route.continue();
      refused++;
      // Exactly what the route returns when the keeper worker cannot be reached.
      return route.fulfill({ status: 502, json: { ok: false, error: "keeper worker unreachable (fetch failed)" } });
    });

    await openQuote(page);
    const policies = tractionBar(page).getByText("COVERS", { exact: true }).locator("xpath=following-sibling::dd[1]");
    await expect(policies).toHaveText(/^\d+$/);
    const before = await policies.textContent();
    const wide = (page.viewportSize()?.width ?? 0) >= 640;
    const keeperStatus = page.locator("header").getByText("KEEPER", { exact: true }).locator("xpath=following-sibling::dd[1]");
    if (wide) await expect(keeperStatus).toHaveText("LIVE", { timeout: 30_000 });

    down = true;
    await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
    // Still the app, still the last numbers, still a quote: not the framework's error line.
    await expect(page.getByText(/Application error/)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(policies).toHaveText(before as string);
    await expect(page.getByText("You pay")).toBeVisible();
    if (wide) await expect(keeperStatus).toHaveText("RETRYING");
    // The cover card says it too, calmly, with a key to ask again now.
    const keeperNotice = page.locator("[data-part='keeper-notice']");
    await expect(keeperNotice).toContainText("The keeper is not answering right now.");
    await expect(keeperNotice.getByRole("button", { name: "Retry now" })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "resilience-keeper-unreachable");

    down = false;
    if (wide) await expect(keeperStatus).toHaveText("LIVE", { timeout: 30_000 });
    await expect(page.getByText("You pay")).toBeVisible();
    await expect(keeperNotice).toHaveCount(0, { timeout: 30_000 });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the keeper runs low on devnet SOL: the header stops saying LIVE and says what it can no longer do", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    let sol: number | null = null;
    await page.route("**/api/keeper/state", async (route) => {
      if (sol == null) return route.continue();
      // The keeper's own answer, with only its SOL balance changed.
      const res = await route.fetch();
      const json = (await res.json()) as Record<string, unknown>;
      return route.fulfill({ response: res, json: { ...json, keeperSol: sol } });
    });

    await openQuote(page);
    const wide = (page.viewportSize()?.width ?? 0) >= 640;
    // On a phone the status is not shown; what it would say is still checked.
    const status = page.locator("[data-part='keeper-status']");
    await expect(status).toHaveText("LIVE", { timeout: 30_000 });
    await expect(status).not.toHaveAttribute("title", /.+/);

    // Close to the 1 SOL reserve (under 2): pools still open and fees are still paid.
    sol = 1.21;
    await expect(status).toHaveText("LOW ON SOL", { timeout: 30_000 });
    await expect(status).toHaveAttribute("title", /holds 1\.210 devnet SOL\. It still opens pools and pays new wallets' fees, but it is close to its 1 SOL reserve\./);
    if (wide) await expect(status).toBeVisible();
    await expect(page.getByText("You pay")).toBeVisible();

    // Under the 1 SOL reserve: a first tap would be refused.
    sol = 0.85;
    await expect(status).toHaveText("OUT OF SOL", { timeout: 30_000 });
    await expect(status).toHaveAttribute("title", /holds 0\.850 devnet SOL, under its 1 SOL reserve\. It still watches and settles open pools, but it cannot open a new one or pay a new wallet's fees\./);
    await expect(page.getByText(/Application error/)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "resilience-keeper-low-sol");

    sol = null;
    await expect(status).toHaveText("LIVE", { timeout: 30_000 });
    expect(errors, "uncaught page errors").toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("the keeper cannot open a new pool: the card says so before the tap, not after it", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    let sol: number | null = null;
    await page.route("**/api/keeper/state", async (route) => {
      if (sol == null) return route.continue();
      // The keeper's own answer, with only its SOL balance changed.
      const res = await route.fetch();
      const json = (await res.json()) as Record<string, unknown>;
      return route.fulfill({ response: res, json: { ...json, keeperSol: sol } });
    });
    // The keeper's real find-only answers, by the cover asked about.
    const lookups: Array<{ duration?: string; movePct?: number; ok?: boolean; code?: string }> = [];
    page.on("response", async (r) => {
      if (new URL(r.url()).pathname !== "/api/cover/market" || r.request().method() !== "POST") return;
      const asked = (r.request().postDataJSON() ?? {}) as { duration?: string; movePct?: number; findOnly?: boolean };
      if (!asked.findOnly) return;
      const body = (await r.json().catch(() => null)) as { ok?: boolean; code?: string } | null;
      lookups.push({ duration: asked.duration, movePct: asked.movePct, ok: body?.ok, code: body?.code });
    });

    await openQuote(page);
    const pay = page.getByText("You pay");
    const notice = page.getByText(/^No cover pool is open for this window and trigger, and the keeper is out of devnet SOL/);
    const key = activateKey(page);

    // Under the 1 SOL reserve.
    sol = 0.85;
    await expect(page.locator("[data-part='keeper-status']")).toHaveText("OUT OF SOL", { timeout: 30_000 });
    // A cover nobody buys in the test runs, so the keeper has no pool open for it: 24h, 2% move.
    await pills(page, "Cover window").getByRole("button", { name: "24h" }).click();
    await pills(page, "Cover trigger").getByRole("button", { name: /^−2%$/ }).click();
    const asked = () => [...lookups].reverse().find((l) => l.duration === "24h" && l.movePct === 2);
    await expect.poll(() => asked()?.code ?? (asked()?.ok ? "ok" : null), { timeout: 45_000 }).not.toBeNull();

    if (asked()?.code === "not-found") {
      await expect(notice).toBeVisible({ timeout: 15_000 });
      await expect(notice).toContainText("A pool that is already open can still be joined");
      await expect(pay).toHaveCount(0);
      await expect(key).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      await shot(page, info, "resilience-no-new-pool");
    } else {
      // Someone has a pool open for exactly this cover: joining it costs the keeper nothing, so it still sells.
      expect(asked()?.ok, "the keeper's answer for 24h / 2%").toBe(true);
      await expect(notice).toHaveCount(0);
      await expect(pay).toBeVisible();
      info.annotations.push({ type: "no-new-pool", description: "a 24h / 2% pool was open: checked that it still sells instead" });
    }

    // Earn Yield offers to open the sandbox pool only when nothing is open; then it says why it cannot.
    await goToEarnYield(page);
    await openDirectPools(page);
    const empty = page.getByRole("heading", { name: "No open pools right now." });
    // A pool card's key: "Enter an amount" until a deposit size is typed or picked (DECLUTTER_SPEC §8.5), then "Deposit $N USDC".
    const anyDeposit = page
      .locator("details[data-part='direct-pools'] section.card")
      .getByRole("button", { name: /^(Deposit \$[\d,]+(\.\d{2})? USDC|Enter an amount)$/ })
      .first();
    await expect(empty.or(anyDeposit)).toBeVisible({ timeout: 60_000 });
    if (await empty.isVisible()) {
      await expect(page.getByRole("button", { name: "Open the SOL sandbox pool" })).toBeDisabled();
      await expect(page.locator("[data-part='no-demo-pool']")).toHaveText("The keeper is out of devnet SOL, so it cannot open the SOL sandbox pool right now.");
    } else {
      await expect(page.locator("[data-part='no-demo-pool']")).toHaveCount(0);
      info.annotations.push({ type: "no-demo-pool", description: "pools were open, so Earn Yield did not offer to open one" });
    }
    await goToGetCovered(page);

    // The keeper has SOL again: the same cover is priced and can be bought.
    sol = null;
    await expect(page.locator("[data-part='keeper-status']")).toHaveText("LIVE", { timeout: 30_000 });
    await expect(notice).toHaveCount(0, { timeout: 30_000 });
    await expect(pay).toBeVisible({ timeout: 30_000 });
    await expect(key).toBeEnabled({ timeout: 30_000 });
    expect(errors, "uncaught page errors").toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("the keeper flags a test wallet's trade: its feed row is marked a test wallet, not counted, and only that row", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    let mode: "first" | "none" | null = null;
    await page.route("**/api/keeper/state", async (route) => {
      if (mode == null) return route.continue();
      // The keeper's own answer, with only the `test` flag on its feed events set here:
      // on the first row the feed shows, or on none. Every trade stays a real one.
      const res = await route.fetch();
      const json = (await res.json()) as { keeper: string | null; events?: Array<Record<string, unknown>> };
      let flagged = false;
      const events = (json.events ?? []).map((e) => {
        const { test: _was, ...rest } = e;
        if (mode === "first" && !flagged && e.wallet !== json.keeper) {
          flagged = true;
          return { ...rest, test: true };
        }
        return rest;
      });
      return route.fulfill({ response: res, json: { ...json, events } });
    });

    // HOME_SIMPLE takes the feed off Get Covered; the same card is under Advanced on Earn Yield.
    if (HOME_SIMPLE) await openEarnFeed(page);
    else await openQuote(page);
    const feed = page.locator("[data-part='policy-feed']");
    const rows = feed.locator("li");
    // DECLUTTER_SPEC §5.3: the section is labelled once ("Sandbox · test wallets") and a row carries a chip only
    // where it differs. Every row still says exactly what it is: `data-test-wallet` on the flagged row and on
    // no other. On a sandbox pool the reason is the row's own title (the section's label is the visible one);
    // off a sandbox pool the row keeps its visible "test wallet · not counted" chip.
    const flagged = feed.locator("li[data-test-wallet='true']");
    const tags = feed.locator("[data-part='feed-test-tag']");
    const NOT_COUNTED = /own test wallets\. Its trades are real devnet transactions, but the traction counts leave them out\./;
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });
    const chip = feed.locator("[data-part='feed-section-chip']");
    await expect(chip).toHaveText("Sandbox · test wallets");
    await expect(chip).toHaveAttribute("title", /Sandbox pools and Liqback's own test wallets are real devnet transactions, but the traction counts leave them out\./);

    mode = "first";
    await expect(flagged).toHaveCount(1, { timeout: 30_000 });
    await expect(rows.first()).toHaveAttribute("data-test-wallet", "true");
    if ((await rows.first().getAttribute("data-pool")) === "sandbox") {
      await expect(rows.first()).toHaveAttribute("title", NOT_COUNTED);
      await expect(tags).toHaveCount(0);
    } else {
      await expect(tags).toHaveCount(1);
      await expect(rows.first().locator("[data-part='feed-test-tag']")).toHaveText("test wallet · not counted");
      await expect(tags.first()).toHaveAttribute("title", NOT_COUNTED);
    }
    await feed.scrollIntoViewIfNeeded();
    await expect(chip).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "resilience-feed-test-wallet", { viewport: true });

    // A trade the keeper does not flag carries no mark and no tag.
    mode = "none";
    await expect(flagged).toHaveCount(0, { timeout: 30_000 });
    await expect(tags).toHaveCount(0);
    await expect(rows.first()).toBeVisible();
    expect(errors, "uncaught page errors").toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a position at its liquidation buffer: the page says why it cannot be covered, and the answer is not an HTTP error", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    // The browser's SOL price, 6% above the real one, from the first load. The idle demo position
    // opens there, so its liquidation line (4% under its entry) sits about 1.8% above the real price.
    // The keeper prices from its own Phoenix read, so its answer is real: this cannot be covered.
    // Lookups only (findOnly): nothing is bought and no pool is opened.
    const LIFT = 1.06;
    let lifted = true;
    await page.route(
      (url) => url.pathname === "/api/price",
      async (route) => {
        if (!lifted) return route.continue();
        const res = await route.fetch();
        const json = (await res.json()) as {
          ticks?: Record<string, { mark: number; oracle: number | null }>;
          history?: Array<{ mark: number }>;
        };
        const sol = json.ticks?.SOL;
        const ticks = sol
          ? { ...json.ticks, SOL: { ...sol, mark: sol.mark * LIFT, oracle: typeof sol.oracle === "number" ? sol.oracle * LIFT : sol.oracle } }
          : json.ticks;
        const history = json.history?.map((c) => ({ ...c, mark: c.mark * LIFT }));
        return route.fulfill({ response: res, json: { ...json, ticks, ...(history ? { history } : {}) } });
      },
    );
    // What the cover lookup answers. A 4xx here is a red "Failed to load resource" line in the
    // browser console, and the page asks again every 10 seconds. The console event names the failing
    // URL as its location, so the red line itself is checked too, not only the status.
    const lookups: Array<{ status: number; code?: string; error?: string }> = [];
    page.on("response", async (r) => {
      if (new URL(r.url()).pathname !== "/api/cover/market" || r.request().method() !== "POST") return;
      const body = (await r.json().catch(() => null)) as { code?: string; error?: string } | null;
      lookups.push({ status: r.status(), code: body?.code, error: body?.error });
    });
    const redLines: string[] = [];
    page.on("console", (m) => {
      const at = m.location().url;
      if (m.type() === "error" && m.text().startsWith("Failed to load resource") && at && new URL(at).pathname === "/api/cover/market") {
        redLines.push(m.text());
      }
    });

    await page.goto("/");
    await openAdjust(page);
    await pills(page, "Cover window").getByRole("button", { name: "5 min" }).click();
    await pills(page, "Cover trigger").getByRole("button", { name: "Liquidation" }).click();
    const reason = page.getByText("Price is already at the liquidation buffer.");
    await expect(reason).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("You pay")).toHaveCount(0);
    // Asked again ten seconds later: the same answer, and still not an error.
    await expect.poll(() => lookups.filter((l) => l.code === "uninsurable").length, { timeout: 45_000 }).toBeGreaterThanOrEqual(2);
    const refused = lookups.filter((l) => l.code === "uninsurable");
    expect(refused.map((l) => l.status), "a refusal the page shows is an answer, not an HTTP error").toEqual(refused.map(() => 200));
    expect(refused[0].error).toBe("Price is already at the liquidation buffer.");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "resilience-at-liq-buffer");

    // The browser's price is the real one again: the idle demo position re-opens there and is priced.
    lifted = false;
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 60_000 });
    await expect(reason).toHaveCount(0);
    expect(lookups.filter((l) => l.status >= 400), "no lookup answered with an error status").toEqual([]);
    expect(redLines, "red console lines for the cover lookup").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("the keeper is unreachable on a cold load: the page renders, then fills in when it answers", async ({ page }) => {
    const errors = trackPageErrors(page);
    let down = true;
    await page.route("**/api/keeper/state", (route) =>
      down ? route.fulfill({ status: 502, json: { ok: false, error: "keeper worker unreachable (fetch failed)" } }) : route.continue(),
    );
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const unavailable = tractionBar(page).locator("[data-part='traction-unavailable']");
    const policies = tractionBar(page).getByText("COVERS", { exact: true }).locator("xpath=following-sibling::dd[1]");
    // Nothing is known yet, and nothing is invented: the bar says unavailable, never a zero.
    await expect(unavailable).toHaveText("unavailable", { timeout: 30_000 });
    await expect(policies).toHaveCount(0);
    await page.waitForTimeout(4000);
    await expect(page.getByText(/Application error/)).toHaveCount(0);
    await expect(unavailable).toHaveText("unavailable");
    await expect(policies).toHaveCount(0);

    down = false;
    await expect(policies).toHaveText(/^\d+$/, { timeout: 30_000 });
    await expect(unavailable).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  // The keeper's live list carries its newest 80 pools. Past that, an older policy page used to read
  // "Unknown pool" and lose its proof. Here one real resolved pool is taken out of the live list, exactly
  // as ageing out would; the lookup the page falls back on is the real one, against the real keeper.
  test("a pool too old for the live list: its page still shows the pool, its resolution and the transactions", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    type Pool = { pda: string; strike: number; resolved: { side: "yes" | "no"; sig: string | null } | null; createSig?: string };
    const live = (await (await page.request.get("/api/keeper/state")).json()) as { markets: Pool[] };
    const target = live.markets.find((m) => m.resolved?.sig && m.createSig);
    expect(target, "a resolved pool with its signatures on record").toBeTruthy();
    const pool = target as Pool;

    let listsWithoutIt = 0;
    await page.route("**/api/keeper/state", async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { markets?: Pool[] };
      if (!Array.isArray(body.markets)) return route.fulfill({ response: res, json: body });
      listsWithoutIt++;
      return route.fulfill({ response: res, json: { ...body, markets: body.markets.filter((m) => m.pda !== pool.pda) } });
    });
    const lookups: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/keeper/market?pda=")) lookups.push(new URL(r.url()).searchParams.get("pda") ?? "");
    });

    await page.goto(`/cover/${pool.pda}`);
    const proof = page.locator("main");
    await expect(proof.getByText(pool.resolved?.side === "yes" ? "Resolved YES — touched" : "Resolved NO — not touched")).toBeVisible({ timeout: 30_000 });
    await expect(proof.getByText("Unknown pool")).toHaveCount(0);
    await expect(proof.getByRole("heading", { level: 1 })).toContainText("touch");
    // D7: the pool's end with its zone and date, as /safety prints times, for a reader elsewhere or later.
    await expect(proof.getByRole("heading", { level: 1 })).toHaveText(/ before \d{1,2}:\d{2} [AP]M C[SD]T, [A-Z][a-z]{2} \d{1,2}\?$/);
    await expect(proof.getByRole("link", { name: /createMarket/ })).toBeVisible();
    await expect(proof.getByRole("link", { name: /resolveMarket/ })).toHaveAttribute("href", new RegExp(pool.resolved?.sig as string));
    // The pool really was missing from the list the page was given, and the page really asked for it by address.
    expect(listsWithoutIt).toBeGreaterThan(0);
    expect(lookups).toContain(pool.pda);
    // A resolved pool never changes: it is asked for once, not on every refresh of the list.
    await page.waitForTimeout(8000);
    expect(lookups.filter((p) => p === pool.pda).length).toBeLessThanOrEqual(2);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "resilience-aged-out-pool");

    // An address the keeper has never seen says "Pool not found", with no explorer link to it, and is not
    // asked for again and again.
    const made = "11111111111111111111111111111111";
    await page.goto(`/cover/${made}`);
    await expect(page.locator("main").getByRole("heading", { level: 1, name: "Pool not found" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("main a[href*='solscan.io']")).toHaveCount(0);
    expect(lookups).toContain(made);
    // An id that is not an address at all is a real 404, before anything is read.
    const junk = await page.request.get("/cover/not-a-pool");
    expect(junk.status()).toBe(404);
    expect(await junk.text()).toContain("Pool not found");
    expect(await junk.text()).not.toContain("solscan.io/account/not-a-pool");
    expect(errors, "uncaught page errors").toEqual([]);
    // The list is polled every three seconds through the route above. One caught mid-flight when the
    // test ends would be reported as an error in whichever test runs next.
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("Phoenix turns a wallet read away: the page says it is reading again, and does, with no second tap", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    // Exactly what the route answers when Phoenix says "slow down" and there is no earlier read to show.
    const busy = {
      status: 429,
      headers: { "retry-after": "1" },
      json: { ok: false, authority: PHOENIX_FIXTURE_AUTHORITY, error: "Phoenix is busy. Reading again in a few seconds.", retrying: true, retryInSecs: 1 },
    };
    let refuse = 2;
    const refusedAt: number[] = [];
    await page.route("**/api/phoenix/position**", (route) => {
      if (refuse <= 0) return route.continue();
      refuse--;
      refusedAt.push(Date.now());
      return route.fulfill(busy);
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Paste Phoenix wallet" }).click();
    await page.getByRole("textbox", { name: "Phoenix trader wallet address" }).fill(PHOENIX_FIXTURE_AUTHORITY);
    const read = page.getByRole("button", { name: "Read" });
    await read.click();

    const instrument = page.locator("#instrument");
    const waiting = instrument.locator("[data-part='live-retrying']");
    // A wait, said as one: a status line, not the red of a failure, and no instruction to try again.
    await expect(waiting).toHaveText("Phoenix is busy. Reading again in a few seconds.");
    await expect(waiting).toHaveAttribute("role", "status");
    await expect(waiting).not.toHaveClass(/text-red/);
    await expect(instrument.getByText(/try again|could not read/i)).toHaveCount(0);
    await shot(page, info, "resilience-phoenix-busy");

    // Nobody taps anything from here on.
    const rows = instrument.getByRole("listitem");
    const none = instrument.getByText(/^No open SOL, BTC or ETH perps on /);
    await expect(rows.first().or(none)).toBeVisible({ timeout: 60_000 });
    await expect(waiting).toHaveCount(0);
    expect(refusedAt.length, "both refusals were served").toBe(2);
    // Asked again in about three seconds, not on the usual ten-second round.
    const gap = refusedAt[1] - refusedAt[0];
    expect(gap).toBeGreaterThanOrEqual(2500);
    expect(gap).toBeLessThan(8000);

    // With a list on screen, a poll that is turned away changes nothing the trader can see.
    const count = await rows.count();
    if (count > 0) {
      await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible();
      const heading = ((await instrument.getByRole("heading", { level: 2 }).textContent()) ?? "").trim();
      refusedAt.length = 0;
      refuse = 3;
      await expect.poll(() => refusedAt.length, { timeout: 45_000 }).toBe(3);
      await expect(rows).toHaveCount(count);
      await expect(waiting).toHaveCount(0);
      await expect(instrument.getByText(/could not read|Phoenix is busy/i)).toHaveCount(0);
      await expect(instrument.getByRole("heading", { level: 2 })).toHaveText(heading);
      await expect(instrument.getByRole("heading", { name: "No position selected" })).toHaveCount(0);
    } else {
      info.annotations.push({ type: "phoenix busy", description: "the fixture trader has no open position: the kept-list half was not exercised" });
    }
    await expectNoHorizontalOverflow(page);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

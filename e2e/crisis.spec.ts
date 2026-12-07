import { expect, test, type Page } from "@playwright/test";
import { activate, expectNoHorizontalOverflow, openFold, ORANGE, pickCheapestCover, pills, positionStat, shot, SOLSCAN_DEVNET_TX, trackPageErrors, waitForFundedWallet } from "./helpers";
import { blockFunding, crisisState, editKeeperState, SYMS } from "./fixtures";

/**
 * FINAL_SWEEP §3 acceptance (J1–J5), on a replayed circuit breaker so the suite never waits on the
 * market: the page is told every asset is paused (./fixtures `crisisState`, the Dec 6 6:31 AM CST
 * shape), while every buy, wick and claim still goes to the live devnet keeper, whose sandbox runs
 * during a circuit breaker (DEMO_IN_CRISIS, devnet profile only). Desktop and phone.
 */

const TITLE = "Circuit breaker on — Airbag's safety system is working";
const SANDBOX_BADGE = "SANDBOX · runs during the circuit breaker · test mUSDC · simulated wick";
const RED = ["rgb(220, 38, 38)", "rgb(248, 113, 113)"];

const banner = (page: Page) => page.locator("[data-part='crisis-banner']");

async function expectCalmBanner(page: Page) {
  const b = banner(page);
  await expect(b).toBeVisible({ timeout: 30_000 });
  await expect(b).toHaveAttribute("role", "status");
  await expect(b).toContainText(TITLE);
  await expect(b.locator("[data-part='crisis-shield']")).toBeVisible();
  // A phone opens it as two lines and a Details button, so the page's first screen stays in sight.
  const details = b.getByRole("button", { name: "Details" });
  if (await details.isVisible()) {
    await expect(b.locator("[data-part='crisis-summary']")).toHaveText("New cover on SOL, BTC and ETH is paused. Details");
    await details.click();
    await expect(b.getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-expanded", "true");
  }
  // The trigger and its time, the pulls and how fast, from the keeper's crisis record.
  await expect(b.locator("[data-part='crisis-body']")).toContainText(/^BTC moved 5\.4% in 60 min at \d{1,2}:\d{2} [AP]M CST; ETH volatility hit 2\.1× normal at /);
  await expect(b.locator("[data-part='crisis-body']")).toContainText("Within 28 s the keeper withdrew its liquidity from 12 pools and paused new cover on SOL, BTC and ETH");
  await expect(b.locator("[data-part='crisis-body']")).toContainText("Covers already bought keep tracking and settle as usual.");
  for (const s of SYMS) await expect(b.locator(`[data-regime='${s}']`)).toHaveText(new RegExp(`^${s} ■ Paused · `));
  await expect(b.locator("[data-regime='ETH']")).toHaveText("ETH ■ Paused · 2.1× · cooling");
  await expect(b.getByRole("link", { name: "See what happened", exact: true })).toHaveAttribute("href", "/safety#crisis-log");
  await expect(b.getByRole("link", { name: "Try the full flow in the sandbox" })).toBeVisible();
  // Calm: an orange rule, never red, and no red text anywhere in it.
  expect(await b.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(ORANGE);
  const colors = await b.evaluate((el) => [...el.querySelectorAll("*")].map((n) => getComputedStyle(n).color));
  for (const c of colors) expect(RED, "nothing in the banner is red").not.toContain(c);
}

test.describe("circuit breaker (FINAL_SWEEP §3)", () => {
  test("one calm banner on every page, with the trigger, the pulls and a chip per asset", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    await editKeeperState(page, (b) => crisisState(b));
    for (const path of ["/", "/earn", "/safety", "/stats", "/replay"]) {
      await page.goto(path);
      await expectCalmBanner(page);
      await expectNoHorizontalOverflow(page);
    }
    await page.goto("/");
    await expectCalmBanner(page);
    // The Risk rules panel: the same chips, and the calm pause line instead of three raw ones.
    const panel = page.locator("[data-part='risk-rules']");
    // DECLUTTER_SPEC RR1: the panel is a row that opens on a tap (and starts open while a pause is on).
    await openFold(panel);
    for (const s of SYMS) await expect(panel.locator(`[data-regime='${s}']`)).toHaveText(new RegExp(`^${s} ■ Paused · `));
    await expect(panel.locator("[data-risk='pause'] dd")).toHaveText(/^Circuit breaker on SOL, BTC and ETH: new cover there is paused while the market moves too fast\. Covers already bought keep tracking and settle as usual\./);
    await shot(page, info, "crisis-banner");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  for (const variant of [
    { tag: "@desktop-only", claim: true, timeout: 15 * 60_000 },
    { tag: "@mobile-only", claim: false, timeout: 6 * 60_000 },
  ]) {
    test(`the sandbox runs during the circuit breaker: buy, simulated wick, payout locked${variant.claim ? ", claimed at expiry" : ""} ${variant.tag}`, async ({ page }, info) => {
      test.setTimeout(variant.timeout);
      const errors = trackPageErrors(page);
      await editKeeperState(page, (b) => crisisState(b));
      await page.goto("/");
      await expectCalmBanner(page);
      await banner(page).getByRole("link", { name: "Try the full flow in the sandbox" }).click();
      const instrument = page.locator("#instrument");
      await expect(instrument).toBeInViewport();
      await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
      await expect(instrument.locator("[data-part='simulated-label']")).toBeVisible();

      await waitForFundedWallet(page);
      const { payout } = await pickCheapestCover(page);
      const quote = page.locator("#cover-quote");
      await expect(quote.locator("[data-part='sandbox-crisis']")).toHaveText(SANDBOX_BADGE);
      await expect(quote).toContainText("Sandbox price (model, no live liquidity)");
      await shot(page, info, "crisis-sandbox-quote");

      const coverTx = await activate(page);
      info.annotations.push({ type: "cover tx", description: coverTx });
      // In the cover card: the home page's story panel shows the same label on its example ticket.
      const held = page.locator("#cover-quote").getByText("Payout if touched").locator("xpath=following-sibling::dd[1]");
      await expect(held).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
      expect(Number(((await held.textContent()) ?? "").replace(/[$,]/g, ""))).toBeGreaterThanOrEqual(payout * 0.97);

      const keeperAnswer = page.waitForResponse((r) => r.url().endsWith("/api/sim/wick") && r.request().method() === "POST", { timeout: 90_000 });
      await page.getByRole("button", { name: /^Simulate [+-]\d+% Scam Wick$/}).click();
      expect((await keeperAnswer).status(), "the keeper took the wick during the circuit breaker").toBe(200);
      await expect(instrument.locator("[data-part='payout-locked']")).toContainText("AIRBAG DEPLOYED — PAYOUT LOCKED", { timeout: 5_000 });
      await shot(page, info, "crisis-sandbox-locked");

      if (variant.claim) {
        const claim = page.locator("section.card").getByRole("button", { name: /^Claim \$[\d,.]+$/ }).first();
        await expect(claim).toBeEnabled({ timeout: 9 * 60_000 });
        await claim.click();
        await expect(page.getByText(/claimed to your wallet for a/)).toBeVisible({ timeout: 120_000 });
        await expect(page.getByRole("link", { name: /^claim tx [1-9A-HJ-NP-Za-km-z]{6}…/ })).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
      }
      expect(errors, "uncaught page errors").toEqual([]);
    });
  }

  test("a live position stays paused: Activate reads Paused by circuit breaker, with an indicative price or why there is none", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    await editKeeperState(page, (b) => crisisState(b));
    await page.goto("/");
    const instrument = page.locator("#instrument");
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    const answered = page.waitForResponse((r) => r.url().includes("/api/phoenix/real-trader"), { timeout: 90_000 });
    await pills(page, "Position source").getByRole("button", { name: "Try a real trader" }).click();
    const body = (await (await answered).json()) as { ok: boolean; authority?: string | null; reason?: string };
    if (body.ok && body.authority) {
      await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible({ timeout: 60_000 });
      await expect(positionStat(page, "Liq price")).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
      const key = page.locator("#activate-key");
      await expect(key).toBeDisabled({ timeout: 30_000 });
      const paused = page.locator("#cover-quote [data-part='breaker-paused']");
      const shown = await paused.waitFor({ state: "visible", timeout: 30_000 }).then(
        () => true,
        () => false,
      );
      if (!shown) {
        // The position's own refusal (Phoenix's margin check) is said first: it is still true when the pause lifts.
        const own = page.locator("#cover-quote [data-part='cover-blocker']");
        await expect(own).toBeVisible();
        await expect(own).not.toContainText("paused");
        info.annotations.push({ type: "live position", description: `${body.authority}: its own refusal comes first: ${await own.textContent()}` });
        expect(errors, "uncaught page errors").toEqual([]);
        return;
      }
      await expect(paused).toContainText(/^New (SOL|BTC|ETH) cover is paused \(market volatility\)/);
      await expect(key).toHaveText(/Paused by circuit breaker/);
      const row = page.locator("[data-part='indicative-paused']");
      await expect(row).toHaveText(
        /^(Indicative when cover resumes: ~\$\d[\d,]*\.\d{2} for \$\d[\d,]*(\.\d{2})? of cover \((5m Fast|15m|1h|24h)\) · model at today's volatility × 1\.3 · not for sale|Indicative price unavailable: .+)$/,
      );
      await expect(page.locator("#cover-quote").getByRole("link", { name: /sandbox/i })).toBeVisible();
      info.annotations.push({ type: "live position", description: `${body.authority}: ${await row.textContent()}` });
    } else {
      // Nothing open on the list right now: the sandbox stays, and it runs.
      await expect(instrument.locator("[data-part='real-trader-note']")).toBeVisible();
      info.annotations.push({ type: "live position", description: `none picked (${body.reason ?? "no answer"}): the sandbox stayed` });
    }
    await shot(page, info, "crisis-live-paused");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("/safety#crisis-log lists the keeper's own crisis pulls, with latency and Solscan links", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const state = (await (await page.request.get("/api/keeper/state")).json().catch(() => null)) as { crisisLog?: { pools: { withdrawSig: string | null }[] }[] } | null;
    await page.goto("/safety#crisis-log");
    const log = page.locator("[data-part='crisis-log']");
    await expect(log).toBeVisible({ timeout: 30_000 });
    await expect(log).toBeInViewport();
    const entries = state?.crisisLog;
    if (!Array.isArray(entries)) await expect(log).toContainText("unavailable");
    else if (entries.length === 0) await expect(log).toContainText("No crisis pause on record.");
    else {
      const first = log.locator("[data-part='crisis-entry']").first();
      await expect(log.locator("[data-part='crisis-entry']")).toHaveCount(entries.length);
      await expect(first.locator("[data-part='crisis-latency']")).toHaveText(/^(first withdraw \d+ s after detection(, (all \d+|\d+ of \d+) in \d+ s)?|no withdraw has landed yet|none: no pool was pulled)$/);
      await expect(first.locator("[data-part='crisis-pools']")).toHaveText(/^\d+ pools?/);
      const sigs = entries[0].pools.filter((p) => p.withdrawSig).length;
      await expect(first.locator("[data-part='crisis-withdraw-tx']")).toHaveCount(sigs);
      for (const a of await first.locator("[data-part='crisis-withdraw-tx']").all()) await expect(a).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "crisis-log");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

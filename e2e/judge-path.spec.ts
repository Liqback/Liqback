import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AFTER_JUDGE_STATE, DOWNLOAD_DIR } from "./paths";
import {
  GREEN,
  SOLSCAN_DEVNET_TX,
  activate,
  expectChrome,
  expectNoHorizontalOverflow,
  expectOptionD,
  openDemoInstrument,
  pickCheapestCover,
  pngPixels,
  pngSize,
  shot,
  trackPageErrors,
  walletBalance,
} from "./helpers";

/** Download the share card and check the file itself: a real 1200×675 PNG on bone paper. */
async function downloadShareCard(page: Page, info: TestInfo) {
  const card = page.getByRole("region", { name: "Payout share card" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("img", { name: /^Airbag payout card: plus \d+\.\d{2} USDC/ })).toBeVisible();
  const button = card.getByRole("button", { name: "Download PNG" });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^airbag-sol-25x-payout\.png$/);
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  const file = path.join(DOWNLOAD_DIR, `${info.project.name}-${download.suggestedFilename()}`);
  await download.saveAs(file);
  const bytes = fs.readFileSync(file);
  expect(bytes.length).toBeGreaterThan(20_000);
  expect(pngSize(bytes)).toEqual({ width: 1200, height: 675 });
  const px = await pngPixels(page, bytes);
  expect(px.corner, "share card background is bone paper").toEqual([244, 241, 234]);
  expect(px.brightness, "never a dark canvas").toBeGreaterThan(0.7);
  expect(px.darkShare).toBeLessThan(0.2);
  expect(px.orangeShare, "rescue-orange stamp and logo are drawn").toBeGreaterThan(0.005);
  expect(px.greenShare, "emerald payout is drawn").toBeGreaterThan(0.001);
  return file;
}

test.describe("judge path", () => {
  test("zero-wallet demo: activate, wick, share card, on-chain claim @desktop-only", async ({ page }, info) => {
    test.setTimeout(12 * 60_000);
    const errors = trackPageErrors(page);

    await openDemoInstrument(page);
    await expectChrome(page);
    const { premium, payout } = await pickCheapestCover(page);
    await shot(page, info, "protect-quote");

    const coverTx = await activate(page);
    info.annotations.push({ type: "cover tx", description: coverTx });
    await expect(page.getByText(/^Armed\. The keeper is watching Phoenix mark and oracle/)).toBeVisible();
    const paid = page.getByText("Premium paid").locator("xpath=following-sibling::dd[1]");
    await expect(paid).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
    // Slippage guard: never more than 1.5% above what the card quoted.
    expect(Number(((await paid.textContent()) ?? "").replace(/[$,]/g, ""))).toBeLessThanOrEqual(premium * 1.015 + 0.01);
    // The policy shows what actually landed in the wallet, and that is within 3% of the quote
    // (a shallow pool's cap drifts down a little as its liquidity decays between quote and fill).
    const held = page.getByText("Payout if touched").locator("xpath=following-sibling::dd[1]");
    await expect(held).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
    const heldText = ((await held.textContent()) ?? "").trim();
    const heldUsd = Number(heldText.replace(/[$,]/g, ""));
    expect(heldUsd).toBeGreaterThanOrEqual(payout * 0.97);
    expect(heldUsd).toBeLessThanOrEqual(payout * 1.03);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "protect-armed");

    // Demo tool: clearly badged, demo pools only.
    await expect(page.getByText("Demo tool", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Simulate -4% Scam Wick/ }).click();
    const instrument = page.locator("#instrument");
    await expect(instrument.getByText("AIRBAG DEPLOYED — PAYOUT LOCKED")).toBeVisible({ timeout: 60_000 });
    await expect(instrument.getByText("Demo trigger", { exact: true })).toBeVisible();
    await expect(instrument.getByText(/simulated wick/i)).toBeVisible();
    const counter = instrument.locator(".text-green", { hasText: /^\+\$[\d,.]+\s*USDC$/ }).first();
    await expect(counter).toBeVisible({ timeout: 20_000 });
    await expect(counter).toHaveCSS("color", GREEN);
    // The counter finishes on exactly what the policy holds: $1.00 per YES in the wallet.
    await expect(counter).toHaveText(`+${heldText} USDC`, { timeout: 15_000 });

    // Honest settlement: payout is locked, the on-chain claim opens at expiry.
    await expect(page.getByText("AIRBAG DEPLOYED — PAYOUT LOCKED").nth(1)).toBeVisible();
    await expect(page.getByText(/Demo settlement · the on-chain claim opens at expiry/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Claim at \d+:\d{2}$/ })).toBeDisabled();
    await expect(page.getByRole("link", { name: /^cover tx / })).toHaveAttribute("href", coverTx);

    await downloadShareCard(page, info);
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await shot(page, info, "protect-deployed");

    // The longest status must not squeeze the link beside it onto two lines.
    const policyLink = page.getByRole("link", { name: /Policy page/ });
    expect((await policyLink.boundingBox())?.height ?? 99, "the Policy page link stays on one line").toBeLessThan(24);

    // The link preview prints the amount the receipt shows. Amounts ride in the link, so they are held
    // to the keeper's cap plus the hair a real fill lands over it: $500.29 is drawn as $500.29 (it used
    // to be cut to $500.00), and a made-up amount is still cut down.
    const pda = ((await policyLink.getAttribute("href")) ?? "").split("/").pop() as string;
    const preview = async (payoutUsd: string) => {
      const r = await page.request.get(`/api/og/payout?market=${pda}&payout=${payoutUsd}&cost=19.03&lev=25`);
      expect(r.status(), `preview for ${payoutUsd}`).toBe(200);
      expect(r.headers()["content-type"]).toBe("image/png");
      return (await r.body()).toString("base64");
    };
    const atCap = await preview("500.00");
    const hairOver = await preview("500.29");
    const wayOver = await preview("505.00");
    const absurd = await preview("9999");
    expect(hairOver === atCap, "$500.29 and $500.00 draw different pictures").toBe(false);
    expect(absurd === wayOver, "anything past the ceiling draws the ceiling").toBe(true);
    expect(absurd === hairOver).toBe(false);

    // While the pool runs out: the other side of the trade is told the truth about a touched pool.
    const strikeText = ((await page.getByText("Strike", { exact: true }).first().locator("xpath=following-sibling::dd[1]").textContent()) ?? "").trim();
    expect(strikeText).toMatch(/^\$[\d,]+\.\d+$/);
    const mode = page.getByRole("navigation", { name: "Mode" });
    await mode.getByRole("button", { name: "Underwrite" }).click();
    const touchedPool = page.locator("section.card").filter({ hasText: `barrier ${strikeText} touched` }).first();
    await expect(touchedPool).toBeVisible({ timeout: 60_000 });
    await expect(touchedPool.getByText("Touched", { exact: true })).toBeVisible();
    await expect(touchedPool.getByText("touched · no estimate")).toBeVisible();
    // The extra badge must not push the pool's address link onto two lines.
    expect((await touchedPool.getByRole("link").first().boundingBox())?.height ?? 99, "the pool address stays on one line").toBeLessThan(22);
    await expect(touchedPool.getByText(/^on \$[\d,]+ · /)).toHaveCount(0);
    await expect(touchedPool.getByText(/It resolves YES at expiry and its collateral pays the\s+policyholders/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "underwrite-touched");
    await mode.getByRole("button", { name: "Protect" }).click();
    await expect(instrument.getByText("AIRBAG DEPLOYED — PAYOUT LOCKED").first()).toBeVisible({ timeout: 30_000 });

    // The keeper resolves the pool on-chain after endTs; then the claim is a real transaction.
    const claim = page.locator("section.card").getByRole("button", { name: /^Claim \$[\d,.]+$/ }).first();
    await expect(claim).toBeEnabled({ timeout: 9 * 60_000 });
    await expect(page.getByRole("link", { name: /^keeper resolution / })).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    await claim.click();
    await expect(page.getByText(/claimed to your wallet for a/)).toBeVisible({ timeout: 120_000 });
    const claimTx = page.getByRole("link", { name: /^claim tx / });
    await expect(claimTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    info.annotations.push({ type: "claim tx", description: (await claimTx.getAttribute("href")) as string });

    const mine = page.getByRole("region", { name: "My policies" });
    await expect(mine.getByText("Claimed", { exact: true }).first()).toBeVisible();
    await shot(page, info, "protect-claimed");

    expect(errors, "uncaught page errors").toEqual([]);
    fs.mkdirSync(path.dirname(AFTER_JUDGE_STATE), { recursive: true });
    await page.context().storageState({ path: AFTER_JUDGE_STATE });
  });

  test("the claimed policy survives a reload @desktop-only", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ storageState: AFTER_JUDGE_STATE, baseURL, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    const mine = page.getByRole("region", { name: "My policies" });
    await expect(mine.getByText("Claimed", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
    await expect(mine.getByText(/^PAID OUT/i).first()).toBeVisible();
    await context.close();
  });

  test("burner cover on a phone: quote, one tap, armed, early exit @mobile-only", async ({ page }, info) => {
    test.setTimeout(6 * 60_000);
    const errors = trackPageErrors(page);
    await openDemoInstrument(page);
    await pickCheapestCover(page);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "protect-quote");

    // On a phone the Activate key sits below the chart. Back at the instrument, the quote and the
    // one tap stay within thumb reach in a fixed bar, and the bar steps aside when the key is on screen.
    const bar = page.getByRole("region", { name: "Quick activate" });
    await page.getByRole("button", { name: "Activate Airbag" }).scrollIntoViewIfNeeded();
    await expect(bar).toHaveCount(0);
    await page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" }).scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -80));
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(/^\$\d[\d,]*\.\d{2} → \$\d[\d,]*\.\d{2}if SOL touches \$\d+\.\d{2} · 5m Fast/);
    await expect(bar).toBeInViewport();
    await shot(page, info, "protect-quickbar", { viewport: true });
    const funded = (await walletBalance(page)) ?? 0;
    const coverTx = await activate(page, bar.getByRole("button", { name: /^Arm cover now for \$[\d.,]+$/ }));
    info.annotations.push({ type: "cover tx", description: coverTx });
    await expect(bar).toHaveCount(0);
    // No wick here: this policy is sold back to the pool below.
    await expect(page.getByRole("button", { name: /Simulate -4% Scam Wick/ })).toBeVisible();
    await expect(page.getByText(/^Window closes in$/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await shot(page, info, "protect-armed");

    // Early exit from the policy page: sell the cover back to the pool. One more real devnet swap,
    // and the only path that sells YES before expiry.
    // The premium has left the wallet before the exit is measured.
    await expect.poll(async () => (await walletBalance(page)) ?? funded, { timeout: 60_000 }).toBeLessThan(funded);
    const before = (await walletBalance(page)) ?? 0;
    const policyLink = page.getByRole("link", { name: /Policy page/ });
    expect((await policyLink.boundingBox())?.height ?? 99, "the Policy page link stays on one line on a phone").toBeLessThan(24);
    await policyLink.click();
    await expect(page).toHaveURL(/\/cover\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    await expect(page.getByText("AIRBAG ARMED", { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Early exit: sell this cover back to the pool" }).click();
    // The cost is said before the tap, not after.
    await expect(page.getByText(/Selling now pays the pool.s current price for YES, minus the 2% fee\. This cannot be undone\./)).toBeVisible();
    await page.getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByRole("button", { name: "Sell cover now" })).toHaveCount(0);
    await page.getByRole("button", { name: "Early exit: sell this cover back to the pool" }).click();
    await page.getByRole("button", { name: "Sell cover now" }).click();
    await expect(page.getByText("EXITED EARLY", { exact: true })).toBeVisible({ timeout: 150_000 });
    await expect(page.getByText(/^Sold back to the pool for about \$\d[\d,]*\.\d{2}\. This cover no longer pays out\.$/)).toBeVisible();
    const exitTx = page.getByRole("link", { name: /^exit tx / });
    await expect(exitTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    info.annotations.push({ type: "exit tx", description: (await exitTx.getAttribute("href")) as string });
    // Part of the premium comes back; nothing else is offered on an exited policy.
    await expect.poll(async () => (await walletBalance(page)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(before);
    await expect(page.getByRole("button", { name: /^Claim/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Early exit/ })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await shot(page, info, "policy-exited");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the paid-out receipt and share card on a phone @mobile-only", async ({ browser, baseURL }, info) => {
    // Re-opens the policy the desktop run bought, wicked and claimed on-chain.
    const context = await browser.newContext({
      storageState: AFTER_JUDGE_STATE,
      baseURL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      acceptDownloads: true,
    });
    const page = await context.newPage();
    await page.goto("/");
    const mine = page.getByRole("region", { name: "My policies" });
    const row = mine.getByRole("listitem").filter({ hasText: "Claimed" }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    const open = row.getByRole("button", { name: "Open" });
    if (await open.isVisible()) await open.click();

    const instrument = page.locator("#instrument");
    await expect(instrument.getByText("AIRBAG DEPLOYED — PAYOUT LOCKED")).toBeVisible({ timeout: 30_000 });
    await expect(instrument.locator(".text-green", { hasText: /^\+\$[\d,.]+\s*USDC$/ }).first()).toBeVisible();
    await expect(page.getByText(/claimed to your wallet for a/)).toBeVisible();
    await downloadShareCard(page, info);
    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await shot(page, info, "protect-deployed");
    await context.close();
  });
});

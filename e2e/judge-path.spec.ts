import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { DECLUTTER_N2 } from "../src/lib/config";
import { AFTER_JUDGE_STATE, DOWNLOAD_DIR } from "./paths";
import {
  themeGreen,
  QUICK_ACTIVATE,
  SOLSCAN_DEVNET_TX,
  activate,
  activateKey,
  ARMED_LINE,
  directPools,
  expectArmedCard,
  expectChrome,
  expectNoHorizontalOverflow,
  expectDefaultTheme,
  expectPolicySteps,
  filledKeys,
  goToEarnYield,
  goToGetCovered,
  openDemoInstrument,
  openDirectPools,
  pickCheapestCover,
  pills,
  policyPayout,
  positionStat,
  pngPixels,
  pngSize,
  shot,
  trackPageErrors,
  waitForSolRoom,
  walletBalance,
} from "./helpers";

/** Download the share card and check the file itself: a real 1200×675 PNG on bone paper. */
async function downloadShareCard(page: Page, info: TestInfo) {
  const card = page.getByRole("region", { name: "Payout share card" });
  await expect(card).toBeVisible();
  // claude/trader-fixes findings 14 and 22: the card says devnet's test USDC (as e2e/judge-instant.spec.ts reads it).
  await expect(card.getByRole("img", { name: /^Liqback payout card: plus \d+\.\d{2} test USDC on a \d+(\.\d+)?x (SOL|BTC|ETH) (long|short), devnet$/ })).toBeVisible();
  const button = card.getByRole("button", { name: "Download PNG" });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^liqback-sol-25x-payout\.png$/);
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

/** Phone layout: "payout locked" and the counter sit under the chart, so the candle and the strike stay in sight. */
async function expectResultUnderChart(page: Page) {
  const chart = await page.locator("#wick-stage").boundingBox();
  const result = await page.locator("[data-part='wick-result']").boundingBox();
  expect(chart, "the chart is drawn").not.toBeNull();
  expect(result, "the result is drawn under the chart").not.toBeNull();
  expect(result!.y, "the result starts where the chart ends").toBeGreaterThanOrEqual(chart!.y + chart!.height - 1);
  await expect(page.locator("[data-part='wick-result']")).toContainText("LIQBACK TRIGGERED — PAYOUT LOCKED");
  await expect(page.locator("[data-part='wick-overlay']")).not.toContainText("PAYOUT LOCKED");
}

/**
 * Minutes after a demo wick, its candle sits to the left of the live price, at the time of the touch.
 * The candle is only drawn for ten minutes after a touch, so a slow keeper can leave nothing to
 * measure: that is recorded on the run, not passed off as a check.
 */
async function expectWickAtItsTime(page: Page, info: TestInfo, waitMs = 0): Promise<number | null> {
  const candle = page.locator("[data-part='wick-candle']");
  // On a fresh load the chart starts from one price and fills in its last 30 minutes a moment later;
  // until then the touch is older than anything drawn, and no candle is the right answer.
  if (waitMs > 0) await candle.waitFor({ state: "attached", timeout: waitMs }).catch(() => undefined);
  if ((await candle.count()) === 0) {
    console.log("    wick position: not measured (candle no longer drawn)");
    info.annotations.push({ type: "wick position", description: "not measured: the candle was no longer drawn (touch older than 10 minutes)" });
    return null;
  }
  const candleAt = Number(await candle.getAttribute("data-x"));
  const liveAt = Number(await page.locator("[data-part='live-dot']").getAttribute("data-x"));
  expect(Number.isFinite(candleAt) && Number.isFinite(liveAt)).toBe(true);
  expect(candleAt, `wick candle at x=${candleAt}, live price at x=${liveAt}`).toBeLessThan(liveAt - 10);
  console.log(`    wick position: candle ${Math.round(liveAt - candleAt)}px left of the live price`);
  info.annotations.push({ type: "wick position", description: `candle ${Math.round(liveAt - candleAt)}px left of the live price` });
  return liveAt - candleAt;
}

test.describe("judge path", () => {
  test("zero-wallet demo: activate, wick, share card, on-chain claim @desktop-only", async ({ page }, info) => {
    test.setTimeout(15 * 60_000);
    const errors = trackPageErrors(page);
    await waitForSolRoom(page, info);

    await openDemoInstrument(page);
    await expectChrome(page);
    const { premium, payout } = await pickCheapestCover(page);
    await shot(page, info, "protect-quote");

    const coverTx = await activate(page);
    info.annotations.push({ type: "cover tx", description: coverTx });
    await expect(page.getByText(ARMED_LINE)).toBeVisible();
    // An open policy keeps its position on the card: the source cannot be switched from under it.
    for (const name of ["Demo position", "Paste Phoenix wallet"]) await expect(pills(page, "Position source").getByRole("button", { name })).toBeDisabled();
    await expect(page.locator("[data-part='source-locked']")).toHaveText("This is the position your open policy covers. You can pick another once the policy has settled.");
    const paid = page.getByText("Premium paid").locator("xpath=following-sibling::dd[1]");
    await expect(paid).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
    // Slippage guard: never more than 1.5% above what the card quoted.
    expect(Number(((await paid.textContent()) ?? "").replace(/[$,]/g, ""))).toBeLessThanOrEqual(premium * 1.015 + 0.01);
    // The policy shows what actually landed in the wallet, and that is within 3% of the quote
    // (a shallow pool's cap drifts down a little as its liquidity decays between quote and fill).
    // In the cover card: the home page's story panel shows the same label on its example ticket.
    const held = policyPayout(page);
    await expect(held).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
    const heldText = ((await held.textContent()) ?? "").trim();
    const heldUsd = Number(heldText.replace(/[$,]/g, ""));
    expect(heldUsd).toBeGreaterThanOrEqual(payout * 0.97);
    expect(heldUsd).toBeLessThanOrEqual(payout * 1.03);
    // §3.3: the cover in one sentence, the step it waits on, and one filled key (the wick) under one label.
    await expectArmedCard(page);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "protect-armed");
    // The position this cover was bought for: its entry and liquidation line must not move from here on.
    const entryAtPurchase = ((await positionStat(page, "Entry").textContent()) ?? "").trim();
    const liqAtPurchase = ((await positionStat(page, "Liq price").textContent()) ?? "").trim();
    expect(entryAtPurchase).toMatch(/^\$\d+\.\d{2}$/);
    expect(liqAtPurchase).toMatch(/^\$\d+\.\d{2}$/);

    // Demo tool: clearly badged, sandbox pools only.
    // The quote card's badge (Guardian has its own demo tool lower on the page).
    await expect(page.locator("#cover-quote").getByText("Demo tool", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Simulate -4% Scam Wick/ }).click();
    const instrument = page.locator("#instrument");
    await expect(instrument.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED")).toBeVisible({ timeout: 60_000 });
    await expect(instrument.getByText("Simulated trigger", { exact: true })).toBeVisible();
    // The badge (the status line under it also starts "Simulated wick").
    await expect(instrument.getByText("Simulated wick", { exact: true })).toBeVisible();
    const counter = instrument.locator(".text-green", { hasText: /^\+\$[\d,.]+\s*USDC$/ }).first();
    await expect(counter).toBeVisible({ timeout: 20_000 });
    await expect(counter).toHaveCSS("color", await themeGreen(page));
    // The counter finishes on exactly what the policy holds: $1.00 per YES in the wallet.
    await expect(counter).toHaveText(`+${heldText} USDC`, { timeout: 15_000 });
    // On a wide screen the result sits over the chart's empty left half: nothing is added under the chart.
    await expect(page.locator("[data-part='wick-result']")).toHaveCount(0);
    await expect(page.locator("[data-part='wick-overlay']")).toContainText("LIQBACK TRIGGERED — PAYOUT LOCKED");
    // And the policy is beside the chart, so there is no fixed bar to bring it within reach.
    await expect(page.getByRole("region", { name: "Policy status" })).toHaveCount(0);

    // Honest settlement: payout is locked, the on-chain claim opens at expiry.
    await expect(page.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED").nth(1)).toBeVisible();
    await expect(page.getByText(/Simulated wick · the on-chain claim opens at expiry/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Claim in \d+:\d{2}$/ })).toBeDisabled();
    // §3.3: locked, the countdown is the only key and it cannot be pressed; the policy waits to be paid.
    if (DECLUTTER_N2) await expect(filledKeys(page)).toHaveCount(0);
    await expectPolicySteps(page, ["done", "done", "now"]);
    await expect(page.getByRole("link", { name: /^cover tx / })).toHaveAttribute("href", coverTx);

    await downloadShareCard(page, info);
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await shot(page, info, "protect-deployed");

    // The longest status must not squeeze the link beside it onto two lines.
    const policyLink = page.getByRole("link", { name: /Policy page/ });
    expect((await policyLink.boundingBox())?.height ?? 99, "the Policy page link stays on one line").toBeLessThan(24);

    // The link preview draws the keeper's record of this pool and nothing the link supplies (F1): an
    // amount in a link is the sharer's word, so a spoofed payout, cost or leverage draws the same
    // picture, byte for byte, as the bare pool link.
    const pda = ((await policyLink.getAttribute("href")) ?? "").split("/").pop() as string;
    const preview = async (query: string) => {
      const r = await page.request.get(`/api/og/payout?market=${pda}${query}`);
      expect(r.status(), `preview for "${query}"`).toBe(200);
      expect(r.headers()["content-type"]).toBe("image/png");
      return r.body();
    };
    const bare = await preview("");
    expect(pngSize(bare)).toEqual({ width: 1200, height: 630 });
    for (const spoof of ["&payout=499", "&payout=7", "&payout=500.29&cost=19.03&lev=25", "&payout=9999&cost=0.01&lev=200"]) {
      expect((await preview(spoof)).equals(bare), `${spoof} draws the bare pool's picture`).toBe(true);
    }
    // The Post to X link names the pool and carries no amount.
    const postToX = page.getByRole("region", { name: "Payout share card" }).getByRole("link", { name: "Post to X" });
    const shared = new URL(new URL((await postToX.getAttribute("href")) ?? "").searchParams.get("url") ?? "");
    expect(shared.pathname).toBe(`/cover/${pda}`);
    expect(shared.search).toBe("");

    // While the pool runs out: the other side of the trade is told the truth about a touched pool.
    const strikeText = ((await page.getByText("Strike", { exact: true }).first().locator("xpath=following-sibling::dd[1]").textContent()) ?? "").trim();
    expect(strikeText).toMatch(/^\$[\d,]+\.\d+$/);
    await goToEarnYield(page);
    // The pool cards live under "Advanced: back one pool directly", collapsed by default.
    await openDirectPools(page);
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

    // The demo script's next step: back this pool with $50, as an underwriter would. A real devnet deposit.
    await pills(page, "Deposit size").getByRole("button", { name: "$50", exact: true }).click();
    const lpDeposit = touchedPool.getByRole("button", { name: "Deposit $50 USDC" });
    await expect(lpDeposit).toBeEnabled({ timeout: 60_000 });
    await lpDeposit.click();
    await expect(touchedPool.getByText("Deposit confirmed")).toBeVisible({ timeout: 150_000 });
    info.annotations.push({ type: "lp deposit tx", description: (await touchedPool.getByRole("link", { name: "tx ↗" }).getAttribute("href")) as string });
    await goToGetCovered(page);
    await expect(instrument.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED").first()).toBeVisible({ timeout: 30_000 });
    // Coming back from Earn Yield (Underwrite, before cycle 28) used to re-open the demo position at the current price, which moved
    // the liquidation line under the policy that had been bought against it.
    await expect(positionStat(page, "Entry")).toHaveText(entryAtPurchase);
    await expect(positionStat(page, "Liq price")).toHaveText(liqAtPurchase);

    // The keeper resolves the pool on-chain after endTs; then the claim is a real transaction.
    const claim = page.locator("section.card").getByRole("button", { name: /^Claim \$[\d,.]+$/ }).first();
    await expect(claim).toBeEnabled({ timeout: 9 * 60_000 });
    await expect(page.getByRole("link", { name: /^keeper resolution / })).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    // §3.3: claimable, the claim is the one filled key.
    if (DECLUTTER_N2) await expect(filledKeys(page)).toHaveText([/^Claim \$[\d,.]+$/]);
    await claim.click();
    await expect(page.getByText(/claimed to your wallet for a/)).toBeVisible({ timeout: 120_000 });
    // Paid: all three steps done, and nothing filled is left to press.
    await expectPolicySteps(page, ["done", "done", "done"]);
    if (DECLUTTER_N2) await expect(filledKeys(page)).toHaveCount(0);
    // The policy's claim link (the proof strip has a "claim tx" link too, with no signature in its name).
    const claimTx = page.getByRole("link", { name: /^claim tx [1-9A-HJ-NP-Za-km-z]{6}…/ });
    await expect(claimTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    info.annotations.push({ type: "claim tx", description: (await claimTx.getAttribute("href")) as string });

    const mine = page.getByRole("region", { name: "My policies" });
    await expect(mine.getByText("Claimed", { exact: true }).first()).toBeVisible();
    await shot(page, info, "protect-claimed");

    // The wick belongs to the minute it happened. It used to ride along at "now", minutes after the touch.
    await expectWickAtItsTime(page, info);

    // The underwriter's side settles too. The $50 put into the touched pool comes back through
    // "Claim residuals" (two more real transactions), and once it has, there is nothing left to press.
    await goToEarnYield(page);
    // Collapsed, the Advanced section still says the wallet has a pool in there to settle.
    await expect(directPools(page).locator("summary [data-part='direct-positions']")).toHaveText(/^\d+ yours$/, { timeout: 60_000 });
    await openDirectPools(page);
    const settledRow = page.locator("li.card").filter({ hasText: `SOL ↓ ${strikeText}` }).first();
    await expect(settledRow).toBeVisible({ timeout: 60_000 });
    await expect(settledRow.getByText("resolved YES · touched · collateral paid policyholders")).toBeVisible();
    const claimLp = settledRow.getByRole("button", { name: "Claim residuals" });
    await expect(claimLp).toBeEnabled({ timeout: 60_000 });
    const beforeLpClaim = (await walletBalance(page)) ?? 0;
    await claimLp.click();
    await expect(settledRow.getByText("Residuals claimed")).toBeVisible({ timeout: 150_000 });
    const lpClaimTx = settledRow.getByRole("link", { name: "tx ↗" });
    await expect(lpClaimTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    info.annotations.push({ type: "lp claim tx", description: (await lpClaimTx.getAttribute("href")) as string });
    await expect(settledRow.getByRole("button")).toHaveCount(0);
    // Money came back to the wallet. How much is the pool's business (a late deposit into a touched
    // pool has returned its principal every time it was tried), so only "at least a dollar" is required.
    await expect.poll(async () => ((await walletBalance(page)) ?? 0) - beforeLpClaim, { timeout: 60_000 }).toBeGreaterThan(1);
    const moved = ((await walletBalance(page)) ?? 0) - beforeLpClaim;
    info.annotations.push({ type: "lp claim returned", description: `$${moved.toFixed(2)} of $50.00` });
    // The receipt says how much came back, and it is what the wallet pill moved by, to the cent.
    const returned = settledRow.locator("[data-part='returned']");
    await expect(returned).toHaveText(/^\+\$\d[\d,]*\.\d{2}$/);
    const said = Number(((await returned.textContent()) ?? "").replace(/[+$,]/g, ""));
    expect(Math.abs(said - moved), `receipt says $${said}, the wallet moved by $${moved.toFixed(2)}`).toBeLessThan(0.011);
    // A reload forgets the receipt; the row must then read the chain and still offer nothing to press.
    await page.reload();
    // Earn Yield is its own page now, so a reload stays on it (with Advanced closed again).
    await expect(page).toHaveURL(/\/earn$/);
    await openDirectPools(page);
    await expect(settledRow.getByText("Claimed", { exact: true })).toBeVisible({ timeout: 90_000 });
    await expect(settledRow.getByRole("button")).toHaveCount(0);
    // Claimed pools are a record, not a to-do: the three newest are listed and the rest sit behind one
    // line. This wallet's older pools are found by a look through the keeper's settled pools; how many
    // there are depends on what the keeper still lists, so the count is recorded, not required.
    const claimedRows = page.locator("li.card").filter({ has: page.getByText("Claimed", { exact: true }) });
    const more = page.getByRole("button", { name: /^Show \d+ more claimed pools?$/ });
    await more.waitFor({ timeout: 30_000 }).catch(() => undefined);
    expect(await claimedRows.count()).toBeLessThanOrEqual(3);
    if ((await more.count()) > 0) {
      const hidden = Number(((await more.textContent()) ?? "").match(/\d+/)?.[0] ?? "0");
      expect(hidden).toBeGreaterThan(0);
      await more.click();
      await expect(claimedRows).toHaveCount(3 + hidden, { timeout: 30_000 });
      await page.getByRole("button", { name: "Show fewer claimed pools" }).click();
      await expect(claimedRows).toHaveCount(3);
      info.annotations.push({ type: "claimed pools", description: `3 listed, ${hidden} more behind "Show ${hidden} more"` });
      console.log(`    claimed pools: 3 listed, ${hidden} more behind one line`);
    } else {
      info.annotations.push({ type: "claimed pools", description: `${await claimedRows.count()} listed, none hidden (not exercised)` });
      console.log(`    claimed pools: ${await claimedRows.count()} listed, none hidden (expand not exercised)`);
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "underwrite-settled");
    // Six minutes, a reload and two page changes later, the policy is still drawn against its own position.
    await goToGetCovered(page);
    await expect(positionStat(page, "Entry")).toHaveText(entryAtPurchase, { timeout: 30_000 });
    await expect(positionStat(page, "Liq price")).toHaveText(liqAtPurchase);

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
    // After a reload the wick is still drawn where it happened, not at the live price.
    await expect(page.locator("[data-part='live-dot']")).toBeVisible({ timeout: 60_000 });
    const behind = await expectWickAtItsTime(page, test.info(), 30_000);
    if (behind != null) {
      // …and it keeps falling behind as the chart moves on: 20 seconds is about 5px of a 30-minute chart.
      await page.waitForTimeout(20_000);
      const later = await expectWickAtItsTime(page, test.info());
      if (later != null) expect(later, "the candle moves into the past with time").toBeGreaterThanOrEqual(behind + 3);
    }
    await context.close();
  });

  test("a look at Earn Yield does not re-open the demo position", async ({ page }) => {
    await page.goto("/");
    const instrument = page.locator("#instrument");
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    // The card is drawn with placeholders until the first Phoenix price arrives.
    await expect(positionStat(page, "Mark")).toHaveText(/^\$\d+\.\d{2}$/, { timeout: 60_000 });
    const mark = Number(((await positionStat(page, "Mark").textContent()) ?? "").replace(/[$,]/g, ""));
    expect(mark).toBeGreaterThan(0);
    // Plant a position opened a moment ago, a fifth of a percent above the price: plainly not "now",
    // and well inside what the page keeps (it re-opens one only after 15 minutes or a 1.5% move).
    const planted = Math.round(mark * 1.002 * 100) / 100;
    await page.evaluate((entryPrice) => {
      localStorage.removeItem("airbag.current-policy.v1");
      localStorage.setItem("airbag.demo.anchor.v1", JSON.stringify({ entryPrice, openedAt: Math.floor(Date.now() / 1000) }));
    }, planted);
    await page.reload();
    const entry = positionStat(page, "Entry");
    await expect(entry).toHaveText(`$${planted.toFixed(2)}`, { timeout: 60_000 });
    const liq = ((await positionStat(page, "Liq price").textContent()) ?? "").trim();
    expect(liq).toBe(`$${(planted * 0.96).toFixed(2)}`);

    for (let visit = 0; visit < 2; visit++) {
      await goToEarnYield(page);
      await goToGetCovered(page);
      await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
      // It used to come back with the entry set to the price at that second.
      await expect(entry).toHaveText(`$${planted.toFixed(2)}`);
      await expect(positionStat(page, "Liq price")).toHaveText(liq);
    }
    // And it is kept for the next visit to the page, too.
    await page.reload();
    await expect(entry).toHaveText(`$${planted.toFixed(2)}`, { timeout: 60_000 });
  });

  test("burner cover on a phone: quote, one tap, armed, early exit @mobile-only", async ({ page }, info) => {
    test.setTimeout(6 * 60_000);
    const errors = trackPageErrors(page);
    await waitForSolRoom(page, info);
    await openDemoInstrument(page);
    await pickCheapestCover(page);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "protect-quote");

    // On a phone the Activate key sits below the chart. Back at the instrument, the quote and the
    // one tap stay within thumb reach in a fixed bar, and the bar steps aside when the key is on screen.
    const bar = page.getByRole("region", { name: "Quick activate" });
    await activateKey(page).scrollIntoViewIfNeeded();
    await expect(bar).toHaveCount(0);
    await page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" }).scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -80));
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(/^\$\d[\d,]*\.\d{2} → \$\d[\d,]*\.\d{2}if SOL touches \$\d+\.\d{2} · 5 min/);
    await expect(bar).toBeInViewport();
    await shot(page, info, "protect-quickbar", { viewport: true });
    const funded = (await walletBalance(page)) ?? 0;
    // One name on every screen (DECLUTTER_SPEC §4.5): the bar's key says Activate Liqback, and its name adds the price.
    const barKey = bar.getByRole("button", { name: QUICK_ACTIVATE });
    await expect(barKey).toHaveText("Activate Liqback");
    await expect(page.getByRole("button", { name: /Arm now|Arm cover now/ })).toHaveCount(0);
    const coverTx = await activate(page, barKey);
    info.annotations.push({ type: "cover tx", description: coverTx });
    await expect(bar).toHaveCount(0);
    // No wick here: this policy is sold back to the pool below.
    await expect(page.getByRole("button", { name: /Simulate -4% Scam Wick/ })).toBeVisible();
    await expect(page.getByText(/^Window closes in$/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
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
    await expect(page.getByText("LIQBACK ARMED", { exact: true })).toBeVisible({ timeout: 60_000 });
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
    await expectDefaultTheme(page);
    await shot(page, info, "policy-exited");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a wick on a phone plays on screen and leaves the chart in sight @mobile-only", async ({ page }, info) => {
    test.setTimeout(6 * 60_000);
    const errors = trackPageErrors(page);
    await waitForSolRoom(page, info);
    await openDemoInstrument(page);
    await pickCheapestCover(page);
    await activate(page);

    // The policy is a screen and a half down the page. Out of sight, a fixed bar says what it is doing
    // and leads back to it; with the policy on screen the bar steps aside.
    const status = page.getByRole("region", { name: "Policy status" });
    const sim = page.getByRole("button", { name: /Simulate -4% Scam Wick/ });
    await page.getByText("LIQBACK ARMED", { exact: true }).scrollIntoViewIfNeeded();
    await expect(status).toHaveCount(0);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(status).toBeVisible();
    await expect(status).toContainText(/^Armed · pays \$\d[\d,]*\.\d{2}if SOL touches \$\d+\.\d{2} · \d{2}:\d{2} left/);
    await expect(status).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "policy-bar", { viewport: true });
    await status.getByRole("button", { name: "Show my policy" }).click();
    await expect(page.getByText("LIQBACK ARMED", { exact: true })).toBeInViewport();
    await expect(status).toHaveCount(0);

    // In the cover card: the home page's story panel shows the same label on its example ticket.
    const held = policyPayout(page);
    await expect(held).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
    const heldText = ((await held.textContent()) ?? "").trim();

    // The key that starts the wick is a screen below the chart the wick plays on.
    const stage = page.locator("#wick-stage");
    await sim.scrollIntoViewIfNeeded();
    await expect(stage).not.toBeInViewport({ ratio: 0.5 });
    await sim.click();
    // The page goes to the chart, under the pinned bar, and the wick plays there.
    await expect(stage).toBeInViewport({ ratio: 1, timeout: 5_000 });
    const instrument = page.locator("#instrument");
    const banner = instrument.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED");
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await expect(banner).toBeInViewport();
    const counter = instrument.locator(".text-green", { hasText: /^\+\$[\d,.]+\s*USDC$/ }).first();
    await expect(counter).toBeVisible({ timeout: 20_000 });
    await expect(counter).toBeInViewport();
    // The counter finishes on exactly what the policy holds (and the picture below is taken after it has).
    await expect(counter).toHaveText(`+${heldText} USDC`, { timeout: 15_000 });
    const chart = (await stage.boundingBox())!;
    const pinned = (await page.locator("[data-part='top-bar']").boundingBox())!;
    expect(chart.y, "the chart is clear of the pinned bar").toBeGreaterThanOrEqual(pinned.y + pinned.height);
    // The candle is drawn, and once "position liquidated" has flashed past only the badge is left over the chart.
    await expect(page.locator("[data-part='wick-candle']")).toHaveCount(1);
    await expect(page.locator("[data-part='wick-overlay']")).toHaveText(/^Simulated wick$/i, { timeout: 10_000 });
    await expectResultUnderChart(page);
    await shot(page, info, "protect-wick", { viewport: true });

    // A countdown, not a clock time.
    await expect(page.getByRole("button", { name: /^Claim in \d+:\d{2}$/ })).toBeDisabled();
    // With the policy below the fold again, the bar carries the locked payout and when the claim opens.
    await expect(status).toBeVisible({ timeout: 10_000 });
    await expect(status).toContainText(/^Payout locked · \+\$\d[\d,]*\.\d{2}claim opens in \d{2}:\d{2}/);

    // My policies on a phone: status and countdown on one row, the policy on its own full-width row under it.
    const row = page.getByRole("region", { name: "My policies" }).getByRole("listitem").filter({ hasText: "Payout locked" }).first();
    await row.scrollIntoViewIfNeeded();
    const badge = (await row.locator(".badge").first().boundingBox())!;
    const name = (await row.locator("[data-part='policy-name']").boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    expect(name.y, "the policy sits under its status, not squeezed beside it").toBeGreaterThanOrEqual(badge.y + badge.height - 1);
    expect(name.width).toBeGreaterThan(rowBox.width - 2);
    await expect(row).toContainText(/claim opens in \d{2}:\d{2}/);
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await shot(page, info, "my-policies", { viewport: true });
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
    await expect(instrument.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED")).toBeVisible({ timeout: 30_000 });
    await expect(instrument.locator(".text-green", { hasText: /^\+\$[\d,.]+\s*USDC$/ }).first()).toBeVisible();
    // On a phone the result is under the chart, not over it.
    await expectResultUnderChart(page);
    // Nothing is left to wait for or to press on a claimed policy: no fixed bar.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(page.getByRole("region", { name: "Policy status" })).toHaveCount(0);
    await expect(page.getByText(/claimed to your wallet for a/)).toBeVisible();
    await downloadShareCard(page, info);
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await shot(page, info, "protect-deployed");
    await context.close();
  });
});

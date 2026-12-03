import { expect, test } from "@playwright/test";
import { expectChrome, expectMonoNumerals, expectNoHorizontalOverflow, expectOptionD, pills, shot, trackPageErrors, waitForFundedWallet } from "./helpers";

const SOLSCAN_DEVNET_TX = /^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{60,90}\?cluster=devnet$/;

test.describe("Underwrite tab", () => {
  test("estimated-yield copy, deposit chips, and a real deposit when a pool is open", async ({ page }, info) => {
    test.setTimeout(5 * 60_000);
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("navigation", { name: "Mode" }).getByRole("button", { name: "Underwrite" }).click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield insuring degens.");
    await expect(page.getByText(/Liquidity-release yield is an estimate — not swap-fee APR\./)).toBeVisible();
    await expectChrome(page);

    // LP copy: an estimate, never a fee APR, never "you keep the premiums".
    const copy = ((await page.locator("main").textContent()) ?? "").replace(/not (swap-)?fee APR/gi, "");
    expect(copy).not.toMatch(/fee APR/i);
    expect(copy).not.toMatch(/you keep the premiums/i);
    expect(copy).toMatch(/estimate/i);

    const chips = pills(page, "Deposit size");
    for (const label of ["$50", "$100", "$250", "Max"]) await expect(chips.getByRole("button", { name: label, exact: true })).toBeVisible();
    await chips.getByRole("button", { name: "$50", exact: true }).click();
    await expect(chips.getByRole("button", { name: "$50", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Read before you underwrite")).toBeVisible();

    await waitForFundedWallet(page);
    // Pools come from the keeper's live state. With none open, the tab offers to open the SOL demo pool
    // (the keeper creates it on devnet), so the deposit path is always reachable.
    const deposit = page.getByRole("button", { name: "Deposit $50 USDC", disabled: false });
    const openDemo = page.getByRole("button", { name: "Open the SOL demo pool", disabled: false });
    await expect(deposit.first().or(openDemo)).toBeVisible({ timeout: 90_000 });
    if (await openDemo.isVisible()) {
      await openDemo.click();
      info.annotations.push({ type: "underwrite", description: "no pool was open: opened the SOL demo pool first" });
    }
    await expect(deposit.first()).toBeVisible({ timeout: 150_000 });

    const yieldLabel = page.getByText("Est. yield").first();
    await expect(yieldLabel).toBeVisible();
    await expect(yieldLabel.getByText("Estimate", { exact: true })).toBeVisible();
    await expect(page.getByText(/^on \$50 · (next 24h|this window)$/).first()).toBeVisible({ timeout: 30_000 });

    // Deposit $50, see it on the card, take it back out. Two real devnet transactions.
    const open = page.locator("section.card").filter({ has: deposit }).first();
    const title = (await open.getByRole("heading", { level: 3 }).textContent()) ?? "";
    expect(title).toMatch(/^(SOL|BTC|ETH) (crash|squeeze) cover$/);
    // From here on the card is found by what it is (asset + strike), not by its Deposit key being
    // enabled: that key is rightly disabled while a transaction is in flight or the wallet tops up.
    const strike = ((await open.textContent()) ?? "").match(/touches \$[\d,]+(?:\.\d+)?/)?.[0] ?? "";
    expect(strike, "the pool card names its strike").not.toBe("");
    const card = page
      .locator("section.card")
      .filter({ has: page.getByRole("heading", { level: 3, name: title, exact: true }) })
      .filter({ hasText: strike })
      .first();
    await card.getByRole("button", { name: "Deposit $50 USDC" }).click();
    await expect(card.getByText("Deposit confirmed")).toBeVisible({ timeout: 150_000 });
    const depositTx = card.getByRole("link", { name: "tx ↗" });
    await expect(depositTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    const depositHref = (await depositTx.getAttribute("href")) as string;
    info.annotations.push({ type: "deposit tx", description: depositHref });
    await expect(card.getByText("Your deposit").locator("xpath=following-sibling::dd[1]")).toHaveText(/^\$\d[\d,]*\.\d{2}$/, { timeout: 60_000 });
    await shot(page, info, "underwrite-deposited");

    const withdraw = card.getByRole("button", { name: "Withdraw" });
    await expect(withdraw).toBeEnabled();
    await withdraw.click();
    await expect(card.getByText("Withdrawn to wallet")).toBeVisible({ timeout: 150_000 });
    const withdrawTx = card.getByRole("link", { name: "tx ↗" });
    await expect(withdrawTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    await expect(withdrawTx).not.toHaveAttribute("href", depositHref);
    info.annotations.push({ type: "withdraw tx", description: (await withdrawTx.getAttribute("href")) as string });

    await expectNoHorizontalOverflow(page);
    await expectOptionD(page);
    await expectMonoNumerals(page);
    await shot(page, info, "underwrite");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { expectNoHorizontalOverflow, shot, trackPageErrors } from "./helpers";
import { blockFunding, installStandardWallet } from "./wallet-standard-mock";

/**
 * The wallet picker with a Wallet Standard wallet in the page (a mock, registered the way an extension
 * registers itself: see wallet-standard-mock.ts). Connect, refuse, disconnect, a wallet on mainnet, and the
 * silent pick-up after a reload. Every way the page could fund a wallet is blocked (Predict's faucet,
 * Liqback's test funds, the keeper's fee SOL), and nothing here signs or sends a transaction: signing is
 * covered by tests/wallet-standard.test.ts, and the real devnet purchase through a connected wallet by
 * e2e/solflare.spec.ts.
 *
 * Runs in the full suite, and on its own on any port with e2e/wallets.config.ts (no keeper, no saved burner).
 */

const pill = (page: Page) => page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']");
const picker = (page: Page) => page.getByRole("dialog", { name: "Connect a wallet" });
const LAST = "airbag.solflare.last";
const NAME = "liqback.wallet.name";
const remembered = (page: Page) => page.evaluate(([a, n]) => [localStorage.getItem(a), localStorage.getItem(n)], [LAST, NAME] as const);

/** "Connect wallet": the header's key on a wide screen, the wallet menu's row on a phone. */
async function openPicker(page: Page, info: TestInfo) {
  if (info.project.name === "mobile") {
    await pill(page).click();
    await page.getByRole("dialog", { name: "Burner wallet" }).getByRole("button", { name: "Connect wallet" }).click();
  } else {
    await page.locator("header").getByRole("button", { name: "Connect wallet" }).click();
  }
  await expect(picker(page)).toBeVisible();
}

test.describe("Wallet Standard wallets", () => {
  test("the picker: installed wallets first, with their own icon, then the test wallet, then wallets to get", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    const wallet = await installStandardWallet(page);
    await page.goto("/");
    await openPicker(page, info);
    const list = picker(page);
    const option = list.locator("[data-part='wallet-option']");
    await expect(option).toHaveCount(1);
    await expect(option).toContainText(wallet.name);
    await expect(option).toContainText("Detected");
    await expect(option.locator("img[data-part='wallet-icon']")).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);

    // Order: what is installed, then the test wallet, then the wallets to get.
    const y = async (sel: string) => (await list.locator(sel).first().boundingBox())!.y;
    expect(await y("[data-part='wallet-installed']")).toBeLessThan(await y("[data-part='wallet-use-test']"));
    expect(await y("[data-part='wallet-use-test']")).toBeLessThan(await y("[data-part='wallet-get']"));
    for (const [name, href] of [
      ["Phantom", "https://phantom.com/download"],
      ["Solflare", "https://solflare.com/download"],
      ["Backpack", "https://backpack.app/download"],
      ["Coinbase Wallet", "https://wallet.coinbase.com/"],
    ]) {
      await expect(list.getByRole("link", { name: `Get ${name}` })).toHaveAttribute("href", href);
    }
    // Each wallet's own mark, served from this site and loaded; Coinbase Wallet keeps its initial.
    const getRow = (name: string) => list.locator("[data-part='wallet-get'] > li").filter({ has: page.getByRole("link", { name: `Get ${name}` }) });
    for (const [name, src] of [
      ["Phantom", "/brand/wallets/phantom.svg"],
      ["Solflare", "/brand/solflare.svg"],
      ["Backpack", "/brand/wallets/backpack.svg"],
    ]) {
      const img = getRow(name).locator("img[data-part='wallet-icon']");
      await expect(img).toHaveAttribute("src", src);
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    }
    await expect(getRow("Coinbase Wallet").locator("img")).toHaveCount(0);
    await expect(list.getByText("No Solana devnet setting: it cannot sign here yet")).toBeVisible();
    // On a phone, a wallet with an in-app browser opens this page inside it.
    const openInApp = list.getByRole("link", { name: "Open in app" });
    if (info.project.name === "mobile") {
      await expect(openInApp).toHaveCount(3);
      await expect(openInApp.first()).toHaveAttribute("href", /^https:\/\/phantom\.com\/ul\/browse\/http%3A%2F%2Flocalhost%3A\d+%2F\?ref=http%3A%2F%2Flocalhost%3A\d+$/);
    } else {
      await expect(openInApp).toHaveCount(0);
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "wallet-picker", { viewport: true });

    // Opening the picker asked the wallet for nothing: no window, no silent request (nothing was remembered).
    expect(await wallet.calls()).toMatchObject({ prompts: 0, silent: 0, sign: 0 });
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("connect: a refusal is said plainly, a second ask connects, and disconnect goes back to the test wallet", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    const wallet = await installStandardWallet(page, { connect: "reject" });
    await page.goto("/");
    await openPicker(page, info);
    const list = picker(page);
    const option = list.locator("[data-part='wallet-option']").filter({ hasText: wallet.name });

    await option.click();
    await expect(list.getByRole("alert")).toHaveText(`Connection was cancelled in ${wallet.name}.`);
    expect(await remembered(page)).toEqual([null, null]);
    await shot(page, info, "wallet-picker-refused", { viewport: true });

    await wallet.setConnect("approve");
    await option.click();
    await expect(list).toHaveCount(0);
    await pill(page).click();
    const dialog = page.getByRole("dialog", { name: `${wallet.name} wallet` });
    await expect(dialog.getByText(`${wallet.name} · devnet`)).toBeVisible();
    await expect(dialog.getByText(wallet.address)).toBeVisible();
    // A wallet Liqback does not hold the key of: nothing to export or reset.
    await expect(dialog.getByRole("button", { name: /Export key/ })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Reset wallet" })).toHaveCount(0);
    await expect(page.locator("header").getByRole("button", { name: "Connect wallet" })).toHaveCount(0);
    expect(await remembered(page)).toEqual([wallet.address, wallet.name]);
    await shot(page, info, "wallet-connected", { viewport: true });

    await dialog.getByRole("button", { name: "Disconnect · back to burner" }).click();
    await pill(page).click();
    await expect(page.getByRole("dialog", { name: "Burner wallet" }).getByText("Devnet burner wallet")).toBeVisible();
    expect(await remembered(page)).toEqual([null, null]);
    expect((await wallet.calls()).sign, "connecting and disconnecting sign nothing").toBe(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a wallet that reports Solana mainnet is told so and is not connected", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    const wallet = await installStandardWallet(page, { name: "Coinbase Wallet", chains: ["solana:mainnet"] });
    await page.goto("/");
    await openPicker(page, info);
    const list = picker(page);
    await list.locator("[data-part='wallet-option']").filter({ hasText: wallet.name }).click();
    await expect(list.getByRole("alert")).toHaveText(
      "Coinbase Wallet reports Solana mainnet, not devnet. Liqback runs on devnet only: switch Coinbase Wallet to Devnet, or use the test wallet. Nothing was connected.",
    );
    expect(await remembered(page)).toEqual([null, null]);
    expect((await wallet.calls()).sign).toBe(0);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "wallet-picker-mainnet", { viewport: true });
    // The test wallet is still one tap away.
    await list.getByRole("button", { name: /Use a test wallet/ }).click();
    await expect(list).toHaveCount(0);
    await pill(page).click();
    await expect(page.getByRole("dialog", { name: "Burner wallet" })).toBeVisible();
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("after a reload: a remembered wallet that still trusts the site is picked up without a window, and an unknown one is never asked", async ({ page }) => {
    const errors = trackPageErrors(page);
    await blockFunding(page);
    const wallet = await installStandardWallet(page, { trusted: true });

    // Never connected here: the page must not help itself to the wallet, or even ask it quietly.
    await page.goto("/");
    await page.waitForTimeout(3200); // past the last look for wallets (2.5 s)
    expect(await wallet.calls()).toMatchObject({ prompts: 0, silent: 0 });
    await pill(page).click();
    await expect(page.getByRole("dialog", { name: "Burner wallet" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Used here before (what a successful connect leaves behind), then a reload.
    await page.evaluate(([a, n, addr, name]) => (localStorage.setItem(a, addr), localStorage.setItem(n, name)), [LAST, NAME, wallet.address, wallet.name] as const);
    await page.reload();
    await pill(page).click();
    await expect(page.getByRole("dialog", { name: `${wallet.name} wallet` }).getByText(wallet.address)).toBeVisible({ timeout: 15_000 });
    const calls = await wallet.calls();
    expect(calls.prompts, "no window opened").toBe(0);
    expect(calls.silent).toBeGreaterThanOrEqual(1);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

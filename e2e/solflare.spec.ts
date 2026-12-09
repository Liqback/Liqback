import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import {
  ACCEPT_REQUOTE,
  SOLSCAN_DEVNET_TX,
  activateKey,
  expectNoHorizontalOverflow,
  expectDefaultTheme,
  openDemoInstrument,
  pickCheapestCover,
  shot,
  trackPageErrors,
  waitForFundedWallet,
  waitForPoolRoom,
  walletBalance,
} from "./helpers";
import { LAST_SOLFLARE_KEY, installSolflare } from "./solflare-standin";

/**
 * The Solflare wallet path, through the wallet picker: connect, sign, refuse, reload, disconnect.
 *
 * The extension itself is replaced by a stand-in (see solflare-standin.ts): a
 * headless browser cannot run it or tap its approval window. The stand-in signs
 * with the suite's real devnet test wallet, so every transaction below is a
 * real one on devnet; only the wallet's own window is missing. The stand-in is Solflare's injected
 * provider (`window.solflare`), which the picker lists when no standard wallet named Solflare registered;
 * e2e/wallet-standard.spec.ts drives a Wallet Standard wallet.
 */

const pill = (page: Page) => page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']");
const burnerDialog = (page: Page) => page.getByRole("dialog", { name: "Burner wallet" });
const solflareDialog = (page: Page) => page.getByRole("dialog", { name: "Solflare wallet" });
const picker = (page: Page) => page.getByRole("dialog", { name: "Connect a wallet" });
const solflareOption = (page: Page) => picker(page).locator("[data-part='wallet-option']").filter({ hasText: "Solflare" });
const sendsTransaction = (r: Request) => r.method() === "POST" && (r.postData() ?? "").includes('"method":"sendTransaction"');
const remembered = (page: Page) => page.evaluate((k) => localStorage.getItem(k), LAST_SOLFLARE_KEY);

test.describe("Solflare wallet", () => {
  test("no wallet in this browser: the picker says so, and the burner keeps working", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await waitForFundedWallet(page);
    await pill(page).click();
    await burnerDialog(page).getByRole("button", { name: "Connect wallet" }).click();
    const list = picker(page);
    // The next step depends on the device: an extension on a computer, a wallet app's browser on a phone.
    const phone = info.project.name === "mobile";
    await expect(list.getByText(/^No Solana wallet found here\./)).toBeVisible();
    await expect(list.getByText(phone ? /Open this page in your wallet app's browser/ : /Install one below/)).toBeVisible();
    await expect(list.getByRole("link", { name: "Get Solflare" })).toHaveAttribute("href", "https://solflare.com/download");
    await expect(list.getByRole("link", { name: "Open in app" })).toHaveCount(phone ? 3 : 0);
    await list.getByRole("button", { name: /Use a test wallet/ }).click();
    await expect(list).toHaveCount(0);
    // Still on the burner, still funded, and the picker can be opened again.
    await pill(page).click();
    const dialog = burnerDialog(page);
    await expect(dialog.getByText("Devnet burner wallet")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Connect wallet" })).toBeEnabled();
    expect(await walletBalance(page)).toBeGreaterThan(0);
    expect(await remembered(page)).toBeNull();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "solflare-missing", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("Solflare declines, throws, or never answers: each is said plainly, and asking again connects", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const wallet = await installSolflare(page, { connect: "decline" });
    await page.goto("/");
    await waitForFundedWallet(page);
    await pill(page).click();
    await burnerDialog(page).getByRole("button", { name: "Connect wallet" }).click();
    const dialog = picker(page);
    const connect = solflareOption(page);
    const cancelled = dialog.getByText("Connection was cancelled in Solflare.");

    // 1. The extension resolves `false` when the user declines. That is a cancellation, not a missing address.
    await connect.click();
    await expect(cancelled).toBeVisible();
    await expect(dialog.getByText(/did not return an address|undefined|\[object/)).toHaveCount(0);

    // 2. A refusal thrown as a plain object reads the same.
    await wallet.setConnect("throw-object");
    await connect.click();
    await expect.poll(async () => (await wallet.calls()).connect).toBe(2);
    await expect(cancelled).toBeVisible();
    await expect(dialog.getByText(/undefined|\[object/)).toHaveCount(0);

    // 3. Its window was closed: the request never settles. The button says it is waiting and can still be tapped.
    await wallet.setConnect("never");
    await connect.click();
    await expect(connect).toContainText("Waiting… tap to ask again");
    await expect(connect).toBeEnabled();
    await expect(cancelled).toHaveCount(0);
    await shot(page, info, "solflare-waiting", { viewport: true });

    // 4. Asked again, and this time approved: connected, with the earlier request still hanging.
    await wallet.setConnect("approve");
    await connect.click();
    await expect(dialog).toHaveCount(0);
    await pill(page).click();
    const sol = solflareDialog(page);
    await expect(sol).toBeVisible();
    await expect(sol.getByText("Solflare · devnet")).toBeVisible();
    await expect(sol.getByText(wallet.address)).toBeVisible();
    // A wallet Liqback does not hold the key of: nothing to export or reset.
    await expect(sol.getByRole("button", { name: /Export key/ })).toHaveCount(0);
    await expect(sol.getByRole("button", { name: "Reset wallet" })).toHaveCount(0);
    await expect(page.locator("header").getByRole("button", { name: "Connect wallet" })).toHaveCount(0);
    expect(await remembered(page)).toBe(wallet.address);
    await waitForFundedWallet(page);
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await shot(page, info, "solflare-connected", { viewport: true });

    // 5. Disconnect: back to the burner, and the wallet is no longer remembered.
    await sol.getByRole("button", { name: "Disconnect · back to burner" }).click();
    await pill(page).click();
    await expect(burnerDialog(page).getByText("Devnet burner wallet")).toBeVisible();
    expect(await remembered(page)).toBeNull();
    expect(wallet.signatures(), "connecting and disconnecting sign nothing").toBe(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("after a reload: a Solflare wallet that is still connected is picked up without asking, and only if it was used here before", async ({ page }) => {
    const errors = trackPageErrors(page);
    const wallet = await installSolflare(page, { alreadyConnected: true });

    // Never connected to Liqback in this browser: the page must not help itself to the wallet.
    await page.goto("/");
    await waitForFundedWallet(page);
    await page.waitForTimeout(3200); // past the last look for the extension (2.5 s)
    await pill(page).click();
    await expect(burnerDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");

    // Used here before (what a successful connect leaves behind), then a reload.
    await page.evaluate(([k, a]) => localStorage.setItem(k, a), [LAST_SOLFLARE_KEY, wallet.address] as const);
    await page.reload();
    await expect(page.locator("header").getByRole("button", { name: "Connect wallet" })).toHaveCount(0, { timeout: 15_000 });
    await pill(page).click();
    await expect(solflareDialog(page).getByText(wallet.address)).toBeVisible();
    // Picked up by reading the extension's state: it was never asked, so no window could have opened.
    expect((await wallet.calls()).connect).toBe(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("cover through Solflare: a refusal or a blank signature sends nothing; an approval arms it; the exit is signed by Solflare too @desktop-only", async ({ page }, info) => {
    // Up to 8 minutes of it may go to waiting for a free SOL slot (below), the rest to the run itself.
    test.setTimeout(18 * 60_000);
    const errors = trackPageErrors(page);
    const wallet = await installSolflare(page);
    let sends = 0;
    page.on("request", (r) => {
      if (sendsTransaction(r)) sends += 1;
    });

    await openDemoInstrument(page);
    await page.locator("header").getByRole("button", { name: "Connect wallet" }).click();
    await solflareOption(page).click();
    await expect(picker(page)).toHaveCount(0);
    await expect(page.locator("header").getByRole("button", { name: "Connect wallet" })).toHaveCount(0);
    await pill(page).click();
    await expect(solflareDialog(page).getByText(wallet.address)).toBeVisible();
    await page.keyboard.press("Escape");
    await waitForFundedWallet(page);
    await pickCheapestCover(page);
    // This wallet opens its own 5-minute SOL pool (it joins none another wallet holds cover in): start
    // only once the keeper has a SOL slot free, as earlier tests' pools settle (Dec 6 desktop run:
    // "SOL cover is at its cap" on the test keeper's book).
    const openSol = await waitForPoolRoom(page, "SOL");
    info.annotations.push({ type: "SOL pools open before the buy", description: String(openSol) });

    const key = activateKey(page);
    const accept = page.getByRole("button", { name: ACCEPT_REQUOTE }).first();
    // The page's own answer when the devnet RPC turns the tap away (src/lib/engine/guards.ts), under the key with
    // its Try again key (CoverCard's "activate-retry" notice). The test shares one IP with the e2e keeper, which
    // opens the pool in the same seconds.
    const rpcBusy = page.locator("[data-part='activate-retry']").filter({ hasText: "Devnet RPC is rate-limiting. Wait a few seconds and tap again." });
    const retryKey = rpcBusy.getByRole("button", { name: "Try again", exact: true });
    const RPC_RETRIES = 3;
    /**
     * Tap the cover button; if the live pool priced above the estimate, accept the real number (at most 3 times);
     * if the devnet RPC turned the tap away, wait as the page asks and tap Try again (at most RPC_RETRIES times);
     * stop at `outcome`. Anything else on the page, or more of either, fails.
     */
    const tapUntil = async (outcome: Locator) => {
      await key.or(accept).first().click();
      let accepts = 0;
      let retries = 0;
      while (accepts < 3) {
        await expect(outcome.or(accept).or(retryKey).first()).toBeVisible({ timeout: 150_000 });
        if (await outcome.isVisible()) return;
        if (await accept.isVisible()) {
          accepts += 1;
          await accept.click();
          continue;
        }
        if (retries >= RPC_RETRIES) break;
        retries += 1;
        info.annotations.push({ type: "devnet RPC rate-limited the tap", description: `Try again ${retries} of ${RPC_RETRIES}` });
        await page.waitForTimeout(5_000);
        await retryKey.click();
        // The tap clears the notice as it starts again; a second refusal brings a new one.
        await expect(retryKey).toBeHidden({ timeout: 15_000 });
      }
      await expect(outcome).toBeVisible({ timeout: 150_000 });
    };

    // 1. The user says no in Solflare (a plain `{ code: 4001 }` object, as the extension throws it).
    await wallet.setSign("refuse");
    await tapUntil(page.getByText("Signature cancelled in the wallet. Nothing was sent."));
    expect((await wallet.calls()).sign, "Solflare was asked to sign").toBeGreaterThanOrEqual(1);
    expect(sends, "a refused signature sends nothing").toBe(0);
    await expect(page.getByText("LIQBACK ARMED", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/\[object Object\]/)).toHaveCount(0);
    await shot(page, info, "solflare-refused");

    // 2. Solflare hands the transaction back without the connected account's signature.
    await wallet.setSign("blank");
    await tapUntil(page.getByText(/^Solflare did not sign as .{4}….{4}\. Switch back to that account in Solflare, or reconnect\. Nothing was sent\.$/));
    expect(sends, "an unsigned transaction is never sent").toBe(0);
    expect(wallet.signatures()).toBe(0);
    await expect(page.getByText("LIQBACK ARMED", { exact: true })).toHaveCount(0);

    // 3. Approved: one real swap on devnet, signed by the wallet and sent by Liqback.
    await wallet.setSign("approve");
    const funded = (await walletBalance(page)) ?? 0;
    await tapUntil(page.getByText("LIQBACK ARMED", { exact: true }));
    const coverTx = page.getByRole("link", { name: /^cover tx / });
    await expect(coverTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    info.annotations.push({ type: "cover tx (Solflare)", description: (await coverTx.getAttribute("href")) as string });
    const afterBuy = wallet.signatures();
    expect(afterBuy, "the cover swap was signed by Solflare").toBeGreaterThanOrEqual(1);
    expect(sends).toBeGreaterThanOrEqual(1);
    await expect.poll(async () => (await walletBalance(page)) ?? funded, { timeout: 60_000 }).toBeLessThan(funded);
    await shot(page, info, "solflare-armed");

    // 4. The policy page keeps the Solflare wallet, and the early exit is signed by it as well.
    const before = (await walletBalance(page)) ?? 0;
    await page.getByRole("link", { name: /Policy page/ }).click();
    await expect(page).toHaveURL(/\/cover\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    await expect(page.getByText("LIQBACK ARMED", { exact: true })).toBeVisible({ timeout: 60_000 });
    await pill(page).click();
    await expect(solflareDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Early exit: sell this cover back to the pool" }).click();
    await page.getByRole("button", { name: "Sell cover now" }).click();
    await expect(page.getByText("EXITED EARLY", { exact: true })).toBeVisible({ timeout: 150_000 });
    await expect(page.getByRole("link", { name: /^exit tx / })).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    expect(wallet.signatures(), "the exit was signed by Solflare").toBeGreaterThan(afterBuy);
    await expect.poll(async () => (await walletBalance(page)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(before);
    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

import fs from "node:fs";
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { expect, test, type Page, type Request, type Route } from "@playwright/test";
import { DEVNET_USDC_MINT } from "../src/lib/config";
import { TEST_FUNDS_COPY } from "../src/lib/test-funds";
import { activateKey, openAdjust, pills, shot, trackPageErrors, waitForFundedWallet } from "./helpers";
import { BURNER_STATE } from "./paths";

/**
 * D1 (DEV_PROMPT_TONIGHT Session 2, DECLUTTER_SPEC §4.6): Predict's devnet faucet refuses a new wallet (its
 * daily cap), and the visitor gets past it with Liqback's own test funds (100 mUSDC + 0.02 SOL from the
 * separate test-funds wallet) instead of a dead Activate key; a wallet under one cover's cost is offered them
 * in the wallet menu, and a refusal says why in the keeper's words.
 *
 * Fixtures, at the browser's edge only: Predict's faucet answers 429; the shared test wallet reads as
 * empty until Liqback's test funds are asked for; and the test-funds route answers as the keeper does.
 * No claim is made and no funds move (handoff §0: no e2e on the live keeper wallet; the test keeper's
 * test-funds wallet stays empty). After the claim the real balances of the shared test wallet (already
 * excluded from traction) show through, so the Activate key is the real one, fed by real devnet balances.
 */

const isRpc = (r: Request) => r.method() === "POST" && (r.postData() ?? "").includes('"jsonrpc"');
const FAUCET = /pm-amm-devnet\.vercel\.app\/api\/faucet/;

/** The shared test wallet's address and its mUSDC account, from the saved browser state (the key is never printed). */
function sharedWallet(): { owner: string; ata: string } {
  const state = JSON.parse(fs.readFileSync(BURNER_STATE, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const secret = state.origins.flatMap((o) => o.localStorage).find((e) => e.name === "airbag")?.value;
  if (!secret) throw new Error("the shared test wallet is missing from .data/e2e/burner.json (run the setup project)");
  const owner = Keypair.fromSecretKey(bs58.decode(secret)).publicKey;
  return { owner: owner.toBase58(), ata: getAssociatedTokenAddressSync(new PublicKey(DEVNET_USDC_MINT), owner).toBase58() };
}

/** Predict's faucet: every claim is rate-limited for 40 minutes (CORS preflights pass). */
async function faucetRateLimited(page: Page): Promise<{ posts: () => number }> {
  let posts = 0;
  await page.route(FAUCET, (route) => {
    if (route.request().method() !== "POST") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    }
    posts += 1;
    return route.fulfill({ status: 429, headers: { "retry-after": "2400", "access-control-allow-origin": "*", "access-control-expose-headers": "retry-after" }, json: { error: "Rate limit exceeded" } });
  });
  return { posts: () => posts };
}

/** The wallet's own SOL and mUSDC reads answer "empty" while `empty()` is true; everything else is the real RPC. */
async function walletReadsEmpty(page: Page, w: { owner: string; ata: string }, empty: () => boolean): Promise<void> {
  await page.route(
    (url) => !url.pathname.startsWith("/api/") && url.origin !== new URL(page.url() || "http://localhost").origin,
    async (route: Route) => {
      const req = route.request();
      if (!empty() || !isRpc(req)) return route.continue();
      const body = JSON.parse(req.postData() ?? "{}") as { id?: unknown; method?: string; params?: unknown[] };
      const first = Array.isArray(body.params) ? body.params[0] : undefined;
      if (body.method === "getBalance" && first === w.owner) {
        return route.fulfill({ json: { jsonrpc: "2.0", id: body.id, result: { context: { slot: 1 }, value: 0 } } });
      }
      if (body.method === "getTokenAccountBalance" && first === w.ata) {
        return route.fulfill({ json: { jsonrpc: "2.0", id: body.id, error: { code: -32602, message: "Invalid param: could not find account" } } });
      }
      return route.continue();
    },
  );
}

test.describe("faucet fallback (D1)", () => {
  test("Predict's faucet says 429: the page says so, Activate stays live, Liqback sends test funds, and a toast says so", async ({ page }, info) => {
    test.setTimeout(4 * 60_000);
    const errors = trackPageErrors(page);
    const wallet = sharedWallet();
    let fallbackAsked: string | null = null;
    const faucet = await faucetRateLimited(page);
    await walletReadsEmpty(page, wallet, () => fallbackAsked === null);
    await page.route("**/api/cover/faucet", async (route) => {
      fallbackAsked = (JSON.parse(route.request().postData() ?? "{}") as { wallet?: string }).wallet ?? "";
      // What the keeper answers when it has sent them (keeper/core.ts sendTestFunds).
      return route.fulfill({ json: { ok: true, sent: true, usdc: 100, sol: 0.02, grant: { usdc: 100, sol: 0.02 }, sig: "fixture-no-funds-moved" } });
    });
    // The fee grant is not part of this path; nothing may reach the keeper for it.
    await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Not part of this spec." } }));

    await page.goto("/");
    const pill = page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']");
    const dot = pill.locator("span.rounded-full").first();
    // Lazy (P2-3): the page load reads the wallet (zero shows as zero) but asks nobody for funds.
    await expect(pill).toContainText("0.00 mUSDC", { timeout: 60_000 });
    await expect(dot).toHaveClass(/bg-ink-3/);
    await pill.click();
    const menu = page.getByRole("dialog", { name: "Burner wallet" });
    await expect(menu.getByText("No test funds yet")).toBeVisible();
    // Under one cover's cost: the menu offers Liqback's test funds before anything is asked.
    await expect(menu.getByRole("button", { name: "Get test funds from Liqback" })).toBeVisible();
    await page.keyboard.press("Escape");
    expect(faucet.posts(), "the page load asked Predict's faucet").toBe(0);

    // Step 1 of the tester card: "Try it now" is the tap that asks for test funds.
    await page.getByRole("button", { name: /Try it now/ }).click();
    await openAdjust(page);
    await pills(page, "Cover window").getByRole("button", { name: "5 min" }).click();
    const card = page.locator("[data-part='wallet-funding']");
    await expect(card).toContainText("Predict's test-money faucet is busy.", { timeout: 60_000 });
    expect(faucet.posts()).toBe(1);
    // Waiting, not broken: an amber dot on the pill, never a red one.
    await expect(dot).toHaveClass(/bg-orange/);
    await expect(dot).not.toHaveClass(/bg-red/);
    await expect(dot).not.toHaveClass(/pulse-dot/);
    // §4.6: Activate stays live (its tap uses Liqback's backup), with the reason and the way past it right under it.
    // Finding 6: the card's one key gets the test funds while the wallet holds less than the cover costs.
    const fundKey = page.locator("#activate-key");
    await expect(fundKey).toHaveText("Get test funds to activate");
    await expect(fundKey).toBeEnabled();
    // One button: the card's own offer steps aside while the notice carries it.
    await expect(page.locator("[data-part='cover-test-funds']")).toHaveCount(0);
    await expect(card).toContainText("Predict's faucet is asked again at");
    await expect(card.getByRole("button", { name: "Get test funds from Liqback" }), "one orange key at a time").toHaveCount(0);
    const getFunds = fundKey;
    await shot(page, info, "faucet-fallback-offered");

    await getFunds.click();
    await expect.poll(() => fallbackAsked, { timeout: 10_000 }).toBe(wallet.owner);
    await expect(page.locator("[data-part='test-funds-toast']")).toHaveText("Liqback sent 100 test mUSDC and 0.02 SOL for fees to this wallet.");
    // The real balances of the test wallet now show through, and the key is live.
    await waitForFundedWallet(page, 60, 90_000);
    await expect(card).toHaveCount(0);
    await expect(dot).toHaveClass(/bg-green/);
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });
    const activate = activateKey(page);
    await expect(activate).toBeEnabled({ timeout: 60_000 });
    expect(faucet.posts(), "Predict's faucet is not hammered while it rate-limits").toBe(1);
    await shot(page, info, "faucet-fallback-activate-enabled");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a wallet under one cover's cost: the menu's button asks Liqback, and a refusal says why in the keeper's words", async ({ page }) => {
    test.setTimeout(3 * 60_000);
    const errors = trackPageErrors(page);
    const wallet = sharedWallet();
    const faucet = await faucetRateLimited(page);
    await walletReadsEmpty(page, wallet, () => true);
    let asked = 0;
    const refusal = TEST_FUNDS_COPY.alreadyClaimed(19 * 3600);
    await page.route("**/api/cover/faucet", (route) => {
      asked += 1;
      // What the keeper answers a wallet that claimed today (keeper/test-funds.ts).
      return route.fulfill({ status: 429, json: { ok: false, error: refusal, retryAfter: 19 * 3600 } });
    });
    await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Not part of this spec." } }));

    await page.goto("/");
    const pill = page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']");
    await expect(pill).toContainText("0.00 mUSDC", { timeout: 60_000 });
    await pill.click();
    const menu = page.getByRole("dialog", { name: "Burner wallet" });
    const get = menu.getByRole("button", { name: "Get test funds from Liqback" });
    await get.click();
    await expect(menu.locator("[data-part='test-funds-refused']")).toHaveText("This wallet already claimed its test funds today. Come back in about 19 hours.");
    // Asking again cannot help for hours: the button rests, the reason stays under it.
    await expect(get).toBeDisabled();
    expect(asked).toBe(1);
    expect(faucet.posts(), "the button asks Liqback, not Predict's faucet").toBe(0);
    await expect(page.locator("[data-part='test-funds-toast']")).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

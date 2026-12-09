import { expect, test, type Page } from "@playwright/test";
import { ACCENT_KEY, DEFAULT_ACCENT, deriveAccent } from "../src/lib/accent";
import { LEADERBOARD_EMPTY, TEST_MONEY_LABEL } from "../src/components/WalletProfileView";
import { shortAddr } from "../src/lib/format";
import { installStandardWallet } from "./wallet-standard-mock";

/**
 * A visitor's own accent (src/lib/accent.ts), wallet profiles and the leaderboard, in a browser.
 *
 * Runs in the full suite, and on its own against a local `next start` on port 3400 with
 * playwright.accent.config.ts. Either way nothing is funded: the faucet, Liqback's test funds and the keeper's
 * fee grant are blocked, so a page visit creates a burner in this browser and nothing more.
 * ACCENT_SHOTS_DIR, when set, also saves the review screenshots there. ACCENT_TRADER_SECRET (a test burner's key
 * whose wallet has a trade in the local keeper store) lets the burner save and remove a name; without it the
 * keeper refuses the name for a wallet that never traded, which is checked instead.
 */

const SHOTS = process.env.ACCENT_SHOTS_DIR;
/** A wallet nobody has used: its profile reads zero. */
const UNUSED = "BW21wBsjrcF1a5QUZT2NaGQVEbzXWdaN3rZEhDvtnmKb";
const TRADER_SECRET = process.env.ACCENT_TRADER_SECRET;
const NEVER_TRADED = "A profile name is for wallets that have bought or sold cover here.";
const NOT_ON_YET = "not switched on yet";

async function blockFunding(page: Page) {
  const refuse = { status: 503, json: { ok: false, error: "Blocked in this check: nothing is funded." } };
  await page.route("**/api/cover/gas", (r) => r.fulfill(refuse));
  await page.route("**/api/cover/faucet", (r) => r.fulfill(refuse));
  await page.route(/pm-amm-devnet\.vercel\.app\//, (r) => r.abort());
}

const phone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 640;
const cssVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim().toUpperCase(), name);
const theme = (page: Page) => page.evaluate(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light") as "dark" | "light");

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  const w = page.viewportSize()?.width ?? 0;
  await page.waitForTimeout(450); // colour transitions end
  await page.screenshot({ path: `${SHOTS}/${w}-${name}.png` });
}

/** The colour panel: the header's key from `sm` up, the wallet menu on a phone. */
async function openPanel(page: Page) {
  if (phone(page)) {
    await page.locator("[data-tour='wallet']").click();
    const panel = page.locator("[data-part='wallet-accent']");
    await expect(panel).toBeVisible();
    return panel;
  }
  await page.locator("[data-part='accent-key']").click();
  const panel = page.getByRole("dialog", { name: "Site colour" });
  await expect(panel).toBeVisible();
  return panel;
}

test.beforeEach(async ({ page }) => {
  await blockFunding(page);
});

test("a visitor picks an accent: it is applied everywhere the accent is used, kept across a reload, and reset in one click", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Public Beta · Devnet").first()).toBeVisible();
  expect(await cssVar(page, "--orange")).toBe(DEFAULT_ACCENT);

  const panel = await openPanel(page);
  await expect(panel.getByRole("radio", { name: "Rescue orange (default)" })).toHaveAttribute("aria-checked", "true");
  await expect(panel.locator("[data-part='accent-reset']")).toBeDisabled();
  await shot(page, "picker-open");

  await panel.getByRole("radio", { name: "Blue" }).click();
  const blue = deriveAccent("#3D6BFF")!;
  const t = await theme(page);
  await expect.poll(() => cssVar(page, "--orange")).toBe(blue[t].a);
  expect(await cssVar(page, "--on-orange")).toBe(blue[t].on);
  expect(await page.evaluate((k) => localStorage.getItem(k), ACCENT_KEY)).toContain('"hex":"#3D6BFF"');
  // The logo's tile in the header follows it; its attribute (what the server sent) is still rescue orange.
  const tile = page.locator("header").getByRole("img", { name: "Liqback" }).first().locator("rect");
  await expect(tile).toHaveAttribute("fill", DEFAULT_ACCENT);
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  await expect(tile).toHaveCSS("fill", rgb(blue[t].a));
  // The call to action, in the accent with readable text on it.
  const cta = page.locator(".key-primary").first();
  await expect(cta).toHaveCSS("background-color", rgb(blue[t].a));
  await expect(cta).toHaveCSS("color", rgb(blue[t].on));
  // The tab's icon is the tile in the accent.
  expect(await page.locator('link[rel~="icon"]').first().getAttribute("href")).toMatch(/^data:image\/svg\+xml,/);
  // Semantic colours are untouched.
  expect(await cssVar(page, "--green")).toMatch(/^#(34D399|059669)$/);
  expect(await cssVar(page, "--red")).toMatch(/^#(F87171|DC2626)$/);

  // A reload keeps it, applied before the page is interactive (the inline boot script).
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--orange").toUpperCase())).toBe(blue[t].a);
  await expect(tile).toHaveCSS("fill", rgb(blue[t].a));
  await shot(page, `accent-blue-${t}`);

  // The other theme gets the accent's own variant for its paper.
  await page.locator("[data-part='theme-toggle']").click();
  const other = await theme(page);
  expect(other).not.toBe(t);
  await expect.poll(() => cssVar(page, "--orange")).toBe(blue[other].a);
  await shot(page, `accent-blue-${other}`);

  // A second accent: signal yellow (nudged darker on the light paper so it reads at 3:1).
  const p2 = await openPanel(page);
  await p2.getByRole("radio", { name: "Signal yellow" }).click();
  const yellow = deriveAccent("#F5B700")!;
  await expect.poll(() => cssVar(page, "--orange")).toBe(yellow[other].a);
  if (other === "light") await expect(p2.locator("[data-part='accent-status']")).toContainText("adjusted from");
  await page.keyboard.press("Escape");
  await shot(page, `accent-yellow-${other}`);
  await page.locator("[data-part='theme-toggle']").click();
  await expect.poll(() => cssVar(page, "--orange")).toBe(yellow[t].a);
  await shot(page, `accent-yellow-${t}`);
  // Back to the default theme for the rest.
  if (t !== "dark") await page.locator("[data-part='theme-toggle']").click();

  // Reset: one click, back to rescue orange, nothing stored.
  const p3 = await openPanel(page);
  await p3.locator("[data-part='accent-reset']").click();
  await expect.poll(() => cssVar(page, "--orange")).toBe(DEFAULT_ACCENT);
  expect(await page.evaluate((k) => localStorage.getItem(k), ACCENT_KEY)).toBeNull();
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--orange"))).toBe("");
  expect(await page.locator('link[rel~="icon"]').first().getAttribute("href")).not.toMatch(/^data:/);
  await page.reload();
  expect(await cssVar(page, "--orange")).toBe(DEFAULT_ACCENT);
});

test("a custom colour: typed as hex it applies; one that passes for the payout green is refused", async ({ page }) => {
  await page.goto("/leaderboard");
  const panel = await openPanel(page);
  await panel.locator("[data-part='accent-hex']").fill("#34D399");
  await panel.getByRole("button", { name: "Apply" }).click();
  await expect(panel.locator("[data-part='accent-status']")).toContainText("Too close to the payout green");
  expect(await cssVar(page, "--orange")).toBe(DEFAULT_ACCENT);
  await panel.locator("[data-part='accent-hex']").fill("#8b5cf6");
  await panel.getByRole("button", { name: "Apply" }).click();
  const violet = deriveAccent("#8B5CF6")!;
  await expect.poll(async () => cssVar(page, "--orange")).toBe(violet[await theme(page)].a);
  await panel.locator("[data-part='accent-reset']").click();
  await expect.poll(() => cssVar(page, "--orange")).toBe(DEFAULT_ACCENT);
});

test("a wallet's profile: devnet test money, zero shows zero, and the wallet menu links to your own", async ({ page }) => {
  if (TRADER_SECRET) await page.addInitScript((secret) => localStorage.setItem("airbag", secret), TRADER_SECRET);
  await page.goto(`/profile/${UNUSED}`);
  await expect(page.locator("[data-part='profile-label']")).toHaveText(`Wallet profile · ${TEST_MONEY_LABEL}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shortAddr(UNUSED));
  await expect(page.locator("[data-part='total-covers'] dd").first()).toHaveText("0");
  await expect(page.locator("[data-part='total-premium'] dd").first()).toHaveText("$0.00");
  await expect(page.locator("[data-part='profile-empty']")).toHaveText("No covers bought from this wallet yet.");
  await expect(page.locator("[data-part='profile-not-yours']")).toBeVisible();
  await expect(page.locator("[data-part='profile-accent']")).toBeVisible();

  // The active wallet's own profile, from the wallet menu.
  await page.locator("[data-tour='wallet']").click();
  await page.locator("[data-part='wallet-profile-link']").click();
  await expect(page).not.toHaveURL(new RegExp(UNUSED));
  await expect(page).toHaveURL(/\/profile\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  const own = page.url().split("/").pop()!;
  await expect(page.locator("[data-part='profile-form']")).toBeVisible();
  // The gate's test wallet is the same from run to run (e2e/burner.setup.ts reuses .data/e2e/burner.json), so it may
  // have bought cover here in an earlier run: this page's own count, read from the keeper's index like the save
  // check, says which. With covers it may take a name; with none, it may not.
  const covers = page.locator("[data-part='total-covers'] dd").first();
  await expect(covers).toHaveText(/^\d[\d,]*$/);
  const traded = Boolean(TRADER_SECRET) || Number(((await covers.textContent()) ?? "").replace(/,/g, "")) > 0;
  // A refused name is said before anything is signed.
  await page.locator("[data-part='profile-name']").fill("admin");
  await expect(page.locator("[data-part='profile-form']")).toContainText("That name is reserved.");
  await expect(page.locator("[data-part='profile-save']")).toBeDisabled();
  // Signed in this browser by the burner (no transaction), checked by the server, then shown.
  await page.locator("[data-part='profile-name']").fill("Accent check");
  await page.locator("[data-part='profile-save']").click();
  const note = page.locator("[data-part='profile-note']");
  await expect(note).toBeVisible();
  // Against a keeper worker deployed before /profile existed, the site says so plainly instead.
  if ((await note.textContent())?.includes(NOT_ON_YET)) return;
  if (!traded) {
    // A fresh burner never traded: its signature checked out, and the keeper keeps nothing for it.
    await expect(note).toHaveText(NEVER_TRADED);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(shortAddr(own));
    return;
  }
  await expect(note).toHaveText("Saved. Signed by this wallet.");
  // The name, and always beside it the shortened address: a name never stands alone.
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1.locator("[data-part='wallet-name']")).toHaveText("Accent check", { timeout: 15_000 });
  await expect(h1.locator("[data-part='wallet-name-address']")).toHaveText(shortAddr(own));
  if (SHOTS) await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "profile-own");
  // And taken off again, so the check leaves nothing behind.
  await page.locator("[data-part='profile-clear']").click();
  await expect(page.locator("[data-part='profile-note']")).toHaveText("Name and colour removed.");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shortAddr(own), { timeout: 15_000 });
});

test("a connected wallet signs the name through Wallet Standard (solana:signMessage), not the test wallet's key", async ({ page }) => {
  const wallet = await installStandardWallet(page, { trusted: true });
  // Remembered here, so the page reconnects it silently on load (no window).
  await page.addInitScript(([address, name]) => {
    localStorage.setItem("airbag.solflare.last", address);
    localStorage.setItem("liqback.wallet.name", name);
  }, [wallet.address, wallet.name] as const);
  await page.goto(`/profile/${wallet.address}`);
  await expect(page.locator("[data-part='profile-form']")).toBeVisible({ timeout: 30_000 });
  await page.locator("[data-part='profile-name']").fill("Mock Signer");
  await page.locator("[data-part='profile-save']").click();
  const note = page.locator("[data-part='profile-note']");
  await expect(note).toBeVisible();
  const calls = await wallet.calls();
  expect(calls.messages).toBe(1);
  expect(calls.sign).toBe(0);
  // The site checked the wallet's signature (a bad one reads "The signature does not match this wallet.");
  // the keeper keeps no name for a wallet that never traded.
  const text = (await note.textContent()) ?? "";
  if (!text.includes(NOT_ON_YET)) await expect(note).toHaveText(NEVER_TRADED);
});

test("the leaderboard: devnet test money, an honest empty state or a ranking, the not-counted activity apart, linked from the footer", async ({ page }) => {
  await page.goto("/stats");
  await page.locator("[data-part='leaderboard-footer-link']").click();
  await expect(page).toHaveURL(/\/leaderboard$/);
  await expect(page.locator("[data-part='leaderboard-label']")).toHaveText(`Leaderboard · ${TEST_MONEY_LABEL}`);
  await expect(page.getByRole("navigation", { name: "Main" }).first().getByRole("link", { name: /leaderboard/i })).toHaveCount(0);
  const empty = page.locator("[data-part='leaderboard-empty']");
  const table = page.locator("[data-part='leaderboard-table']");
  await expect(empty.or(table)).toBeVisible();
  if (await empty.isVisible()) await expect(empty).toContainText(LEADERBOARD_EMPTY);
  const left = page.locator("[data-part='leaderboard-not-counted']");
  if (await left.count()) {
    await expect(left).not.toHaveAttribute("open", "");
    await expect(left.locator("summary")).toHaveText("Sandbox and test activity (not counted)");
  }
  await expect(page.locator("main")).not.toContainText(/\b(prize|reward|points|airdrop|earn)\b/i);
  await shot(page, "leaderboard");
});

test("a seeded wallet's profile, for review", async ({ page }) => {
  const wallet = process.env.ACCENT_SEED_WALLET;
  test.skip(!wallet, "only with the local seeded store");
  await page.goto(`/profile/${wallet}`);
  await expect(page.locator("[data-part='profile-cover']").first()).toBeVisible();
  await expect(page.locator("[data-part='cover-sandbox']").first()).toHaveText("Sandbox");
  await shot(page, "profile-seeded");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${page.viewportSize()?.width}-profile-seeded-full.png`, fullPage: true });
});

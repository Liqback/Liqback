import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { UNSOLD_SANDBOX_PULL_SECS } from "../src/lib/engine/strikes";
import {
  directPools,
  expectChrome,
  expectMonoNumerals,
  expectNoHorizontalOverflow,
  expectDefaultTheme,
  goToEarnYield,
  openDirectPools,
  pills,
  shot,
  trackPageErrors,
  waitForFundedWallet,
  walletBalance,
} from "./helpers";

const SOLSCAN_DEVNET_TX = /^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{60,90}\?cluster=devnet$/;

/** A sandbox pool the deposit backs has the deposit, the withdrawal and their checks ahead of it. */
const SANDBOX_MIN_LEFT_SECS = 6 * 60;
/** A listed pool younger than this is at least 4 minutes from the keeper's unsold pull, which needs UNSOLD_SANDBOX_PULL_SECS. */
const YOUNG_POOL_SECS = UNSOLD_SANDBOX_PULL_SECS - 4 * 60;
/** As keeper/unsold.ts: below this net YES a wallet holds nothing. */
const DUST_YES = 1e-6;
type StatePool = { pda: string; demo: boolean; endTs: number; createdAt: number; resolved: unknown; touch: unknown; pull?: unknown };
type StateEvent = { market: string; wallet: string; kind: string; yes: number };
type KeeperState = { keeper: string | null; markets: StatePool[]; events: StateEvent[] };

/**
 * Is someone other than the keeper in pool `pda`, by the events /api/keeper/state carries? Then the keeper
 * never pulls it as unsold: net YES held by another wallet, or a deposit by another wallet, withdrawn again
 * or not (keeper/unsold.ts `othersInPool`, the same rule).
 */
function othersIn(state: KeeperState, pda: string): boolean {
  const net = new Map<string, number>();
  for (const e of state.events) {
    if (e.market !== pda || e.wallet === state.keeper) continue;
    if (e.kind === "lp-deposit") return true;
    if (e.kind === "buy") net.set(e.wallet, (net.get(e.wallet) ?? 0) + e.yes);
    else if (e.kind === "sell") net.set(e.wallet, (net.get(e.wallet) ?? 0) - e.yes);
  }
  return [...net.values()].some((yes) => yes > DUST_YES);
}

/**
 * An open, untouched sandbox pool with SANDBOX_MIN_LEFT_SECS ahead of it that the keeper cannot be about to
 * pull. Since Dec 7 the keeper takes back the seed of a sandbox pool nobody else is in once it is 7 minutes
 * past its opening and its last admitted sale (keeper/unsold.ts), so a listed pool late in that wait could be
 * pulled between this pick and the deposit. A listed pool is taken only when that rule cannot reach it first:
 * someone other than the keeper is in it, or it opened under YOUNG_POOL_SECS ago. Of those, the one that ends
 * first: Earn shows the open pools that end first, eight of them (src/lib/engine/lp-list.ts MAX_CARDS), and
 * the 24h standing pools end last. With none, the test's own: the keeper opens one, or joins one nobody else
 * holds, for a SOL long 5% move over 15 minutes, as the page's sandbox key asks for one, and admits a sale
 * on it, which starts the wait again. Once the deposit lands, a deposit by someone other than the keeper
 * keeps the pool from being pulled at all.
 *
 * With `info` the keeper may refuse: the refusal is noted on the test and null comes back, so the caller can
 * fall back to the page's sandbox key and ask again. Without it a refusal fails the test, as it always has.
 */
type SandboxPick = { pda: string; how: string };
async function sandboxPool(page: Page): Promise<SandboxPick>;
async function sandboxPool(page: Page, info: TestInfo): Promise<SandboxPick | null>;
async function sandboxPool(page: Page, info?: TestInfo): Promise<SandboxPick | null> {
  const state = (await (await page.request.get("/api/keeper/state")).json()) as KeeperState;
  const now = Date.now() / 1000;
  const fits = (m: StatePool) => m.demo && !m.resolved && !m.touch && !m.pull && m.endTs - now >= SANDBOX_MIN_LEFT_SECS;
  const held = (m: StatePool) => othersIn(state, m.pda);
  const young = (m: StatePool) => now - m.createdAt < YOUNG_POOL_SECS;
  const listed = state.markets.filter((m) => fits(m) && (held(m) || young(m))).sort((a, b) => a.endTs - b.endTs)[0];
  if (listed) return { pda: listed.pda, how: held(listed) ? "found, someone else in it" : `found, opened ${Math.round(now - listed.createdAt)} s ago` };
  const res = await page.request.post("/api/cover/market", {
    data: { symbol: "SOL", side: "long", movePct: 5, duration: "15m", demo: true },
    timeout: 120_000,
  });
  const body = (await res.json()) as { ok: boolean; created?: boolean; code?: string; error?: string; market?: StatePool };
  if (!body.ok && info) {
    info.annotations.push({ type: "underwrite", description: `the keeper refused the test's own pool first (${body.code ?? res.status()}: ${body.error ?? ""})` });
    return null;
  }
  expect(body.ok, `the keeper opens or joins a SOL sandbox pool (${body.code ?? res.status()}: ${body.error ?? ""})`).toBe(true);
  const pool = body.market!;
  expect(pool.demo, "the pool the keeper answers with is a sandbox pool").toBe(true);
  expect(pool.resolved, "the sandbox pool is still open").toBeFalsy();
  expect(pool.touch, "the sandbox pool's barrier is untouched").toBeFalsy();
  expect(pool.pull, "the keeper has not pulled the sandbox pool").toBeFalsy();
  expect(pool.endTs - Date.now() / 1000, "seconds left in the sandbox pool").toBeGreaterThanOrEqual(SANDBOX_MIN_LEFT_SECS);
  return { pda: pool.pda, how: body.created === true ? "opened" : "joined" };
}

test.describe("Earn Yield page (underwriting)", () => {
  test("estimated-yield copy, deposit chips, and a real deposit when a pool is open", async ({ page }, info) => {
    test.setTimeout(5 * 60_000);
    const errors = trackPageErrors(page);
    await page.goto("/");
    await goToEarnYield(page);

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
    await expect(page.locator("[data-part='page-subtitle']")).toHaveText("Back the payouts and earn the premiums traders pay (estimated yield).");
    // The direct per-pool deposit sits under "Advanced", closed until asked for (YIELD_SPEC §2.6).
    await expect(directPools(page)).not.toHaveAttribute("open");
    await expect(pills(page, "Deposit size")).toBeHidden();
    await openDirectPools(page);
    await expect(page.getByText(/Liquidity-release yield is an estimate — not swap-fee APR\./)).toBeVisible();
    await expect(page.getByText(/Direct pool LPs get no creator-fee share/)).toBeVisible();
    await expectChrome(page);

    // LP copy: an estimate, never a fee APR, never "you keep the premiums".
    const copy = ((await page.locator("main").textContent()) ?? "").replace(/not (swap-)?fee APR/gi, "");
    expect(copy).not.toMatch(/fee APR/i);
    expect(copy).not.toMatch(/you keep the premiums/i);
    expect(copy).toMatch(/estimate/i);

    const chips = pills(page, "Deposit size");
    // Quick amounts, none picked: the deposit size is empty until typed or tapped (DECLUTTER_SPEC §8.5).
    for (const label of ["$50", "$100", "$250", "Max"]) {
      await expect(chips.getByRole("button", { name: label, exact: true })).toBeVisible();
      await expect(chips.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "false");
    }
    await expect(page.getByText("Read before you underwrite")).toBeVisible();

    await waitForFundedWallet(page);
    // A quick amount above the balance is shut (§8.2), so $50 is picked once the wallet holds its test funds.
    await chips.getByRole("button", { name: "$50", exact: true }).click();
    await expect(chips.getByRole("button", { name: "$50", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#pool-amount")).toHaveValue("50");
    // Pools come from the keeper's live state. With none open, the tab offers to open the SOL sandbox pool
    // (the keeper creates it on devnet), so the deposit path is always reachable.
    const deposit = page.getByRole("button", { name: "Deposit $50 USDC", disabled: false });
    const openDemo = page.getByRole("button", { name: "Open the SOL sandbox pool", disabled: false });
    await expect(deposit.first().or(openDemo)).toBeVisible({ timeout: 90_000 });

    // The deposit backs a sandbox pool, never a live one. This run's wallet is a burner outside the
    // keeper's test family, and /stats counts a deposit on a live pool as an underwriter (keeper/stats.ts
    // leaves out every event on a sandbox pool). Live standing pools are always open, so the page's
    // sandbox key rarely shows: the test finds a sandbox pool the keeper cannot be about to pull, or asks the
    // keeper for one of its own.
    //
    // The test's own pool is asked for before the page's sandbox key is touched. The key opens a 5-minute pool,
    // too short for SANDBOX_MIN_LEFT_SECS, and on an empty test keeper that pool's 5,000 mUSDC seed left no room
    // under the 40% SOL cap for a second one (the keeper's house capacity is about 20k), so the 15-minute pool
    // asked for next was refused (Dec 9). The key is the fallback, only when the keeper refuses the test's own pool.
    let sandbox = await sandboxPool(page, info);
    if (!sandbox) {
      if (await openDemo.isVisible()) {
        await openDemo.click();
        info.annotations.push({ type: "underwrite", description: "no pool was open: opened the SOL sandbox pool first" });
      }
      sandbox = await sandboxPool(page);
    }
    await expect(deposit.first()).toBeVisible({ timeout: 150_000 });
    const sandboxHref = `/cover/${sandbox.pda}`;
    info.annotations.push({ type: "sandbox pool", description: `${sandbox.how} ${sandboxHref}` });
    const sandboxCard = page.locator("section.card").filter({ has: page.locator(`a[href="${sandboxHref}"]`) }).first();
    await expect(sandboxCard.getByRole("button", { name: "Deposit $50 USDC", disabled: false })).toBeVisible({ timeout: 150_000 });
    await expect(sandboxCard.getByText("Sandbox pool", { exact: true })).toBeVisible();

    const yieldLabel = page.getByText("Est. yield").first();
    await expect(yieldLabel).toBeVisible();
    await expect(yieldLabel.getByText("Estimate", { exact: true })).toBeVisible();

    // A pool whose barrier has already been touched pays its policyholders at expiry: it must say so
    // and show no yield figure. Every other open pool shows an estimate for the chosen size.
    //
    // The cards are read once, each with the pool it is (the address its policy-page link carries),
    // and from then on a card is found by that address. Not by its Deposit key being enabled, which
    // is rightly disabled while a transaction is in flight or the wallet tops up, and not by its
    // strike line: that line changes from "touches $X" to "barrier $X touched" if the market really
    // falls through the barrier while this test runs. It did on 4 Dec 2026 (SOL mark $55.48 to
    // $53.71 in two minutes), in the second this test's withdrawal landed.
    const depositable = page.locator("section.card").filter({ has: deposit });
    const pools = await depositable.evaluateAll((cards) =>
      cards.map((c) => {
        const text = c.textContent ?? "";
        return {
          href: c.querySelector("a[href^='/cover/']")?.getAttribute("href") ?? "",
          touched: /barrier \$[\d,.]+ touched/.test(text),
          strike: text.match(/(?:touches|barrier) \$[\d,]+(?:\.\d+)?/)?.[0] ?? "",
        };
      }),
    );
    expect(pools.length, "at least one pool takes a deposit").toBeGreaterThan(0);
    for (const p of pools) {
      expect(p.href, "the pool card links to its policy page").toMatch(/^\/cover\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
      expect(p.strike, "the pool card names its strike").not.toBe("");
    }
    const cardOf = (href: string) => page.locator("section.card").filter({ has: page.locator(`a[href="${href}"]`) }).first();
    const touchedLine = (href: string) => cardOf(href).getByText("touched · no estimate");
    for (const p of pools.filter((x) => x.touched)) {
      await expect(cardOf(p.href).getByText("Touched", { exact: true })).toBeVisible();
      await expect(touchedLine(p.href)).toBeVisible();
      await expect(cardOf(p.href).getByText(/^on \$50 · /)).toHaveCount(0);
    }
    const untouched = pools.filter((x) => !x.touched);
    if (untouched.length > 0) {
      const href = untouched[0].href;
      const estimate = cardOf(href).getByText(/^on \$50 · (next 24h|this window)$/);
      await expect(estimate.or(touchedLine(href)).first()).toBeVisible({ timeout: 30_000 });
      if (!(await estimate.isVisible())) {
        // No estimate because the card now says touched: that is only right if the keeper says so too.
        const state = (await (await page.request.get("/api/keeper/state")).json()) as { markets: Array<{ pda: string; touch: unknown }> };
        const pool = state.markets.find((m) => `/cover/${m.pda}` === href);
        expect(pool?.touch, `${href} reads "touched" on the card; the keeper must have a touch on record for it`).toBeTruthy();
        info.annotations.push({ type: "market moved", description: `${href} was touched between the reading and the estimate check` });
      }
    }
    info.annotations.push({ type: "pools", description: `${untouched.length} untouched, ${pools.length - untouched.length} touched` });

    // Deposit $50 into the sandbox pool, see it on the card, take it back out. Two real devnet transactions.
    const card = sandboxCard;
    const title = (await card.getByRole("heading", { level: 3 }).textContent()) ?? "";
    expect(title).toMatch(/^(SOL|BTC|ETH) (crash|squeeze) cover$/);
    const beforeDeposit = (await walletBalance(page)) ?? 0;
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
    // The pill has caught up with the deposit before it is read as the "before" figure.
    await expect.poll(async () => (await walletBalance(page)) ?? beforeDeposit, { timeout: 60_000 }).toBeLessThan(beforeDeposit - 49);
    const beforeWithdraw = (await walletBalance(page)) ?? 0;
    await withdraw.click();
    await expect(card.getByText("Withdrawn to wallet")).toBeVisible({ timeout: 150_000 });
    // The receipt says how much came back, and it is what the wallet pill moved by, to the cent.
    // How much that is belongs to the pool (a deposit taken straight out has returned its $50.00
    // each time it was tried); a dollar at least, and never more than went in plus a dollar.
    const returned = card.locator("[data-part='returned']");
    await expect(returned).toHaveText(/^\+\$\d[\d,]*\.\d{2}$/);
    const said = Number(((await returned.textContent()) ?? "").replace(/[+$,]/g, ""));
    expect(said).toBeGreaterThan(1);
    expect(said).toBeLessThanOrEqual(51);
    await expect.poll(async () => ((await walletBalance(page)) ?? 0) - beforeWithdraw, { timeout: 60_000 }).toBeGreaterThan(1);
    const moved = ((await walletBalance(page)) ?? 0) - beforeWithdraw;
    expect(Math.abs(said - moved), `receipt says $${said}, the wallet moved by $${moved.toFixed(2)}`).toBeLessThan(0.011);
    info.annotations.push({ type: "withdraw returned", description: `$${said.toFixed(2)} of $50.00` });
    const withdrawTx = card.getByRole("link", { name: "tx ↗" });
    await expect(withdrawTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
    await expect(withdrawTx).not.toHaveAttribute("href", depositHref);
    info.annotations.push({ type: "withdraw tx", description: (await withdrawTx.getAttribute("href")) as string });

    await expectNoHorizontalOverflow(page);
    await expectDefaultTheme(page);
    await expectMonoNumerals(page);
    await shot(page, info, "underwrite");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

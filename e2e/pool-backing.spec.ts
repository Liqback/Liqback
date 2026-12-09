import { expect, test, type Page, type Request } from "@playwright/test";
import { Keypair } from "@solana/web3.js";
import { directPools, expectNoHorizontalOverflow, shot, trackPageErrors } from "./helpers";
import { editKeeperState } from "./fixtures";

/**
 * Backing a cover pool with test money (EARN_POOL_BACKING; design in E:\Claude\scratch\liqback-underwriting\DESIGN.md).
 *
 * The flag is off in the code. A build only shows it with NEXT_PUBLIC_EARN_POOL_BACKING=1 and no hosted keeper URL
 * (src/lib/config.ts poolBackingOn), which is what an e2e build is. So this spec checks whichever the build under test is:
 * a plain build must show Earn as it was; a build made with the variable must show the feature, checked against
 * fixtures. The pools are fixtures (`/api/keeper/state` passed through with its markets replaced, `/api/safety`
 * answered here), so the run never waits on the market and never deposits: nothing here signs a transaction. The gas
 * top-up, Predict's faucet and Liqback's own test funds are blocked at the browser's edge for the whole spec.
 */
const ON = process.env.NEXT_PUBLIC_EARN_POOL_BACKING === "1" && !(process.env.E2E_BASE_URL ?? "");

async function blockFunding(page: Page) {
  await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Funding is blocked in this spec." } }));
  await page.route("https://pm-amm-devnet.vercel.app/api/faucet**", (route) => route.abort());
  await page.route("**/api/cover/faucet", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Funding is blocked in this spec." } }));
}

const isRpc = (r: Request) => r.method() === "POST" && (r.postData() ?? "").includes('"jsonrpc"');

/**
 * At the browser's edge, on the RPC: the wallet reads as holding 1 SOL and $500 of mUSDC (funding is blocked, so the
 * page's wallet holds neither, and the Deposit key opens only for a wallet with money and fees; on Earn the only
 * SOL and token-balance reads are the wallet's own, and the wallet is the page's own for this port, not the saved
 * one), and any transaction sent is refused and counted. The deposit's own check should stop before anything is signed; this is the backstop if it did not.
 */
async function walletHoldsAndSendsNothing(page: Page): Promise<{ sends: () => number }> {
  let sends = 0;
  await page.route(
    (url) => !url.pathname.startsWith("/api/") && url.origin !== new URL(page.url() || "http://localhost").origin,
    async (route) => {
      const req = route.request();
      if (!isRpc(req)) return route.continue();
      const body = JSON.parse(req.postData() ?? "{}") as { id?: unknown; method?: string; params?: unknown[] };
      if (body.method === "sendTransaction") {
        sends += 1;
        return route.fulfill({ json: { jsonrpc: "2.0", id: body.id, error: { code: -32002, message: "Blocked in this spec: nothing is sent." } } });
      }
      if (body.method === "getBalance") {
        return route.fulfill({ json: { jsonrpc: "2.0", id: body.id, result: { context: { slot: 1 }, value: 1_000_000_000 } } });
      }
      if (body.method === "getTokenAccountBalance") {
        const value = { amount: "500000000", decimals: 6, uiAmount: 500, uiAmountString: "500" };
        return route.fulfill({ json: { jsonrpc: "2.0", id: body.id, result: { context: { slot: 1 }, value } } });
      }
      return route.continue();
    },
  );
  return { sends: () => sends };
}

// Fixed addresses with no account on devnet behind them: the page's chain reads of them come back empty.
const addr = (n: number) => Keypair.fromSeed(new Uint8Array(32).fill(n)).publicKey.toBase58();
const LIVE = addr(201);
const SANDBOX = addr(202);
const PULLED = addr(203);

function fixtures(now: number) {
  const pool = (pda: string, over: Record<string, unknown>) => ({
    pda,
    marketId: 0,
    name: `ABG:${pda}`,
    symbol: "SOL",
    dir: "DN",
    strike: 57.81,
    endTs: now + 20 * 3600,
    demo: false,
    createdAt: now - 4 * 3600,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
    standing: true,
    ...over,
  });
  const markets = [
    pool(SANDBOX, { demo: true, standing: false, endTs: now + 10 * 60, name: "ABG:SOL:DN:57.8100:1:D" }),
    pool(LIVE, {}),
    pool(PULLED, {
      symbol: "BTC",
      dir: "UP",
      strike: 98000,
      endTs: now + 21 * 3600,
      pull: { state: "landed", reason: "halt-zone", requestedAt: now - 60, landedAt: now - 58, withdrawSig: null, redeemSig: null, redeemedUsdc: 1000, distPct: 0.9, haltPct: 1 },
    }),
  ];
  const row = (pda: string, demo: boolean, over: Record<string, unknown> = {}) => ({
    pda,
    name: `ABG:${pda}`,
    symbol: "SOL",
    dir: "DN",
    strike: 57.81,
    endTs: now + 20 * 3600,
    demo,
    touched: false,
    status: "backed",
    ended: false,
    pulled: false,
    vault: null,
    yesMint: null,
    backingUsd: 1000,
    owedUsd: 0,
    owedIfNotUsd: 0,
    gapUsd: 0,
    seedUsd: 1000,
    keeperSeedUsd: 1000,
    premiumsUsd: 0,
    lpIfTouchedUsd: 0,
    maxLpLossUsd: 0,
    keeperShare: 1,
    ...over,
  });
  // The live pool: DESIGN.md's worked example before you join (keeper $1,000, one $100 payout sold for $34.32, $33.63 into the vault).
  const safety = {
    ok: true,
    asOf: now,
    badge: "FULLY BACKED",
    reason: "fixture",
    rule: { confirmed: true, checkedOn: "fixture", text: "fixture" },
    pools: [
      row(SANDBOX, true),
      row(LIVE, false, { backingUsd: 1033.632171, owedUsd: 100, premiumsUsd: 33.632171, lpIfTouchedUsd: -66.367829, maxLpLossUsd: 66.367829 }),
      row(PULLED, false, { symbol: "BTC", seedUsd: 0, keeperSeedUsd: 0, backingUsd: 0, pulled: true, keeperShare: 0, lpIfTouchedUsd: 0, maxLpLossUsd: 0 }),
    ],
    totals: {},
    keeper: {},
    errors: [],
  };
  return { markets, safety };
}

async function openEarn(page: Page) {
  const now = Math.floor(Date.now() / 1000);
  const { markets, safety } = fixtures(now);
  // Every asset calm, so the market of the moment cannot close the live pool to a deposit (a crisis is its own unit test).
  await editKeeperState(page, (body) => {
    const risk = (body.risk ?? {}) as Record<string, Record<string, unknown>>;
    const calm = Object.fromEntries(["SOL", "BTC", "ETH"].map((s) => [s, { ...(risk[s] ?? {}), regime: "NORMAL", regimeReason: null }]));
    return { ...body, markets, events: [], risk: calm };
  });
  await page.route("**/api/safety", (route) => route.fulfill({ json: safety }));
  await page.goto("/earn");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
}

test.describe("Back a cover pool with test money", () => {
  test.beforeEach(async ({ page }) => {
    await blockFunding(page);
  });

  test("a plain build shows Earn as it was: the Advanced fold, closed, no backing view", async ({ page }) => {
    test.skip(ON, "this build was made with NEXT_PUBLIC_EARN_POOL_BACKING=1");
    const errors = trackPageErrors(page);
    let safetyReads = 0;
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/api/safety") safetyReads += 1;
    });
    await openEarn(page);
    const section = directPools(page);
    await expect(section.locator("summary h2")).toHaveText("Advanced: back one pool directly (no tranche, pro-rata)");
    await expect(section).not.toHaveAttribute("open", "");
    await expect(page.locator("[data-part='backing-intro']")).toHaveCount(0);
    await expect(page.locator("[data-part='backing-view']")).toHaveCount(0);
    expect(safetyReads, "a plain build never reads /api/safety on Earn").toBe(0);
    expect(errors).toEqual([]);
  });

  test("switched on: live pools only, real figures each way, losses in red, caps, and why a pool is closed", async ({ page }, info) => {
    test.skip(!ON, "a plain build: run with NEXT_PUBLIC_EARN_POOL_BACKING=1 to check the switched-on page");
    const errors = trackPageErrors(page);
    await openEarn(page);
    const section = directPools(page);
    await expect(section).toHaveAttribute("data-backing", "on");
    await expect(section).toHaveAttribute("open", "");
    await expect(section.locator("summary h2")).toHaveText("Back a cover pool with test money");

    const intro = page.locator("[data-part='backing-intro']");
    await expect(intro.locator("[data-part='backing-test-money']")).toHaveText("Test money · devnet mUSDC");
    await expect(intro.locator("[data-part='backing-lose']")).toHaveText("You can lose your deposit.");
    await expect(intro.locator("[data-part='backing-outside']")).toHaveText("Outside money in open live pools: $0.00 in 0 pools");
    await expect(intro.locator("[data-part='backing-follow']")).toContainText("only while it is open");

    const views = page.locator("[data-part='backing-view']");
    await expect(views).toHaveCount(3);
    // Live pools first: the open one, then the pulled one; the sandbox pool last.
    const live = views.nth(0);
    await expect(live.locator("[data-part='backing-pool-now']")).toContainText("LP deposits $1,000.00 (keeper $1,000.00, others $0.00)");
    await expect(live.locator("[data-part='backing-room']")).toHaveText("You can add up to $250.00 here (test-phase cap).");
    await expect(live.locator("[data-part='backing-if-touched'] td").nth(1)).toHaveText("−$66.37");
    await expect(live.locator("[data-part='backing-if-not'] td").nth(1)).toHaveText("+$33.63");
    await expect(live.locator("[data-part='backing-if-touched'] td").nth(1)).toHaveClass(/text-red/);

    const field = page.locator("#pool-amount");
    await field.fill("100");
    // Your part is the change from now at the pool's price, and these fixture pools have no account on devnet to read
    // a price from: it waits instead of guessing (the figures are unit-tested). The worst case is known: the deposit.
    await expect(live.locator("[data-part='backing-if-touched'] td").nth(2)).toHaveText("—");
    await expect(live.locator("[data-part='backing-if-not'] td").nth(2)).toHaveText("—");
    await expect(live.locator("[data-part='backing-worst'] td").nth(2)).toHaveText("−$100.00");
    await expect(live.locator("[data-part='backing-basis']")).toContainText("Your part shows once the pool's price is read from devnet.");
    await shot(page, info, "pool-backing-on");

    await field.fill("300");
    await expect(live.locator("[data-part='backing-room']")).toHaveText("Over the cap: you can add up to $250.00 here (test-phase cap).");
    const liveCard = live.locator("xpath=..");
    await expect(liveCard.getByRole("button", { name: /^Deposit \$300/ })).toBeDisabled();

    await expect(views.nth(1).locator("[data-part='backing-block']")).toHaveAttribute("data-block", "keeper-out");
    // No LP left in the pulled pool: no pool result, and nothing for you to lose there.
    await expect(views.nth(1).locator("[data-part='backing-if-touched'] td").nth(1)).toHaveText("—");
    await expect(views.nth(1).locator("[data-part='backing-worst'] td").nth(2)).toHaveText("—");
    await expect(views.nth(2).locator("[data-part='backing-block']")).toHaveAttribute("data-block", "sandbox");
    for (const i of [1, 2]) await expect(views.nth(i).locator("xpath=..").getByRole("button", { name: /^Deposit / })).toBeDisabled();

    // No modelled yield anywhere in the section with it on.
    await expect(section.getByText("Est. yield")).toHaveCount(0);
    await expect(section.locator("[data-part='pool-share']")).toHaveCount(0);

    await expectNoHorizontalOverflow(page);
    await field.fill("100");
    await live.scrollIntoViewIfNeeded();
    await shot(page, info, "pool-backing-card", { viewport: true });
    expect(errors).toEqual([]);
  });

  test("switched on: the deposit checks again at the tap, and refuses a pool touched since the card was drawn", async ({ page }) => {
    test.skip(!ON, "a plain build: run with NEXT_PUBLIC_EARN_POOL_BACKING=1 to check the switched-on page");
    const errors = trackPageErrors(page);
    const rpc = await walletHoldsAndSendsNothing(page);
    await openEarn(page);
    // The card was drawn from a quiet pool; the deposit's own read of the keeper (no CDN copy) finds it touched.
    let rechecks = 0;
    await page.route("**/api/keeper/state?deposit=*", async (route) => {
      rechecks += 1;
      const now = Math.floor(Date.now() / 1000);
      const { markets } = fixtures(now);
      const touched = markets.map((m) => (m.pda === LIVE ? { ...m, touch: { price: 57.8, source: "mark", ts: now - 5, mark: 57.8, oracle: 57.8, min: 57.8, max: 61, simulated: false } } : m));
      const res = await route.fetch().catch(() => null);
      const body = res?.ok() ? ((await res.json().catch(() => null)) as Record<string, unknown> | null) : null;
      const risk = Object.fromEntries(["SOL", "BTC", "ETH"].map((s) => [s, { regime: "NORMAL", regimeReason: null }]));
      return route.fulfill({ json: { ...(body ?? {}), markets: touched, events: [], risk } });
    });

    const live = page.locator("[data-part='backing-view']").first();
    await expect(live.locator("[data-part='backing-block']")).toHaveCount(0);
    await page.locator("#pool-amount").fill("100");
    const card = live.locator("xpath=..");
    const key = card.getByRole("button", { name: /^Deposit \$100/ });
    await expect(key).toBeEnabled({ timeout: 30_000 });
    await key.click();
    await expect(card.getByText(`Not deposited: This pool's trigger was touched: it will pay out, so it takes no new deposits.`)).toBeVisible();
    expect(rechecks).toBeGreaterThan(0);
    expect(rpc.sends(), "nothing is signed or sent on a refusal").toBe(0);
    await expect(card.getByText("Deposit confirmed")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

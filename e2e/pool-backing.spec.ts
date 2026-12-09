import { expect, test, type Page } from "@playwright/test";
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
    await expect(live.locator("[data-part='backing-if-touched'] td").nth(2)).toHaveText("−$6.03");
    await expect(live.locator("[data-part='backing-if-not'] td").nth(2)).toHaveText("+$3.06");
    await expect(live.locator("[data-part='backing-worst'] td").nth(2)).toHaveText("−$100.00");
    await expect(live.locator("[data-part='backing-basis']")).toContainText("With $100.00 added, you would hold 9.1% of the LP deposits.");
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
});

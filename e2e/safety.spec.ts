import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { buildSafetyReport, type SafetyReport } from "../src/lib/safety/report";
import { fmtGap, type PoolMeta, type PoolRead } from "../src/lib/safety/ledger";
import type { KeeperMarket, KeeperState, Sym } from "../src/lib/types";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";
import { SCREENSHOT_DIR } from "./paths";

/**
 * `/safety` (F4). The first test reads the live ledger this server builds (the keeper's open pools,
 * read from devnet): whatever its badge, every number must be a real one or "unavailable", every
 * link a devnet Solscan link, and the crash test must run on it. The other tests replace the
 * `/api/safety` answer at the browser's network edge with reports built by the real report code
 * from the unit-test fixtures (tests/fixtures/safety/pools.json), to check the badge states that
 * live devnet cannot be made to show on demand (rounding dust, underfunded, a failed read).
 */

interface Fixture {
  now: number;
  spot: Partial<Record<Sym, number>>;
  keeperUsdc: number;
  pools: { key: string; meta: PoolMeta; read: PoolRead }[];
}
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "safety", "pools.json"), "utf8")) as Fixture;
const BACKED = ["funded", "exactly", "sandbox", "pulled", "otherLp"];

function fixtureReport(keys: string[], opts: { failChain?: boolean } = {}): Promise<SafetyReport> {
  const pools = keys.map((k) => fx.pools.find((p) => p.key === k)!);
  const markets = pools.map(
    (p) =>
      ({
        ...p.meta,
        marketId: 1,
        createdAt: fx.now - 600,
        minPx: null,
        maxPx: null,
        samples: 0,
        touch: p.meta.touched ? { price: p.meta.strike, ts: fx.now - 60 } : null,
        resolved: null,
      }) as unknown as KeeperMarket,
  );
  return buildSafetyReport({
    state: async () => ({ ok: true, keeper: "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn", markets, keeperSol: 8.19 }) as unknown as KeeperState,
    health: async () => ({ status: "green", keeperSol: 8.19, keeperUsdc: fx.keeperUsdc, regime: null }),
    readPools: async (pdas) => {
      if (opts.failChain) throw new Error("429 Too Many Requests");
      return pdas.map((pda) => fx.pools.find((p) => p.meta.pda === pda)!.read);
    },
    spot: async () => fx.spot,
    now: () => fx.now,
    globalCapFrac: 0.8,
  });
}

async function serve(page: Page, body: unknown, status = 200) {
  await page.route("**/api/safety", (route) => route.fulfill({ status, json: body }));
}

async function openSafety(page: Page) {
  await page.goto("/safety");
  const root = page.locator('[data-part="safety"]');
  await expect(root).toBeVisible();
  await expect(root).not.toHaveAttribute("data-state", "loading", { timeout: 60_000 });
  return root;
}

async function snap(page: Page, name: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${test.info().project.name}-${name}.png`), fullPage: true, animations: "disabled" });
}

/** The ledger rows for this viewport: cards on a phone, table rows on wider screens. */
const rows = (page: Page) => page.locator('[data-part="safety-row"]:visible, [data-part="safety-card"]:visible');

test.describe("/safety", () => {
  test("the live ledger: a real badge, devnet Solscan links, and a crash test that runs on it", async ({ page }) => {
    const errors = trackPageErrors(page);
    // The server's first real answer, passed through unchanged and then held, so the page and this
    // test look at the same pools (other tests open and close 5-minute pools while this one runs).
    const held: { live?: { status: number; body: SafetyReport } } = {};
    await page.route("**/api/safety", async (route) => {
      if (!held.live) {
        const r = await route.fetch();
        held.live = { status: r.status(), body: (await r.json()) as SafetyReport };
      }
      await route.fulfill({ status: held.live.status, json: held.live.body });
    });
    const root = await openSafety(page);
    await expect(root).toHaveAttribute("data-state", "ready");
    const badge = await root.getAttribute("data-badge");
    expect(["FULLY BACKED", "FULLY BACKED · SAFETY PAUSE", "BACKED · ROUNDING DUST", "UNDERFUNDED", "UNKNOWN", "NO OPEN POOLS"]).toContain(badge);
    await expect(page.locator('[data-part="safety-asof"]')).toContainText(/^as of \d{1,2}:\d{2} [AP]M C[SD]T/);

    // The page shows what the API said, pool for pool.
    const live = held.live;
    if (!live) throw new Error("the page never asked /api/safety");
    const api = live.body;
    expect(live.status).toBe(200);
    expect(api.ok).toBe(true);
    expect(badge).toBe(api.badge);
    // Every pool backed reads FULLY BACKED, and FULLY BACKED · SAFETY PAUSE while the keeper reports a safety pause (J5).
    if (api.pools.every((p) => p.status === "backed") && api.pools.length > 0 && api.errors.length === 0) {
      expect(badge).toBe(api.mode === "safety-pause" ? "FULLY BACKED · SAFETY PAUSE" : "FULLY BACKED");
    }
    if (api.pools.some((p) => p.status === "unknown")) expect(badge).not.toMatch(/^FULLY BACKED/);
    // B7: twelve pulled pools owing $0 say why, in one line above the ledger.
    if (api.pulledSummary) await expect(page.locator('[data-part="safety-pulled-summary"]')).toHaveText(api.pulledSummary);
    else await expect(page.locator('[data-part="safety-pulled-summary"]')).toHaveCount(0);
    // pm-AMM rounding dust (a pool under 0.01 mUSDC short): never FULLY BACKED, and each such pool prints its exact gap.
    const dust = api.pools.filter((p) => p.status === "dust");
    if (dust.length > 0) expect(badge).not.toMatch(/^FULLY BACKED/);
    if (dust.length > 0 && api.errors.length === 0 && api.pools.every((p) => p.status === "backed" || p.status === "dust")) expect(badge).toBe("BACKED · ROUNDING DUST");
    await expect(page.locator('[data-part="safety-dust"]:visible')).toHaveCount(dust.length);
    for (const p of dust) {
      expect(p.gapUsd).toBeGreaterThan(0);
      expect(p.gapUsd).toBeLessThan(0.01);
      await expect(rows(page).filter({ hasText: `vault ${fmtGap(p.gapUsd as number)} mUSDC short` })).not.toHaveCount(0);
    }
    await expect(rows(page)).toHaveCount(api.pools.length);

    for (const href of await root.locator('[data-part="safety-solscan"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")))) {
      expect(href).toMatch(/^https:\/\/solscan\.io\/account\/[1-9A-HJ-NP-Za-km-z]{32,44}\?cluster=devnet$/);
    }
    expect(await root.innerText()).not.toMatch(/NaN|undefined/);
    // Block C's per-asset cap and REGIME_BACKTEST §5 item 6's caps on live pools (60% overall, 40% per
    // side) are enforced, and the page says so.
    expect(api.keeper.assetCapFrac).toBe(0.4);
    expect(api.keeper.sideCapFrac).toBe(0.4);
    expect(api.keeper.globalCapFrac).toBeLessThanOrEqual(0.6);
    if (api.keeper.sides.length > 0) {
      await expect(page.locator('[data-part="safety-caps"]')).toHaveText(
        "The keeper enforces the global seed cap above, the 40% per-asset cap and the 40% per-side cap on live pools.",
      );
    }

    await page.locator('[data-part="safety-shock"][data-shock="-30"]').click();
    const result = page.locator('[data-part="safety-crash-result"]');
    await expect(result).toHaveAttribute("data-shock", "-30");
    await expect(page.locator('[data-part="safety-crash-label"]')).toHaveText("SIMULATION ON LIVE POOL STATE");
    await expect(page.locator('[data-part="safety-crash-covered"]')).toHaveText(/^(YES|YES · rounding dust|NO|UNKNOWN|nothing to pay)$/);
    await expect(page.locator('[data-part="safety-crash-touched"]')).toHaveText(new RegExp(`^\\d+ of ${api.pools.length}$`));
    await expect(page.locator('[data-part="safety-backtest"]')).toContainText("42,048 simulated runs");

    await expectNoHorizontalOverflow(page);
    await snap(page, "safety-live");
    expect(errors).toEqual([]);
  });

  test("the proof strip, the footer and /stats link to it", async ({ page }) => {
    await page.goto("/");
    const strip = page.locator('[data-part="proof-strip"] [data-part="safety-strip-link"]');
    await expect(strip).toHaveText("Solvency ledger →");
    await expect(strip).toHaveAttribute("href", "/safety");
    await expect(page.locator('[data-part="proof-strip"] [data-part="stats-link"]')).toHaveText("All stats →");
    await strip.click();
    await expect(page).toHaveURL(/\/safety$/);
    await expect(page.locator('[data-part="safety"]')).toBeVisible();

    await page.goto("/");
    const footer = page.locator('[data-part="safety-link"]');
    await expect(footer).toHaveText("SOLVENCY LEDGER");
    await footer.click();
    await expect(page).toHaveURL(/\/safety$/);

    await page.goto("/stats");
    const stats = page.locator('[data-part="safety-stats-link"]');
    await expect(stats).toHaveText("Solvency ledger →");
    await stats.click();
    await expect(page).toHaveURL(/\/safety$/);
    await expect(page.locator('[data-part="safety"]')).toBeVisible();
  });

  test("fully backed pools: the ledger, each pool's Solscan links, and a −30% crash covered by every vault", async ({ page }) => {
    const errors = trackPageErrors(page);
    await serve(page, await fixtureReport(BACKED));
    const root = await openSafety(page);
    await expect(page.locator('[data-part="safety-badge"]')).toHaveText("FULLY BACKED");
    await expect(page.locator('[data-part="safety-badge"]')).toHaveClass(/badge-green/);
    await expect(rows(page)).toHaveCount(5);
    const funded = rows(page).filter({ hasText: "$53.66" });
    for (const [label, addr] of [
      ["pool", "FundedPoo1111111111111111111111111111111111"],
      ["vault", "FundedVau1t111111111111111111111111111111111"],
      ["YES mint", "FundedYes11111111111111111111111111111111111"],
    ]) {
      const a = funded.locator('[data-part="safety-solscan"]', { hasText: label });
      await expect(a).toHaveAttribute("href", `https://solscan.io/account/${addr}?cluster=devnet`);
      await expect(a).toHaveAttribute("target", "_blank");
    }
    await expect(funded).toContainText("$5,019.40");
    await expect(funded).toContainText("$500.29");

    await page.locator('[data-part="safety-shock"][data-shock="-30"]').click();
    await expect(page.locator('[data-part="safety-crash-touched"]')).toHaveText("5 of 5");
    await expect(page.locator('[data-part="safety-crash-covered"]')).toHaveText("YES");
    await expect(page.locator('[data-part="safety-crash-result"]')).toContainText("$2,560.79");
    await page.locator('[data-part="safety-shock"][data-shock="30"]').click();
    await expect(page.locator('[data-part="safety-crash-touched"]')).toHaveText("1 of 5");
    await page.locator('[data-part="safety-shock"][data-shock="-30"]').click();

    await expectNoHorizontalOverflow(page);
    await snap(page, "safety-backed-fixture");
    expect(errors).toEqual([]);
    await expect(root).toHaveAttribute("data-badge", "FULLY BACKED");
  });

  test("rounding dust (0.000119 mUSDC short) reads BACKED · ROUNDING DUST with the exact gap and cause, never FULLY BACKED", async ({ page }) => {
    const errors = trackPageErrors(page);
    await serve(page, await fixtureReport([...BACKED, "dust"]));
    const root = await openSafety(page);
    await expect(page.locator('[data-part="safety-badge"]')).toHaveText("BACKED · ROUNDING DUST");
    await expect(page.locator('[data-part="safety-badge"]')).toHaveClass(/badge-green/);
    await expect(page.locator('[data-part="safety-reason"]')).toContainText("except 0.000119 mUSDC of rounding dust in 1 pool");
    await expect(rows(page)).toHaveCount(6);
    const dust = rows(page).filter({ hasText: "BACKED · DUST" });
    await expect(dust).toHaveCount(1);
    await expect(dust.locator('[data-part="safety-dust"]')).toHaveText(
      "Rounding dust: vault 0.000119 mUSDC short. pm-AMM's withdraw rounding left an LP a few micro-tokens the vault never held.",
    );
    await expect(rows(page).locator(".badge-red")).toHaveCount(0); // no SHORT tag
    await expect(page.getByText("UNDERFUNDED")).toHaveCount(0);

    await page.locator('[data-part="safety-shock"][data-shock="-30"]').click();
    await expect(page.locator('[data-part="safety-crash-covered"]')).toHaveText("YES · rounding dust");
    await expect(page.locator('[data-part="safety-crash-dust"]')).toContainText("0.000119 mUSDC short of their payouts in all");

    await expectNoHorizontalOverflow(page);
    await snap(page, "safety-dust-fixture");
    expect(errors).toEqual([]);
    await expect(root).toHaveAttribute("data-badge", "BACKED · ROUNDING DUST");
  });

  test("a short pool reads UNDERFUNDED; a failed chain read and a failed answer read UNKNOWN, never green", async ({ page }) => {
    await serve(page, await fixtureReport([...BACKED, "underfunded"]));
    await openSafety(page);
    await expect(page.locator('[data-part="safety-badge"]')).toHaveText("UNDERFUNDED");
    await expect(page.locator('[data-part="safety-badge"]')).toHaveClass(/badge-red/);
    await expect(rows(page).filter({ hasText: "SHORT" })).toHaveCount(1);
    await page.locator('[data-part="safety-shock"][data-shock="-30"]').click();
    await expect(page.locator('[data-part="safety-crash-covered"]')).toHaveText("NO");
    await expectNoHorizontalOverflow(page);
    await snap(page, "safety-underfunded-fixture");

    await page.unrouteAll({ behavior: "wait" });
    await serve(page, await fixtureReport(BACKED, { failChain: true }));
    await openSafety(page);
    await expect(page.locator('[data-part="safety-badge"]')).toHaveText("UNKNOWN");
    await expect(rows(page).first()).toContainText("unavailable");
    await expect(page.locator('[data-part="safety-errors"]')).toContainText("Devnet: the chain read failed.");

    await page.unrouteAll({ behavior: "wait" });
    await serve(page, { ok: false, error: "boom" }, 502);
    await page.goto("/safety");
    await expect(page.locator('[data-part="safety"]')).toHaveAttribute("data-state", "unavailable", { timeout: 30_000 });
    await expect(page.locator('[data-part="safety-badge"]')).toHaveText("UNKNOWN");
    await expect(page.getByText("FULLY BACKED")).toHaveCount(0);
  });
});

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { PHOENIX_FIXTURE_AUTHORITY } from "./paths";
import { CTA, expectNoHorizontalOverflow, openAdjust, pills, shot, trackPageErrors } from "./helpers";
import { fetchUnlessEnded } from "./fixtures";

/**
 * PAUSE_REDUCTION_SPEC §5.5 (RISK_MODES_V2): the buy page and /safety in each risk mode, from fixtures:
 * the keeper's own `/state` (or `/api/safety`) answer, passed through with one asset's mode edited, so
 * the run never waits on the market. Nothing here buys cover, so no wallet is funded: the gas top-up, the
 * devnet faucet and Liqback's own test funds are blocked at the browser's edge for the whole spec.
 *
 * SURGE and HARD apply to live positions only (sandbox pools are exempt, as from every risk rule): the
 * live cases read the fixture Phoenix trader for real. When that trader holds nothing the run says so
 * in its annotations; it does not pretend the path was walked.
 */

type Json = Record<string, unknown>;
type Mode = "NORMAL" | "ELEVATED" | "SURGE" | "HARD";
type Sym = "SOL" | "BTC" | "ETH";
const SYMS: Sym[] = ["SOL", "BTC", "ETH"];
const SURGE_COPY =
  "Markets are fast, so cover is on surge terms: 1-hour windows, strikes at least 4% away, smaller size, price includes a fast-market premium.";

async function blockFunding(page: Page) {
  await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Funding is blocked in this spec." } }));
  await page.route("https://pm-amm-devnet.vercel.app/api/faucet**", (route) => route.abort());
  // Liqback's own test funds (the faucet fallback): offered on the card once the faucet refuses, never taken here.
  await page.route("**/api/cover/faucet", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Funding is blocked in this spec." } }));
}

/** One asset's `/state` risk fields in `mode`, as the keeper publishes them with the flag on (keeper/pull.ts riskView). */
function assetIn(sym: Sym, mode: Mode, base: Json | undefined, now: number): Json {
  const paused = mode === "HARD";
  const surge = mode === "SURGE";
  const reason = paused ? `A ${sym} price feed moved 2.6% within 5 minutes.` : surge ? `A ${sym} price feed moved 1.7% within 5 minutes.` : null;
  return {
    sigmaEff: 0.85,
    realizedSigma: null,
    crisis: null,
    ...(base ?? {}),
    regime: paused ? "CRISIS" : mode === "NORMAL" ? "NORMAL" : "ELEVATED",
    regimeReason: reason,
    feedAgeSecs: 1,
    mode: {
      mode,
      trigger: paused || surge ? "move5" : null,
      since: now - 60,
      calmAt: paused ? now + 15 * 60 : surge ? now + 10 * 60 : null,
      crashGuard: false,
      dayRangePct: 3.1,
      reason,
      ...(paused || surge ? { movePct: paused ? 2.6 : 1.7, windowMins: 5 } : {}),
    },
  };
}

/** Pass `/api/keeper/state` through with these assets' modes set (the others as the keeper says). */
async function keeperInModes(page: Page, modes: Partial<Record<Sym, Mode>>) {
  await page.route("**/api/keeper/state", async (route) => {
    const res = await fetchUnlessEnded(route);
    if (!res) return;
    const body = (await res.json().catch(() => null)) as Json | null;
    if (!res.ok() || !body) return route.fulfill({ response: res });
    const now = Math.floor(Date.now() / 1000);
    const risk = { ...((body.risk ?? {}) as Record<string, Json>) };
    for (const s of SYMS) {
      const m = modes[s];
      if (m) risk[s] = assetIn(s, m, risk[s], now);
    }
    const hard = SYMS.filter((s) => modes[s] === "HARD");
    const haltReason = hard.length
      ? hard.map((s) => `New ${s} cover is paused (market volatility): A ${s} price feed moved 2.6% within 5 minutes.`).join(" ")
      : null;
    return route.fulfill({ response: res, json: { ...body, risk, haltReason, regime: hard.length ? "CRISIS" : "ELEVATED" } });
  });
}

/** The fixture trader's first open position (the one the page selects), read the way the page reads it; null when it holds none. */
async function traderPosition(page: Page): Promise<{ symbol: Sym; liqPrice: number | null } | null> {
  const res = await page.request.get(`/api/phoenix/position?authority=${PHOENIX_FIXTURE_AUTHORITY}`, { timeout: 60_000 });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; positions?: { symbol: Sym; liqPrice: number | null }[] } | null;
  return body?.ok && body.positions?.length ? body.positions[0] : null;
}

async function loadTrader(page: Page) {
  await page.getByRole("button", { name: "Paste Phoenix wallet" }).click();
  await page.getByRole("textbox", { name: "Phoenix trader wallet address" }).fill(PHOENIX_FIXTURE_AUTHORITY);
  const answered = page.waitForResponse((r) => r.url().includes("/api/phoenix/position") && r.status() === 200, { timeout: 60_000 });
  await page.getByRole("button", { name: "Read" }).click();
  await answered;
  await expect(page.locator("#instrument").getByRole("listitem").first()).toBeVisible({ timeout: 30_000 });
}

function notExercised(info: TestInfo, what: string, why: string) {
  info.annotations.push({ type: what, description: `not exercised: ${why}` });
  console.log(`    ${what}: not exercised (${why})`);
}

test.describe("risk modes on the buy page (PAUSE_REDUCTION_SPEC §5.5)", () => {
  test.beforeEach(async ({ page }) => {
    await blockFunding(page);
  });

  test("SURGE on a live position: the 1-hour window only, triggers at least 4% away, the surge terms and why", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    const first = await traderPosition(page);
    if (!first) return notExercised(info, "SURGE card", "the fixture trader holds no open position");
    const sym = first.symbol;
    await keeperInModes(page, { SOL: "SURGE", BTC: "SURGE", ETH: "SURGE" });
    await page.reload();
    await loadTrader(page);

    // The surge terms are on the card's face; the windows and triggers they limit sit behind Adjust.
    await openAdjust(page);
    const windows = pills(page, "Cover window");
    await expect(windows.getByRole("button", { name: "1h", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    for (const w of ["5m Fast", "15m", "24h"]) {
      const b = windows.getByRole("button", { name: w, exact: true });
      await expect(b).toBeDisabled();
      await expect(b).toHaveAttribute("title", "Surge terms: 1-hour cover only right now.");
    }
    const triggers = pills(page, "Cover trigger");
    for (const m of ["1%", "2%", "3%"]) await expect(triggers.getByRole("button", { name: new RegExp(`^[+−]${m}$`) })).toBeDisabled();
    // The trigger in use is 5% or 8% away, or the liquidation line (allowed only 4% away or more).
    await expect(triggers.getByRole("button", { pressed: true })).toHaveText(/^([+−][58]%|Liquidation)$/);

    const terms = page.locator("[data-part='surge-terms']");
    await expect(terms).toContainText(SURGE_COPY);
    await expect(terms.getByRole("link", { name: "Why?" })).toHaveAttribute("href", "/guide#why-paused");

    // A quote, if this position has one, carries the fast-market premium and never NaN.
    const quoteArea = page.locator("#cover-quote [aria-live='polite']").first();
    await expect.poll(async () => ((await quoteArea.textContent()) ?? "").trim(), { timeout: 60_000 }).not.toMatch(/^(Finding a cover pool…|Pricing on pm-AMM…)?$/);
    await expect(quoteArea).not.toContainText(/NaN|undefined|Infinity/);
    if (await page.getByText("You pay").isVisible()) {
      // Since DECLUTTER_V2 the pool's numbers, the premium among them, sit behind "See the math".
      const math = page.locator("#cover-quote [data-part='tip-math']");
      await math.getByRole("button", { name: "More about the math" }).click();
      await expect(math.locator("[data-part='math-line']")).toContainText("fast-market premium ×1.15");
      await page.keyboard.press("Escape");
      await expect(math.locator("[data-part='info-tip-panel']")).toHaveCount(0);
    }
    info.annotations.push({ type: "SURGE card", description: `exercised on the trader's ${sym} position` });
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "risk-modes-surge");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("SURGE leaves the sandbox alone: every window, no surge terms", async ({ page }) => {
    const errors = trackPageErrors(page);
    await keeperInModes(page, { SOL: "SURGE", BTC: "SURGE", ETH: "SURGE" });
    await page.goto("/");
    await page.getByRole("button", { name: CTA }).click();
    await expect(page.locator("#instrument").getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
    await openAdjust(page);
    const windows = pills(page, "Cover window");
    for (const w of ["5m Fast", "15m", "1h", "24h"]) await expect(windows.getByRole("button", { name: w, exact: true })).toBeEnabled();
    await expect(page.locator("[data-part='surge-terms']")).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("HARD on the live position's asset: no sale, and the card names the assets still open", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    const first = await traderPosition(page);
    if (!first) return notExercised(info, "HARD card", "the fixture trader holds no open position");
    const sym = first.symbol;
    const open = SYMS.filter((s) => s !== sym);
    const modes: Partial<Record<Sym, Mode>> = {};
    modes[sym] = "HARD";
    modes[open[0]] = "NORMAL";
    modes[open[1]] = "SURGE";
    await keeperInModes(page, modes);
    await page.reload();
    await loadTrader(page);

    const card = page.locator("#cover-quote");
    // A position Phoenix gives no liquidation price is refused on its own account first (that refusal
    // still holds when the pause lifts); otherwise the pause is the reason.
    if (first.liqPrice != null) await expect(card.getByText(new RegExp(`^New ${sym} cover is paused \\(market volatility\\)`))).toBeVisible({ timeout: 30_000 });
    else info.annotations.push({ type: "HARD card", description: "the position's own refusal (no liquidation price) shows before the pause" });
    await expect(page.getByText("You pay")).toHaveCount(0);
    // SURGE still sells, so both other assets are named (one whose price is stale right now is left out); no auto-switch.
    const hint = card.locator("[data-part='open-assets']");
    await expect(hint).toHaveText(/^(SOL|BTC|ETH)( and (SOL|BTC|ETH))? cover is open right now: load a position on (either|it) to get covered\.$/);
    await expect(hint).not.toContainText(sym);
    info.annotations.push({ type: "open assets", description: (await hint.textContent()) ?? "" });
    await expect(page.locator("#instrument").getByRole("heading", { level: 2 })).toContainText(sym);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "risk-modes-hard");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

test.describe("/safety: the Risk modes row", () => {
  test.beforeEach(async ({ page }) => {
    await blockFunding(page);
  });

  test("shows the keeper's minutes per mode against the 3% target, or says it is off", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    let real: Json | null = null;
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    await page.route("**/api/safety", async (route) => {
      const res = await fetchUnlessEnded(route);
      if (!res) return;
      const body = (await res.json().catch(() => null)) as Json | null;
      if (!res.ok() || !body || body.ok !== true) return route.fulfill({ response: res });
      real = body;
      const share = { minutes: 720, hardPct: 1.25, surgePct: 2.5, elevatedPct: 6.25, normalPct: 90 };
      const riskModes = {
        state: "on",
        summary: {
          today: { SOL: share, BTC: { ...share, hardPct: 0, normalPct: 91.25 } },
          last30: { SOL: { ...share, hardPct: 4.1, days: 3, since: today }, BTC: { ...share, hardPct: 0.9, days: 3, since: today } },
          targetHardPct: 3,
          targetSurgePct: 3,
        },
        now: { SOL: { mode: "SURGE", trigger: "move5", since: 1, calmAt: null, crashGuard: false, dayRangePct: 3.1, reason: null } },
      };
      return route.fulfill({ response: res, json: { ...body, riskModes } });
    });
    await page.goto("/safety");
    const row = page.locator("[data-part='safety-risk-modes']");
    await expect(row).toHaveAttribute("data-state", "on", { timeout: 60_000 });
    expect(real, "the real /api/safety answer was read").not.toBeNull();
    const sol = row.locator("[data-asset='SOL']");
    await expect(sol).toHaveAttribute("data-mode", "SURGE");
    await expect(sol.locator("[data-part='safety-risk-today']")).toHaveText("paused 1.25% · surge 2.5% · elevated 6.25% · normal 90.0% of 720 min");
    await expect(sol.locator("[data-part='safety-risk-last30']")).toHaveText("paused 4.1% · target ≤ 3% · surge 2.5%");
    // ETH has no minutes in the fixture: said so, never a 0%.
    const eth = row.locator("[data-asset='ETH']");
    await expect(eth).toHaveAttribute("data-mode", "unmeasured");
    await expect(eth.locator("[data-part='safety-risk-today']")).toHaveText("no minutes counted yet");
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "risk-modes-safety");

    // The real answer, as the keeper gives it: on, off or unavailable, never blank.
    await page.unroute("**/api/safety");
    await page.reload();
    await expect(row).toHaveAttribute("data-state", /^(on|off|unavailable)$/, { timeout: 60_000 });
    await expect(row).not.toBeEmpty();
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

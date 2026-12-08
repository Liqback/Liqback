import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { REPLAY_EXAMPLES } from "../src/config/replayExamples";
import { replayNetLine } from "../src/lib/replay/copy";
import fixture from "../tests/fixtures/phoenix/HUByaw-positions.json";
import {
  expectDefaultTheme,
  expectNoHorizontalOverflow,
  expectOptionD,
  openAdjust,
  themeToggle,
  pngPixels,
  pngSize,
  shot,
  trackPageErrors,
} from "./helpers";
import { DOWNLOAD_DIR, SCREENSHOT_DIR } from "./paths";

/**
 * F1 Liqback Replay against the live Phoenix API (mainnet, read-only). Nothing is mocked except the
 * one 429 test, which answers the page's own /api/replay call to show the retry state.
 */

const HUB = REPLAY_EXAMPLES[0].wallet;
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

interface ReplayBody {
  ok: boolean;
  noAccount?: boolean;
  scannedPositions?: number;
  rows?: { positionId: string; symbol: string; side: "long" | "short"; liqPrice: number; strike: number; lossUsdc: number }[];
  totals?: { lossUsdc: number; rollingNetUsdc: number };
}

/** The honesty block is on screen without scrolling. */
async function expectHonestyOnScreen(page: Page) {
  const block = page.locator("[data-part='replay-honesty']");
  await expect(block).toBeVisible();
  await expect(block).toContainText("Modelled, not a quote.");
  await expect(block).toContainText("Liqback pays on a price touch, not on your account's liquidation event.");
  const box = await block.boundingBox();
  const vh = page.viewportSize()!.height;
  expect(box, "honesty block is drawn").not.toBeNull();
  expect(box!.y, "honesty block starts on screen").toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `honesty block ends above the fold (${vh}px)`).toBeLessThanOrEqual(vh);
}

async function expectHonestCopy(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/would have saved|saved you/i);
}

test.describe("Liqback Replay", () => {
  test("the example chips replay real Phoenix liquidations, with the caveats on screen", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/replay");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("What Liqback would have paid");
    await expectHonestyOnScreen(page);

    const chips = page.locator("[data-part='replay-examples']").getByRole("button");
    await expect(chips).toHaveCount(REPLAY_EXAMPLES.length);
    // Only truncated addresses: never a full address, never a name.
    for (const [i, x] of REPLAY_EXAMPLES.entries()) await expect(chips.nth(i)).toHaveText(short(x.wallet));
    await expect(page.locator("main")).not.toContainText(HUB);

    for (const [i, x] of REPLAY_EXAMPLES.entries()) {
      const answered = page.waitForResponse((r) => r.url().includes(`/api/replay?wallet=${x.wallet}`), { timeout: 60_000 });
      await chips.nth(i).click();
      const res = await answered;
      expect(res.status(), "live Phoenix read").toBe(200);
      const body = (await res.json()) as ReplayBody;
      await expect(page).toHaveURL(new RegExp(`/replay\\?wallet=${x.wallet}$`));
      const rows = page.locator("[data-part='replay-row']");
      if ((body.rows ?? []).length === 0) {
        // Phoenix keeps recent history only: an example whose liquidations aged out must say so calmly.
        await expect(page.locator("[data-part='replay-empty']")).toBeVisible();
        info.annotations.push({ type: "replay example", description: `${short(x.wallet)}: no liquidations in the last ${body.scannedPositions} closed positions` });
        continue;
      }
      await expect(rows).toHaveCount(body.rows!.length);
      await expect(page.locator("[data-part='replay-total-loss']")).toHaveText(/^−\$[\d,]+\.\d{2}$/);
      await expect(page.locator("[data-part='replay-total-payout']")).toHaveText(/^\$[\d,]+\.\d{2}$/);
      await expect(page.locator("[data-part='replay-totals']").getByText("PHOENIX MAINNET DATA")).toBeVisible();
      await expect(page.locator("[data-part='replay-totals']").getByText("MODELLED", { exact: true })).toBeVisible();
      // FINAL_SWEEP B9: the net with rolling 1h cover, and the way to cover opens on that 1h window.
      await expect(page.locator("[data-part='replay-total-net']")).toHaveText(replayNetLine(body.totals!.rollingNetUsdc));
      await expect(page.locator("[data-part='replay-cta']")).toHaveAttribute("href", `/?wallet=${x.wallet}&window=1h`);
      await expect(rows.first().locator("[data-part='replay-row-payout']")).toContainText("pays up to");
      await expect(rows.first().locator("[data-part='replay-row-cost']")).toContainText(/rolling 1h ≈ \$[\d,]+\.\d{2}.*single 24h ≈ \$[\d,]+\.\d{2}/);
      // The strike sits on the safe side of the fill, by the POSITION's side.
      for (const r of body.rows!) {
        if (r.side === "short") expect(r.strike, `${r.positionId} short: strike below the fill`).toBeLessThan(r.liqPrice);
        else expect(r.strike, `${r.positionId} long: strike above the fill`).toBeGreaterThan(r.liqPrice);
      }
      for (const [j, r] of body.rows!.entries()) await expect(rows.nth(j)).toHaveAttribute("data-side", r.side);
      await expectHonestyOnScreen(page);
      await expectNoHorizontalOverflow(page);
      await expectHonestCopy(page);

      if (x.wallet === HUB) {
        // The three liquidations recorded in the fixture, as long as Phoenix still serves them.
        const recorded = fixture.positionsPages[0].data.filter((p) => p.closeReason === "liquidated").map((p) => p.positionId);
        const live = body.rows!.filter((r) => recorded.includes(r.positionId));
        if (live.length === recorded.length) {
          expect(live.every((r) => r.symbol === "SOL")).toBe(true);
          const lost = live.reduce((t, r) => t + r.lossUsdc, 0);
          expect(Math.abs(lost - 115.15), "total loss of the recorded rows").toBeLessThanOrEqual(0.05);
          expect(live.map((r) => r.side).sort()).toEqual(["long", "short", "short"]);
        } else {
          info.annotations.push({ type: "replay fixture", description: `Phoenix now serves ${live.length} of the ${recorded.length} recorded liquidations` });
        }
        await shot(page, info, "replay-results");
        await shot(page, info, "replay-above-fold", { viewport: true });
      }
    }
    await expectDefaultTheme(page);
    // Which burner the header holds (public, truncated): on any E2E_PORT it must be the one saved test wallet.
    const pill = page.locator("header").getByText(/^[1-9A-HJ-NP-Za-km-z]{4}…[1-9A-HJ-NP-Za-km-z]{4}$/).first();
    info.annotations.push({ type: "burner", description: (await pill.textContent({ timeout: 10_000 }).catch(() => null)) ?? "not shown" });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the way to cover from Replay opens on 1h, the window its costs are modelled on; the home page stays on 5m", async ({ page }) => {
    const errors = trackPageErrors(page);
    const windows = page.getByRole("group", { name: "Cover window" });
    await page.goto("/?window=1h");
    // The window pills sit behind Adjust (DECLUTTER_SPEC §1.1), closed on each load.
    await openAdjust(page);
    await expect(windows.getByRole("button", { name: "1h", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(windows.getByRole("button", { name: "5m Fast" })).toHaveAttribute("aria-pressed", "false");
    await page.goto("/");
    await openAdjust(page);
    await expect(windows.getByRole("button", { name: "5m Fast" })).toHaveAttribute("aria-pressed", "true");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("both themes keep the palette: dark by default, paper from the header switch", async ({ page }, info) => {
    await page.goto(`/replay?wallet=${HUB}`);
    await expect(page.locator("[data-part='replay-totals'], [data-part='replay-empty']").first()).toBeVisible({ timeout: 60_000 });
    await expectDefaultTheme(page);
    await expectHonestyOnScreen(page);
    await shot(page, info, "replay-dark");
    await themeToggle(page).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await expectOptionD(page);
    await expectHonestyOnScreen(page);
    await shot(page, info, "replay-light");
  });

  test("a wallet with no history, and an address Phoenix has never seen, get calm answers", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    // The system program: a valid address with no closed positions.
    await page.goto("/replay?wallet=11111111111111111111111111111111");
    const empty = page.locator("[data-part='replay-empty']");
    await expect(empty).toBeVisible({ timeout: 60_000 });
    await expect(empty).toContainText(/No closed positions on Phoenix for this wallet yet\.|No SOL\/BTC\/ETH liquidations in the last \d+ closed positions\./);
    await expect(page.locator("[data-part='replay-row']")).toHaveCount(0);
    await expectHonestyOnScreen(page);
    await shot(page, info, "replay-empty");

    // The wrapped-SOL mint: Phoenix answers 404 "User not found", which is no account, not an error.
    await page.goto("/replay?wallet=So11111111111111111111111111111111111111112");
    await expect(page.locator("[data-part='replay-empty']")).toContainText("No Phoenix account found for So11…1112.", { timeout: 60_000 });
    await expect(page.locator("[data-part='replay-unavailable']")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("an invalid wallet is refused in the browser and never reaches the server", async ({ page }, info) => {
    const lookups: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/replay")) lookups.push(r.url());
    });
    await page.goto("/replay?wallet=not-a-wallet");
    const invalid = page.locator("[data-part='replay-invalid']");
    await expect(invalid).toBeVisible();
    await expect(invalid).toContainText("doesn't look like a Solana wallet address");
    for (const bad of ["0x52908400098527886E0F7030069857D2E4169EE7", HUB.slice(0, 31), `${HUB}zz`, "<script>alert(1)</script>"]) {
      await page.getByRole("textbox", { name: "Phoenix wallet address" }).fill(bad);
      await page.getByRole("button", { name: "Replay", exact: true }).click();
      await expect(invalid).toBeVisible();
    }
    await expectHonestyOnScreen(page);
    await shot(page, info, "replay-invalid");
    expect(lookups, "a malformed address must never reach the server").toEqual([]);
  });

  test("a busy Phoenix shows a retry that works", async ({ page }, info) => {
    let refused = 0;
    await page.route("**/api/replay?**", async (route) => {
      if (refused === 0) {
        refused++;
        return route.fulfill({
          status: 429,
          headers: { "retry-after": "2" },
          json: { ok: false, code: "phoenix-busy", error: "Phoenix is busy right now.", retryAfter: 2 },
        });
      }
      return route.continue();
    });
    await page.goto(`/replay?wallet=${HUB}`);
    const retry = page.locator("[data-part='replay-retry']");
    await expect(retry).toContainText("Phoenix is busy right now.");
    await expect(retry).toContainText(/Try again in \ds\./);
    const button = retry.getByRole("button", { name: "Retry" });
    await expect(button).toBeDisabled();
    await shot(page, info, "replay-busy");
    await expect(button).toBeEnabled({ timeout: 5000 });
    await button.click();
    await expect(page.locator("[data-part='replay-totals'], [data-part='replay-empty']").first()).toBeVisible({ timeout: 60_000 });
    await expect(retry).toHaveCount(0);
    expect(refused).toBe(1);
  });

  test("the share card is a 1200×675 PNG with no wallet address on it", async ({ page }, info) => {
    // Record every string the page draws on a canvas: the card must never draw the address.
    await page.addInitScript(() => {
      const drawn: string[] = [];
      (window as unknown as { __drawn: string[] }).__drawn = drawn;
      const fill = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, max?: number) {
        drawn.push(String(text));
        return max == null ? fill.call(this, text, x, y) : fill.call(this, text, x, y, max);
      };
    });
    // The first example Phoenix still serves liquidations for (history ages out).
    const totals = page.locator("[data-part='replay-totals']");
    const empty = page.locator("[data-part='replay-empty']");
    let wallet: string | null = null;
    for (const x of REPLAY_EXAMPLES) {
      await page.goto(`/replay?wallet=${x.wallet}`);
      await expect(totals.or(empty)).toBeVisible({ timeout: 60_000 });
      if (await totals.isVisible()) {
        wallet = x.wallet;
        break;
      }
    }
    expect(wallet, "no example wallet has liquidations left on Phoenix: refresh src/config/replayExamples.ts").not.toBeNull();

    await page.locator("[data-part='replay-share-toggle']").click();
    const card = page.locator("[data-part='replay-share']");
    await expect(card.locator("canvas")).toHaveAttribute("data-ready", "1", { timeout: 30_000 });
    const label = await card.getByRole("img").getAttribute("aria-label");
    expect(label).toMatch(/^Liqback Replay card: Phoenix liquidated \d+× in .+ pays up to \$[\d,]+\.\d{2}\. Modelled cost \$/);

    const button = card.getByRole("button", { name: "Download PNG" });
    await expect(button).toBeEnabled();
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    expect(download.suggestedFilename()).toBe("liqback-replay.png");
    fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
    const file = path.join(DOWNLOAD_DIR, `${info.project.name}-liqback-replay.png`);
    await download.saveAs(file);
    const bytes = fs.readFileSync(file);
    expect(bytes.length).toBeGreaterThan(20_000);
    expect(pngSize(bytes)).toEqual({ width: 1200, height: 675 });
    const px = await pngPixels(page, bytes);
    expect(px.corner, "bone paper").toEqual([244, 241, 234]);
    expect(px.orangeShare, "orange stamp and badge are drawn").toBeGreaterThan(0.003);
    expect(px.greenShare, "emerald payout is drawn").toBeGreaterThan(0.001);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    fs.copyFileSync(file, path.join(SCREENSHOT_DIR, `${info.project.name}-replay-share-card.png`));

    const drawn = await page.evaluate(() => (window as unknown as { __drawn: string[] }).__drawn);
    const all = drawn.join(" | ");
    expect(all).toContain("LIQBACK REPLAY");
    expect(all).toContain("PHOENIX MAINNET DATA");
    expect(all).toContain("MODELLED");
    expect(all).toContain("pays up to");
    const w = wallet!;
    expect(all, "no address on the card").not.toContain(w);
    expect(all, "no truncated address on the card").not.toContain(short(w));
    expect(all).not.toContain(w.slice(0, 4));
    expect(all).not.toContain(w.slice(-4));
    expect(all).not.toMatch(/would have saved|saved you/i);
    expect(label).not.toContain(w.slice(0, 4));
  });
});

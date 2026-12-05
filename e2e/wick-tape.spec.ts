import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { readPage, summarizeTape, type FillsPage, type TapeSnapshot } from "../src/lib/tape/tape";
import { TAPE_STALE_SECS, TAPE_WINDOW_SECS } from "../src/config/tape";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";
import { SCREENSHOT_DIR } from "./paths";

/**
 * Wick Tape (F3) on the home page. The first test reads whatever the keeper serves
 * right now (a keeper that has not run the job yet must say "unavailable", never 0).
 * The other two replace only the `tape` field of the real keeper state at the
 * browser's network edge, with a snapshot built from the recorded Phoenix pages,
 * to check the fresh and stale renderings; everything else on the page is live.
 */

const LABEL = "PHOENIX MAINNET DATA · liquidation fills";

function fixtureTape(asOf: number): TapeSnapshot {
  const read = (s: "SOL" | "BTC" | "ETH") => {
    const page = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "phoenix", `fills-${s}.json`), "utf8")) as FillsPage;
    // Shift the recorded rows so they sit just before `asOf` (the fixture's own clock is Dec 5, 18:45 UTC).
    const shift = asOf * 1000 - Date.parse("2026-12-05T18:45:45Z");
    const moved: FillsPage = { ...page, data: page.data.map((r) => ({ ...r, timestamp: new Date(Date.parse(r.timestamp) + shift).toISOString() })) };
    return { liquidations: readPage(moved, s, asOf - TAPE_WINDOW_SECS, asOf).liquidations, complete: true, pages: 1 };
  };
  return summarizeTape({
    reads: { SOL: read("SOL"), BTC: read("BTC"), ETH: read("ETH") },
    asOf,
    windowStart: asOf - TAPE_WINDOW_SECS,
    windowEnd: asOf,
    requests: 3,
  });
}

/** Serve the real keeper state with `tape` replaced. */
async function withTape(page: Page, tape: (now: number) => TapeSnapshot | null) {
  await page.route("**/api/keeper/state", async (route: Route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { now?: number };
    const now = typeof body.now === "number" ? body.now : Math.floor(Date.now() / 1000);
    return route.fulfill({ response: res, json: { ...body, tape: tape(now) } });
  });
}

async function openTape(page: Page) {
  await page.goto("/");
  const tape = page.locator('[data-part="wick-tape"]');
  await tape.scrollIntoViewIfNeeded();
  await expect(tape).toBeVisible();
  await expect(tape).not.toHaveAttribute("data-state", "loading", { timeout: 30_000 });
  return tape;
}

async function snap(page: Page, name: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = path.join(SCREENSHOT_DIR, `${test.info().project.name}-${name}.png`);
  await page.locator('[data-part="wick-tape-mount"]').screenshot({ path: file, animations: "disabled" });
}

test.describe("wick tape", () => {
  test("live keeper state: labelled, honest about its state, never a bare zero", async ({ page }) => {
    const errors = trackPageErrors(page);
    const tape = await openTape(page);
    await expect(tape.locator('[data-part="wick-tape-label"]')).toHaveText(LABEL);
    const state = await tape.getAttribute("data-state");
    expect(["fresh", "stale", "unavailable"]).toContain(state);
    const stat = tape.locator('[data-part="wick-tape-stat"]');
    if (state === "fresh") {
      await expect(stat).toHaveText(/^Phoenix liquidations, last 24h: (≥ )?[\d,]+ fills · (≥ )?\$[\d.]+[KMB]? · SOL (≥ )?[\d,]+ · BTC (≥ )?[\d,]+ · ETH (≥ )?[\d,]+$/);
      for (const href of await tape.locator('[data-part="wick-tape-tx"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")))) {
        expect(href).toMatch(/^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]+$/);
      }
    } else if (state === "stale") {
      await expect(stat).toHaveText(/^Phoenix liquidations, last 24h: stale · last read /);
    } else {
      await expect(stat).toHaveText("Phoenix liquidations, last 24h: unavailable");
    }
    await expect(stat).not.toHaveText(/: 0 fills/);
    await expectNoHorizontalOverflow(page);
    await snap(page, "wick-tape-live");
    expect(errors).toEqual([]);
  });

  test("a fresh snapshot: the stat line, the latest liquidations and their Solscan mainnet links", async ({ page }) => {
    const errors = trackPageErrors(page);
    await withTape(page, (now) => fixtureTape(now - 120));
    const tape = await openTape(page);
    await expect(tape).toHaveAttribute("data-state", "fresh");
    await expect(tape.locator('[data-part="wick-tape-stat"]')).toHaveText("Phoenix liquidations, last 24h: 8 fills · $13.5K · SOL 1 · BTC 7 · ETH 0");
    await expect(tape.locator('[data-part="wick-tape-asof"]')).toContainText(/^as of \d{1,2}:\d{2} [AP]M C[SD]T · 7 liquidation txs/);
    const rows = tape.locator('[data-part="wick-tape-row"]');
    await expect(rows).toHaveCount(7);
    await expect(rows.first()).toContainText("SOL long liquidated");
    const link = rows.first().locator('[data-part="wick-tape-tx"]');
    await expect(link).toHaveAttribute("href", /^https:\/\/solscan\.io\/tx\/2NSW5Vy7ZmnK[1-9A-HJ-NP-Za-km-z]+$/);
    await expect(link).toHaveAttribute("target", "_blank");
    expect(await tape.innerHTML()).not.toContain("cluster=devnet");
    await expectNoHorizontalOverflow(page);
    await snap(page, "wick-tape-fresh-fixture");
    expect(errors).toEqual([]);
  });

  test("a snapshot older than 30 minutes shows stale, not its number; none at all shows unavailable", async ({ page }) => {
    let mode: "stale" | "none" = "stale";
    await withTape(page, (now) => (mode === "stale" ? fixtureTape(now - TAPE_STALE_SECS - 60) : null));
    const tape = await openTape(page);
    await expect(tape).toHaveAttribute("data-state", "stale");
    const stat = tape.locator('[data-part="wick-tape-stat"]');
    await expect(stat).toHaveText(/^Phoenix liquidations, last 24h: stale · last read \d{1,2}:\d{2} [AP]M C[SD]T \(3\dm ago\)$/);
    await expect(stat).not.toContainText("fills");
    await snap(page, "wick-tape-stale");

    mode = "none";
    await expect(tape).toHaveAttribute("data-state", "unavailable", { timeout: 15_000 });
    await expect(stat).toHaveText("Phoenix liquidations, last 24h: unavailable");
    await expect(tape.locator('[data-part="wick-tape-latest"]')).toHaveCount(0);
  });
});

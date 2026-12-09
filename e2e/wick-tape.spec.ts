import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { readPage, summarizeTape, type FillsPage, type TapeSnapshot } from "../src/lib/tape/tape";
import { TAPE_STALE_SECS, TAPE_WINDOW_SECS } from "../src/config/tape";
import { HOME_SIMPLE } from "../src/lib/config";
import { expectNoHorizontalOverflow, openFold, trackPageErrors } from "./helpers";
import { SCREENSHOT_DIR } from "./paths";

/**
 * Wick Tape (F3) on the home page, in two mounts: the 24h stat line inside the
 * proof strip (`data-mode="stat"`) and the latest liquidations lower down
 * (`data-mode="list"`, in the `wick-tape-mount` card). The first test reads
 * whatever the keeper serves right now (a keeper that has not run the job yet
 * must say "unavailable", never 0). The other two replace only the `tape` field
 * of the real keeper state at the browser's network edge, with a snapshot built
 * from the recorded Phoenix pages, to check the fresh and stale renderings;
 * everything else on the page is live.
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

/** The stat line in the proof strip, and the latest liquidations lower on the page. */
const statMount = (page: Page) => page.locator('[data-part="proof-strip"] [data-part="wick-tape"][data-mode="stat"]');
const listMount = (page: Page) => page.locator('[data-part="wick-tape-mount"] [data-part="wick-tape"][data-mode="list"]');

async function openTape(page: Page) {
  await page.goto("/");
  await expect(page.locator('[data-part="wick-tape"]')).toHaveCount(2);
  const stat = statMount(page);
  await expect(stat).toBeVisible();
  await expect(stat).not.toHaveAttribute("data-state", "loading", { timeout: 30_000 });
  const list = listMount(page);
  // HOME_SIMPLE: the latest liquidations are a closed row of "More about Liqback".
  if (HOME_SIMPLE) await openFold(page.locator('[data-part="wick-tape-mount"]'));
  await list.scrollIntoViewIfNeeded();
  await expect(list).toBeVisible();
  await expect(list).not.toHaveAttribute("data-state", "loading", { timeout: 30_000 });
  return { stat, list };
}

/** Two shots per state: the proof strip with the stat line, and the latest-liquidations card. */
async function snap(page: Page, name: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = (n: string) => path.join(SCREENSHOT_DIR, `${test.info().project.name}-${n}.png`);
  await page.locator('[data-part="proof-strip"]').screenshot({ path: file(`${name}-strip`), animations: "disabled" });
  await page.locator('[data-part="wick-tape-mount"]').screenshot({ path: file(name), animations: "disabled" });
}

test.describe("wick tape", () => {
  test("live keeper state: labelled, honest about its state, never a bare zero", async ({ page }) => {
    const errors = trackPageErrors(page);
    const { stat, list } = await openTape(page);
    await expect(stat.locator('[data-part="wick-tape-label"]')).toHaveText(LABEL);
    await expect(list.locator('[data-part="wick-tape-label"]')).toHaveText(LABEL);
    const state = await stat.getAttribute("data-state");
    expect(["fresh", "stale", "unavailable"]).toContain(state);
    await expect(list).toHaveAttribute("data-state", state!);
    const line = stat.locator('[data-part="wick-tape-stat"]');
    if (state === "fresh") {
      await expect(line).toHaveText(/^Phoenix liquidations, last 24h: (≥ )?[\d,]+ fills · (≥ )?\$[\d.]+[KMB]? · SOL (≥ )?[\d,]+ · BTC (≥ )?[\d,]+ · ETH (≥ )?[\d,]+$/);
      for (const href of await list.locator('[data-part="wick-tape-tx"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")))) {
        expect(href).toMatch(/^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]+$/);
      }
    } else if (state === "stale") {
      await expect(line).toHaveText(/^Phoenix liquidations, last 24h: stale · last read /);
      await expect(list.locator('[data-part="wick-tape-latest"]')).toContainText("stale · last read");
    } else {
      await expect(line).toHaveText("Phoenix liquidations, last 24h: unavailable");
      await expect(list.locator('[data-part="wick-tape-list-state"]')).toHaveText("unavailable");
      await expect(list.locator('[data-part="wick-tape-latest"]')).toHaveCount(0);
    }
    await expect(line).not.toHaveText(/: 0 fills/);
    // The stat line is said once on the page, the rows only in the lower card.
    await expect(page.locator('[data-part="wick-tape-stat"]')).toHaveCount(1);
    await expect(stat.locator('[data-part="wick-tape-row"]')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await snap(page, "wick-tape-live");
    expect(errors).toEqual([]);
  });

  test("a fresh snapshot: the stat line in the proof strip, the latest liquidations and their Solscan mainnet links below", async ({ page }) => {
    const errors = trackPageErrors(page);
    await withTape(page, (now) => fixtureTape(now - 120));
    const { stat, list } = await openTape(page);
    await expect(stat).toHaveAttribute("data-state", "fresh");
    await expect(stat.locator('[data-part="wick-tape-stat"]')).toHaveText("Phoenix liquidations, last 24h: 8 fills · $13.5K · SOL 1 · BTC 7 · ETH 0");
    await expect(stat.locator('[data-part="wick-tape-asof"]')).toContainText(/^as of \d{1,2}:\d{2} [AP]M C[SD]T · 7 liquidation txs/);
    await expect(page.locator('[data-part="wick-tape-stat"]')).toHaveCount(1);
    await expect(list).toHaveAttribute("data-state", "fresh");
    await expect(list.locator('[data-part="wick-tape-latest"]')).toContainText(/as of \d{1,2}:\d{2} [AP]M C[SD]T · Solscan mainnet/);
    const rows = list.locator('[data-part="wick-tape-row"]');
    await expect(rows).toHaveCount(7);
    await expect(page.locator('[data-part="wick-tape-row"]')).toHaveCount(7);
    await expect(rows.first()).toContainText("SOL long liquidated");
    const link = rows.first().locator('[data-part="wick-tape-tx"]');
    await expect(link).toHaveAttribute("href", /^https:\/\/solscan\.io\/tx\/2NSW5Vy7ZmnK[1-9A-HJ-NP-Za-km-z]+$/);
    await expect(link).toHaveAttribute("target", "_blank");
    expect(await list.innerHTML()).not.toContain("cluster=devnet");
    expect(await stat.innerHTML()).not.toContain("cluster=devnet");
    await expectNoHorizontalOverflow(page);
    await snap(page, "wick-tape-fresh-fixture");
    expect(errors).toEqual([]);
  });

  test("a snapshot older than 30 minutes shows stale, not its number; none at all shows unavailable", async ({ page }) => {
    let mode: "stale" | "none" = "stale";
    await withTape(page, (now) => (mode === "stale" ? fixtureTape(now - TAPE_STALE_SECS - 60) : null));
    const { stat, list } = await openTape(page);
    await expect(stat).toHaveAttribute("data-state", "stale");
    const line = stat.locator('[data-part="wick-tape-stat"]');
    await expect(line).toHaveText(/^Phoenix liquidations, last 24h: stale · last read \d{1,2}:\d{2} [AP]M C[SD]T \(3\dm ago\)$/);
    await expect(line).not.toContainText("fills");
    await expect(list).toHaveAttribute("data-state", "stale");
    await expect(list.locator('[data-part="wick-tape-latest"]')).toContainText(/stale · last read \d{1,2}:\d{2} [AP]M C[SD]T/);
    await snap(page, "wick-tape-stale");

    mode = "none";
    await expect(stat).toHaveAttribute("data-state", "unavailable", { timeout: 15_000 });
    await expect(line).toHaveText("Phoenix liquidations, last 24h: unavailable");
    await expect(list).toHaveAttribute("data-state", "unavailable");
    await expect(list.locator('[data-part="wick-tape-list-state"]')).toHaveText("unavailable");
    await expect(list.locator('[data-part="wick-tape-latest"]')).toHaveCount(0);
  });
});

import fs from "node:fs";
import path from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DECLUTTER_N2, HOME_SIMPLE } from "../src/lib/config";
import { expectNoHorizontalOverflow, openEarnFeed, SOLSCAN_DEVNET_TX, trackPageErrors, tractionBar } from "./helpers";

/**
 * P0-5: the devnet proof strip on the first screen, the honest traction bar, the settled-pool feed
 * and the public /stats page, at 1440×900 and 390×844. Read-only: nothing here buys, opens a pool
 * or asks for gas. The four proof links are checked against devnet itself: each is a successful
 * transaction on the pool it names.
 */

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
const SOLSCAN_DEVNET_ACCOUNT = /^https:\/\/solscan\.io\/account\/[1-9A-HJ-NP-Za-km-z]{32,44}\?cluster=devnet$/;

/** A screenshot under the names the round asks for: artifacts/screenshots/{name}-{project}.png. */
async function save(page: Page, info: TestInfo, name: string, target?: Locator) {
  const dir = path.resolve(__dirname, "..", "artifacts", "screenshots");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}-${info.project.name}.png`);
  if (target) await target.screenshot({ path: file, animations: "disabled" });
  else {
    // The header is sticky: from the top, so it is drawn once, where it belongs.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(150);
    await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  }
  info.annotations.push({ type: "screenshot", description: file });
}

/** Text nodes inside `root` that are nothing but a dash: the "—" a loading number used to show. */
async function bareDashes(root: Locator): Promise<string[]> {
  return root.evaluateAll((els) => {
    const out: string[] = [];
    for (const el of els) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = (n.textContent ?? "").trim();
        if (/^[—–-]$/.test(t)) out.push(`${(n.parentElement?.getAttribute("data-part") ?? n.parentElement?.tagName ?? "?").toLowerCase()}: "${t}"`);
      }
    }
    return out;
  });
}

test.describe("P0-5: devnet proof, traction and /stats", () => {
  test("proof strip: live figures within a moment, never a bare dash, four devnet links to one real pool", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const phone = info.project.name === "mobile";
    // The answer the page draws from, so the checks below compare against exactly what it showed.
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/stats" && r.status() === 200, { timeout: 60_000 });
    await page.goto("/");
    const strip = page.locator("[data-part='proof-strip']");
    const traction = page.getByLabel("On-chain traction");
    await expect(strip).toBeVisible();

    // A cold load: one second in, each number is a number or a grey skeleton, never "—".
    await page.waitForTimeout(1000);
    expect(await bareDashes(strip), "bare dashes in the proof strip").toEqual([]);
    expect(await bareDashes(traction), "bare dashes in the traction bar").toEqual([]);

    // Then the live numbers: digits (0 is a number), never "unavailable" while the keeper is up.
    await expect(strip.locator("[data-part='skeleton']")).toHaveCount(0, { timeout: 30_000 });
    const figures = strip.locator("[data-part='proof-figure']");
    await expect(figures).toHaveCount(4);
    const [created, settled, lag, sol] = (await figures.allInnerTexts()).map((s) => s.trim());
    expect(created, "pools created").toMatch(/^\d[\d,]*$/);
    expect(settled, "settled on-chain").toMatch(/^\d[\d,]*$/);
    expect(Number(settled.replace(/,/g, ""))).toBeLessThanOrEqual(Number(created.replace(/,/g, "")));
    expect(lag, "average settle lag").toMatch(/^(\d+(\.\d)? (s|min|h)|none yet)$/);
    expect(sol, "keeper SOL").toMatch(/^\d[\d,]*\.\d{2}$/);
    expect(await bareDashes(strip)).toEqual([]);

    // The values are the keeper's, not typed into the page.
    const api = await (await answer).json();
    expect(api.ok).toBe(true);
    expect(created).toBe(api.pools.created.toLocaleString("en-US"));
    expect(settled).toBe(api.pools.settled.toLocaleString("en-US"));

    // Four links, each a devnet Solscan transaction, from one pool.
    const links = strip.locator("[data-part='proof-link']");
    await expect(links).toHaveCount(4);
    const steps = await links.evaluateAll((as) => as.map((a) => a.getAttribute("data-step")));
    expect(steps).toEqual(["create", "touch", "resolve", "claim"]);
    const hrefs = await links.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    for (const h of hrefs) expect(h).toMatch(SOLSCAN_DEVNET_TX);
    for (const a of await links.all()) await expect(a).toHaveAttribute("target", "_blank");
    const sigs = hrefs.map((h) => h.split("/tx/")[1].split("?")[0]);
    const pool = ((await strip.locator("a[href^='/cover/']").getAttribute("href")) ?? "").replace("/cover/", "");
    if (api.proof.pda === pool) expect(sigs).toEqual([api.proof.create, api.proof.touch, api.proof.resolve, api.proof.claim]);
    // A sandbox pool is named as one, in plain words (DECLUTTER_SPEC §5.3: no chip here); a live pool is not.
    if (api.proof.pda === pool) {
      const sandbox = strip.locator("[data-part='proof-sandbox']");
      if (api.proof.demo) await expect(sandbox).toHaveText("sandbox pool");
      else await expect(sandbox).toHaveCount(0);
      await expect(strip.locator("[data-part='demo-tag']")).toHaveCount(0);
    }

    // "Right tx": each one landed on devnet without error and touched the pool it is listed for.
    if (!phone) {
      const connection = new Connection(RPC, "confirmed");
      for (const sig of sigs) {
        const tx = await connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        expect(tx, `${sig} exists on devnet`).not.toBeNull();
        expect(tx!.meta?.err ?? null, `${sig} succeeded`).toBeNull();
        const keys = tx!.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
        expect(keys, `${sig} touches pool ${pool}`).toContain(new PublicKey(pool).toBase58());
      }
    }

    // Four tiles, one per figure: one row on a wide screen, two per row on a phone. They follow the story panel.
    const tiles = strip.locator("[data-part='proof-tile']");
    await expect(tiles).toHaveCount(4);
    await expect(tiles.locator("[data-part='proof-figure']")).toHaveCount(4);
    const tops = await tiles.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    const perRow = [...new Set(tops)].map((t) => tops.filter((x) => x === t).length);
    expect(perRow, `tiles per row: ${perRow.join(" + ")}`).toEqual(phone ? [2, 2] : [4]);
    const box = (await strip.boundingBox())!;
    const story = (await page.locator("[data-part='payout-story']").boundingBox())!;
    expect(box.y, "the proof tiles follow the story panel").toBeGreaterThanOrEqual(story.y + story.height);
    await expectNoHorizontalOverflow(page);

    // The strip opens /stats.
    await expect(strip.locator("[data-part='stats-link']")).toHaveAttribute("href", "/stats");
    await strip.scrollIntoViewIfNeeded();
    await save(page, info, "proof-strip", strip);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("traction bar: an honest label, numbers or zero, with the devnet proof and not in the header", async ({ page }, info) => {
    const phone = info.project.name === "mobile";
    await page.goto("/");
    // DECLUTTER_SPEC H8: one bar, beside the proof tiles it used to seem to contradict; none in the header.
    await expect(page.getByLabel("On-chain traction")).toHaveCount(1);
    await expect(page.locator("header").getByLabel("On-chain traction")).toHaveCount(0);
    const traction = tractionBar(page);
    const label = traction.locator("[data-part='traction-link']");
    await expect(label).toBeVisible();
    await expect(label).toHaveText(phone ? "WALLETS (DEVNET)" : "UNIQUE WALLETS (DEVNET)", { useInnerText: true });
    await expect(traction.locator("[data-part='skeleton']")).toHaveCount(0, { timeout: 30_000 });
    const values = (await traction.locator("dd").allInnerTexts()).map((s) => s.trim());
    // Wallets, policies, covered, (volume and keeper on wide screens): each a number, $ amount or keeper word.
    expect(values.slice(0, 3)).toEqual([expect.stringMatching(/^\d[\d,]*$/), expect.stringMatching(/^\d[\d,]*$/), expect.stringMatching(/^\$\d[\d,]*$/)]);
    expect(await bareDashes(traction)).toEqual([]);
    // It is the keeper's R-TRACT-1 count, shown as it is (zero is 0).
    const state = await (await page.request.get("/api/keeper/state")).json();
    expect(values[0]).toBe(state.traction.wallets.toLocaleString("en-US"));
    // The label opens /stats.
    await expect(traction.locator("[data-part='traction-link']")).toHaveAttribute("href", "/stats");
    // What it leaves out is said beside it on every screen size.
    await expect(traction.locator("[data-part='traction-excludes']")).toHaveText("Not counted(OUR TESTS EXCLUDED)");
    await expect(traction.locator("[data-part='traction-excludes']")).toBeVisible();
    // The header is the status strip and the bar, no third row: a phone header under 22% of the screen.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(page.locator("[data-part='status-strip']")).toHaveCount(0);
    const bar = (await page.locator("[data-part='top-bar']").boundingBox())!;
    expect((bar.y + bar.height) / page.viewportSize()!.height).toBeLessThan(phone ? 0.22 : 0.13);
    await expectNoHorizontalOverflow(page);
  });

  test("live feed: recent settled pools with devnet links even with no policy, one sandbox label on the section, live pools marked", async ({ page }) => {
    // HOME_SIMPLE takes the feed off Get Covered; the same card is under Advanced on Earn Yield.
    if (HOME_SIMPLE) await openEarnFeed(page);
    else await page.goto("/");
    const settled = page.locator("[data-part='settled-feed']").first();
    // DECLUTTER_SPEC F2: the settled pools are the second list of the "Live activity" card, one tap away.
    if (DECLUTTER_N2) {
      const lists = page.locator("[data-part='policy-feed']").getByRole("group", { name: "Feed", exact: true });
      await lists.scrollIntoViewIfNeeded();
      await lists.getByRole("button", { name: "Settled" }).click();
    }
    await settled.scrollIntoViewIfNeeded();
    const rows = settled.locator("[data-part='settled-row']");
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });
    expect(await rows.count()).toBeLessThanOrEqual(3);
    for (const row of await rows.all()) {
      const href = await row.locator("[data-part='settled-link']").getAttribute("href");
      expect(href).toMatch(new RegExp(`${SOLSCAN_DEVNET_TX.source}|${SOLSCAN_DEVNET_ACCOUNT.source}`));
      await expect(row).toContainText(/settled (YES|NO)/);
    }
    // DECLUTTER_SPEC §5.3: the section says "Sandbox · test wallets" once; a row carries a chip only where it
    // differs. A sandbox pool's row has none, a live pool's says Live, and each row still says which it is.
    const feedCard = page.locator("[data-part='policy-feed']");
    await expect(feedCard.locator("[data-part='feed-section-chip']")).toHaveCount(1);
    await expect(feedCard.locator("[data-part='feed-section-chip']")).toHaveText("Sandbox · test wallets");
    await expect(feedCard.locator("[data-part='demo-tag']")).toHaveCount(0);
    const state = await (await page.request.get("/api/keeper/state")).json();
    const demo = new Map((state.markets as { pda: string; demo: boolean }[]).map((m) => [m.pda, m.demo]));
    const shown = await rows.evaluateAll((lis) =>
      lis.map((li) => ({
        pda: (li.querySelector("a[href^='/cover/']")?.getAttribute("href") ?? "").replace("/cover/", ""),
        live: Boolean(li.querySelector("[data-part='feed-live-tag']")),
        kind: li.getAttribute("data-pool"),
      })),
    );
    for (const r of shown) {
      if (!demo.has(r.pda)) continue;
      expect(r.live, `${r.pda} Live chip`).toBe(!demo.get(r.pda));
      expect(r.kind, `${r.pda} data-pool`).toBe(demo.get(r.pda) ? "sandbox" : "live");
    }
    await expectNoHorizontalOverflow(page);
  });

  test("/stats: public, live, every number linked to devnet Solscan, the exclusion rule stated", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const failed: string[] = [];
    page.on("response", (r) => {
      if (r.status() >= 500) failed.push(`${r.status()} ${r.url()}`);
    });
    // From the footer, as a phone visitor would get there.
    await page.goto("/");
    const footerLink = page.locator("footer [data-part='stats-footer-link']");
    await footerLink.scrollIntoViewIfNeeded();
    await expect(footerLink).toHaveText("ON-CHAIN STATS");
    await footerLink.click();
    await expect(page).toHaveURL(/\/stats$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Counted from chain.");

    // A cold load straight onto /stats: no bare dash at one second, then live numbers.
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/stats" && r.status() === 200, { timeout: 60_000 });
    await page.goto("/stats");
    const view = page.locator("[data-part='stats-page']");
    await page.waitForTimeout(1000);
    expect(await bareDashes(view), "bare dashes on /stats").toEqual([]);
    await expect(view.locator("[data-part='skeleton']")).toHaveCount(0, { timeout: 30_000 });
    expect(await bareDashes(view)).toEqual([]);
    await expect(view.getByText("unavailable")).toHaveCount(0);

    const api = await (await answer).json();
    const value = (id: string) => view.locator(`[data-stat='${id}'] [data-part='stat-value']`);
    await expect(value("pools-created")).toHaveText(api.pools.created.toLocaleString("en-US"));
    await expect(value("settled")).toHaveText(api.pools.settled.toLocaleString("en-US"));
    await expect(value("wallets")).toHaveText(api.traction.wallets.toLocaleString("en-US"));
    // D8: two counts of two different things, named so they never read as a contradiction.
    await expect(view.locator("[data-stat='wallets'] dt")).toHaveText("Unique cover buyers");
    await expect(view.locator("[data-stat='underwriters'] dt")).toHaveText("Underwriter wallets");
    await expect(value("covers")).toHaveText(api.traction.policies.toLocaleString("en-US"));
    await expect(value("pm-markets")).toHaveText(api.pmAmm.markets.toLocaleString("en-US"));
    await expect(value("pm-swaps")).toHaveText(api.pmAmm.swaps.toLocaleString("en-US"));
    for (const id of ["cover-volume", "premiums", "fees", "locked", "claimed", "pm-volume", "pm-fees"]) {
      await expect(value(id), id).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
    }

    // Every number has its source: a list of Solscan links, an account link, or "nothing on record yet".
    for (const stat of await view.locator("[data-part='stat']").all()) {
      const id = await stat.getAttribute("data-stat");
      if (id === "settle-lag" || id === "underwriters" || id === "pm-volume") continue; // explained by the lists beside them
      const sources = stat.locator("[data-part='stat-list'], [data-part='stat-link']").or(stat.getByText("Nothing on record yet."));
      expect(await sources.count(), `${id} has a source`).toBeGreaterThan(0);
    }
    // Open the settled list: devnet Solscan, newest first, at most 30.
    const settledList = view.locator("[data-stat='settled'] [data-part='stat-list']");
    await settledList.locator("summary").click();
    const hrefs = await settledList.locator("[data-part='stat-link']").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.length).toBeLessThanOrEqual(30);
    for (const h of hrefs) expect(h).toMatch(new RegExp(`${SOLSCAN_DEVNET_TX.source}|${SOLSCAN_DEVNET_ACCOUNT.source}`));
    for (const h of await view.locator("a[href*='solscan.io']").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) {
      expect(h, "every Solscan link is devnet").toMatch(/\?cluster=devnet$/);
    }

    // The proof pool's four links, the exclusion rule and the pm-AMM section.
    await expect(view.locator("[data-part='stats-proof'] [data-part='proof-link']")).toHaveCount(4);
    const rule = view.locator("[data-part='stats-rule']");
    await expect(rule).toContainText("not the keeper");
    await expect(rule).toContainText("Demo pools are left out");
    await expect(rule).toContainText(`more than $${Math.round(api.rules.overInsuredAboveUsdc)} of cover`);
    await expect(view.locator("[data-part='stats-excluded']")).toContainText(`Left out so far: ${api.excluded.trades.toLocaleString("en-US")} trades`);
    await expect(view.locator("[data-part='stats-pm-amm']")).toContainText("Predict's protocol DAO");

    await expectNoHorizontalOverflow(page);
    await save(page, info, "stats");
    expect(failed, "5xx responses").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

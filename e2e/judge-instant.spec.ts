import fs from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type Response, type TestInfo } from "@playwright/test";
import { REAL_TRADERS } from "../src/config/real-traders";
import { DECLUTTER_N2 } from "../src/lib/config";
import { BURNER_STATE, SCREENSHOT_DIR } from "./paths";
import {
  HEADLINE,
  SOLSCAN_DEVNET_TX,
  activate,
  ctaToInstrument,
  expectNoHorizontalOverflow,
  infoTip,
  openAdjust,
  pickCheapestCover,
  pills,
  policyPayout,
  policyStrike,
  positionPriceText,
  positionStat,
  trackPageErrors,
  waitForFundedWallet,
  waitForSolRoom,
} from "./helpers";

/**
 * P0-6, the instant judge path. A judge opens the page cold, takes the 25x Short SOL demo, arms a cover
 * and fires the up-wick: the payout locks the moment the keeper has the touch, and on a wide screen the
 * test stays to claim it on-chain at expiry. Every run is timed from page load to PAYOUT LOCKED.
 *
 * "Cold" means a fresh browser context: no cache, no saved demo position, no open policy. Only the
 * shared test wallet comes along (never a fresh one: it would show up as traction), so no faucet call.
 */

const ARTIFACTS = path.resolve(__dirname, "..", "artifacts");

/** A judge's browser: the shared test wallet and nothing else the page could remember. */
async function coldContext(browser: Browser, baseURL: string, info: TestInfo): Promise<BrowserContext> {
  const saved = JSON.parse(fs.readFileSync(BURNER_STATE, "utf8")) as {
    origins: { origin: string; localStorage: { name: string; value: string }[] }[];
  };
  const origin = new URL(baseURL).origin;
  const origins = saved.origins
    .filter((o) => o.origin === origin)
    .map((o) => ({ origin: o.origin, localStorage: o.localStorage.filter((e) => e.name === "airbag") }))
    .filter((o) => o.localStorage.length > 0);
  // Without it the page would make a wallet of its own and the faucet would fund it: a stray wallet.
  expect(origins.length, `the shared test wallet is saved for ${origin}`).toBe(1);
  const use = info.project.use;
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins },
    viewport: use.viewport,
    deviceScaleFactor: use.deviceScaleFactor,
    isMobile: use.isMobile,
    hasTouch: use.hasTouch,
    acceptDownloads: true,
  });
  // The shared wallet holds mUSDC and never needs the faucet. A faucet call here means the page made a
  // wallet of its own: refuse it, so the run fails instead of funding a stray wallet.
  await context.route(/pm-amm-devnet\.vercel\.app\/api\/faucet/, (route) => route.abort());
  return context;
}

/** Screenshots for the P0-6 report: artifacts/screenshots/judge-{project}-{name}.png. */
async function judgeShot(page: Page, info: TestInfo, name: string): Promise<void> {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `judge-${info.project.name}-${name}.png`), animations: "disabled" });
}

const dollars = (s: string | null): number => Number((s ?? "").replace(/[^\d.]/g, ""));

interface Timing {
  project: string;
  side: "short";
  viewport: string;
  browser: string;
  poolCreated: boolean | null;
  marks: Record<string, number>;
  pageToLockedMs: number | null;
  keeperToLockedMs: number | null;
  sigs: Record<string, string>;
}

/** The chart, read in one go: the hatch, the strike, the liquidation line and the live price (SVG y grows downwards). */
async function chartGeometry(page: Page) {
  return page.evaluate(() => {
    const num = (sel: string, attr: string) => {
      const el = document.querySelector(`#instrument ${sel}`);
      return el ? Number(el.getAttribute(attr)) : null;
    };
    const zone = document.querySelector("#instrument [data-part='payout-zone']");
    // A K or LIQ line off the zoomed scale: its tag pinned to an edge with its distance (lib/chart.ts pinOf).
    const pins = Array.from(document.querySelectorAll("#instrument [data-part='pin-distance']")).map((p) => ({
      line: p.getAttribute("data-line"),
      edge: p.getAttribute("data-edge"),
      text: p.textContent ?? "",
    }));
    return {
      zoneSide: zone?.getAttribute("data-side") ?? null,
      zonePinned: zone?.getAttribute("data-pinned") ?? null,
      pins,
      tags: Array.from(document.querySelectorAll("#instrument [data-part='chart-tag'] > text")).map((t) => t.textContent ?? ""),
      zoneTop: num("[data-part='payout-zone']", "y"),
      zoneHeight: num("[data-part='payout-zone']", "height"),
      strikeY: num("[data-part='strike-line']", "y1"),
      liqY: num("[data-part='liq-line']", "y1"),
      liveY: num("[data-part='live-dot']", "cy"),
    };
  });
}

test.describe("instant judge path", () => {
  for (const variant of [
    { tag: "@desktop-only", claim: true, timeout: 15 * 60_000 },
    { tag: "@mobile-only", claim: false, timeout: 6 * 60_000 },
  ]) {
    test(`cold start, 25x Short SOL: armed, up-wick, payout locked at once${variant.claim ? ", claimed on-chain at expiry" : ""} ${variant.tag}`, async ({
      browser,
      baseURL,
    }, info) => {
      test.setTimeout(variant.timeout);
      const context = await coldContext(browser, baseURL!, info);
      const page = await context.newPage();
      // Room for this run's SOL pool on the test keeper's book, before the clock starts: the timings are the product's.
      await waitForSolRoom(page, info);
      const errors = trackPageErrors(page);
      const timing: Timing = {
        project: info.project.name,
        side: "short",
        viewport: `${info.project.use.viewport?.width}x${info.project.use.viewport?.height}`,
        browser: `${browser.browserType().name()} ${browser.version()} (${info.project.use.channel ?? "bundled"}, headless)`,
        poolCreated: null,
        marks: {},
        pageToLockedMs: null,
        keeperToLockedMs: null,
        sigs: {},
      };
      // The pool behind the cover: was it opened for this run, or joined? Only the buying POST counts.
      page.on("response", async (r: Response) => {
        if (!r.url().endsWith("/api/cover/market") || r.request().method() !== "POST") return;
        if ((r.request().postData() ?? "").includes("findOnly")) return;
        const body = (await r.json().catch(() => null)) as { ok?: boolean; created?: boolean } | null;
        if (body?.ok) timing.poolCreated = Boolean(body.created);
      });

      const t0 = Date.now();
      const mark = (name: string) => (timing.marks[name] = Date.now() - t0);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
      mark("page");
      const instrument = await ctaToInstrument(page);
      await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });

      // The short preset sits beside the long one; Long stays the default. DECLUTTER_SPEC C5: the two are the
      // fifth row of Adjust (with the N2 switch off they are under the position, and opening Adjust changes nothing).
      await openAdjust(page);
      const sides = pills(page, "Practice position");
      await expect(sides.getByRole("button", { name: "25x Long SOL" })).toHaveAttribute("aria-pressed", "true");
      await sides.getByRole("button", { name: "25x Short SOL" }).click();
      await expect(instrument.getByRole("heading", { name: "25x Short SOL" })).toBeVisible();
      await expect(sides.getByRole("button", { name: "25x Short SOL" })).toHaveAttribute("aria-pressed", "true");
      await expect(instrument.locator("[data-part='simulated-label']")).toBeVisible();
      mark("short");

      // A short is liquidated above its entry: 4% at 25x.
      await expect(positionStat(page, "Mark")).toHaveText(/^\$\d+\.\d{2}$/, { timeout: 60_000 });
      const entry = dollars(await positionStat(page, "Entry").textContent());
      const liq = dollars(await positionStat(page, "Liq price").textContent());
      expect(liq / entry).toBeGreaterThan(1.039);
      expect(liq / entry).toBeLessThan(1.041);

      await waitForFundedWallet(page);
      mark("funded");
      const { payout } = await pickCheapestCover(page);
      mark("quote");

      // The hatch is above the strike, the liquidation line inside it, the price under both. The scale is zoomed to the
      // last 30 minutes of prices, so a strike that far above (a 25x short's, ~3-4%) is usually off it: then no line is
      // drawn as if it were near; both tags are pinned to the top edge with their distance, the hatch a strip on that edge.
      // The quote lookup keeps the previous answer while the new one loads (use-cover: SWR keepPreviousData), so for a
      // moment the chart can still carry the earlier quote's strike: read it once it carries this short's own, above the price.
      await expect
        .poll(
          async () => {
            const now = await chartGeometry(page);
            return now.strikeY != null ? now.strikeY < (now.liveY ?? -Infinity) : now.pins.some((p) => p.line === "strike" && p.edge === "top");
          },
          { message: "the chart carries this short's strike, above the price", timeout: 20_000 },
        )
        .toBe(true);
      const g = await chartGeometry(page);
      expect(g.zoneSide).toBe("short");
      if (g.strikeY == null) {
        expect(g.pins.map((p) => [p.line, p.edge]), `K and LIQ pinned to the top: ${JSON.stringify(g)}`).toEqual([
          ["strike", "top"],
          ["liq", "top"],
        ]);
        for (const p of g.pins) expect(p.text, "each with its distance, upwards").toMatch(/^\d+\.\d{2}% ↑$/);
        expect(g.liqY, "no liquidation line drawn off the scale").toBeNull();
        expect(g.zonePinned, "the hatch is a strip on the top edge").toBe("top");
        expect(g.liveY!, "the price is under the strip").toBeGreaterThan(g.zoneTop! + g.zoneHeight!);
      } else {
        expect(g.zoneTop! + g.zoneHeight!, "the hatch ends at the strike").toBeCloseTo(g.strikeY!, 0);
        expect(g.liveY!, "the price is under the strike").toBeGreaterThan(g.strikeY!);
        // LIQ is above K: on the scale inside the hatch, or pinned to the top edge with its distance.
        if (g.liqY != null) {
          expect(g.liqY, "liquidation sits inside the hatch, above the strike").toBeLessThan(g.strikeY!);
          expect(g.liqY).toBeGreaterThanOrEqual(g.zoneTop!);
        } else expect(g.pins.map((p) => [p.line, p.edge])).toEqual([["liq", "top"]]);
      }
      await expectNoHorizontalOverflow(page);
      await judgeShot(page, info, "short-quote");

      const coverTx = await activate(page);
      mark("armed");
      timing.sigs.cover = coverTx;
      info.annotations.push({ type: "cover tx", description: coverTx });
      await expect(page.getByRole("link", { name: /^cover tx / })).toHaveAttribute("href", SOLSCAN_DEVNET_TX);

      // An up barrier: strike above the price, at or under 0.995 x the liquidation price.
      const strike = dollars(await policyStrike(page).textContent());
      const markNow = dollars(await positionStat(page, "Mark").textContent());
      expect(strike, `strike ${strike} vs liq ${liq}`).toBeLessThanOrEqual(0.995 * liq + 0.005);
      expect(strike, `strike ${strike} vs mark ${markNow}`).toBeGreaterThan(markNow);
      info.annotations.push({ type: "short strike", description: `K $${strike} · liq $${liq} (K/liq ${(strike / liq).toFixed(4)}) · entry $${entry}` });
      // In the cover card: the home page's story panel shows the same label on its example ticket.
      const held = policyPayout(page);
      await expect(held).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
      const heldText = ((await held.textContent()) ?? "").trim();
      expect(dollars(heldText)).toBeGreaterThanOrEqual(payout * 0.97);
      await judgeShot(page, info, "short-armed");

      // The wick goes up, through the strike.
      const sim = page.getByRole("button", { name: "Simulate +4% Scam Wick" });
      await expect(sim).toBeVisible();
      // The quote card's badge (Guardian has its own demo tool lower on the page).
      await expect(page.locator("#cover-quote").getByText("Demo tool", { exact: true })).toBeVisible();
      const keeperAnswer = page.waitForResponse((r) => r.url().endsWith("/api/sim/wick") && r.request().method() === "POST", { timeout: 90_000 });
      await sim.click();
      const answer = await keeperAnswer;
      expect(answer.status(), "the keeper took the wick").toBe(200);
      mark("keeper");

      // Locked at once: the stamp, the amount and the policy's own status, from the keeper's answer.
      const stamp = instrument.locator("[data-part='payout-locked']");
      const amount = instrument.locator("[data-part='payout-amount']");
      const lockedAmount = page.locator("[data-part='locked-amount']");
      await expect(stamp).toBeVisible({ timeout: 2_500 });
      await expect(amount).toBeVisible({ timeout: 500 });
      await expect(lockedAmount).toBeVisible({ timeout: 500 });
      mark("locked");
      timing.pageToLockedMs = timing.marks.locked;
      timing.keeperToLockedMs = timing.marks.locked - timing.marks.keeper;
      await expect(stamp).toContainText("LIQBACK TRIGGERED — PAYOUT LOCKED");
      await expect(stamp).toContainText("Simulated trigger");
      await expect(amount).toContainText(`+${heldText} USDC`);
      await expect(lockedAmount).toContainText(`+${heldText} USDC`);
      await expect(page.getByText("LIQBACK TRIGGERED — PAYOUT LOCKED", { exact: true }).last()).toBeVisible();
      await expect(page.getByText("LIQBACK ARMED", { exact: true })).toHaveCount(0);

      // "Claim opens at expiry" is there, in smaller type than the amount.
      const claimLine = amount.getByText(/Claim opens at expiry$/);
      await expect(claimLine).toHaveText("Simulated wick · Claim opens at expiry");
      const size = async (l: Locator) => parseFloat(await l.evaluate((el) => getComputedStyle(el).fontSize));
      expect(await size(claimLine)).toBeLessThan((await size(amount.locator("div").first())) / 2);
      await expect(lockedAmount.getByText(/^Claim opens at expiry · \d+:\d{2}$/)).toBeVisible();

      // The candle on the chart goes up, through the strike.
      const candle = instrument.locator("[data-part='wick-candle'] line");
      await expect(candle).toHaveCount(1);
      const [y1, y2] = await candle.evaluate((el) => [Number(el.getAttribute("y1")), Number(el.getAttribute("y2"))]);
      expect(y2, "the wick is drawn upwards").toBeLessThan(y1);
      const after = await chartGeometry(page);
      expect(y2, "the wick reaches the strike").toBeLessThanOrEqual(after.strikeY! + 0.5);
      await expectNoHorizontalOverflow(page);
      await judgeShot(page, info, "short-locked");

      // The share card says it was a short.
      const card = page.getByRole("region", { name: "Payout share card" });
      await expect(card).toBeVisible({ timeout: 20_000 });
      await expect(card.getByRole("img", { name: /^Liqback payout card: plus \d+\.\d{2} test USDC on a 25x SOL short, devnet$/ })).toBeVisible();
      await expect(card.getByRole("button", { name: "Download PNG" })).toBeEnabled({ timeout: 30_000 });
      await card.scrollIntoViewIfNeeded();
      await judgeShot(page, info, "short-share");

      const pda = ((await page.getByRole("link", { name: /Policy page/ }).getAttribute("href")) ?? "").split("/").pop() as string;
      info.annotations.push({
        type: "cold start",
        description: `page load → PAYOUT LOCKED ${(timing.pageToLockedMs / 1000).toFixed(1)} s (keeper answer → locked ${timing.keeperToLockedMs} ms) · pool ${timing.poolCreated ? "opened for this run" : timing.poolCreated === false ? "joined, already open" : "unknown"} · ${JSON.stringify(timing.marks)}`,
      });
      console.log(`    cold start (${timing.viewport}, short): page load → PAYOUT LOCKED ${(timing.pageToLockedMs / 1000).toFixed(1)} s, pool created: ${timing.poolCreated}`);

      if (variant.claim) {
        // The keeper resolves the pool YES at expiry; the claim is a real transaction.
        const claim = page.locator("section.card").getByRole("button", { name: /^Claim \$[\d,.]+$/ }).first();
        await expect(claim).toBeEnabled({ timeout: 9 * 60_000 });
        const resolution = page.getByRole("link", { name: /^keeper resolution / });
        await expect(resolution).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
        timing.sigs.resolution = (await resolution.getAttribute("href")) as string;
        await claim.click();
        await expect(page.getByText(/claimed to your wallet for a/)).toBeVisible({ timeout: 120_000 });
        // The policy's claim link (the proof strip has a "claim tx" link too, with no signature in its name).
        const claimTx = page.getByRole("link", { name: /^claim tx [1-9A-HJ-NP-Za-km-z]{6}…/ });
        await expect(claimTx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
        timing.sigs.claim = (await claimTx.getAttribute("href")) as string;
        const proof = page.getByRole("link", { name: /^proof receipt / });
        if ((await proof.count()) > 0) timing.sigs.proof = (await proof.getAttribute("href")) as string;
        // What the keeper recorded: an up barrier, touched at or above its strike, resolved YES.
        const pool = (await (await page.request.get(`/api/keeper/market?pda=${pda}`)).json()) as {
          market?: { dir: string; strike: number; touch?: { price: number; simulated?: boolean } | null; resolved?: { side: string; sig: string | null } | null };
        };
        expect(pool.market?.dir).toBe("UP");
        expect(pool.market?.resolved?.side).toBe("yes");
        expect(pool.market?.touch?.price ?? 0).toBeGreaterThanOrEqual(pool.market?.strike ?? Infinity);
        info.annotations.push({ type: "short resolution", description: `pool ${pda} · UP K $${pool.market?.strike} · touched $${pool.market?.touch?.price} · resolved ${pool.market?.resolved?.side}` });
        for (const [k, v] of Object.entries(timing.sigs)) info.annotations.push({ type: `${k} tx`, description: v });
        console.log(`    short resolved YES on an up-wick: ${JSON.stringify(timing.sigs)}`);
        await judgeShot(page, info, "short-claimed");
      }

      fs.mkdirSync(ARTIFACTS, { recursive: true });
      fs.writeFileSync(path.join(ARTIFACTS, `judge-timing-${info.project.name}-short.json`), JSON.stringify({ ...timing, pool: pda, at: new Date().toISOString() }, null, 2));
      expect(errors, "uncaught page errors").toEqual([]);
      await context.close();
    });
  }

  test("Try a real trader: a public Phoenix account read live, or the demo with a calm word", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    const instrument = page.locator("#instrument");
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible({ timeout: 60_000 });
    const source = pills(page, "Position source");
    const answered = page.waitForResponse((r) => r.url().includes("/api/phoenix/real-trader"), { timeout: 90_000 });
    await source.getByRole("button", { name: "Try a real trader" }).click();
    const res = await answered;
    const body = (await res.json()) as { ok: boolean; authority?: string | null; positionId?: string; tier?: number; reason?: string; source?: string };

    if (body.ok && body.authority) {
      // The answer says where its account came from: one of the listed accounts, or, only when none of those
      // holds a position, one of the most recent traders on Phoenix. Either way it is read like a pasted wallet:
      // never a made-up position.
      expect(["list", "recent"]).toContain(body.source);
      if (body.source === "list") expect(REAL_TRADERS).toContain(body.authority);
      else expect(REAL_TRADERS, "an account found among the recent traders is not on the list").not.toContain(body.authority);
      await expect(source.getByRole("button", { name: "Try a real trader" })).toHaveAttribute("aria-pressed", "true");
      const note = instrument.locator("[data-part='real-trader']");
      if (DECLUTTER_N2) {
        // DECLUTTER_SPEC C6, §4.4: one line on the face; which wallet, why it was picked and the read-only promise are one tap away.
        await expect(note.locator("[data-part='real-trader-line']")).toHaveText("A public Phoenix trader, read live from mainnet. Read-only.", { timeout: 60_000 });
        await expect(instrument.locator("[data-part='read-only-note']"), "the field's long note is in the tap for a real trader").toHaveCount(0);
        const tip = infoTip(page, "tip-real-trader");
        await expect(tip.key).toHaveAccessibleName("More about the real trader");
        await expect(tip.panel).toHaveCount(0);
        await tip.key.click();
        await expect(tip.panel.locator("[data-part='info-tip-title']")).toHaveText("Real trader");
        await expect(tip.panel).toContainText(
          "We read a public Phoenix wallet. Read-only: nothing is simulated or touched, and Liqback never asks you to connect the wallet that holds your perp.",
        );
        await expect(tip.panel.locator("[data-part='real-trader-picked']")).toHaveText(
          // The true sentence for that source: an account that was not on the list is never said to be picked from it.
          body.source === "recent"
            ? /^\S+ was among the most recent traders on Phoenix and holds an open perp with a liquidation price right now\.$/
            : /^\S+ was picked from a short list because it holds an open perp with a liquidation price right now\.$/,
        );
        await page.keyboard.press("Escape");
        await expect(tip.panel).toHaveCount(0);
      } else {
        await expect(note).toContainText(/^A public Phoenix trader, \S+, read live from mainnet\./, { timeout: 60_000 });
      }
      await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible({ timeout: 60_000 });
      await expect(instrument.locator("[data-part='simulated-label']")).toHaveCount(0);
      await expect(instrument.getByRole("heading", { level: 2 })).toHaveText(/^((<0\.1|\d+(\.\d)?)x )?(Long|Short) (SOL|BTC|ETH)$/);
      await expect(positionStat(page, "Entry")).toHaveText(await positionPriceText(page));
      await expect(positionStat(page, "Liq price")).toHaveText(await positionPriceText(page));
      const margin = (await instrument.getByText("Margin", { exact: true }).count()) > 0 ? "Margin" : "Position value";
      await expect(positionStat(page, margin)).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
      info.annotations.push({
        type: "real trader",
        description: `${body.authority} · ${body.source} · ${body.positionId} · tier ${body.tier} · ${await instrument.getByRole("heading", { level: 2 }).textContent()} · entry ${await positionStat(page, "Entry").textContent()} · liq ${await positionStat(page, "Liq price").textContent()} · ${margin.toLowerCase()} ${await positionStat(page, margin).textContent()}`,
      });
    } else {
      // Nothing open on the list right now (or Phoenix is not answering): the demo stays, and the card says why.
      await expect(instrument.locator("[data-part='real-trader-note']")).toBeVisible();
      await expect(instrument.locator("[data-part='real-trader-note']").getByRole("button")).toBeVisible();
      await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
      await expect(instrument.locator("[data-part='simulated-label']")).toBeVisible();
      info.annotations.push({ type: "real trader", description: `none picked (${body.reason ?? res.status()}): the demo stayed, with the calm note` });
    }
    await expectNoHorizontalOverflow(page);
    await instrument.scrollIntoViewIfNeeded();
    await judgeShot(page, info, "real-trader");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

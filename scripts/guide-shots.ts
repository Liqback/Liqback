/**
 * Retake the guide screenshots in docs/guide-shots/ (GUIDE_AND_TOUR_SPEC §8): the site's default theme, 1280×800 and 390×844,
 * tour off (`?tour=0`). Reads pages only: it buys, deposits and simulates nothing, and it refuses both faucets, the
 * keeper's gas grant, pool opens and wicks, so no wallet is funded and no keeper SOL is spent.
 *
 *   npx tsx scripts/guide-shots.ts https://airbag-seven.vercel.app   (the deployed site: the live keeper's numbers)
 *   npx tsx scripts/guide-shots.ts [http://localhost:3100]             (a local server; take the e2e lock)
 *
 * The README shows the product, so prefer the deployed site: a local e2e build runs the in-process test keeper,
 * whose pools and risk state are not the live ones. On the deployed site the browser makes a fresh, unfunded
 * wallet (the e2e test wallet's saved state belongs to localhost), so the wallet pill shows no balance.
 *
 * Take them only after SOL, BTC and ETH have been NORMAL for about an hour: the script checks /api/keeper/state and
 * stops if any asset is not NORMAL, so a paused cover card never ends up in the README.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { BURNER_STATE } from "../e2e/paths";

const base = process.argv[2] ?? "http://localhost:3100";
const out = path.resolve(__dirname, "..", "docs", "guide-shots");

const VIEWS = [
  { suffix: "d", width: 1280, height: 800, mobile: false },
  { suffix: "m", width: 390, height: 844, mobile: true },
] as const;

/** Nothing here may fund a wallet or spend keeper SOL: Predict's faucet, the gas grant, Airbag's own faucet, buys, wicks. */
async function block(page: Page) {
  await page.route(/pm-amm-devnet\.vercel\.app\/api\/faucet/, (r) => r.abort());
  await page.route("**/api/cover/gas", (r) => r.abort());
  await page.route("**/api/cover/faucet", (r) => r.abort());
  await page.route("**/api/sim/wick**", (r) => r.abort());
  await page.route("**/api/cover/market", (r) => {
    const req = r.request();
    return req.method() === "POST" && !/"findOnly":true/.test(req.postData() ?? "") ? r.abort() : r.fallback();
  });
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(1500);
}

async function main() {
  const state = (await (await fetch(`${base}/api/keeper/state`)).json()) as { risk?: Record<string, { regime?: string | null }> };
  const notCalm = Object.entries(state.risk ?? {}).filter(([, r]) => r.regime !== "NORMAL");
  if (notCalm.length) {
    console.error(`Not calm: ${notCalm.map(([s, r]) => `${s} ${r.regime}`).join(", ")}. Wait for NORMAL for about an hour.`);
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined) });
  try {
    for (const v of VIEWS) {
      const context = await browser.newContext({
        viewport: { width: v.width, height: v.height },
        deviceScaleFactor: v.mobile ? 2 : 1,
        isMobile: v.mobile,
        hasTouch: v.mobile,
        storageState: fs.existsSync(BURNER_STATE) ? BURNER_STATE : undefined,
      });
      const page = await context.newPage();
      await block(page);
      const save = async (name: string, opts: { full?: boolean; locator?: string } = {}) => {
        const file = path.join(out, `${name}-${v.suffix}.png`);
        if (opts.locator) await page.locator(opts.locator).first().screenshot({ path: file, animations: "disabled" });
        else await page.screenshot({ path: file, fullPage: opts.full ?? false, animations: "disabled" });
        console.log("saved", path.relative(process.cwd(), file));
      };

      await page.goto(`${base}/?tour=0`);
      await settle(page);
      await save("home");
      await save("home-instrument", { locator: "#instrument" });
      await save("home-quote", { locator: "#cover-quote" });

      await page.goto(`${base}/guide?tour=0#judges`);
      await settle(page);
      await save("guide-judges");

      for (const [p, name] of [
        ["/earn", "earn"],
        ["/safety", "safety"],
        ["/replay", "replay"],
        ["/stats", "stats"],
      ] as const) {
        await page.goto(`${base}${p}?tour=0`);
        await settle(page);
        await save(name);
      }

      // The tour's step 4 (the cover card), as a first visitor sees it.
      await page.goto(`${base}/?tour=1`);
      const dlg = page.getByRole("dialog");
      for (let i = 0; i < 3; i++) await dlg.getByRole("button", { name: "Next" }).click();
      // Exact: the tour also says "Step 4 of 7" in a screen-reader line, which a loose match would find too.
      await dlg.getByText("STEP 4 OF 7", { exact: true }).waitFor();
      await page.locator("[data-tour-spotlight]").waitFor();
      // The tour scrolls smoothly to the cover card: shoot once the page has stopped, not a frame of the scroll
      // (a phone shot taken mid-scroll comes out shifted under a blank band).
      for (let i = 0; i < 40; i++) {
        const still = await page.evaluate(
          () =>
            new Promise<boolean>((done) => {
              const y = window.scrollY;
              setTimeout(() => done(window.scrollY === y), 250);
            }),
        );
        if (still) break;
      }
      await page.waitForTimeout(300);
      await save("tour-step4");
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

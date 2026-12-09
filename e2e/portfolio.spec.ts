import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PORTFOLIO_LABEL, POOL_OPEN_NOTE, buildPortfolio, countLine, nudgeDismissKey, nudgeLine, sizeLabel, tooSmallNote } from "../src/lib/portfolio";
import type { KeeperMarket, PerpPosition, PolicyReceipt } from "../src/lib/types";
import { expectNoHorizontalOverflow, openAdjust, pills, shot, trackPageErrors } from "./helpers";

/**
 * The Portfolio panel and its notification card (src/components/PortfolioPanel.tsx), after a wallet is
 * pasted or Solflare is connected. Phoenix and the keeper's pool list are answered from the answers
 * recorded from the live site on 2026-12-08 (extension/fixtures), with the pools moved to the current
 * time, so the rows and the figures are known. The faucet and the keeper's gas are blocked: these tests
 * fund nothing and sign nothing. The Solflare stand-in here can connect but cannot sign.
 */

const FIX = path.join(__dirname, "..", "extension", "fixtures");
const fixture = <T,>(name: string): T => JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8")) as T;
interface PositionsAnswer {
  ok: true;
  authority: string;
  positions: PerpPosition[];
}
const THREE = fixture<PositionsAnswer>("positions-three-longs.json");
const ONE = fixture<PositionsAnswer>("positions-one-sol-long.json");
/**
 * The recorded three longs carry $1.79–$2.57 of margin each, under the $10 cover needs (finding 1): every row
 * is "Too small to cover". ROOMY is the same wallet with $20 more margin a position, for the rows that can be covered.
 */
const ROOMY: PositionsAnswer = { ...THREE, positions: THREE.positions.map((p) => ({ ...p, collateralUsd: p.collateralUsd + 20 })) };
const KEEPER = fixture<{ now: number; markets: KeeperMarket[] }>("keeper-state.json");

/** The recorded pools, moved to now; plus, when asked, an open pool at one position's liquidation line. */
function pools(at: number, lineFor?: PerpPosition): KeeperMarket[] {
  const shift = at - KEEPER.now;
  const moved = KEEPER.markets.map((m) => ({ ...m, endTs: m.endTs + shift, createdAt: m.createdAt + shift }));
  if (!lineFor?.liqPrice) return moved;
  const base = moved.find((m) => !m.demo)!;
  // A long is served by a down pool whose strike is hit first: 1% above its liquidation line (inside the 0.5%–1.5% rule).
  return [...moved, { ...base, pda: "PortfolioE2ePool1111111111111111111111111111", symbol: lineFor.symbol, dir: "DN", strike: lineFor.liqPrice * 1.01, touch: null, resolved: null }];
}

async function serve(page: Page, opts: { answers: PositionsAnswer[]; lineFor?: PerpPosition }) {
  // Nothing in these tests may fund a wallet or ask the keeper for gas.
  await page.route("**/api/cover/gas**", (r) => r.abort());
  await page.route("**/api/cover/faucet**", (r) => r.abort());
  await page.route("**/pm-amm-devnet.vercel.app/api/faucet**", (r) => r.abort());
  await page.route("**/api/phoenix/position?**", (r) => {
    const who = new URL(r.request().url()).searchParams.get("authority");
    const a = opts.answers.find((x) => x.authority === who);
    return r.fulfill({ json: a ?? { ok: true, authority: who, positions: [] } });
  });
  await page.route("**/api/keeper/state**", async (r) => {
    const at = Math.floor(Date.now() / 1000);
    // The rest of the keeper's answer as it is (risk modes, caps); only the pool list is the recorded one.
    const live = await r.fetch().then((res) => res.json() as Promise<Record<string, unknown>>).catch(() => ({ ok: true, configured: true }));
    return r.fulfill({ json: { ...live, ok: true, now: at, markets: pools(at, opts.lineFor) } });
  });
}

const panel = (page: Page) => page.locator("[data-part='portfolio']");
const nudge = (page: Page) => page.locator("[data-part='portfolio-nudge']");

async function paste(page: Page, wallet: string) {
  await page.getByRole("button", { name: "Paste Phoenix wallet" }).click();
  await page.getByRole("textbox", { name: "Phoenix trader wallet address" }).fill(wallet);
  await page.getByRole("button", { name: "Read" }).click();
}

test.describe("Portfolio panel", () => {
  test("a pasted wallet: the line with a live estimate, the list in the extension's words, Cover this", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const sol = ROOMY.positions.find((p) => p.symbol === "SOL")!;
    await serve(page, { answers: [ROOMY], lineFor: sol });
    await page.goto("/");
    await expect(panel(page)).toHaveCount(0); // nothing before a wallet
    await paste(page, ROOMY.authority);

    const at = Math.floor(Date.now() / 1000);
    const want = buildPortfolio({ authority: ROOMY.authority, positions: ROOMY.positions, markets: pools(at, sol), now: at });
    expect(want.uncovered, "two not covered, one with a pool at its line").toBe(2);
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).locator("[data-part='portfolio-count']")).toHaveText(countLine(want));
    await expect(nudge(page)).toContainText(nudgeLine(want)!);
    await expect(nudge(page)).toContainText("(estimate)");
    await expect(panel(page)).toContainText("Public Beta · Devnet · test money");

    await nudge(page).getByRole("button", { name: "See positions" }).click();
    const rows = panel(page).locator("[data-part='portfolio-row']");
    await expect(rows).toHaveCount(3);
    // The list is open: the card keeps its line and its close button, not a second way to open the list.
    await expect(nudge(page).getByRole("button", { name: "See positions" })).toHaveCount(0);
    await expect(nudge(page).getByRole("button", { name: "Close this notice" })).toBeVisible();
    for (const [i, r] of want.rows.entries()) {
      const row = rows.nth(i);
      await expect(row).toHaveAttribute("data-state", r.state);
      await expect(row).toContainText(PORTFOLIO_LABEL[r.state]);
      await expect(row.locator("[data-part='portfolio-size']")).toHaveText(sizeLabel(r.notionalUsd, r.marginShared > 1 ? null : r.collateralUsd));
      // Every chip on one line.
      const chip = row.locator(".badge");
      expect(await chip.evaluate((el) => el.getClientRects().length === 1 && el.getBoundingClientRect().height < 30), `${r.symbol} chip on one line`).toBe(true);
      if (r.state === "pool-open") await expect(row.locator("[data-part='portfolio-note']")).toHaveText(POOL_OPEN_NOTE);
      else await expect(row.locator("[data-part='portfolio-note']")).toHaveCount(0);
      if (r.estimate) await expect(row.locator("[data-part='portfolio-estimate']")).toHaveText(`$${r.estimate.premiumUsdc.toFixed(2)} (estimate) · 1h window · test money`);
      else await expect(row.locator("[data-part='portfolio-estimate']")).toHaveCount(0);
    }
    await expect(rows.filter({ hasText: PORTFOLIO_LABEL["pool-open"] })).toHaveCount(1);
    await expectNoHorizontalOverflow(page);
    await panel(page).scrollIntoViewIfNeeded();
    await shot(page, info, "portfolio-pasted", { viewport: true });

    // Cover this: that position on the card, the 1h window, the quote on screen. Activate is never pressed.
    const pick = want.rows[1];
    await rows.nth(1).getByRole("button", { name: "Cover this" }).click();
    const selected = page.locator("#instrument").getByRole("listitem").filter({ has: page.locator("[aria-pressed='true']") });
    await expect(selected).toContainText(pick.symbol);
    await expect(page.locator("#cover-quote")).toBeInViewport();
    await openAdjust(page);
    await expect(pills(page, "Cover window").getByRole("button", { name: "1h", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the card does not nag: closed for a wallet, it stays closed until a new position is not covered", async ({ page }) => {
    await serve(page, { answers: [ROOMY] });
    await page.goto("/");
    await paste(page, ROOMY.authority);
    await expect(nudge(page)).toBeVisible();
    await nudge(page).getByRole("button", { name: "Close this notice" }).click();
    await expect(nudge(page)).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), nudgeDismissKey(ROOMY.authority))).toBe("3");

    await page.reload();
    await paste(page, ROOMY.authority);
    await expect(panel(page).locator("[data-part='portfolio-count']")).toHaveText("3 open · 3 not covered");
    await expect(nudge(page)).toHaveCount(0);
    // The list is still there to open.
    await panel(page).getByRole("button", { name: "Show positions" }).click();
    await expect(panel(page).locator("[data-part='portfolio-row']")).toHaveCount(3);

    // Closed when two were open: a third is news, and the card comes back.
    await page.evaluate((k) => localStorage.setItem(k, "2"), nudgeDismissKey(ROOMY.authority));
    await page.reload();
    await paste(page, ROOMY.authority);
    await expect(nudge(page)).toBeVisible();
  });

  test("finding 1: positions under the $10 margin say so, with no price and no Cover this", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await serve(page, { answers: [THREE] });
    await page.goto("/");
    await paste(page, THREE.authority);
    const at = Math.floor(Date.now() / 1000);
    const want = buildPortfolio({ authority: THREE.authority, positions: THREE.positions, markets: pools(at), now: at });
    expect(want.tooSmall).toBe(3);
    await expect(panel(page).locator("[data-part='portfolio-count']")).toHaveText("3 open · 0 not covered · 3 too small");
    await expect(nudge(page)).toContainText("3 open positions · all under the $10 margin cover needs.");
    await expect(nudge(page)).not.toContainText(/Cover from|\(estimate\)/);
    await nudge(page).getByRole("button", { name: "See positions" }).click();
    const rows = panel(page).locator("[data-part='portfolio-row']");
    await expect(rows).toHaveCount(3);
    for (const [i, r] of want.rows.entries()) {
      await expect(rows.nth(i)).toHaveAttribute("data-state", "too-small");
      await expect(rows.nth(i)).toContainText(PORTFOLIO_LABEL["too-small"]);
      await expect(rows.nth(i).locator("[data-part='portfolio-note']")).toHaveText(tooSmallNote(r.collateralUsd));
    }
    await expect(panel(page).getByRole("button", { name: "Cover this" })).toHaveCount(0);
    await expect(panel(page).locator("[data-part='portfolio-estimate']")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await panel(page).scrollIntoViewIfNeeded();
    await shot(page, info, "portfolio-too-small", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("connected Solflare: its positions without pasting; Covered from this browser's receipt; zero shows zero", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const p = ONE.positions[0];
    const at = Math.floor(Date.now() / 1000);
    const pool = pools(at).find((m) => !m.demo && !m.touch && !m.resolved && m.endTs > at + 600)!;
    const receipt: PolicyReceipt = {
      id: "portfolio-e2e-receipt",
      market: pool.pda,
      marketId: pool.marketId,
      wallet: ONE.authority,
      symbol: p.symbol,
      side: p.side,
      strike: pool.strike,
      endTs: pool.endTs,
      demo: false,
      positionSource: "phoenix-live",
      positionAuthority: ONE.authority,
      positionId: p.id,
      leverage: p.leverage,
      collateralUsd: 100,
      coverPct: 100,
      yesRaw: 1_000_000,
      premiumRaw: 100_000,
      buySig: "portfolio-e2e",
      createdAt: at - 60,
    };
    await serve(page, { answers: [ONE] });
    await page.addInitScript(
      ({ address, receipts }) => {
        localStorage.setItem("airbag.solflare.last", address);
        localStorage.setItem("airbag.policies.v1", JSON.stringify(receipts));
        const key = { toString: () => address, toBase58: () => address };
        const no = () => Promise.reject({ code: 4001, message: "This stand-in cannot sign." });
        (window as unknown as { solflare: unknown }).solflare = {
          isSolflare: true,
          isConnected: true,
          publicKey: key,
          connect: async () => true,
          disconnect: async () => undefined,
          signTransaction: no,
          signAllTransactions: no,
          on: () => undefined,
          off: () => undefined,
          removeListener: () => undefined,
        };
      },
      { address: ONE.authority, receipts: [receipt] },
    );
    await page.goto("/");
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).locator("[data-part='portfolio-count']")).toHaveText("1 open · 0 not covered");
    await expect(nudge(page)).toHaveCount(0); // nothing to nudge about
    await panel(page).getByRole("button", { name: "Show positions" }).click();
    const row = panel(page).locator("[data-part='portfolio-row']");
    await expect(row).toHaveAttribute("data-state", "covered");
    await expect(row).toContainText(PORTFOLIO_LABEL.covered);
    await expect(row.getByRole("button", { name: "Open policy" })).toBeVisible();
    await expect(row.locator("[data-part='portfolio-estimate']")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await panel(page).scrollIntoViewIfNeeded();
    await shot(page, info, "portfolio-solflare", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

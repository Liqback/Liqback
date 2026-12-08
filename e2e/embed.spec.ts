import { expect, test, type Frame, type Page, type TestInfo } from "@playwright/test";
import { REPLAY_EXAMPLES } from "../src/config/replayExamples";
import { verifyMargin } from "../src/lib/risk/margin";
import type { PerpPosition } from "../src/lib/types";
import { expectNoHorizontalOverflow, shot, trackPageErrors } from "./helpers";
import { PHOENIX_FIXTURE_AUTHORITY } from "./paths";

/**
 * F6 Cover Link + Embed against the live Phoenix API (mainnet, read-only). Nothing is mocked: the
 * one page served by the test itself is the host page, a stand-in for another site that frames the
 * card, at an origin of its own (http://embed-host.test) so the framing is cross-site.
 */

const HOST = "http://embed-host.test/";
// The test page stands in for a public site, and Edge stops a public page from framing localhost (Local
// Network Access) unless the visitor allows it, a permission it refuses to grant this page. Production
// frames a public Liqback from a public site, where that check never applies, so this file's browser runs
// without it.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });
const EMPTY_WALLET = "11111111111111111111111111111111";
const BAD_ADDRESS = "That is not a Solana wallet address. Paste the 32–44 character public key of the Phoenix trader.";
const CANDIDATES = [...REPLAY_EXAMPLES.map((e) => e.wallet), PHOENIX_FIXTURE_AUTHORITY];
/**
 * A refusal as a pattern: its words exactly, each figure in cents as any amount. The page reads the live
 * position again, so its margin may have moved a few cents since the test read it ("$2.07" then "$2.23").
 * Whole-dollar figures, such as the $10 minimum, stay exact.
 */
const withLiveFigures = (s: string) =>
  new RegExp(s.split(/\$\d[\d,]*\.\d\d/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\$\\d[\\d,]*\\.\\d\\d"));

/** The site under test, as the runner resolves relative URLs. */
const siteOrigin = async (page: Page) => new URL((await page.request.get("/embed?wallet=not-a-wallet")).url()).origin;
const stateOf = (html: string) => /data-state="([a-z-]+)"/.exec(html)?.[1] ?? "none";
/** The asset of the position the card describes ("LONG BTC" → BTC); SOL when it names none. */
const symbolOf = (html: string) => /data-part="embed-position"><b>(?:LONG|SHORT) (SOL|BTC|ETH)<\/b>/.exec(html)?.[1] ?? "SOL";

/**
 * The first candidate wallet whose card shows a quote, else the first that answered at all, with the
 * asset of the position it quotes: the framed card asks for that asset, whichever the wallet holds today.
 */
async function cardWallet(page: Page, info: TestInfo): Promise<{ wallet: string; state: string; symbol: string }> {
  let fallback: { wallet: string; state: string; symbol: string } | null = null;
  for (const wallet of CANDIDATES) {
    const res = await page.request.get(`/embed?wallet=${wallet}`);
    const html = await res.text();
    const state = stateOf(html);
    if (state === "quote") return { wallet, state, symbol: symbolOf(html) };
    if (!fallback && !["busy", "unavailable", "rate-limited"].includes(state)) fallback = { wallet, state, symbol: symbolOf(html) };
  }
  const pick = fallback ?? { wallet: CANDIDATES[0], state: "none", symbol: "SOL" };
  info.annotations.push({ type: "embed", description: `no candidate wallet has a coverable position right now; card shows "${pick.state}"` });
  return pick;
}

/** A wallet with an open SOL/BTC/ETH perp right now, and that perp's symbol; null when none has one. */
/**
 * A candidate wallet with an open perp, preferring one Liqback would sell cover for now: P0-3's margin check
 * passes (src/lib/risk/margin.ts, the page's own) and its asset is not in CRISIS. Otherwise the first
 * position found, with the reason the page should give for selling none.
 */
async function walletWithPosition(page: Page): Promise<{ wallet: string; symbol: string; refusal: string | RegExp | null } | null> {
  const state = (await (await page.request.get("/api/keeper/state")).json().catch(() => null)) as { risk?: Record<string, { regime?: string }> } | null;
  const crisis = (sym: string) => state?.risk?.[sym]?.regime === "CRISIS";
  let fallback: { wallet: string; symbol: string; refusal: string | RegExp } | null = null;
  for (const wallet of CANDIDATES) {
    const res = await page.request.get(`/api/phoenix/position?authority=${wallet}`);
    if (!res.ok()) continue;
    const positions = ((await res.json()) as { positions?: PerpPosition[] }).positions ?? [];
    const check = (p: PerpPosition) => verifyMargin({ positions: [p], symbol: p.symbol, side: p.side, payoutUsdc: 1 });
    const coverable = positions.find((p) => check(p).ok && !crisis(p.symbol));
    if (coverable) return { wallet, symbol: coverable.symbol, refusal: null };
    const p = positions.find((x) => x.liqPrice != null) ?? positions[0];
    if (p && !fallback) {
      const c = check(p);
      fallback = { wallet, symbol: p.symbol, refusal: !c.ok ? withLiveFigures(c.error) : new RegExp(`^New ${p.symbol} cover is paused \\(market volatility\\)`) };
    }
  }
  return fallback;
}

async function frameOf(page: Page, selector: string): Promise<Frame> {
  const handle = await page.locator(selector).elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error(`no frame for ${selector}`);
  return frame;
}

test.describe("F6 cover link + embed", () => {
  test("a site frames the card at 360×220: no overflow, no script, no storage, button opens Liqback", async ({ page }, info) => {
    test.setTimeout(150_000);
    const origin = await siteOrigin(page);
    const { wallet, state, symbol } = await cardWallet(page, info);

    // Every Storage call in every frame of this page is recorded (CDP-injected, so the card's CSP does not stop it).
    await page.addInitScript(() => {
      const w = window as unknown as { __storageCalls: string[] };
      w.__storageCalls = [];
      for (const m of ["getItem", "setItem", "removeItem", "key", "clear"] as const) {
        const orig = Storage.prototype[m] as (...a: unknown[]) => unknown;
        Storage.prototype[m] = function (this: Storage, ...a: unknown[]) {
          w.__storageCalls.push(`${m}(${String(a[0] ?? "")})`);
          return orig.apply(this, a);
        } as never;
      }
    });
    const cardRequests: string[] = [];
    page.on("request", (r) => {
      if (r.frame().url().startsWith(`${origin}/embed`)) cardRequests.push(r.url());
    });

    const cards = [
      { id: "card", src: `/embed?wallet=${wallet}&symbol=${symbol}`, label: `card (${state}, ${symbol})` },
      { id: "dark", src: `/embed?wallet=${wallet}&theme=dark`, label: "dark card" },
      { id: "empty", src: `/embed?wallet=${EMPTY_WALLET}&symbol=ETH`, label: "no position" },
      { id: "invalid", src: "/embed?wallet=not-a-wallet", label: "invalid wallet" },
    ];
    const frames = cards
      .map(
        (c) =>
          `<figure><figcaption>${c.label}</figcaption><iframe id="${c.id}" src="${origin}${c.src}" width="360" height="220" style="border:0" title="Liqback cover" onload="this.dataset.loaded='1'"></iframe></figure>`,
      )
      .join("");
    await page.route(HOST, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>A perp front end</title>
<style>body{margin:0;padding:16px;background:#F4F1EA;color:#111111;font:14px/1.4 system-ui,sans-serif}figure{margin:0 0 16px}figcaption{font:12px ui-monospace,monospace;margin-bottom:4px}code{display:block;white-space:pre-wrap;word-break:break-all;font:11px ui-monospace,monospace;margin-bottom:16px}</style></head>
<body><h1 style="font-size:18px;margin:0 0 8px">Somebody else's perp UI</h1><code>&lt;iframe src="${origin}/embed?wallet=…&amp;symbol=SOL" width="360" height="220" style="border:0"&gt;&lt;/iframe&gt;</code>${frames}</body></html>`,
      }),
    );
    await page.goto(HOST);
    for (const c of cards) await expect(page.locator(`#${c.id}`)).toHaveAttribute("data-loaded", "1", { timeout: 60_000 });

    for (const c of cards) {
      const f = await frameOf(page, `#${c.id}`);
      await f.evaluate(() => document.fonts.ready);
      const m = await f.evaluate(() => {
        const card = document.querySelector("main") as HTMLElement;
        const r = card.getBoundingClientRect();
        return {
          doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
          card: [card.scrollWidth, card.clientWidth, card.scrollHeight, card.clientHeight],
          box: [Math.round(r.right), Math.round(r.bottom)],
          scripts: document.scripts.length,
          storage: (window as unknown as { __storageCalls?: string[] }).__storageCalls ?? null,
          fonts: [...document.fonts].filter((x) => x.status === "loaded").map((x) => x.family),
          state: card.dataset.state,
        };
      });
      expect(m.doc[0], `${c.label}: width`).toBeLessThanOrEqual(360);
      expect(m.doc[1], `${c.label}: height`).toBeLessThanOrEqual(220);
      expect(m.box[0], `${c.label}: card right edge`).toBeLessThanOrEqual(360);
      expect(m.box[1], `${c.label}: card bottom edge`).toBeLessThanOrEqual(220);
      expect(m.card[0], `${c.label}: nothing clipped sideways`).toBeLessThanOrEqual(m.card[1] + 1);
      expect(m.card[2], `${c.label}: nothing clipped below`).toBeLessThanOrEqual(m.card[3] + 1);
      expect(m.scripts, `${c.label}: scripts`).toBe(0);
      expect(m.storage, `${c.label}: storage calls`).toEqual([]);
      expect(m.fonts.length, `${c.label}: brand fonts`).toBeGreaterThanOrEqual(2);
      if (c.id === "empty") expect(m.state).toBe("no-position");
      if (c.id === "invalid") expect(m.state).toBe("invalid");
    }
    // The card loads itself and its fonts, nothing else: no app bundle, no RPC, no wallet.
    expect(cardRequests.length).toBeGreaterThan(0);
    for (const u of cardRequests) expect(u, "a request made by the card").toMatch(new RegExp(`^${origin}/embed(\\?|/fonts/[a-z-]+\\.woff2$)`));

    const card = await frameOf(page, "#card");
    const cta = card.locator("[data-part='embed-cta']");
    await expect(cta).toHaveAttribute("target", "_blank");
    await expect(cta).toHaveAttribute("rel", "noopener");
    if (state === "quote") {
      await expect(card.locator("[data-part='embed-quote']")).toHaveText(/^Cover this for \$\d[\d,]*\.\d\d → pays up to \$\d[\d,]*\.\d\d \(1h window\)$/);
      await expect(card.getByText("estimate; final quote on Liqback", { exact: false })).toBeVisible();
      await expect(cta).toHaveText(/Get cover on Liqback/);
      await expect(cta).toHaveAttribute("href", `/?wallet=${wallet}&symbol=${symbol}&autostart=1`);
    }
    await shot(page, info, "embed-host");

    // The button opens Liqback in a new tab, with no way back into the host page.
    const [popup] = await Promise.all([page.waitForEvent("popup"), cta.click()]);
    await popup.waitForLoadState("domcontentloaded");
    expect(popup.url().startsWith(`${origin}/?wallet=${wallet}`) || popup.url() === `${origin}/`).toBe(true);
    expect(await popup.evaluate(() => window.opener)).toBeNull();
    await popup.close();
  });

  test("only /embed may be framed: the app and the embed docs refuse", async ({ page }) => {
    const origin = await siteOrigin(page);
    const embed = await page.request.get("/embed?wallet=not-a-wallet");
    expect(embed.headers()["content-security-policy"]).toMatch(/(^|;\s*)frame-ancestors \* chrome-extension:(;|$)/);
    expect(embed.headers()["content-security-policy"]).toContain("script-src 'none'");
    expect(embed.headers()["x-frame-options"]).toBeUndefined();
    for (const p of ["/", "/embed/docs", "/replay"]) {
      const res = await page.request.get(p);
      expect(res.headers()["x-frame-options"], p).toBe("DENY");
      expect(res.headers()["content-security-policy"], p).toBe("frame-ancestors 'none'");
    }

    await page.route(HOST, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!DOCTYPE html><html><body><iframe id="home" src="${origin}/" width="600" height="400" onload="this.dataset.loaded='1'"></iframe><iframe id="docs" src="${origin}/embed/docs" width="600" height="400" onload="this.dataset.loaded='1'"></iframe></body></html>`,
      }),
    );
    await page.goto(HOST);
    for (const id of ["home", "docs"]) {
      await expect(page.locator(`#${id}`)).toHaveAttribute("data-loaded", "1", { timeout: 60_000 });
      const f = await frameOf(page, `#${id}`);
      // A refused frame is the browser's error page: no app, no heading of ours.
      const ours = await f.evaluate(() => Boolean(document.querySelector("[data-part='top-bar'], #instrument, h1#embed-title"))).catch(() => false);
      expect(ours, `${id} must not render inside another site`).toBe(false);
    }
  });

  test("cover link: a cold load reads the wallet, shows the quote and focuses Activate, buying nothing", async ({ page }, info) => {
    test.setTimeout(180_000);
    const errors = trackPageErrors(page);
    const target = await walletWithPosition(page);
    const wallet = target?.wallet ?? REPLAY_EXAMPLES[0].wallet;
    const symbol = target?.symbol ?? "SOL";
    if (!target) info.annotations.push({ type: "cover link", description: "no candidate wallet has an open perp right now: checked the calm empty state" });

    const answered = page.waitForResponse((r) => r.url().includes(`/api/phoenix/position?authority=${wallet}`) && r.status() === 200, { timeout: 60_000 });
    await page.goto(`/?wallet=${wallet}&symbol=${symbol}&autostart=1`);
    await answered;

    await expect(page.getByRole("button", { name: "Paste Phoenix wallet" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("textbox", { name: "Phoenix trader wallet address" })).toHaveValue(wallet);
    const instrument = page.locator("#instrument");
    if (target) {
      await expect(instrument.getByRole("heading", { level: 2 })).toContainText(symbol, { timeout: 30_000 });
      const key = page.locator("#activate-key");
      if (target.refusal == null) {
        // Focus waits for the quote and the funded test wallet, as a visitor's tab would.
        await expect(key).toBeFocused({ timeout: 120_000 });
        await expect(key).toBeInViewport();
        await expect(key).toHaveText(/Activate Liqback/);
      } else {
        // No candidate position Liqback would cover right now: the card says why, and Activate stays off.
        info.annotations.push({ type: "cover link", description: `no coverable candidate position: checked the refusal for ${symbol}` });
        await expect(page.locator("#cover-quote [aria-live='polite']").first()).toContainText(target.refusal, { timeout: 60_000 });
        await expect(key).toBeDisabled();
      }
      await expect(page.getByText(/LIQBACK ARMED/)).toHaveCount(0);
    } else {
      await expect(instrument.getByText(/^No open SOL, BTC or ETH perps on /)).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "cover-link", { viewport: true });
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("cover link with a malformed wallet: the paste flow refuses it and nothing is read", async ({ page }) => {
    const lookups: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/phoenix/position")) lookups.push(r.url());
    });
    await page.goto("/?wallet=not-a-wallet&symbol=SOL&autostart=1");
    await expect(page.getByText(BAD_ADDRESS)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("textbox", { name: "Phoenix trader wallet address" })).toHaveValue("not-a-wallet");
    await expect(page.locator("#instrument")).toBeInViewport();
    expect(lookups, "a malformed address must never reach the server").toEqual([]);
  });

  test("/embed/docs: the one-URL pitch, both snippets filled in, the card at its real size", async ({ page }, info) => {
    const origin = await siteOrigin(page);
    const errors = trackPageErrors(page);
    const wallet = REPLAY_EXAMPLES[0].wallet;
    await page.goto(`/embed/docs?wallet=${wallet}&symbol=SOL`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Liqback as a URL");
    await expect(page.locator("[data-part='embed-pitch']")).toHaveText("Add Liqback cover to any perp UI with one URL.");
    await expect(page.locator("[data-part='snippet-iframe']")).toContainText(`<iframe src="${origin}/embed?wallet=${wallet}&symbol=SOL"`);
    await expect(page.locator("[data-part='snippet-iframe']")).toContainText('width="360" height="220"');
    await expect(page.locator("[data-part='snippet-link']")).toContainText(`${origin}/?wallet=${wallet}&symbol=SOL&autostart=1`);
    await expect(page.locator("[data-part='snippet-link']")).toContainText('target="_blank" rel="noopener"');
    const preview = page.locator("[data-part='embed-preview']");
    await expect(preview).toBeVisible();
    const box = await preview.boundingBox();
    expect(box && [Math.round(box.width), Math.round(box.height)]).toEqual([360, 220]);
    const card = await frameOf(page, "[data-part='embed-preview']");
    await expect(card.locator("[data-part='embed-card']")).toBeVisible({ timeout: 60_000 });
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "embed-docs");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});

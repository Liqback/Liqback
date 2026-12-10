import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DECLUTTER_N2, DECLUTTER_V2 } from "../src/lib/config";
import { fmtPrice } from "../src/lib/format";
import type { KeeperMarket, Sym } from "../src/lib/types";
import { SCREENSHOT_DIR } from "./paths";

export const HEADLINE = "One tap and your liquidation pays you.";
export const CTA = "Try it now — no wallet needed";
/** The one sentence by the key that buys cover (DECLUTTER_SPEC R9: under it; before, the settlement line over it). */
export const HONEST_LINE = DECLUTTER_V2 ? "Test money. You claim your payout when the window ends." : "Payout locks in on touch, claimable at settlement.";
/** The settlement line: since DECLUTTER_SPEC R9, one tap from the trigger sentence (its info tap). */
export const SETTLEMENT_LINE = "Payout locks in on touch, claimable at settlement.";
/** The payout row's name (DECLUTTER_SPEC R6). */
/** The payout row's words (finding 15: "You get if SOL hits $58.24", or "You get if touched" before a strike is known). */
export const YOU_GET = DECLUTTER_V2 ? /^You get if (touched|[A-Z]+ hits \$[\d,]+\.\d+)$/ : "You receive if touched";
export const CLUSTER_LABEL = "Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)";
export const FOOTER = "LIQBACK PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT";
export const RELEASE_LABEL = "Public Beta · Devnet";
export const RELEASE_NOTE = "Mainnet coming soon";
export const FUNDS_DISCLOSURE = "Devnet test funds only — no real money.";

/** Option D. Anything on this list is a dark-theme remnant or an off-palette accent. */
const FORBIDDEN_HEX = ["#0B0E14", "#131823", "#222B3B", "#FF7A00", "#10B981", "#EF4444"];
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};
const FORBIDDEN_RGB = FORBIDDEN_HEX.map(rgb);

export const BONE = "rgb(244, 241, 234)";
export const ORANGE = "rgb(255, 77, 0)";
export const GREEN = "rgb(5, 150, 105)";
/** `--green` in the dark theme, which is the default. */
export const DARK_GREEN = "rgb(52, 211, 153)";
/** The green of the theme the page is in: money coming to you is drawn in it. */
export const themeGreen = async (page: Page) => ((await page.locator("html").getAttribute("data-theme")) === "dark" ? DARK_GREEN : GREEN);

/** Full-page screenshot into artifacts/screenshots/{project}-{name}.png. */
export async function shot(page: Page, info: TestInfo, name: string, opts: { viewport?: boolean } = {}): Promise<string> {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = path.join(SCREENSHOT_DIR, `${info.project.name}-${name}.png`);
  if (opts.viewport) {
    // What is on screen right now, where the page is scrolled (fixed bars included).
    await page.screenshot({ path: file, animations: "disabled" });
    return file;
  }
  // The header is sticky: capture from the top so it is drawn once, where it belongs,
  // then put the page back where the test left it.
  const y = await page.evaluate(() => {
    const at = window.scrollY;
    window.scrollTo({ top: 0, behavior: "instant" });
    return at;
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
  return file;
}

/** Collect uncaught page errors for the whole test; assert with `expect(errors).toEqual([])`. */
export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const o = await page.evaluate(() => {
    const doc = document.documentElement;
    const vw = doc.clientWidth;
    const wide: string[] = [];
    if (doc.scrollWidth > vw + 1) {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 1 && wide.length < 6) {
          wide.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} → right ${Math.round(r.right)}`);
        }
      }
    }
    return { scrollWidth: doc.scrollWidth, vw, wide };
  });
  expect(o.scrollWidth, `page is wider than the viewport: ${o.wide.join(" | ")}`).toBeLessThanOrEqual(o.vw + 1);
}

/** The dark theme, the one a first visit gets: dark-gray paper (#1C1B19) with bone ink. */
export const DARK_PAPER = "rgb(28, 27, 25)";
export const INK = "rgb(17, 17, 17)";

/** The header's theme switch: pressed while the page is dark (the default), released on paper. */
export const themeToggle = (page: Page): Locator => page.locator("header").getByRole("button", { name: "Dark theme" });

/** What a visitor who has picked nothing sees: the dark theme, marked on <html>, the switch pressed. */
export async function expectDefaultTheme(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expectDarkTheme(page);
}

/** Dark theme: no forbidden colour, dark-gray paper, bone ink, dark form controls. */
export async function expectDarkTheme(page: Page): Promise<void> {
  const r = await paintedColours(page);
  expect(r.hits, "forbidden colours in computed styles").toEqual([]);
  expect(r.bg).toBe(DARK_PAPER);
  expect(r.ink).toBe(BONE);
  expect(r.scheme).toContain("dark");
}

/** The light theme (Option D), picked with the header switch: no forbidden colour, and the page itself is bone paper. */
export async function expectOptionD(page: Page): Promise<void> {
  const r = await paintedColours(page);
  expect(r.hits, "forbidden colours in computed styles").toEqual([]);
  expect(r.bg).toBe(BONE);
  expect(r.ink).toBe(INK);
  expect(r.scheme).not.toContain("dark");
}

async function paintedColours(page: Page): Promise<{ hits: string[]; bg: string; ink: string; scheme: string }> {
  return page.evaluate((forbidden) => {
    const hits: string[] = [];
    const props = ["color", "backgroundColor", "borderTopColor", "outlineColor", "fill", "stroke"] as const;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("*"))) {
      const cs = getComputedStyle(el);
      for (const p of props) {
        const v = cs[p];
        if (v && forbidden.some((f) => v.replace(/\s+/g, " ").includes(f)) && hits.length < 8) {
          hits.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${p}=${v}`);
        }
      }
    }
    const body = getComputedStyle(document.body);
    return { hits, bg: body.backgroundColor, ink: body.color, scheme: getComputedStyle(document.documentElement).colorScheme };
  }, FORBIDDEN_RGB);
}

export interface ContrastReport {
  checked: number;
  worst: { text: string; ratio: number; fg: string; bg: string; px: number }[];
}

/**
 * WCAG contrast of every visible text run against the nearest painted background.
 * Returns the offenders below `min` (large or bold text is held to 3:1).
 * Text in the three spec-locked accents (orange, green, red) and disabled
 * controls are reported separately: the palette is locked by the design spec.
 */
export async function contrastReport(page: Page, min = 4.5): Promise<{ body: ContrastReport; accent: ContrastReport }> {
  return page.evaluate((minRatio) => {
    const parse = (c: string): [number, number, number, number] | null => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(/[,/ ]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const over = (top: number[], a: number, under: number[]) => top.map((v, i) => v * a + under[i] * (1 - a));
    const bgOf = (el: Element): number[] => {
      const stack: [number[], number][] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c[3] > 0) {
          stack.push([[c[0], c[1], c[2]], c[3]]);
          if (c[3] >= 1) break;
        }
      }
      let base = [244, 241, 234];
      for (const [c, a] of stack.reverse()) base = over(c, a, base);
      return base;
    };
    const accents = ["255, 77, 0", "5, 150, 105", "220, 38, 38"];
    const body: ContrastReport = { checked: 0, worst: [] };
    const accent: ContrastReport = { checked: 0, worst: [] };
    const seen = new Set<Element>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const text = (t.textContent ?? "").trim();
      const el = t.parentElement;
      if (!text || !el || seen.has(el)) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (cs.visibility === "hidden" || cs.display === "none" || rect.width === 0 || rect.height === 0) continue;
      // Disabled or faded ancestors are exempt (WCAG 1.4.3: inactive components).
      let faded = false;
      for (let n: Element | null = el; n; n = n.parentElement) {
        if (Number(getComputedStyle(n).opacity) < 1 || (n as HTMLButtonElement).disabled) faded = true;
      }
      if (faded) continue;
      const fgc = parse(cs.color);
      if (!fgc) continue;
      const bg = bgOf(el);
      const fg = over([fgc[0], fgc[1], fgc[2]], fgc[3], bg);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const px = parseFloat(cs.fontSize);
      const bold = Number(cs.fontWeight) >= 700;
      const large = px >= 24 || (bold && px >= 18.66);
      const isAccent = accents.some((a) => cs.color.includes(a));
      const bucket = isAccent ? accent : body;
      bucket.checked++;
      if (ratio < (large ? 3 : minRatio)) {
        bucket.worst.push({
          text: text.slice(0, 40),
          ratio: Math.round(ratio * 100) / 100,
          fg: cs.color,
          bg: `rgb(${bg.map(Math.round).join(", ")})`,
          px,
        });
      }
    }
    body.worst.sort((a, b) => a.ratio - b.ratio);
    accent.worst.sort((a, b) => a.ratio - b.ratio);
    body.worst = body.worst.slice(0, 12);
    accent.worst = accent.worst.slice(0, 12);
    return { body, accent };
  }, min);
}

/** Numbers set in the mono face line up: tabular figures on every `.mono` element. */
export async function expectMonoNumerals(page: Page): Promise<void> {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(".mono"))) {
      const cs = getComputedStyle(el);
      if (!/JetBrains|monospace/i.test(cs.fontFamily) || !cs.fontVariantNumeric.includes("tabular-nums")) {
        if (out.length < 5) out.push(`${el.textContent?.slice(0, 30)} → ${cs.fontFamily.slice(0, 40)} / ${cs.fontVariantNumeric}`);
      }
    }
    return out;
  });
  expect(bad, "mono numerals must use tabular figures").toEqual([]);
}

/** The traction counts (R-TRACT-1): with the devnet proof on Get Covered, since DECLUTTER_SPEC H8 took them out of the header. */
export const tractionBar = (page: Page): Locator => page.locator("[data-part='proof-strip']").getByLabel("On-chain traction");

/** The frame every page keeps: logo, release label, cluster honesty (in the footer), footer and its money disclosure. */
export async function expectChrome(page: Page): Promise<void> {
  await expect(page.getByRole("img", { name: "Liqback" }).first()).toBeVisible();
  // One release label shows: beside the logo from lg up, in the status strip below that.
  const release = page.locator("[data-part='release']:visible");
  await expect(release).toHaveCount(1);
  await expect(release.getByText(RELEASE_LABEL, { exact: true })).toBeVisible();
  // The note beside it is drawn from `sm` up. On a phone the strip's first screen is the label and the keeper's
  // state (with the note between them the keeper's word was cut by the edge), so there it is in the markup, not drawn.
  const note = release.getByText(RELEASE_NOTE, { exact: true });
  await expect(note).toHaveCount(1);
  if ((page.viewportSize()?.width ?? 1280) < 640) await expect(note).toBeHidden();
  else await expect(note).toBeVisible();
  // Where the position is read and where the cover lives: once, in the footer (DECLUTTER_SPEC H7), not in the header.
  await expect(page.locator("footer [data-part='cluster-line']")).toHaveText(CLUSTER_LABEL);
  await expect(page.getByText(CLUSTER_LABEL)).toHaveCount(1);
  await expect(page.getByText(FOOTER)).toBeVisible();
  await expect(page.locator("[data-part='funds-disclosure']")).toHaveText(FUNDS_DISCLOSURE);
}

/** One of the four figures on the position card (Mark, Entry, Liq price, Margin): the value under its label. */
export const positionStat = (page: Page, label: "Mark" | "Entry" | "Liq price" | "Margin" | "Position value"): Locator =>
  page.locator("#instrument").getByText(label, { exact: true }).locator("xpath=following-sibling::div[1]");

/**
 * A price exactly as the page writes it for that asset: `fmtPrice`'s own decimals (two for SOL, none for
 * BTC, one for ETH), no more and no fewer. Read from `fmtPrice` itself, so a change to the page's rule
 * changes this with it. Margin and other dollar amounts are not prices: they are `fmtUsd`, two decimals.
 */
export function priceText(symbol: Sym): RegExp {
  const decimals = (fmtPrice(symbol, 1).split(".")[1] ?? "").length;
  return new RegExp(`^\\$\\d[\\d,]*${decimals > 0 ? `\\.\\d{${decimals}}` : ""}$`);
}

/**
 * `priceText` for the position on the card right now. The asset is read from the card's own heading
 * ("12.5x Short BTC", "Long ETH"), so a live position of any of the three is held to its own decimals.
 */
export async function positionPriceText(page: Page): Promise<RegExp> {
  const heading = page.locator("#instrument").getByRole("heading", { level: 2 });
  await expect(heading).toHaveText(/(Long|Short) (SOL|BTC|ETH)$/);
  const asset = /(SOL|BTC|ETH)$/.exec(((await heading.textContent()) ?? "").trim());
  if (!asset) throw new Error("the position card's heading names no asset");
  return priceText(asset[1] as Sym);
}

/** mUSDC balance shown on the wallet pill, or null while the wallet is still being funded. */
export async function walletBalance(page: Page): Promise<number | null> {
  const pill = page.locator("header button[aria-haspopup='dialog'][data-tour='wallet']");
  // Span by span: the address and the balance are adjacent spans, and an address ending in a digit
  // would run into the balance ("…agW1" + "991.13" read as 1991.13).
  const text = (await pill.locator("span").allTextContents()).join(" ");
  const m = text.match(/([\d,]+(?:\.\d+)?)\s*mUSDC/);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

export async function waitForFundedWallet(page: Page, minUsdc = 60, timeout = 150_000): Promise<number> {
  let last: number | null = null;
  await expect
    .poll(async () => (last = await walletBalance(page)) ?? 0, {
      timeout,
      message: "the devnet burner never showed a usable mUSDC balance (Predict faucet rate limit?)",
    })
    .toBeGreaterThanOrEqual(minUsdc);
  return last ?? 0;
}

export const pills = (page: Page, group: string): Locator => page.getByRole("group", { name: group });

/**
 * Opens the row that folds a section (DECLUTTER_SPEC rank 7: Guardian, the safety rules, what is real here),
 * if it is closed. `section` is the element that holds the one row. Call it before a test reads or presses
 * what is inside: in a closed row that is in the page but not on screen. With DECLUTTER_N2 off there is no
 * row (the section is an open block) and this does nothing.
 */
/** Earn Yield with the live activity feed on screen: the feed sits in the closed "Advanced" section there
 *  (HOME_SIMPLE took it off Get Covered), so this opens that section. */
export async function openEarnFeed(page: Page): Promise<Locator> {
  await page.goto("/earn");
  const advanced = directPools(page);
  await expect(advanced).toHaveCount(1, { timeout: 30_000 });
  await advanced.evaluate((el) => {
    if (!(el as HTMLDetailsElement).open) el.querySelector<HTMLElement>(":scope > summary")?.click();
  });
  await expect(advanced).toHaveJSProperty("open", true);
  const feed = page.locator("[data-part='policy-feed']");
  await feed.scrollIntoViewIfNeeded();
  return feed;
}

export async function openFold(section: Locator): Promise<void> {
  if (!DECLUTTER_N2) return;
  const fold = section.locator("details[data-fold]");
  await expect(fold).toHaveCount(1, { timeout: 30_000 });
  const summary = fold.locator(":scope > summary");
  await expect(summary).toBeVisible();
  await summary.scrollIntoViewIfNeeded();
  // The look and the tap are one step in the page. A row can open on its own (the safety rules open when the
  // keeper reports a pause), and a tap sent after a separate look would close the row the page had just opened.
  await fold.evaluate((el) => {
    if (!(el as HTMLDetailsElement).open) el.querySelector<HTMLElement>(":scope > summary")?.click();
  });
  await expect(fold).toHaveJSProperty("open", true);
}

/** The header nav: two links (Get Covered = "/", Earn Yield = "/earn"), not tabs. */
export const mainNav = (page: Page): Locator => page.getByRole("navigation", { name: "Main" });

export async function goToEarnYield(page: Page): Promise<void> {
  await mainNav(page).getByRole("link", { name: "Earn Yield" }).click();
  await expect(page).toHaveURL(/\/earn$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn estimated yield covering degens.");
}

/** The section on Earn Yield that holds the direct per-pool deposit (YIELD_SPEC §2.6), collapsed by default. */
export const directPools = (page: Page): Locator => page.locator("details[data-part='direct-pools']");

/** Open "Advanced: back one pool directly" on Earn Yield, where the pool cards and their deposit keys live. */
export async function openDirectPools(page: Page): Promise<void> {
  const section = directPools(page);
  if (!(await section.evaluate((d) => (d as HTMLDetailsElement).open))) {
    await section.locator("summary").click();
  }
  await expect(section).toHaveAttribute("open", "");
  await expect(pills(page, "Deposit size")).toBeVisible();
}

export async function goToGetCovered(page: Page): Promise<void> {
  await mainNav(page).getByRole("link", { name: "Get Covered" }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("One tap and your liquidation pays you.");
}

/** Width and height from a PNG's IHDR chunk. Throws if the bytes are not a PNG. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !sig.every((b, i) => bytes[i] === b)) throw new Error("not a PNG file");
  if (bytes.toString("ascii", 12, 16) !== "IHDR") throw new Error("PNG has no IHDR chunk");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Decode a PNG in the page and sample it: corner colour, mean brightness, share of orange and green pixels. */
export async function pngPixels(page: Page, bytes: Buffer) {
  return page.evaluate(async (b64) => {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([u8], { type: "image/png" }));
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    let orange = 0;
    let green = 0;
    let dark = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      sum += l;
      if (l < 0.2) dark++;
      if (r > 235 && g > 55 && g < 100 && b < 30) orange++;
      if (r < 30 && g > 130 && g < 170 && b > 85 && b < 125) green++;
    }
    const px = (x: number, y: number) => {
      const i = (y * c.width + x) * 4;
      return [d[i], d[i + 1], d[i + 2]];
    };
    return {
      width: c.width,
      height: c.height,
      corner: px(6, 6),
      brightness: sum / n,
      darkShare: dark / n,
      orangeShare: orange / n,
      greenShare: green / n,
    };
  }, bytes.toString("base64"));
}

// ---- the judge path's shared steps (also used by the Solflare suite) ----

export const SOLSCAN_DEVNET_TX = /^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{60,90}\?cluster=devnet$/;

/** Hero → demo CTA → the pre-loaded 25x Long SOL instrument with a live pm-AMM quote. */
export async function openDemoInstrument(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
  await expect(page.getByRole("img", { name: "Liqback" }).first()).toBeVisible();
  const instrument = await ctaToInstrument(page);
  await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
  // The card's one label (DECLUTTER_SPEC §5.3): "Simulated", only while the demo position is on it.
  await expect(instrument.locator("[data-part='simulated-label']")).toHaveText("Simulated");
  await expect(page.getByText(HONEST_LINE)).toBeVisible();
  await waitForFundedWallet(page);
}

/** From this width the cover card sits beside the hero (Tailwind's `lg`). */
export const BESIDE_PX = 1024;
export const coverBesideHero = (page: Page): boolean => (page.viewportSize()?.width ?? 0) >= BESIDE_PX;

/**
 * The hero's call to action, and where it leads. Where the cover card is beside the hero it is already on
 * screen: focus lands in the card and the page does not leave it. On a one-column page the page scrolls to
 * the position card. Either way the position card is brought on screen for what follows, and returned.
 */
export async function ctaToInstrument(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: CTA }).click();
  const instrument = page.locator("#instrument");
  if (coverBesideHero(page)) {
    const card = page.locator("#cover-quote");
    await expect(card).toBeInViewport();
    await expect(card.locator(":focus"), "keyboard focus moved into the cover card").toHaveCount(1);
    await expect(card.locator(":focus"), "what took the focus is on screen").toBeInViewport({ ratio: 1 });
    await instrument.scrollIntoViewIfNeeded();
  }
  await expect(instrument).toBeInViewport();
  return instrument;
}

/** The cover card's Adjust (DECLUTTER_SPEC §1.1): window, trigger, cover size and auto-renew sit inside it. */
export const adjust = (page: Page): Locator => page.locator("#cover-quote details[data-part='adjust']");

/**
 * Opens Adjust, if it is closed. Call it before a test touches or reads the Cover window, Cover trigger,
 * Cover size or Auto-renew pills: inside a closed Adjust they are in the page but not on screen. With the
 * DECLUTTER_V2 flag off there is no Adjust (the pills are on the card's face) and this does nothing.
 */
export async function openAdjust(page: Page): Promise<void> {
  if (!DECLUTTER_V2) return;
  const details = adjust(page);
  await expect(details).toHaveCount(1, { timeout: 30_000 });
  if (!(await details.evaluate((el) => (el as HTMLDetailsElement).open))) await details.locator("summary").click();
  await expect(details).toHaveJSProperty("open", true);
  await expect(pills(page, "Cover window")).toBeVisible();
}

/** One of the card's info taps, by its `data-part` ("tip-trigger", "tip-price", "tip-math", "tip-stop-loss", "tip-simulated"). */
export const infoTip = (page: Page, part: string) => {
  const wrap = page.locator(`[data-part='${part}']`);
  return { key: wrap.locator("[data-part='info-tip-key']"), panel: wrap.locator("[data-part='info-tip-panel']") };
};

/**
 * What an armed policy pays. DECLUTTER_SPEC §3.3 (DECLUTTER_N2): in the card's one sentence, "Pays $500.00 if
 * SOL touches $59.78"; before, the "Payout if touched" tile. In the cover card: the home page's story panel
 * shows a ticket of its own.
 */
export const policyPayout = (page: Page): Locator =>
  DECLUTTER_N2
    ? page.locator("#cover-quote [data-part='policy-payout']")
    : page.locator("#cover-quote").getByText("Payout if touched").locator("xpath=following-sibling::dd[1]");

/** The policy's strike: in that sentence while armed and a "Strike" fact after; before, the "Strike" tile. */
export const policyStrike = (page: Page): Locator =>
  DECLUTTER_N2
    ? page.locator("#cover-quote [data-part='policy-strike']")
    : page.getByText("Strike", { exact: true }).first().locator("xpath=following-sibling::dd[1]");

/** The armed policy's status line (§3.3: the status badge says "armed" and the sentence above says what it pays). */
export const ARMED_LINE = DECLUTTER_N2
  ? /^The keeper is watching Phoenix mark and oracle( and Pyth)?\. Nothing to do for now\.$/
  : /^Armed\. The keeper is watching Phoenix mark and oracle/;

/** The filled keys among a policy's actions (§3.3: at most one per moment; an outline key is a second choice). */
export const filledKeys = (page: Page): Locator => page.locator("#policy-actions").locator("button.key-primary, button.key-ink");

/** Where the policy stands on Arm → Wick → Claim: one state per step, in order (§3.3). No-op with DECLUTTER_N2 off. */
export async function expectPolicySteps(page: Page, states: ["done" | "now" | "next", "done" | "now" | "next", "done" | "now" | "next"]): Promise<void> {
  if (!DECLUTTER_N2) return;
  const steps = page.locator("#cover-quote [data-part='policy-steps'] li");
  await expect(steps).toHaveCount(3);
  const names = ["Arm", "Wick", "Claim"];
  for (let i = 0; i < 3; i++) {
    await expect(steps.nth(i)).toContainText(names[i]);
    await expect(steps.nth(i)).toHaveAttribute("data-step", states[i]);
  }
  await expect(page.locator("#cover-quote [data-part='policy-steps'] li[aria-current='step']")).toHaveCount(states.includes("now") ? 1 : 0);
}

/**
 * The armed policy card (DECLUTTER_SPEC §3.3, rank 8): the cover in one sentence, the step it waits on, and
 * one filled key, the wick, beside the status under one "Demo tool" label whose info tap holds the limits.
 * No-op with DECLUTTER_N2 off.
 */
export async function expectArmedCard(page: Page): Promise<void> {
  if (!DECLUTTER_N2) return;
  const card = page.locator("#cover-quote");
  await expect(card.locator("[data-part='policy-line']")).toHaveText(/^Pays \$\d[\d,]*\.\d{2} if [A-Z]+ touches \$[\d,]+\.\d+$/);
  await expectPolicySteps(page, ["done", "now", "next"]);
  // The four tiles are two facts: the sentence carries the payout and the strike.
  await expect(card.locator("[data-part='policy-facts'] dt")).toHaveText(["Window closes in", "Premium paid"]);
  await expect(card.getByText("Payout if touched")).toHaveCount(0);
  const tool = card.locator("#policy-actions [data-part='wick-tool']");
  await expect(tool.getByRole("button", { name: /^Simulate [+-]\d+% Scam Wick$/ })).toBeVisible();
  await expect(card.getByText("Demo tool", { exact: true })).toHaveCount(1);
  await expect(filledKeys(page)).toHaveCount(1);
  const tip = infoTip(page, "tip-wick");
  await expect(tip.key).toHaveAccessibleName("More about the simulated wick");
  await tip.key.click();
  await expect(tip.panel.locator("[data-part='info-tip-title']")).toHaveText("Simulated wick");
  await expect(tip.panel).toContainText("Records a simulated touch on this sandbox pool. Real pools resolve from recorded Phoenix prices only.");
  await expect(tip.panel.locator("[data-part='wick-limits']")).toHaveText("Sandbox pools only. It cannot resolve a pool early: the claim still opens when the window ends.");
  await page.keyboard.press("Escape");
  await expect(tip.panel).toHaveCount(0);
}

/** 5-minute window, liquidation trigger, half the margin: the cheapest real policy the demo sells. */
export async function pickCheapestCover(page: Page) {
  await openAdjust(page);
  await pills(page, "Cover window").getByRole("button", { name: "5 min" }).click();
  await pills(page, "Cover trigger").getByRole("button", { name: "Liquidation" }).click();
  await pills(page, "Cover size").getByRole("button", { name: "50%" }).click();
  await expect(pills(page, "Cover size").getByRole("button", { name: "50%" })).toHaveAttribute("aria-pressed", "true");
  // A real quoteSwap quote: a dollar premium and a dollar payout, never NaN.
  const pay = page.getByText("You pay").locator("xpath=following-sibling::div[1]");
  const receive = page.getByText(YOU_GET).locator("xpath=following-sibling::div[1]");
  await expect(pay).toHaveText(/^\$\d[\d,]*\.\d{2}$/, { timeout: 60_000 });
  await expect(receive).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
  await expect(receive).toHaveCSS("color", await themeGreen(page));
  const premium = Number(((await pay.textContent()) ?? "").replace(/[$,]/g, ""));
  const payout = Number(((await receive.textContent()) ?? "").replace(/[$,]/g, ""));
  expect(premium).toBeGreaterThan(0);
  expect(payout).toBeGreaterThan(premium);
  return { premium, payout };
}

/**
 * Waits, at most `timeout`, until the keeper's seed sits in no more than `maxOpen` open pools on `symbol`,
 * so a new pool on it fits the per-asset seed cap. On the test keeper's book (31,000 mUSDC on Dec 6, of
 * which 40% is two 5,000 pools) an earlier test's 1-hour pool and its latest 5-minute pool fill both SOL
 * slots, and the next new SOL pool is refused "at its cap" until one settles. The rule is the keeper's own
 * (keeper/pull.ts `keeperLiquidityIn`): unresolved, and not pulled. Each read ticks the in-process keeper,
 * which resolves a pool whose window has ended. Returns the count it saw last; the caller's own
 * assertions decide if there is still no room.
 */
export async function waitForPoolRoom(page: Page, symbol: Sym, maxOpen = 1, timeout = 8 * 60_000): Promise<number> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const res = await page.request.get("/api/keeper/state", { timeout: 60_000 }).catch(() => null);
    const body = res?.ok() ? ((await res.json().catch(() => null)) as { markets?: KeeperMarket[] } | null) : null;
    const open = (body?.markets ?? []).filter(
      (m) => m.symbol === symbol && !m.resolved && !(m.pull && (m.pull.state === "landed" || m.pull.state === "none")),
    ).length;
    if ((body && open <= maxOpen) || Date.now() > deadline) return open;
    await page.waitForTimeout(10_000);
  }
}

/**
 * `waitForPoolRoom(page, "SOL")` before a test that may open its own SOL pool (judge-instant, judge-path), as
 * solflare.spec does: full runs hit "SOL cover is at its cap" on the test keeper's book (2 open SOL pools).
 * The wait is the test book's, not the product's, so the test's time budget grows by exactly the time waited:
 * room for the longest wait first (a 6-minute phone test once timed out inside it), then the test's own budget
 * plus what it really waited. Call it before any step the test times. Returns the open count it saw last.
 */
export async function waitForSolRoom(page: Page, info: TestInfo, maxWait = 8 * 60_000): Promise<number> {
  const budget = info.timeout;
  test.setTimeout(budget + maxWait);
  const start = Date.now();
  const open = await waitForPoolRoom(page, "SOL", 1, maxWait);
  const waited = Date.now() - start;
  test.setTimeout(budget + waited);
  info.annotations.push({ type: "SOL pools open before the buy", description: `${open} (waited ${Math.round(waited / 1000)} s)` });
  return open;
}

/**
 * The cover card's own key, by its one name (DECLUTTER_SPEC §4.5). Exact: the phone's quick bar names its key
 * "Activate Liqback for $19.01", and while that bar is up a looser match would find two.
 */
export const activateKey = (page: Page): Locator => page.getByRole("button", { name: "Activate Liqback", exact: true });
/** The key in the phone's quick bar: the same words, and the price. */
export const QUICK_ACTIVATE = /^Activate Liqback for \$[\d.,]+$/;
/** The key once the live pool priced above the estimate: the real number, and one more tap (both screen sizes). */
export const ACCEPT_REQUOTE = /^Accept \$[\d.,]+ and activate$/;
/** The key while the wallet gets its test funds. */
export const GETTING_FUNDS = "Getting test funds…";

/** One tap. If the live pool priced above the estimate the button asks once more, with the real number. */
export async function activate(page: Page, key: Locator = activateKey(page)) {
  const armed = page.getByText("LIQBACK ARMED", { exact: true });
  await key.click();
  // The first of them: on a phone the card's key and the quick bar's can both carry the accept words.
  const accept = page.getByRole("button", { name: ACCEPT_REQUOTE }).first();
  for (let i = 0; i < 3; i++) {
    await expect(armed.or(accept).first()).toBeVisible({ timeout: 120_000 });
    if (await armed.isVisible()) break;
    await accept.click();
  }
  await expect(armed).toBeVisible({ timeout: 120_000 });
  const tx = page.getByRole("link", { name: /^cover tx / });
  await expect(tx).toHaveAttribute("href", SOLSCAN_DEVNET_TX);
  return (await tx.getAttribute("href")) as string;
}

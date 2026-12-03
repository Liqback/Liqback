import fs from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { SCREENSHOT_DIR } from "./paths";

export const HEADLINE = "One tap and your liquidation pays you.";
export const CTA = "Try the demo — no wallet needed";
export const HONEST_LINE = "Payout locks in on touch, claimable at settlement.";
export const CLUSTER_LABEL = "Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)";
export const FOOTER = "AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT";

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

/** No element may paint a forbidden colour, and the page itself is bone paper. */
export async function expectOptionD(page: Page): Promise<void> {
  const r = await page.evaluate((forbidden) => {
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
  expect(r.hits, "forbidden colours in computed styles").toEqual([]);
  expect(r.bg).toBe(BONE);
  expect(r.ink).toBe("rgb(17, 17, 17)");
  expect(r.scheme).not.toContain("dark");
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

/** The frame every page keeps: logo, cluster honesty, footer. */
export async function expectChrome(page: Page): Promise<void> {
  await expect(page.getByRole("img", { name: "Airbag" }).first()).toBeVisible();
  await expect(page.getByText(CLUSTER_LABEL)).toBeVisible();
  await expect(page.getByText(FOOTER)).toBeVisible();
}

/** mUSDC balance shown on the wallet pill, or null while the wallet is still being funded. */
export async function walletBalance(page: Page): Promise<number | null> {
  const pill = page.locator("header button[aria-haspopup='dialog']");
  const text = (await pill.textContent()) ?? "";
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

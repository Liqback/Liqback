/**
 * Renders the v2 launch cards: HTML -> PNG, at 1x and @2x, with headless Chromium (the repo's Playwright).
 *
 *   node launch-assets/v2/src/render.mjs                 every card, live numbers read now
 *   node launch-assets/v2/src/render.mjs proof           only cards whose name contains "proof"
 *   node launch-assets/v2/src/render.mjs --offline       reuse the last live read (data/live.json)
 *   node launch-assets/v2/src/render.mjs --theme=light   the light ("bone") set, into ../light/
 *
 * One browser, one page at a time. A card whose content leaves its frame fails the run, and so does a card
 * that prints the product's earlier name.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildData, EARLIER_NAME, launchChromium, OUT, SRC } from "./lib.mjs";

export const CARDS = [
  { file: "01-promise.html", name: "01-promise-1200x675", w: 1200, h: 675 },
  { file: "02-same-wick.html", name: "02-same-wick-1200x675", w: 1200, h: 675 },
  { file: "03-how-it-works.html", name: "03-how-it-works-1200x675", w: 1200, h: 675 },
  { file: "04-try-it.html", name: "04-try-it-1200x675", w: 1200, h: 675 },
  { file: "05-proof.html", name: "05-proof-1200x675", w: 1200, h: 675 },
  { file: "06-promise-square.html", name: "06-promise-square-1080x1080", w: 1080, h: 1080 },
];

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const offline = Boolean(flag("offline"));
const theme = (flag("theme") || "").split("=")[1] === "light" ? "light" : "dark";
const filter = args.find((a) => !a.startsWith("--"));

/** Every element that sticks out of the card, or out of a box marked data-fit. Run in the page. */
function overflow([w, h]) {
  const bad = [];
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ").join(".") : ""}`;
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("svg") && el.tagName !== "svg") continue; // a chart crops its own drawing
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.left < -0.5 || r.top < -0.5 || r.right > w + 0.5 || r.bottom > h + 0.5) bad.push(`${name(el)} leaves the card (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`);
  }
  for (const el of document.querySelectorAll("[data-fit]")) {
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) bad.push(`${name(el)} overflows its box (${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight})`);
  }
  return bad;
}

const data = await buildData({ offline });
console.log(`live figures read ${new Date(data.live.readAt * 1000).toISOString()} (${offline ? "reused, --offline" : "now"}) · theme ${theme}`);
const outDir = theme === "light" ? join(OUT, "light") : OUT;
mkdirSync(outDir, { recursive: true });

const browser = await launchChromium();
let failed = false;
try {
  for (const card of CARDS) {
    if (filter && !card.name.includes(filter)) continue;
    for (const [scale, suffix] of [[1, ""], [2, "@2x"]]) {
      const context = await browser.newContext({ viewport: { width: card.w, height: card.h }, deviceScaleFactor: scale });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("requestfailed", (r) => errors.push(`could not load ${r.url()}`));
      await page.goto(`${pathToFileURL(join(SRC, card.file)).href}?theme=${theme}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);
      const families = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family));
      for (const f of ["Space Grotesk", "Inter", "JetBrains Mono"]) if (!families.some((x) => x.includes(f))) errors.push(`font not loaded: ${f}`);
      if (scale === 1) errors.push(...(await page.evaluate(overflow, [card.w, card.h])));
      const earlier = await page.evaluate((re) => document.body.innerText.match(new RegExp(`.{0,30}${re}.{0,30}`, "i"))?.[0] ?? null, EARLIER_NAME);
      if (earlier) errors.push(`the card prints the earlier name: "${earlier}"`);
      await page.screenshot({ path: join(outDir, `${card.name}${suffix}.png`), clip: { x: 0, y: 0, width: card.w, height: card.h } });
      await context.close();
      if (errors.length) {
        failed = true;
        console.error(`FAIL ${card.name}${suffix}\n  ${errors.join("\n  ")}`);
      }
    }
    console.log(`rendered ${card.name}`);
  }
} finally {
  await browser.close();
}
if (failed) process.exit(1);

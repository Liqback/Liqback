/**
 * Shared by render.mjs (the cards) and record.mjs (the clip): builds data/data.js, the one data file every
 * page reads, from four sources and nothing typed in by hand:
 *   config.json                 the name, the wordmark, the tagline, the X handle and the site address
 *   brand/mark.svg              the mark (logo C, "Return"); a lockup.svg beside it would replace mark and wordmark
 *   src/styles/globals.css      the site's colour tokens, light and dark
 *   repo-data.ts (run by tsx)   brand words, the logo, the story candles, the simulated result, the worked example
 *   the live site               GET /api/stats and GET /api/health, with the time they were read
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SRC = dirname(fileURLToPath(import.meta.url));
export const OUT = join(SRC, "..");
export const REPO = join(SRC, "..", "..", "..");
const DATA = join(SRC, "data");
const require = createRequire(import.meta.url);

export const config = JSON.parse(readFileSync(join(SRC, "config.json"), "utf8"));
/** What every video file's name starts with: the name in config.json, lower case ("liqback-clip-...", "liqback-product-..."). */
export const FILE_PREFIX = config.name.toLowerCase();

/**
 * The name the product had before Dec 7, 2026, in any spelling. The pages take words from the site's code
 * (repo-data.ts), so a render on a build that is not fully renamed could print it: render.mjs and record.mjs
 * test what each page shows against this and fail the run.
 */
export const EARLIER_NAME = "air[ _-]?bag";

/**
 * A drawn logo dropped into src/brand/: each file's own SVG, or null when the file is not there.
 *   mark.svg     the mark alone, square; drawn beside the wordmark in place of the site's mark (src/lib/logo.ts)
 *   lockup.svg   mark and wordmark as one drawing; drawn in place of both
 * common.js draws them (logoSvg, lockup); nothing else in the kit draws a logo.
 */
export function readBrand() {
  const svg = (file) => {
    const path = join(SRC, "brand", file);
    if (!existsSync(path)) return null;
    const text = readFileSync(path, "utf8");
    const at = text.indexOf("<svg");
    if (at < 0) throw new Error(`${path} is not an SVG`);
    return text.slice(at).trim();
  };
  return { mark: svg("mark.svg"), lockup: svg("lockup.svg") };
}

/** The declarations of the first `selector { ... }` block in the stylesheet: { "--bone": "#F4F1EA", ... }. */
function tokens(css, selector) {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`globals.css has no "${selector}" block`);
  const block = css.slice(at, css.indexOf("}", at));
  const out = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}

/** The site's two palettes. Dark is :root with the control room's overrides on top, as the browser applies them. */
export function readTheme() {
  const css = readFileSync(join(REPO, "src", "styles", "globals.css"), "utf8");
  const light = tokens(css, ":root");
  const dark = { ...light, ...tokens(css, '[data-theme="dark"]') };
  for (const t of [light, dark]) {
    delete t["color-scheme"];
    if (t["--orange"].toUpperCase() !== "#FF4D00") throw new Error(`the accent is ${t["--orange"]}, expected #FF4D00`);
  }
  return { light, dark };
}

/** Runs repo-data.ts with the repo's own tsx (found from this folder upward, so a worktree uses the main checkout's install). */
export function readRepo() {
  const tsx = require.resolve("tsx/cli");
  const out = execFileSync(process.execPath, [tsx, join(SRC, "repo-data.ts")], { cwd: REPO, encoding: "utf8" });
  return JSON.parse(out);
}

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  const body = await res.json(); // /api/health answers 503 with a body when it is red: still an answer
  return { httpStatus: res.status, body };
}

/**
 * The live figures the proof card prints, read now. Only the fields a card uses are kept, each under the
 * name of the field it came from, with when it was read (the keeper's own clock, `now`, in unix seconds).
 */
export async function readLive() {
  const base = config.liveBase;
  const [stats, health] = await Promise.all([getJson(`${base}/api/stats`), getJson(`${base}/api/health`)]);
  const s = stats.body;
  const h = health.body;
  if (!s?.ok || !s.pools) throw new Error(`/api/stats did not answer with stats (HTTP ${stats.httpStatus})`);
  const tape = h?.tape && h.tape.status === "fresh" && h.tape.complete ? { asOf: h.tape.asOf, fills: h.tape.fills, notionalUsd: h.tape.notionalUsd } : null;
  return {
    readAt: Math.floor(Date.now() / 1000),
    stats: {
      source: `${base}/api/stats`,
      now: s.now,
      scope: s.scope,
      pools: { created: s.pools.created, demo: s.pools.demo, open: s.pools.open, settled: s.pools.settled, settledYes: s.pools.settledYes, settledNo: s.pools.settledNo, avgSettleLagSecs: s.pools.avgSettleLagSecs, lagSamples: s.pools.lagSamples },
      traction: { wallets: s.traction.wallets, policies: s.traction.policies },
      allSwaps: s.pmAmm.allSwaps,
    },
    health: {
      source: `${base}/api/health`,
      httpStatus: health.httpStatus,
      now: h?.now ?? null,
      status: h?.status ?? null,
      mode: h?.mode ?? null,
      // Phoenix liquidation fills over the last 24 hours (mainnet), only when the keeper says its tape is fresh and complete.
      tape,
    },
  };
}

/**
 * Builds data/data.js. `offline` reuses the last live read (data/live.json) instead of asking the site;
 * the cards then carry that read's time, never today's.
 */
export async function buildData({ offline = false } = {}) {
  mkdirSync(DATA, { recursive: true });
  const livePath = join(DATA, "live.json");
  let live;
  if (offline) {
    if (!existsSync(livePath)) throw new Error("--offline needs data/live.json from an earlier run");
    live = JSON.parse(readFileSync(livePath, "utf8"));
  } else {
    live = await readLive();
    writeFileSync(livePath, JSON.stringify(live, null, 2) + "\n");
  }
  const data = { config, brand: readBrand(), theme: readTheme(), repo: readRepo(), live };
  writeFileSync(join(DATA, "data.js"), `// Written by lib.mjs (render.mjs / record.mjs). Do not edit: change the sources and render again.\nwindow.__DATA__ = ${JSON.stringify(data, null, 1)};\n`);
  return data;
}

/** Where Playwright keeps its browsers on this machine. */
function browsersDir() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== "0") return process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
  if (process.platform === "darwin") return join(process.env.HOME ?? "", "Library", "Caches", "ms-playwright");
  return join(process.env.HOME ?? "", ".cache", "ms-playwright");
}

/** The newest installed folder whose name starts with `prefix` ("ffmpeg-", "chromium_headless_shell-"), or null. */
function newestInstalled(prefix) {
  const dir = browsersDir();
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir)
    .filter((n) => n.startsWith(prefix) && existsSync(join(dir, n, "INSTALLATION_COMPLETE")))
    .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
  return found.length ? join(dir, found[0]) : null;
}

/**
 * Headless Chromium. When the installed Playwright asks for a browser build that is not on this machine
 * (the package was updated, the browsers were not), the newest headless shell already installed is used
 * instead: nothing is downloaded.
 */
export async function launchChromium() {
  const { chromium } = await import("playwright");
  try {
    return await chromium.launch();
  } catch (e) {
    if (!String(e).includes("Executable doesn't exist")) throw e;
    const shell = newestInstalled("chromium_headless_shell-");
    const exe = shell && (process.platform === "win32" ? join(shell, "chrome-headless-shell-win64", "chrome-headless-shell.exe") : null);
    if (!exe || !existsSync(exe)) throw e;
    console.log(`Playwright's own browser build is not installed; using ${exe}`);
    return await chromium.launch({ executablePath: exe });
  }
}

/** Playwright's bundled ffmpeg (it encodes VP8 WebM only), or null when none is installed. */
export function bundledFfmpeg() {
  const dir = newestInstalled("ffmpeg-");
  if (!dir) return null;
  const exe = join(dir, process.platform === "win32" ? "ffmpeg-win64.exe" : process.platform === "darwin" ? "ffmpeg-mac" : "ffmpeg-linux");
  return existsSync(exe) ? exe : null;
}

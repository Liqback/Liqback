/**
 * Shared by render.mjs (the cards) and record.mjs (the clip): builds data/data.js, the one data file every
 * page reads, from four sources and nothing typed in by hand:
 *   config.json                 the name, the wordmark, the tagline, the X handle and the site address
 *   brand/mark.svg              the mark (logo C, "Return"); a lockup.svg beside it would replace mark and wordmark
 *   src/styles/globals.css      the site's colour tokens, light and dark
 *   repo-data.ts (run by tsx)   brand words, the logo, the story candles, the simulated result, the worked example
 *   the live site               GET /api/stats and GET /api/health, with the time they were read
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
 * instead: nothing is downloaded. With { full: true } the newest full Chromium already installed is used
 * (new headless mode), when there is one: it grabs 2x frames about 15 % faster than the shell (frameCapture).
 */
export async function launchChromium({ full = false } = {}) {
  const { chromium } = await import("playwright");
  if (full && process.platform === "win32") {
    const dir = newestInstalled("chromium-");
    const exe = dir && join(dir, "chrome-win64", "chrome.exe");
    if (exe && existsSync(exe)) {
      console.log(`full Chromium: ${exe}`);
      return await chromium.launch({ executablePath: exe, args: ["--headless=new"] });
    }
  }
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

/** Width and height of a JPEG, from its frame header. */
export function jpegSize(buf) {
  for (let i = 2; i < buf.length - 9; ) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xc3) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

/**
 * A take's frames, written into out as f-NNNNNN.jpg, each pushed onto frames as [name, time since t0].
 * scale 1: the CDP screencast, about 30 frames a second at 1280x900. scale 2 (or 3): the page keeps its
 * 1280x900 CSS layout and the context's deviceScaleFactor is the scale; frames are grabbed one after another
 * with Page.captureScreenshot at the size the page is drawn at (2560x1800 at scale 2), about 10 to 12 a
 * second on this machine. Why not the screencast: it sends 1280x900 whatever the scale. Why one grab at a
 * time: two or three in flight return the same frame two or three times. A grabbed frame's time is 15 % into
 * its grab: on a dry capture of a page drawing its own clock, the frame was drawn about 11 ms after the grab
 * began, of about 88. check() grabs one frame and throws unless it is the size the scale says: the takes
 * call it before they open a page, so a take at the wrong size records and buys nothing.
 */
export async function frameCapture({ context, page, out, t0, scale = 1, viewport, frames, quality = 92 }) {
  const cdp = await context.newCDPSession(page);
  let n = 0;
  let on = false;
  let loop = null;
  const write = (data, t) => {
    const name = `f-${String(n++).padStart(6, "0")}.jpg`;
    writeFileSync(join(out, name), Buffer.from(data, "base64"));
    frames.push([name, Number(t.toFixed(4))]);
  };
  // The clip is in document coordinates, so it starts at the page's scroll offset, read before and after
  // the grab: a grab the page scrolled under is grabbed again (up to four tries, then left out and counted).
  const offset = async () => {
    const v = (await cdp.send("Page.getLayoutMetrics")).cssVisualViewport;
    return [v.pageX, v.pageY];
  };
  const counts = { moved: 0, dropped: 0 };
  const grab = async () => {
    for (let i = 0; i < 4; i++) {
      const [x, y] = await offset();
      const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality, clip: { x, y, width: viewport.width, height: viewport.height, scale } });
      const [x2, y2] = await offset();
      if (Math.abs(x2 - x) < 0.5 && Math.abs(y2 - y) < 0.5) return shot;
      counts.moved++;
    }
    counts.dropped++;
    return null;
  };
  // A scroll while the grabs run is driven from here, one step before each grab, so no grab sees the page move.
  let glide = null;
  const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const step = async () => {
    if (!glide) return;
    const k = Math.min(1, (Date.now() / 1000 - glide.start) / glide.secs);
    const y = Math.round(glide.from + (glide.to - glide.from) * ease(k));
    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y).catch(() => {});
    if (k >= 1) {
      glide.done();
      glide = null;
    }
  };
  const startGlide = (from, to, secs, done = () => {}) => {
    glide?.done();
    glide = { from, to, start: Date.now() / 1000, secs, done };
  };
  if (scale > 1) {
    // The site scrolls smoothly by itself too (scroll-behavior: smooth, scrollIntoView({ behavior: "smooth" })).
    // Each such scroll is turned into the same glide: the page works out where it would end, stays put, and
    // hands the target here.
    await context.exposeBinding("__takeGlide", async (_src, from, to) => {
      if (on) startGlide(from, to, 0.6);
      else await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), to).catch(() => {});
    });
    await context.addInitScript(() => {
      // A window scroll follows the root element's scroll-behavior (the site sets smooth there).
      const smooth = (b) => b === "smooth" || ((b === undefined || b === "auto") && getComputedStyle(document.documentElement).scrollBehavior === "smooth");
      const winTo = window.scrollTo.bind(window);
      const intoView = Element.prototype.scrollIntoView;
      const glideTo = (move) => {
        const from = window.scrollY;
        move();
        const to = window.scrollY;
        winTo({ top: from, left: window.scrollX, behavior: "instant" });
        if (to !== from) window.__takeGlide(from, to);
      };
      window.scrollTo = function (...args) {
        const [a, b] = args;
        const o = typeof a === "object" && a ? a : { left: a, top: b };
        if (!smooth(o.behavior)) return winTo(...args);
        glideTo(() => winTo({ left: o.left ?? window.scrollX, top: o.top ?? window.scrollY, behavior: "instant" }));
      };
      window.scrollBy = function (a, b) {
        const o = typeof a === "object" && a ? a : { left: a, top: b };
        if (!smooth(o.behavior)) return winTo({ left: window.scrollX + (o.left ?? 0), top: window.scrollY + (o.top ?? 0), behavior: o.behavior ?? "auto" });
        glideTo(() => winTo({ left: window.scrollX + (o.left ?? 0), top: window.scrollY + (o.top ?? 0), behavior: "instant" }));
      };
      Element.prototype.scrollIntoView = function (arg) {
        const o = typeof arg === "object" && arg ? arg : { block: arg === false ? "end" : "start" };
        if (!smooth(o.behavior)) return intoView.call(this, arg);
        glideTo(() => intoView.call(this, { ...o, behavior: "instant" }));
      };
    });
  }
  if (scale === 1) {
    cdp.on("Page.screencastFrame", (f) => {
      write(f.data, f.metadata.timestamp - t0);
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
  }
  return {
    counts,
    /**
     * Scroll the page to `top` (CSS px). Scale 1: the browser's own smooth scroll. Scale 2 while frames are
     * grabbed: an eased glide over `secs`, a step before each grab; resolves when it arrives.
     */
    async scrollTo(top, secs = 0.7) {
      const to = Math.max(0, Math.round(top));
      if (scale === 1 || !on) {
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), to);
        return;
      }
      const [from, max] = await page.evaluate(() => [window.scrollY, document.documentElement.scrollHeight - window.innerHeight]);
      await new Promise((done) => startGlide(from, Math.min(to, Math.max(0, max)), secs, done));
    },
    /** One frame to look at later, written to `path` (JPEG). Never Playwright's page.screenshot during a take:
        taken while these grabs run, it leaves the page laid out 2560 px wide at a pixel ratio of 1. */
    async still(path) {
      const shot = await grab().catch(() => null);
      if (shot) writeFileSync(path, Buffer.from(shot.data, "base64"));
    },
    /**
     * Throws unless the page is still laid out at the take's CSS width. Not its pixel ratio: after the first
     * grab the page reports 1 between grabs (Chrome puts back its own metrics), while each grab is drawn at
     * the scale, so text and SVG come out at real 2x. Only a canvas sized by devicePixelRatio stays at 1x.
     */
    async layout() {
      const w = await page.evaluate(() => window.innerWidth);
      if (w !== viewport.width) throw new Error(`the page is laid out ${w} px wide, not ${viewport.width}: refusing to go on`);
    },
    async check() {
      const size = jpegSize(Buffer.from((await grab()).data, "base64"));
      const want = { w: viewport.width * scale, h: viewport.height * scale };
      if (!size || size.w !== want.w || size.h !== want.h) throw new Error(`frames come out ${size ? `${size.w}x${size.h}` : "unreadable"}, not ${want.w}x${want.h}: refusing to record`);
      return `${size.w}x${size.h}`;
    },
    async set(want) {
      if (want === on) return;
      on = want;
      if (scale === 1) {
        await (want ? cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, everyNthFrame: 2 }) : cdp.send("Page.stopScreencast"));
        return;
      }
      if (want) {
        loop = (async () => {
          while (on) {
            await step();
            const a = Date.now() / 1000;
            const shot = await grab().catch(() => null);
            const b = Date.now() / 1000;
            if (shot && on) write(shot.data, a + (b - a) * 0.15 - t0);
            if (!shot) await new Promise((r) => setTimeout(r, 50));
          }
        })();
      } else {
        await loop;
        loop = null;
        if (glide) {
          const { to, done } = glide;
          glide = null;
          await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), to).catch(() => {});
          done();
        }
      }
    },
  };
}

/** Playwright's bundled ffmpeg (it encodes VP8 WebM only), or null when none is installed. */
export function bundledFfmpeg() {
  const dir = newestInstalled("ffmpeg-");
  if (!dir) return null;
  const exe = join(dir, process.platform === "win32" ? "ffmpeg-win64.exe" : process.platform === "darwin" ? "ffmpeg-mac" : "ffmpeg-linux");
  return existsSync(exe) ? exe : null;
}

/**
 * A narration folder (durations.json: { lines: [{ key, caption, spoken, file, seconds }] } and its WAVs), each
 * line with where its phrases begin: 0, then the end of each pause of 0.12 s or more inside it (silencedetect).
 */
export function readVoice(ffmpeg, dir) {
  const voice = {};
  for (const l of JSON.parse(readFileSync(join(dir, "durations.json"), "utf8")).lines) {
    const file = join(dir, l.file);
    if (!existsSync(file)) throw new Error(`the voice folder lists ${l.file}, and it is not there`);
    const err = spawnSync(ffmpeg, ["-hide_banner", "-nostats", "-i", file, "-af", "silencedetect=noise=-38dB:d=0.12", "-f", "null", "-"], { encoding: "utf8" }).stderr;
    const ends = [...err.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t < Number(l.seconds) - 0.15);
    voice[l.key] = { secs: Number(l.seconds), phrases: [0, ...ends], caption: l.caption, spoken: l.spoken, file };
  }
  return voice;
}

/**
 * Puts a narration on a finished video: every line at its moment (lines: [{ file, at }]), mixed into one track
 * (nothing else on it), brought to about -16 LUFS (loudnorm, two passes, linear), AAC 192 kbit/s, the video
 * stream copied as it is. Writes `out` (or replaces `video`), and returns ffmpeg's volumedetect and
 * silencedetect lines for the track, to read.
 */
export function addVoice({ ffmpeg, video, lines, total, out = video }) {
  const tmp = `${out}.voice.mp4`;
  const inputs = lines.flatMap((l) => ["-i", l.file]);
  const mix = `${lines.map((l, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(l.at * 1000)}:all=1[a${i}]`).join(";")};${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0:dropout_transition=0,apad=whole_dur=${total.toFixed(3)}`;
  const measure = spawnSync(ffmpeg, ["-hide_banner", "-nostats", "-i", video, ...inputs, "-filter_complex", `${mix},loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
  const m = JSON.parse(measure.stderr.slice(measure.stderr.lastIndexOf("{"), measure.stderr.lastIndexOf("}") + 1));
  const norm = `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  const run = spawnSync(
    ffmpeg,
    ["-hide_banner", "-loglevel", "error", "-y", "-i", video, ...inputs, "-filter_complex", `${mix},${norm},aresample=48000[voice]`, "-map", "0:v", "-map", "[voice]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-t", total.toFixed(3), "-movflags", "+faststart", tmp],
    { encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`ffmpeg could not add the voice: ${run.stderr}`);
  renameSync(tmp, out);
  const detect = (af) => spawnSync(ffmpeg, ["-hide_banner", "-nostats", "-i", out, "-map", "0:a", "-af", af, "-f", "null", "-"], { encoding: "utf8" }).stderr.split("\n");
  const volume = detect("volumedetect").filter((x) => /volumedetect/.test(x)).map((x) => x.replace(/^\[[^\]]*\]\s*/, ""));
  const silence = detect("silencedetect=noise=-45dB:d=0.3").filter((x) => /silence_(start|end)/.test(x)).map((x) => x.replace(/^\[[^\]]*\]\s*/, ""));
  return { measured: Number(m.input_i), volume, silence };
}

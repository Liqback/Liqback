/**
 * Records the silent launch clip (clip.html) as WebM, at 1920x1080 and 1080x1080, with the repo's
 * Playwright and the ffmpeg Playwright ships (WebM is all that build writes: VP9, or VP8 in older builds).
 * Nothing is downloaded.
 *
 *   node launch-assets/v2/src/record.mjs                 both sizes
 *   node launch-assets/v2/src/record.mjs 1080x1080       one size
 *   node launch-assets/v2/src/record.mjs --stills=DIR    no video: PNG frames at the timeline's key moments, to look at
 *   node launch-assets/v2/src/record.mjs --realtime      Playwright's own recordVideo (see below)
 *
 * HOW. clip.html draws any moment of the clip from a time (window.__clip.draw(t)). By default this script
 * steps that clock one frame at a time, screenshots each frame and pipes the JPEGs to the bundled ffmpeg:
 * every frame is exact, however busy the machine is, and the file starts on the first frame of the clip.
 * `--realtime` uses Playwright's recordVideo instead: simpler, but it records the wall clock (frames drop
 * when the machine is busy, 25 fps, about 1 Mbit/s) and the file opens on a blank page before the clip loads.
 *
 * The clip carries no live numbers (it is an illustration with the worked example), so it reuses the last
 * live read when there is one (data/live.json) and asks the site only on a first run.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildData, bundledFfmpeg, EARLIER_NAME, FILE_PREFIX, launchChromium, OUT, SRC } from "./lib.mjs";

const SIZES = [
  { w: 1920, h: 1080 },
  { w: 1080, h: 1080 },
];
const FPS = 30;
const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const only = args.find((a) => /^[0-9]+x[0-9]+$/.test(a));
const stillsDir = flag("stills")?.split("=")[1];
const realtime = Boolean(flag("realtime"));
const fileName = (s) => `${FILE_PREFIX}-clip-${s.w}x${s.h}.webm`;
const encoders = (ffmpeg) => spawnSync(ffmpeg, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout ?? "";
const clipUrl = (query) => `${pathToFileURL(join(SRC, "clip.html")).href}${query}`;

await buildData({ offline: existsSync(join(SRC, "data", "live.json")) });
const browser = await launchChromium();
try {
  for (const size of SIZES) {
    if (only && only !== `${size.w}x${size.h}`) continue;
    const viewport = { width: size.w, height: size.h };

    if (realtime) {
      const dir = join(OUT, "_rec");
      const context = await browser.newContext({ viewport, recordVideo: { dir, size: viewport } });
      const page = await context.newPage();
      await page.goto(clipUrl(""));
      const total = await page.evaluate(() => window.__clip.ready.then(() => window.__clip.total));
      await page.waitForTimeout(total * 1000 + 300);
      const video = page.video();
      await context.close();
      renameSync(await video.path(), join(OUT, fileName(size)));
      rmSync(dir, { recursive: true, force: true });
      console.log(`recorded ${fileName(size)} (real time)`);
      continue;
    }

    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(clipUrl("?frames"));
    const total = await page.evaluate(() => window.__clip.ready.then(() => window.__clip.total));
    // Every word the clip can show is in the page from the start (the end card is only hidden) or in its script.
    const earlier = await page.evaluate((re) => document.documentElement.textContent.match(new RegExp(`.{0,30}${re}.{0,30}`, "i"))?.[0] ?? null, EARLIER_NAME);
    if (earlier) throw new Error(`the clip prints the earlier name: "${earlier}"`);
    const seek = (t) => page.evaluate((x) => window.__clip.draw(x), t);

    if (stillsDir) {
      mkdirSync(stillsDir, { recursive: true });
      for (const t of [0.2, 2.6, 4.4, 6, 10.2, 11.6, 14, 19.8, 21.4, 24]) {
        await seek(t);
        await page.screenshot({ path: join(stillsDir, `clip-${size.w}x${size.h}-${String(t).padStart(4, "0")}s.png`) });
      }
      console.log(`stills for ${size.w}x${size.h} in ${stillsDir}`);
    } else {
      const ffmpeg = bundledFfmpeg();
      if (!ffmpeg) throw new Error("Playwright's bundled ffmpeg is not installed on this machine");
      const out = join(OUT, fileName(size));
      // Playwright's ffmpeg encodes one codec: VP9 in current builds, VP8 in older ones. Constant quality, two threads.
      const codec = encoders(ffmpeg).includes("libvpx-vp9") ? ["-c:v", "libvpx-vp9", "-crf", "22", "-b:v", "0", "-row-mt", "1"] : ["-c:v", "vp8", "-qmin", "0", "-qmax", "30", "-crf", "6", "-b:v", "5M"];
      const enc = spawn(
        ffmpeg,
        ["-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "pipe:0", "-y", "-an", "-r", String(FPS), ...codec, "-pix_fmt", "yuv420p", "-deadline", "good", "-cpu-used", "3", "-threads", "2", out],
        { stdio: ["pipe", "inherit", "inherit"] },
      );
      const done = new Promise((resolve, reject) => enc.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`)))));
      const frames = Math.round(total * FPS);
      for (let i = 0; i < frames; i++) {
        await seek(i / FPS);
        const jpeg = await page.screenshot({ type: "jpeg", quality: 95 });
        if (!enc.stdin.write(jpeg)) await new Promise((r) => enc.stdin.once("drain", r));
      }
      enc.stdin.end();
      await done;
      console.log(`recorded ${fileName(size)}: ${frames} frames at ${FPS} fps, ${total} s`);
    }
    await context.close();
    if (errors.length) throw new Error(errors.join("\n"));
  }
} finally {
  await browser.close();
}

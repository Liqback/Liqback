/**
 * Makes the captioned demo video, with no voice, from two takes of the product: the product take
 * (product-take.mjs) and the demo take (demo-take.mjs). It follows the full cut of docs/DEMO_VIDEO_SCRIPT.md
 * row by row; the captions carry the script's spoken lines, shortened to read in the time on screen.
 *
 *   node launch-assets/v2/src/demo-cut.mjs --product=<product take folder> --demo=<demo take folder> --ffmpeg=<path to ffmpeg.exe>
 *   ... --plan              only print the cut list (rows, seconds, captions, what is left out); no browser, no file
 *   ... --stills=<folder>   PNGs of every caption, card and cut, to look at; no video
 *
 * The cut list and the caption track are made by demo-plan.mjs from the two takes' marks (read its header for
 * what is cut and how a cut shows). demo.html draws any moment of the cut; this script steps it one frame at a
 * time and pipes the screenshots to a full ffmpeg as H.264, with the settings of product-cut.mjs and mp4.mjs
 * (yuv420p, constant 30 fps, faststart, no audio, BT.709, two threads). One size: 1920x1080.
 *
 * COVERS. A plain box over one part of the page, where something must not be legible (the Dec 7 product take's
 * receipt printed the local build's address). The product take's covers are read from data/product-edit.json
 * when that edit belongs to this product take; the demo take's from data/demo-covers.json, if it exists:
 * { "take": "<the demo take's startedAt>", "covers": [{ "from", "to", "x", "y", "w", "h", "why" }] }, times on
 * the take's clock and sizes in the take's pixels. Name every cover in the README.
 *
 * It writes two small records for the repo, never the frames: data/demo-take.json (the demo take's marks, what
 * the page showed, its links) and data/demo-cut.json (the cut list of the video it made).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildPlan, describePlan } from "./demo-plan.mjs";
import { buildData, config, EARLIER_NAME, FILE_PREFIX, launchChromium, OUT, SRC } from "./lib.mjs";

const args = process.argv.slice(2);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const productDir = arg("product");
const demoDir = arg("demo");
const ffmpeg = arg("ffmpeg") ?? process.env.FFMPEG ?? "ffmpeg";
const stillsDir = arg("stills");
const planOnly = args.includes("--plan");
if (!productDir || !demoDir) throw new Error("usage: demo-cut.mjs --product=<product take folder> --demo=<demo take folder> [--ffmpeg=<ffmpeg.exe>] [--plan] [--stills=<folder>]");
const FPS = 30;
const SIZE = { w: 1920, h: 1080 };
const FILE = `${FILE_PREFIX}-demo-captioned-${SIZE.w}x${SIZE.h}.mp4`;
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

const P = read(join(productDir, "manifest.json"));
const D = read(join(demoDir, "manifest.json"));
const plan = buildPlan(P, D, { name: config.name });
console.log(describePlan(plan));
const earlier = new RegExp(EARLIER_NAME, "i");
const stale = plan.said.find((s) => earlier.test(s));
if (stale) throw new Error(`a line of the cut prints the earlier name: "${stale}"`);
if (planOnly) process.exit(0);

// Every piece needs frames of its own: a piece that starts before its take's first frame would show nothing.
for (const [src, man] of [["product", P], ["demo", D]]) {
  if (!Array.isArray(man.frames) || !man.frames.length) throw new Error(`the ${src} take's manifest lists no frames: give the take's own folder, not its record`);
  for (const s of plan.segments.filter((x) => x.kind === "footage" && x.src === src))
    if (!man.frames.some((f) => f[1] <= s.from + 0.5 && f[1] >= s.from - 30)) throw new Error(`the ${src} take has no frame drawn in the 30 s before ${s.from.toFixed(1)} s (row ${s.row}): that piece would show an older screen`);
}

// The covers: the product take's from its own edit, the demo take's from data/demo-covers.json.
const covers = { product: [], demo: [] };
const productEdit = join(SRC, "data", "product-edit.json");
if (existsSync(productEdit)) {
  const edit = read(productEdit);
  if (edit.take === P.startedAt) covers.product = edit.covers ?? [];
  else console.log(`data/product-edit.json is another take's edit (${edit.take}): its covers are not used. Cut the product video from this take first.`);
} else console.log("no data/product-edit.json: run product-cut.mjs on this product take first, so its covers (if any) are known");
const demoCovers = join(SRC, "data", "demo-covers.json");
if (existsSync(demoCovers)) {
  const file = read(demoCovers);
  if (file.take !== D.startedAt) throw new Error(`data/demo-covers.json belongs to the demo take started ${file.take}, and this one started ${D.startedAt}: delete the file or cut the take it belongs to`);
  covers.demo = file.covers ?? [];
}

const record = (m) => ({ kind: m.kind, base: m.base, viewport: m.viewport, keeper: m.keeper, startedAt: m.startedAt, frames: m.frames.length, marks: m.marks, scenes: m.scenes, shown: m.shown, links: m.links });
writeFileSync(join(SRC, "data", "demo-take.json"), `${JSON.stringify(record(D), null, 2)}\n`);
// The plan without its list of every line said (that list is only for the checks above).
const kept = Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "said"));
writeFileSync(join(SRC, "data", "demo-cut.json"), `${JSON.stringify({ file: FILE, ...kept, covers }, null, 2)}\n`);

const CUT = {
  dirs: { product: pathToFileURL(productDir).href.replace(/\/$/, ""), demo: pathToFileURL(demoDir).href.replace(/\/$/, "") },
  frames: { product: P.frames, demo: D.frames },
  taps: { product: P.marks.filter((m) => m.name === "tap"), demo: D.marks.filter((m) => m.name === "tap") },
  covers,
  viewport: P.viewport,
  plan: kept,
};
const besideFfmpeg = join(dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
const ffprobe = existsSync(besideFfmpeg) ? besideFfmpeg : "ffprobe";

await buildData({ offline: existsSync(join(SRC, "data", "live.json")) });
const browser = await launchChromium();
try {
  const context = await browser.newContext({ viewport: { width: SIZE.w, height: SIZE.h }, deviceScaleFactor: 1 });
  await context.addInitScript((cut) => {
    window.__CUT__ = cut;
  }, CUT);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${pathToFileURL(join(SRC, "demo.html")).href}?frames`);
  const total = await page.evaluate(() => window.__cut.ready.then(() => window.__cut.total));
  const seek = (t) => page.evaluate((x) => window.__cut.draw(x), t);
  // What the frame prints, at the title, in every row and at the end: never the earlier name.
  const looks = [0.2, ...plan.rows.map((r) => r.at + r.secs - 0.3), total - 0.2];
  for (const t of looks) {
    await seek(t);
    const words = await page.evaluate(() => document.body.innerText);
    if (earlier.test(words)) throw new Error(`the frame at ${t.toFixed(1)} s prints the earlier name`);
    if (/localhost|127\.0\.0\.1/i.test(words)) throw new Error(`the frame at ${t.toFixed(1)} s prints a local address`);
  }

  if (stillsDir) {
    mkdirSync(stillsDir, { recursive: true });
    // The title, each card, the start of every piece (where a cut lands), a moment into every caption, the end of
    // each row, and the end card.
    const moments = new Set([0.5, total - 0.5]);
    for (const s of plan.segments) if (s.kind === "card" || s.kind === "footage") moments.add(Number((s.at + Math.min(0.6, s.secs / 2)).toFixed(2)));
    for (const c of plan.captions) moments.add(Number((c.at + Math.min(1.5, c.secs / 2)).toFixed(2)));
    for (const r of plan.rows) moments.add(Number((r.at + r.secs - 0.2).toFixed(2)));
    // Each close-up: a moment in, and its last moment (what the crop holds when the page under it has moved).
    for (const z of plan.zooms) for (const at of [z.at + Math.min(1.2, (z.until - z.at) / 2), z.until - 0.15]) moments.add(Number(at.toFixed(2)));
    const list = [...moments].sort((a, b) => a - b);
    for (const t of list) {
      await seek(t);
      await page.screenshot({ path: join(stillsDir, `demo-${t.toFixed(1).padStart(6, "0")}s.png`) });
    }
    console.log(`${list.length} stills in ${stillsDir} (the cut is ${total.toFixed(1)} s)`);
  } else {
    const out = join(OUT, FILE);
    const enc = spawn(
      ffmpeg,
      [
        "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "pipe:0", "-y", "-an",
        "-vf", "scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
        "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-level:v", "4.2",
        "-r", String(FPS), "-fps_mode", "cfr", "-movflags", "+faststart", "-threads", "2", out,
      ],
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
    const p = Object.fromEntries(
      spawnSync(ffprobe, ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,profile,width,height,pix_fmt,color_space,avg_frame_rate,r_frame_rate,nb_read_frames:format=duration", "-of", "default=nw=1", out], { encoding: "utf8" })
        .stdout.split(/\r?\n/)
        .filter(Boolean)
        .map((line) => line.split("=")),
    );
    const audio = spawnSync(ffprobe, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", out], { encoding: "utf8" }).stdout.trim();
    console.log(
      `${FILE}: ${p.codec_name} ${p.profile}, ${p.width}x${p.height}, ${p.pix_fmt}, ${p.color_space}, ${p.avg_frame_rate} fps (${p.nb_read_frames} frames), ` +
        `${Number(p.duration).toFixed(2)} s, ${statSync(out).size.toLocaleString("en-US")} bytes, ${audio ? "HAS AUDIO" : "no audio track"}`,
    );
    if (audio || p.avg_frame_rate !== `${FPS}/1` || p.r_frame_rate !== `${FPS}/1`) throw new Error(`${FILE} is not a silent, constant ${FPS} fps file`);
  }
  await context.close();
  if (errors.length) throw new Error(errors.join("\n"));
} finally {
  await browser.close();
}

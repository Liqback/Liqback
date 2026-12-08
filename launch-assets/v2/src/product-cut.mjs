/**
 * Makes the product video from one take (product-take.mjs): the recorded frames inside the kit's frame, with
 * captions, the release marks, a ring on each tap, the take's clock, and a title card where the take is cut.
 *
 *   node launch-assets/v2/src/product-cut.mjs --take=<folder of the take> --ffmpeg=<path to ffmpeg.exe>
 *   node launch-assets/v2/src/product-cut.mjs --take=<folder> --stills=<folder>     PNGs at each step, to look at
 *   ... --size=1920x1080                                                            one size only
 *
 * THE EDIT is data/product-edit.json, and it belongs to one take (its `take` is that take's start time). When
 * it is missing, or is another take's (a retake), it is written anew from this take's marks and the script
 * says so: another take's times, captions and covers are never used. A new edit is: everything
 * from the loaded page to the claim countdown, a card for the wait, then from just before the claim opens
 * to the end. Every piece plays at the speed it was recorded (each output frame shows the screencast frame
 * that was on screen at that moment of the take); a cut is always a card that says how long was skipped.
 * Edit the file's `segments` to trim a wait: times are seconds on the take's clock (manifest.json marks).
 * `covers` in the same file, absent from a new edit, lists plain boxes drawn over one part of the page:
 * { from, to, x, y, w, h, why }, the take's clock and the take's pixels. Use one only for something that
 * must not be legible (the Dec 7 take's receipt printed the local build's address), and say so in the README.
 *
 * product.html draws any moment of the cut from a time; this script steps it one frame at a time and pipes
 * the screenshots to a full ffmpeg as H.264, with the same settings and colour handling as mp4.mjs
 * (yuv420p, constant 30 fps, faststart, no audio, BT.709).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildData, FILE_PREFIX, launchChromium, OUT, SRC } from "./lib.mjs";

const arg = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const take = arg("take");
const ffmpeg = arg("ffmpeg") ?? process.env.FFMPEG ?? "ffmpeg";
const stillsDir = arg("stills");
const only = arg("size");
if (!take) throw new Error("usage: product-cut.mjs --take=<folder of the take> [--ffmpeg=<ffmpeg.exe>] [--stills=<folder>] [--size=WxH]");
const FPS = 30;
const EDIT = join(SRC, "data", "product-edit.json");
const TAKE_RECORD = join(SRC, "data", "product-take.json");

const manifest = JSON.parse(readFileSync(join(take, "manifest.json"), "utf8"));
if (manifest.error) throw new Error(`the take ended in an error, so there is nothing to cut: ${manifest.error.split("\n")[0]}`);
const at = (name, n = 0) => {
  const m = manifest.marks.filter((x) => x.name === name)[n];
  if (!m) throw new Error(`the take has no "${name}" mark`);
  return m.t;
};
const tapAt = (label) => manifest.marks.find((x) => x.name === "tap" && label.test(x.label ?? ""))?.t;

/** How long a cut skipped, in the words the card shows. Never rounder than the truth by more than 20 s. */
function later(secs) {
  if (secs < 90) return `${Math.round(secs)} seconds later`;
  const mins = Math.round(secs / 60);
  return Math.abs(secs - mins * 60) <= 20 ? `${mins} minutes later` : `${Math.floor(secs / 60)} min ${Math.round(secs % 60)} s later`;
}

function defaultEdit() {
  const loaded = at("loaded");
  const pause = at("capture-paused");
  const resume = at("capture-resumed");
  const end = at("end");
  const amount = (manifest.shown.claimKey ?? "").replace(/^Claim\s*/, "");
  const wickTap = tapAt(/Scam Wick/) ?? at("wick-sent");
  return {
    about: "The cut of the take in product-take.json. Times are seconds on the take's clock. Pieces play at recorded speed; a card marks every cut.",
    take: manifest.startedAt,
    square: true,
    clockZero: loaded,
    segments: [
      { from: loaded, to: pause },
      { card: later(resume - pause), sub: "The cover window runs out. The keeper resolves the pool on-chain.", secs: 2.6, caption: "The claim opens when the <span class='orange'>window ends.</span>" },
      { from: resume, to: end },
    ],
    captions: [
      { at: loaded, text: "The real page, on a <span class='orange'>sandbox position.</span>" },
      { at: tapAt(/^Activate Liqback$/) ?? at("quoted"), text: "One tap: <span class='orange'>Activate Liqback.</span>" },
      { at: at("armed"), text: "Cover is armed at the <span class='orange'>liquidation price.</span>" },
      { at: wickTap, text: "A <span class='orange'>simulated wick</span> hits the line." },
      { at: at("locked"), text: "The payout <span class='orange'>locks at the touch.</span>" },
      { at: at("countdown"), text: "The claim opens when the <span class='orange'>window ends.</span>" },
      { at: resume, text: "The window ended. <span class='orange'>Claim.</span>" },
      { at: at("claimed"), text: amount ? `Claimed: <span class='orange'>${amount}</span> in test mUSDC.` : "Claimed, in <span class='orange'>test mUSDC.</span>" },
    ],
    steps: [
      { at: loaded, label: "01 Activate" },
      { at: wickTap, label: "02 Wick · simulated" },
      { at: at("countdown"), label: "03 Claim" },
    ],
    facts: [
      `<b>Recorded ${new Date(manifest.startedAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" })}</b> on a local build of the site.`,
      "Solana devnet. <b>Test mUSDC</b>, no real money.",
      "Sandbox pool: <b>the wick is simulated.</b>",
      "The cover, the settlement and the claim are devnet transactions.",
    ],
    note: "Real product footage at the speed it happened. Every cut is a card that says how long was skipped.",
  };
}

// An edit's times, captions and covers are one take's. On another take they would land in the wrong places
// (and carry that take's words), so another take's edit is never used: a new one is written from this take's
// marks. The earlier edit stays in git.
const earlier = existsSync(EDIT) ? JSON.parse(readFileSync(EDIT, "utf8")) : null;
if (!earlier || earlier.take !== manifest.startedAt) {
  if (earlier) {
    console.log(`data/product-edit.json was the edit of the take started ${earlier.take ?? "(not recorded)"}; this take started ${manifest.startedAt}, so a new edit is written from this take's marks.`);
    if (earlier.covers?.length) console.log(`  The earlier edit had ${earlier.covers.length} cover box(es). They are that take's and are NOT carried over: look at this take's receipt seconds before posting.`);
  }
  writeFileSync(EDIT, `${JSON.stringify(defaultEdit(), null, 2)}\n`);
  console.log(`wrote the default edit to ${EDIT}`);
}
const edit = JSON.parse(readFileSync(EDIT, "utf8"));
// Each card stands where the next piece of the take starts.
edit.segments.forEach((s, i) => {
  if (s.card) s.resumeAt = edit.segments[i + 1]?.from ?? edit.segments[i - 1]?.to ?? 0;
});
// The take's record that goes in the repo: the marks, what the page showed and the transaction links; not the frames.
writeFileSync(
  TAKE_RECORD,
  `${JSON.stringify({ base: manifest.base, viewport: manifest.viewport, keeper: manifest.keeper, startedAt: manifest.startedAt, frames: manifest.frames.length, marks: manifest.marks, shown: manifest.shown, links: manifest.links }, null, 2)}\n`,
);

const CUT = {
  dir: pathToFileURL(take).href.replace(/\/$/, ""),
  frames: manifest.frames,
  taps: manifest.marks.filter((m) => m.name === "tap"),
  viewport: manifest.viewport,
  edit,
};
const SIZES = [{ w: 1920, h: 1080 }, ...(edit.square ? [{ w: 1080, h: 1080 }] : [])].filter((s) => !only || only === `${s.w}x${s.h}`);
const fileName = (s) => `${FILE_PREFIX}-product-${s.w}x${s.h}.mp4`;
const besideFfmpeg = join(dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
const ffprobe = existsSync(besideFfmpeg) ? besideFfmpeg : "ffprobe";

await buildData({ offline: existsSync(join(SRC, "data", "live.json")) });
const browser = await launchChromium();
try {
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 1 });
    await context.addInitScript((cut) => {
      window.__CUT__ = cut;
    }, CUT);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${pathToFileURL(join(SRC, "product.html")).href}?frames`);
    const total = await page.evaluate(() => window.__cut.ready.then(() => window.__cut.total));
    const seek = (t) => page.evaluate((x) => window.__cut.draw(x), t);

    if (stillsDir) {
      mkdirSync(stillsDir, { recursive: true });
      // One still a little after each caption and each card starts, and the last frame.
      let acc = 0;
      const moments = [];
      for (const s of edit.segments) {
        const secs = s.card ? s.secs : s.to - s.from;
        if (s.card) moments.push(acc + 0.5);
        else for (const c of edit.captions) if (c.at >= s.from && c.at < s.to) moments.push(acc + (c.at - s.from) + Math.min(1.2, (s.to - c.at) / 2));
        acc += secs;
      }
      moments.push(total - 0.2);
      for (const t of moments) {
        await seek(t);
        await page.screenshot({ path: join(stillsDir, `product-${size.w}x${size.h}-${t.toFixed(1).padStart(6, "0")}s.png`) });
      }
      console.log(`${moments.length} stills for ${size.w}x${size.h} in ${stillsDir} (the cut is ${total.toFixed(1)} s)`);
    } else {
      const out = join(OUT, fileName(size));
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
        `${fileName(size)}: ${p.codec_name} ${p.profile}, ${p.width}x${p.height}, ${p.pix_fmt}, ${p.color_space}, ${p.avg_frame_rate} fps (${p.nb_read_frames} frames), ` +
          `${Number(p.duration).toFixed(2)} s, ${statSync(out).size.toLocaleString("en-US")} bytes, ${audio ? "HAS AUDIO" : "no audio track"}`,
      );
      if (audio || p.avg_frame_rate !== `${FPS}/1` || p.r_frame_rate !== `${FPS}/1`) throw new Error(`${fileName(size)} is not a silent, constant ${FPS} fps file`);
    }
    await context.close();
    if (errors.length) throw new Error(errors.join("\n"));
  }
} finally {
  await browser.close();
}

/**
 * Makes the launch cut: about half a minute for a muted feed, from the same two takes as the captioned demo
 * (product-take.mjs and demo-take.mjs). No new take, no server.
 *
 *   node launch-assets/v2/src/launch-cut.mjs --product=<product take folder> --demo=<demo take folder> --ffmpeg=<path to ffmpeg.exe>
 *   ... --plan              only print the cut list; no browser, no file
 *   ... --stills=<folder>   PNGs of every beat, shot and caption, in both sizes, to look at; no video
 *   ... --size=1080x1080    only that size (default: 1920x1080, then 1080x1080)
 *
 * WHAT IT SHOWS. Seven beats: the hook (type), one figure of Phoenix liquidations (type, over the strips of the
 * take's page that show it), one tap, the wick, the claim, a real Phoenix position, the end card. launch.html
 * draws any moment of it; this script steps it one frame at a time and pipes the screenshots to a full ffmpeg
 * as H.264 with the settings of demo-cut.mjs (yuv420p, constant 30 fps, faststart, no audio, BT.709, two threads).
 *
 * WHAT IS TRUE OF EVERY FRAME.
 * - The footage is the take's own frames at the speed they were recorded. It is cut for length (the bottom bar
 *   says so), and the wait for the cover window is cut and named on screen ("5 minutes later").
 * - A shot is one part of the page, enlarged (a rectangle in the take's pixels, below). Nothing is drawn inside
 *   it but the tap ring. The page's own "Simulated wick" label is inside the wick shot.
 * - Every amount in a caption is read from the take's record (`shown`): the premium paid, the payout locked,
 *   the amount claimed, the real position's premium. The script stops if the page's own claimed line does not
 *   hold both figures of the caption that quotes it.
 * - The Phoenix figure (fills and dollars in 24 h) is the one figure the record does not hold: it is on the
 *   status strip of the take's page, and that strip runs on screen under the type that quotes it. It is typed
 *   in STRIP below with the take it belongs to, and the script stops for any other take until STRIP is read
 *   again from that take's frames.
 * - It stops rather than print the earlier name, a local address, or a word the kit never uses.
 *
 * It writes data/launch-cut.json (the cut list of the video it made), never the frames.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { BANNED, later } from "./demo-plan.mjs";
import { buildData, config, EARLIER_NAME, FILE_PREFIX, launchChromium, OUT, SRC } from "./lib.mjs";

const args = process.argv.slice(2);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const productDir = arg("product");
const demoDir = arg("demo");
const ffmpeg = arg("ffmpeg") ?? process.env.FFMPEG ?? "ffmpeg";
const stillsDir = arg("stills");
const only = arg("size");
const planOnly = args.includes("--plan");
if (!productDir || !demoDir) throw new Error("usage: launch-cut.mjs --product=<product take folder> --demo=<demo take folder> [--ffmpeg=<ffmpeg.exe>] [--plan] [--stills=<folder>] [--size=WxH]");
const FPS = 30;
const SIZES = [{ w: 1920, h: 1080 }, { w: 1080, h: 1080 }].filter((s) => !only || only === `${s.w}x${s.h}`);
const fileOf = (s) => `${FILE_PREFIX}-launch-${s.w}x${s.h}.mp4`;
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

const P = read(join(productDir, "manifest.json"));
const D = read(join(demoDir, "manifest.json"));

/** What the status strip of the demo take's page read, in every frame of its home scene. See the header. */
const STRIP = { take: "2026-12-08T07:50:02.230Z", fills: 116, dollars: "$156.6K", read: "1:43 AM CST, Dec 8, 2026" };
if (D.startedAt !== STRIP.take) throw new Error(`STRIP in launch-cut.mjs was read from the demo take started ${STRIP.take}; this one started ${D.startedAt}. Read the status strip of this take's home frames and update STRIP (fills, dollars, when the keeper read them).`);

// ---- the takes' marks and figures ----
const amount = (words) => /\$[\d,]+(?:\.\d\d)?/.exec(words ?? "")?.[0] ?? null;
const need = (value, what) => {
  if (value === null || value === undefined) throw new Error(`the take does not hold ${what}`);
  return value;
};
const markOf = (man, name, label) => man.marks.find((m) => m.name === name && (!label || (m.label ?? "").startsWith(label)));
const at = (man, name, label) => need(markOf(man, name, label), `the mark "${name}${label ? ` ${label}` : ""}"`).t;

const premiumPaid = need(amount(P.shown?.premiumPaid), "the premium paid");
const locked = need(amount(P.shown?.counter), "the payout locked");
const claimed = need(amount(P.shown?.claimKey), "the amount claimed");
if (!/TRIGGERED/.test(P.shown?.lockedBanner ?? "")) throw new Error(`the product take's banner read "${P.shown?.lockedBanner}"`);
if (!(P.shown?.claimedLine ?? "").includes(claimed) || !(P.shown?.claimedLine ?? "").includes(premiumPaid)) throw new Error(`the page's claimed line ("${P.shown?.claimedLine}") does not hold both ${claimed} and ${premiumPaid}`);
if (!P.shown?.simulatedWick) throw new Error("the product take does not record the page's simulated-wick label");
const realTitle = need(D.shown?.realTitle, "the real position's title");
const realPaid = need(amount(D.shown?.realPremiumPaid), "the real position's premium paid");
if (!D.scenes?.real?.ok) throw new Error("the demo take's real-trader scene did not complete");

const tapActivate = at(P, "tap", "Activate");
const armed = at(P, "armed");
const tapWick = at(P, "tap", "Simulate");
const wickSent = at(P, "wick-sent");
const lockedAt = at(P, "locked");
const paused = at(P, "capture-paused");
const resumed = at(P, "capture-resumed");
const tapClaim = at(P, "tap", "Claim");
const claimedAt = at(P, "claimed");
const home = at(D, "home");
const realLoaded = at(D, "real-loaded");
const realQuoted = at(D, "real-quoted");
const tapRealActivate = at(D, "tap", "Activate");
const poolOpen = at(D, "pool-open");

// ---- the parts of the page a shot shows: x, y and width in the take's pixels (1280 x 900); the height follows
// from the panel (L: 1180 x 900 in the wide cut, S: 1020 x 660 in the square one) ----
const CARD = { L: { x: 748, y: 252, w: 500 }, S: { x: 745, y: 280, w: 535 } }; // the cover card: you get, you pay, the key
const REALCARD = { L: { x: 748, y: 205, w: 500 }, S: { x: 745, y: 215, w: 535 } }; // the same card on the real position (it stands higher)
const POLICY = { L: { x: 762, y: 176, w: 500 }, S: { x: 690, y: 176, w: 580 } }; // the armed / claimable policy on that card
const WIDE = { L: { x: 70, y: 92, w: 1060 }, S: { x: 60, y: 215, w: 1080 } }; // the page as it scrolls to the chart
const WICK = { L: { x: 590, y: 196, w: 630 }, S: { x: 560, y: 196, w: 660 } }; // the wick itself, down to the liquidation line, with the position's liq price over it
const BANNER = { L: { x: 74, y: 66, w: 500 }, S: { x: 70, y: 70, w: 560 } }; // "Simulated wick", the triggered banner, the locked payout
const POSITION = { L: { x: 60, y: 118, w: 700 }, S: { x: 60, y: 118, w: 860 } }; // the position card: its source badge, title and prices
const POOLPOLICY = { L: { x: 675, y: 305, w: 520 }, S: { x: 640, y: 310, w: 600 } }; // the policy on the real pool's own page

const orange = (words) => `<span class='orange'>${words}</span>`;
const recorded = new Date(P.startedAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" });
const wait = later(resumed - paused);

const beats = [];
let clock = 0;
const push = (beat) => {
  beat.at = clock;
  if (beat.pieces) {
    for (const p of beat.pieces) {
      p.at = clock;
      clock += p.secs;
    }
    beat.secs = clock - beat.at;
    for (const c of beat.captions) c.at = c.piece === undefined ? beat.at : beat.pieces[c.piece].at + (c.after ?? 0);
  } else clock += beat.secs;
  beats.push(beat);
};
const piece = (src, from, to, rect) => ({ src, from, secs: to - from, rect });

push({ kind: "type", name: "The hook", secs: 1.5, bg: "dark", big: "You were right about the trade." });
push({ kind: "type", name: "The hook", secs: 1.9, bg: "orange", big: "One wick liquidated you anyway." });
push({
  kind: "type",
  name: "The stakes",
  secs: 3.6,
  bg: "dark",
  fact: true,
  eyebrow: "Phoenix perps · mainnet · last 24 hours",
  big: `${orange(String(STRIP.fills))} liquidation fills.`,
  mid: `${STRIP.dollars} liquidated in 24 hours.`,
  bands: [
    { src: "demo", from: home + 0.6, rect: { x: 496, y: 1, w: 350, h: 22 }, out: { L: 1080, S: 900 } },
    { src: "demo", from: home + 0.6, rect: { x: 40, y: 684, w: 800, h: 40 }, out: { L: 1500, S: 1000 } },
  ],
  source: `Phoenix mainnet data, as the ${config.name} page shows it in this recording. <b>Read ${STRIP.read}.</b>`,
});
push({
  kind: "shot",
  name: "One tap",
  tags: ["Sandbox position", "Test money"],
  pieces: [piece("product", tapActivate - 0.95, tapActivate + 0.85, CARD), piece("product", armed - 0.5, armed + 2.1, POLICY)],
  captions: [
    { piece: 0, html: "One tap.", sub: "A 25x SOL long on the sandbox. Cover for the next 5 minutes." },
    { piece: 1, after: 0.5, html: `One tap. ${orange(`${premiumPaid}.`)}`, sub: "Premium paid. Cover is armed at the liquidation price." },
  ],
});
push({
  kind: "shot",
  name: "The wick",
  tags: ["Simulated wick", "Sandbox position"],
  pieces: [piece("product", tapWick - 0.4, wickSent + 0.1, POLICY), piece("product", wickSent + 0.1, wickSent + 1.0, WIDE), piece("product", wickSent + 1.0, lockedAt - 0.3, WICK), piece("product", lockedAt - 0.3, lockedAt + 3.7, BANNER)],
  captions: [
    { piece: 0, html: "Then the wick hits.", sub: "This one is simulated, and the page says so." },
    { piece: 3, after: 0.3, html: `Liquidated. ${orange(`${locked} locked.`)}`, sub: "The payout locks at the touch. You claim it when the window ends." },
  ],
});
push({
  kind: "shot",
  name: "The claim",
  chip: wait,
  tags: ["Simulated wick", "Test mUSDC · devnet"],
  pieces: [piece("product", tapClaim - 0.8, claimedAt + 2.1, POLICY)],
  captions: [
    { piece: 0, html: "The window ends. Claim.", sub: `${wait[0].toUpperCase()}${wait.slice(1)}: the wait is cut, not sped up.` },
    { piece: 0, after: claimedAt - (tapClaim - 0.8), html: `${orange(`${premiumPaid} in.`)} ${claimed} claimed.`, sub: "Test mUSDC on Solana devnet. The wick was simulated." },
  ],
});
push({
  kind: "shot",
  name: "A real Phoenix position",
  tags: ["Position: Phoenix mainnet, read-only", "Cover pool: devnet · test money"],
  pieces: [
    piece("demo", realLoaded + 0.1, realLoaded + 2.1, POSITION),
    piece("demo", realQuoted + 0.1, Math.min(realQuoted + 1.7, tapRealActivate - 0.2), REALCARD),
    piece("demo", poolOpen + 0.1, poolOpen + 1.7, POOLPOLICY),
  ],
  captions: [
    { piece: 0, html: "Works on real Phoenix positions.", sub: `A public trader's ${realTitle}, read live from mainnet.` },
    { piece: 2, html: orange(`Cover armed for ${realPaid}.`), sub: "A real pool on devnet, paid in test mUSDC. No simulator on this one." },
  ],
});
push({ kind: "end", name: "The end card", secs: 4.2 });

const plan = {
  total: clock,
  beats,
  note: `Real product footage at the speed it happened, cut for length. Recorded ${recorded} on a local test build of the site.`,
  noteShort: `Real footage · recorded ${recorded} · local test build`,
  facts: [`<b>Recorded ${recorded}</b> on a local test build of the site.`, "Solana devnet. <b>Test mUSDC</b>, no real money."],
  endLine: `Try it with ${orange("free test money.")} No wallet needed.`,
  takes: { product: P.startedAt, demo: D.startedAt },
  amounts: { premiumPaid, locked, claimed, realPaid, strip: STRIP },
};

// ---- checks on every word the cut prints ----
const plain = (html) => String(html ?? "").replace(/<[^>]+>/g, "");
const said = [plan.note, plan.noteShort, plan.endLine, ...plan.facts, ...beats.flatMap((b) => [b.big, b.mid, b.eyebrow, b.source, b.chip, ...(b.tags ?? []), ...(b.captions ?? []).flatMap((c) => [c.html, c.sub])])].filter(Boolean).map(plain);
const earlier = new RegExp(EARLIER_NAME, "i");
for (const line of said) {
  if (earlier.test(line)) throw new Error(`a line of the cut prints the earlier name: "${line}"`);
  if (BANNED.test(line)) throw new Error(`a line of the cut uses a word the kit never uses: "${line}"`);
}
if (plan.total < 28 || plan.total > 40) throw new Error(`the cut is ${plan.total.toFixed(1)} s; it should be 30 to 40 s`);
for (const b of beats) for (const p of b.pieces ?? []) if (p.secs < 0.7) throw new Error(`a shot of "${b.name}" is ${p.secs.toFixed(2)} s: too short to read`);

console.log(`the launch cut: ${plan.total.toFixed(1)} s, ${beats.length} beats`);
for (const b of beats) {
  console.log(`  ${b.at.toFixed(1).padStart(5)} s  ${b.secs.toFixed(1).padStart(4)} s  ${b.kind.padEnd(4)}  ${b.name}${b.big ? `: ${plain(b.big)}` : ""}${b.chip ? `  [${b.chip}]` : ""}`);
  for (const p of b.pieces ?? []) console.log(`           shot ${p.src} ${p.from.toFixed(2)} to ${(p.from + p.secs).toFixed(2)} (${p.secs.toFixed(2)} s)`);
  for (const c of b.captions ?? []) console.log(`           ${c.at.toFixed(1).padStart(5)} s  ${plain(c.html)}  /  ${c.sub}`);
}
if (planOnly) process.exit(0);

for (const [src, man] of [["product", P], ["demo", D]]) {
  if (!Array.isArray(man.frames) || !man.frames.length) throw new Error(`the ${src} take's manifest lists no frames: give the take's own folder, not its record`);
  const shots = [...beats.flatMap((b) => b.pieces ?? []), ...beats.flatMap((b) => b.bands ?? [])].filter((x) => x.src === src);
  for (const s of shots) if (!man.frames.some((f) => f[1] <= s.from + 0.2 && f[1] >= s.from - 2)) throw new Error(`the ${src} take has no frame drawn in the 2 s before ${s.from.toFixed(1)} s: that shot would show an older screen`);
}

const CUT = {
  dirs: { product: pathToFileURL(productDir).href.replace(/\/$/, ""), demo: pathToFileURL(demoDir).href.replace(/\/$/, "") },
  frames: { product: P.frames, demo: D.frames },
  taps: { product: P.marks.filter((m) => m.name === "tap"), demo: D.marks.filter((m) => m.name === "tap") },
  viewport: P.viewport,
  plan,
};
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
    await page.goto(`${pathToFileURL(join(SRC, "launch.html")).href}?frames`);
    const total = await page.evaluate(() => window.__cut.ready.then(() => window.__cut.total));
    const seek = (t) => page.evaluate((x) => window.__cut.draw(x), t);
    // What the frame prints, in every beat: never the earlier name or a local address, and no caption cut off.
    for (const b of beats) {
      for (const t of [b.at + 0.1, b.at + b.secs - 0.1, ...(b.captions ?? []).map((c) => c.at + 0.1)]) {
        await seek(t);
        const words = await page.evaluate(() => document.body.innerText);
        if (earlier.test(words)) throw new Error(`the frame at ${t.toFixed(1)} s prints the earlier name`);
        if (/localhost|127\.0\.0\.1/i.test(words)) throw new Error(`the frame at ${t.toFixed(1)} s prints a local address`);
        const clipped = await page.evaluate(() => {
          const full = [...document.querySelectorAll(".full")].find((el) => !el.hidden);
          if (full) return [...full.children].some((el) => el.getBoundingClientRect().left < 0 || el.getBoundingClientRect().right > window.innerWidth) || full.scrollHeight > full.clientHeight + 12;
          const cap = document.getElementById("cap");
          const side = cap.parentElement.getBoundingClientRect();
          const last = document.getElementById("tags").getBoundingClientRect();
          return cap.offsetHeight > window.__cut.capMax || cap.scrollWidth > cap.clientWidth + 2 || last.bottom > side.bottom + 1;
        });
        if (clipped) throw new Error(`${size.w}x${size.h}: the type at ${t.toFixed(1)} s does not fit its box`);
      }
    }

    if (stillsDir) {
      mkdirSync(stillsDir, { recursive: true });
      const moments = new Set([total - 0.5]);
      for (const b of beats) {
        moments.add(Number((b.at + Math.min(0.9, b.secs / 2)).toFixed(2)));
        for (const p of b.pieces ?? []) {
          moments.add(Number((p.at + 0.06).toFixed(2)));
          moments.add(Number((p.at + p.secs - 0.15).toFixed(2)));
        }
        for (const c of b.captions ?? []) moments.add(Number((c.at + 0.6).toFixed(2)));
      }
      const list = [...moments].filter((t) => t < total).sort((a, b) => a - b);
      for (const t of list) {
        await seek(t);
        await page.screenshot({ path: join(stillsDir, `launch-${size.w}x${size.h}-${t.toFixed(2).padStart(5, "0")}s.png`) });
      }
      console.log(`${list.length} stills at ${size.w}x${size.h} in ${stillsDir} (the cut is ${total.toFixed(1)} s)`);
    } else {
      const file = fileOf(size);
      const out = join(OUT, file);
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
        `${file}: ${p.codec_name} ${p.profile}, ${p.width}x${p.height}, ${p.pix_fmt}, ${p.color_space}, ${p.avg_frame_rate} fps (${p.nb_read_frames} frames), ` +
          `${Number(p.duration).toFixed(2)} s, ${statSync(out).size.toLocaleString("en-US")} bytes, ${audio ? "HAS AUDIO" : "no audio track"}`,
      );
      if (audio || p.avg_frame_rate !== `${FPS}/1` || p.r_frame_rate !== `${FPS}/1`) throw new Error(`${file} is not a silent, constant ${FPS} fps file`);
    }
    await context.close();
    if (errors.length) throw new Error(errors.join("\n"));
  }
  if (!stillsDir) writeFileSync(join(SRC, "data", "launch-cut.json"), `${JSON.stringify({ files: SIZES.map(fileOf), ...plan }, null, 2)}\n`);
} finally {
  await browser.close();
}

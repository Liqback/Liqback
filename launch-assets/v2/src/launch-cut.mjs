/**
 * Makes the launch cut: about half a minute for a muted feed, from the same two takes as the captioned demo
 * (product-take.mjs and demo-take.mjs). No new take, no server.
 *
 *   node launch-assets/v2/src/launch-cut.mjs --product=<product take folder> --demo=<demo take folder> --ffmpeg=<path to ffmpeg.exe>
 *   ... --plan              only print the cut list; no browser, no file
 *   ... --stills=<folder>   PNGs of every beat, shot and caption, in both sizes, to look at; no video
 *   ... --size=1080x1080    only that size (default: 1920x1080, then 1080x1080)
 *   ... --voice=<folder>    also a voiced copy of each size (liqback-launch-voiced-WxH.mp4), from a narration
 *                           folder (durations.json and its WAVs): each line placed on what it names (see VOICE
 *                           below); the silent files stay the default, for muted feeds
 *
 * WHAT IT SHOWS. Seven beats: the hook (type), one figure of Phoenix liquidations (type, over the strips of the
 * take's page that show it), one tap, the wick, the claim, a real Phoenix position, the end card. launch.html
 * draws any moment of it; this script steps it one frame at a time and pipes the screenshots to a full ffmpeg
 * as H.264 (yuv420p, constant 60 fps, faststart, no audio, BT.709, two threads). The footage was recorded at
 * about 30 frames a second and plays at that speed; the 60 are for the camera, the type and the transitions.
 *
 * HOW IT MOVES (launch.html holds the motion itself; this list says which join is which).
 * - Between two shots: a dissolve (0.4 s), unless the shot says `join: "move"`: then the footage runs on
 *   without a cut and the camera travels from the one part of the page to the other (0.7 s). Only shots that
 *   are the same footage at the same scroll position can be joined that way.
 * - Between two beats: the same dissolve, or the same camera move when the footage runs on, unless the beat
 *   says `join: "wipe"`: an orange sheet crosses the middle of the frame and the next beat is there when it has
 *   passed. The end card always arrives that way.
 * - A figure in a caption is marked with fig(): it lands a beat after its sentence. It is never counted up.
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
import { addVoice, buildData, config, EARLIER_NAME, FILE_PREFIX, launchChromium, OUT, readVoice, SRC } from "./lib.mjs";

const args = process.argv.slice(2);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const productDir = arg("product");
const demoDir = arg("demo");
const ffmpeg = arg("ffmpeg") ?? process.env.FFMPEG ?? "ffmpeg";
const stillsDir = arg("stills");
const only = arg("size");
const planOnly = args.includes("--plan");
const voiceDir = arg("voice");
if (!productDir || !demoDir) throw new Error("usage: launch-cut.mjs --product=<product take folder> --demo=<demo take folder> [--ffmpeg=<ffmpeg.exe>] [--plan] [--stills=<folder>] [--size=WxH]");
const FPS = 60;
const SIZES = [{ w: 1920, h: 1080 }, { w: 1080, h: 1080 }].filter((s) => !only || only === `${s.w}x${s.h}`);
const fileOf = (s) => `${FILE_PREFIX}-launch-${s.w}x${s.h}.mp4`;
const voicedOf = (s) => `${FILE_PREFIX}-launch-voiced-${s.w}x${s.h}.mp4`;
const posterOf = (s) => `${FILE_PREFIX}-launch-poster-${s.w}x${s.h}.png`;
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
const CARD = { L: { x: 736, y: 262, w: 540 }, S: { x: 745, y: 280, w: 535 } }; // the cover card: you get, you pay, the key and the line under it
// The two real-position cards stand beside another column of the page (the home hero, the pool's resolution proof):
// any crop wide enough for the 1x cap takes in half-words of it, so these two are framed on the card alone and
// enlarged further (about 2x in the wide cut, 1.8x in the square); `exact` keeps them as drawn and says why.
const REALCARD = { L: { x: 700, y: 105, w: 580 }, S: { x: 700, y: 95, w: 580 }, exact: "the real position's cover card, framed clear of the hero beside it" }; // the same card on the real position (it stands higher)
const POLICY = { L: { x: 762, y: 176, w: 500 }, S: { x: 690, y: 176, w: 580 } }; // the armed / claimable policy on that card
const WIDE = { L: { x: 70, y: 92, w: 1060 }, S: { x: 60, y: 215, w: 1080 } }; // the page as it scrolls to the chart
const WICK = { L: { x: 590, y: 196, w: 630 }, S: { x: 560, y: 196, w: 660 } }; // the wick itself, down to the liquidation line, with the position's liq price over it
const BANNER = { L: { x: 74, y: 66, w: 500 }, S: { x: 70, y: 70, w: 560 } }; // "Simulated wick", the triggered banner, the locked payout
const POSITION = { L: { x: 60, y: 118, w: 700 }, S: { x: 60, y: 118, w: 860 } }; // the position card: its source badge, title and prices
const POOLPOLICY = { L: { x: 718, y: 283, w: 562 }, S: { x: 718, y: 315, w: 562 }, exact: "the real pool's armed policy, framed clear of the resolution proof beside it" }; // the policy on the real pool's own page

// ---- how far a take's pixels are enlarged: a take recorded at 1x (no "scale" in its record) is never shown
// more than MAX_UP times its own pixels, drift included, so a close-up of it widens until it holds. Takes at 2x
// keep every close-up as drawn. The panel is 1154 x 880 px on screen in the wide cut, 1008 x 652 in the square.
const MAX_UP = 1.6;
const PANEL_OUT = { L: { w: 1154, h: 880 }, S: { w: 1008, h: 652 } };
const scaleOf = (src) => (src === "demo" ? D : P).scale ?? 1;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const capped = [];
const capRect = (src, given) => {
  const { exact, ...rect } = given;
  const s = scaleOf(src);
  if (s >= 2) return rect;
  if (exact) {
    for (const [fmt, r] of Object.entries(rect)) capped.push(`${src} ${fmt} ${r.w} px wide kept (${(PANEL_OUT[fmt].w / (r.w * s)).toFixed(2)}x): ${exact}`);
    return rect;
  }
  const out = {};
  for (const [fmt, r] of Object.entries(rect)) {
    const { w: pw, h: ph } = PANEL_OUT[fmt];
    const w = Math.round(Math.min(1280, (900 * pw) / ph, Math.max(r.w, (pw * 1.02) / (MAX_UP * s))));
    const h0 = (r.w * ph) / pw;
    const h = (w * ph) / pw;
    out[fmt] = { x: Math.round(clamp(r.x + (r.w - w) / 2, 0, 1280 - w)), y: Math.round(clamp(r.y + (h0 - h) / 2, 0, 900 - h)), w };
    if (w > r.w) capped.push(`${src} ${fmt} ${r.w} -> ${Math.round(w)} px wide`);
  }
  return out;
};
const capBand = (band) => {
  const s = scaleOf(band.src);
  if (s >= 2) return band;
  const out = Object.fromEntries(Object.entries(band.out).map(([fmt, o]) => [fmt, Math.min(o, Math.round(band.rect.w * s * MAX_UP))]));
  for (const fmt of Object.keys(out)) if (out[fmt] < band.out[fmt]) capped.push(`${band.src} strip ${fmt} ${band.out[fmt]} -> ${out[fmt]} px on screen`);
  return { ...band, out };
};

const orange = (words) => `<span class='orange'>${words}</span>`;
/** A figure: it lands as one, a beat after the words before it. */
const fig = (words, colour = "orange") => `<span class='${colour} fig'>${words}</span>`;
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
    // A caption keyed to a shot starts as the picture starts to change to it (a dissolve half its length early,
    // a camera move half of its, a wipe once the sheet covers the frame), so the words and the picture arrive
    // together; the caption before has left by then. One with `after` waits that long into its shot.
    const lead = (i) => {
      const join = i === 0 ? beat.join ?? "fade" : beat.pieces[i].join ?? "fade";
      return join === "move" ? 0.35 : join === "wipe" ? 0 : 0.2;
    };
    for (const c of beat.captions) c.at = c.piece === undefined ? beat.at : c.after === undefined ? beat.pieces[c.piece].at - lead(c.piece) : beat.pieces[c.piece].at + c.after;
  } else clock += beat.secs;
  beats.push(beat);
};
const piece = (src, from, to, rect, join) => ({ src, from, secs: to - from, rect: capRect(src, rect), ...(join ? { join } : {}) });

push({ kind: "type", name: "The hook", secs: 1.8, bg: "dark", big: "You were right about the trade." });
// Long enough for its spoken line (2.25 s, with a pause after "One wick"), which starts 0.15 s in.
push({ kind: "type", name: "The hook", secs: 2.45, bg: "orange", big: "One wick liquidated you anyway." });
push({
  kind: "type",
  name: "The stakes",
  // Held for its spoken line (5.0 s), which starts 0.25 s in.
  secs: 5.8,
  bg: "dark",
  fact: true,
  eyebrow: "Phoenix perps · mainnet",
  big: `${fig(String(STRIP.fills))} liquidation fills`,
  mid: "on Phoenix in the last 24 hours.",
  bands: [
    { src: "demo", from: home + 0.6, rect: { x: 496, y: 1, w: 350, h: 22 }, out: { L: 1080, S: 900 } },
    { src: "demo", from: home + 0.6, rect: { x: 40, y: 684, w: 800, h: 40 }, out: { L: 1500, S: 1000 } },
  ].map(capBand),
  source: `Phoenix mainnet data, as the ${config.name} page shows it in this recording. <b>Read ${STRIP.read}.</b>`,
});
push({
  kind: "shot",
  name: "One tap",
  tags: ["Sandbox position", "Test money"],
  // The second shot runs on, without a cut, into the wick beat's first: the armed policy until the next tap.
  // The tap, the page opening the pool, then the armed policy from the moment it shows: as long as the
  // spoken line (4.0 s) needs.
  pieces: [piece("product", tapActivate - 0.95, tapActivate + 1.2, CARD), piece("product", armed + 0.1, tapWick - 0.4, POLICY)],
  captions: [
    { piece: 0, html: "One tap.", sub: "A 25x SOL long on the sandbox. Cover for the next 5 minutes." },
    { piece: 1, html: `One tap. ${fig(premiumPaid)} covers your position.`, sub: "Premium paid. Cover is armed at the liquidation price." },
  ],
});
push({
  kind: "shot",
  name: "The wick",
  join: "move",
  tags: ["Simulated wick", "Sandbox position"],
  // The page scrolls by itself twice in these four seconds (to the chart as the wick is sent, to the banner as
  // the payout locks): those two joins are dissolves. Between them it stands still, and the camera closes in.
  pieces: [
    piece("product", tapWick - 0.4, wickSent + 0.1, POLICY),
    piece("product", wickSent + 0.1, wickSent + 0.95, WIDE),
    piece("product", wickSent + 0.95, lockedAt - 0.3, WICK, "move"),
    piece("product", lockedAt - 0.1, lockedAt + 3.7, BANNER),
  ],
  captions: [
    { piece: 0, html: "Then the wick hits.", sub: "This one is simulated, and the page says so." },
    { piece: 1, html: "Liquidated.", sub: "This one is simulated, and the page says so." },
    { piece: 3, html: `Liquidated. But your ${config.name} locks ${fig(`${locked}.`)}`, sub: "The payout locks at the touch. You claim it when the window ends." },
  ],
});
push({
  kind: "shot",
  name: "The claim",
  chip: wait,
  tags: ["Simulated wick", "Test mUSDC · devnet"],
  // Held 1.3 s on the claimed line, so the next line of the voice follows closely.
  pieces: [piece("product", tapClaim - 0.6, claimedAt + 1.3, POLICY)],
  captions: [
    { piece: 0, html: "The window ends. Claim.", sub: `${wait[0].toUpperCase()}${wait.slice(1)}: the wait is cut, not sped up.` },
    { piece: 0, after: claimedAt - (tapClaim - 0.6), html: `${fig(`${premiumPaid} in.`)} ${fig(`${claimed} claimed.`, "")}`, sub: "Test mUSDC on Solana devnet. The wick was simulated." },
  ],
});
push({
  kind: "shot",
  name: "A real Phoenix position",
  join: "wipe",
  tags: ["Position: Phoenix mainnet, read-only", "Cover pool: devnet · test money"],
  pieces: [
    piece("demo", realLoaded + 0.1, realLoaded + 1.6, POSITION),
    piece("demo", realQuoted + 0.1, Math.min(realQuoted + 1.7, tapRealActivate - 0.2), REALCARD),
    piece("demo", poolOpen + 0.1, poolOpen + 2.5, POOLPOLICY),
  ],
  captions: [
    { piece: 0, html: "Works on real Phoenix positions.", sub: `A public trader's ${realTitle}, read live from mainnet.` },
    // On the cover card, whose price is the premium the take then paid (the pool's policy after it shows it paid).
    { piece: 1, html: `${orange("Cover your position for just")} ${fig(`${realPaid}.`)}`, sub: "A real pool on devnet, paid in test mUSDC. No simulator on this one." },
  ],
});
// Long enough for the last spoken line (3.9 s), which starts once the mark and the wordmark have landed.
push({ kind: "end", name: "The end card", secs: 5.4 });

// ---- VOICE: where each narrated line starts, on what it names. "One tap" on the tap; the payout's amount as
// its figure lands; "you claim it" on the claim; the last line once the end card's mark has landed. ----
const voice = voiceDir ? readVoice(ffmpeg, voiceDir) : null;
let voiceLines = null;
if (voice) {
  const [hookA, hookB, stakesBeat, tapBeat, wickBeat, claimBeat, realBeat, endBeat] = beats;
  const tapVideo = tapBeat.pieces[0].at + (tapActivate - tapBeat.pieces[0].from);
  const at = [
    ["1a", hookA.at + 0.12],
    ["1b", hookB.at + 0.15],
    ["2", stakesBeat.at + 0.25],
    ["3", tapVideo - 0.45], // "One tap." on the tap
    ["4a", wickBeat.captions[0].at - 0.05],
    ["4b", wickBeat.pieces[1].at - 0.1], // "Your position?" as the wick falls, "Liquidated." on the liquidated chart; "locks $500.42" on the banner
    ["5", claimBeat.pieces[0].at - 0.25],
    ["6", realBeat.at - 0.75], // just ahead of the orange wipe, so it follows the claim line closely
    ["6b", realBeat.captions[1].at + 0.15], // on the cover card and its $5.00
    ["7", endBeat.at + 0.9],
  ];
  voiceLines = at.map(([key, t]) => {
    if (!voice[key]) throw new Error(`the voice folder has no line ${key}`);
    return { key, at: Number(t.toFixed(3)), secs: voice[key].secs, file: voice[key].file, caption: voice[key].caption };
  });
  voiceLines.forEach((l, i) => {
    const next = voiceLines[i + 1];
    if (next && l.at + l.secs > next.at - 0.1) throw new Error(`voice line ${l.key} (${l.secs.toFixed(2)} s from ${l.at.toFixed(2)} s) runs into line ${next.key} at ${next.at.toFixed(2)} s`);
  });
  if (voiceLines.at(-1).at + voiceLines.at(-1).secs > clock - 0.5) throw new Error("the last voice line runs past the end of the cut");
}

const plan = {
  total: clock,
  beats,
  note: `Real product footage at the speed it happened, cut for length. Recorded ${recorded} on a local test build of the site.`,
  noteShort: `Real footage · recorded ${recorded} · local test build`,
  facts: [`<b>Recorded ${recorded}</b> on a local test build of the site.`, "Solana devnet. <b>Test mUSDC</b>, no real money."],
  endLine: `Try it with ${orange("free test money.")} No wallet needed.`,
  takes: { product: P.startedAt, demo: D.startedAt },
  amounts: { premiumPaid, locked, claimed, realPaid, strip: STRIP },
  scales: { product: scaleOf("product"), demo: scaleOf("demo") },
  capped,
  voice: voiceLines ? voiceLines.map((l) => ({ ...l, file: l.file.replace(/^.*[\\/]/, "") })) : null,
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
let before = null;
for (const b of beats) {
  for (const [i, p] of (b.pieces ?? []).entries()) {
    if (p.secs < 0.7) throw new Error(`a shot of "${b.name}" is ${p.secs.toFixed(2)} s: too short to read`);
    const join = i === 0 ? b.join : p.join;
    if (join === "move" && (!before || before.src !== p.src || Math.abs(before.from + before.secs - p.from) > 0.001)) throw new Error(`a shot of "${b.name}" is joined by a camera move, but it is not the footage running on from the shot before it`);
    before = p;
  }
}

console.log(`the launch cut: ${plan.total.toFixed(1)} s, ${beats.length} beats`);
if (capped.length) console.log(`  close-ups of a 1x take held to ${MAX_UP}x its pixels: ${capped.join("; ")}`);
for (const l of voiceLines ?? []) console.log(`  voice ${l.key.padEnd(3)} ${l.at.toFixed(2).padStart(6)} s  ${l.secs.toFixed(2)} s  ${l.caption}`);
for (const b of beats) {
  console.log(`  ${b.at.toFixed(1).padStart(5)} s  ${b.secs.toFixed(1).padStart(4)} s  ${b.kind.padEnd(4)}  ${b.name}${b.big ? `: ${plain(b.big)}` : ""}${b.chip ? `  [${b.chip}]` : ""}${b.join ? `  (arrives by ${b.join})` : ""}`);
  for (const p of b.pieces ?? []) console.log(`           shot ${p.src} ${p.from.toFixed(2)} to ${(p.from + p.secs).toFixed(2)} (${p.secs.toFixed(2)} s)${p.join ? `, joined by a camera ${p.join}` : ""}`);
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
    // What the frame holds, shown or waiting its turn: never the earlier name or a local address. And what the
    // page itself found when it set the type: a caption or a card that does not fit its box.
    const words = await page.evaluate(() => document.querySelector(".frame").textContent);
    if (earlier.test(words)) throw new Error("the frame holds the earlier name");
    if (/localhost|127\.0\.0\.1/i.test(words)) throw new Error("the frame holds a local address");
    const problems = await page.evaluate(() => window.__cut.problems);
    if (problems.length) throw new Error(`${size.w}x${size.h}: ${problems.join("; ")}`);

    if (stillsDir) {
      mkdirSync(stillsDir, { recursive: true });
      // Every beat, shot and caption once it stands, and every join half way through.
      const moments = new Set([total - 0.5]);
      const add = (t) => moments.add(Number(t.toFixed(2)));
      for (const b of beats) {
        add(b.at + Math.min(0.9, b.secs / 2));
        add(b.at);
        add(b.at + 0.2);
        add(b.at + b.secs - 0.25);
        for (const p of b.pieces ?? []) {
          add(p.at);
          add(p.at + 0.3);
          add(p.at + p.secs - 0.3);
        }
        for (const c of b.captions ?? []) {
          add(c.at + 0.25);
          add(c.at + 0.5);
          add(c.at + 1.1);
        }
      }
      const list = [...moments].filter((t) => t < total).sort((a, b) => a - b);
      for (const t of list) {
        await seek(t);
        await page.screenshot({ path: join(stillsDir, `launch-${size.w}x${size.h}-${t.toFixed(2).padStart(5, "0")}s.png`) });
      }
      console.log(`${list.length} stills at ${size.w}x${size.h} in ${stillsDir} (the cut is ${total.toFixed(1)} s)`);
    } else {
      // The poster for upload thumbnails: the orange card, once its line stands.
      const hook2 = beats.find((b) => b.kind === "type" && b.bg === "orange");
      await seek(hook2.at + Math.min(1.2, hook2.secs - 0.3));
      await page.screenshot({ path: join(OUT, posterOf(size)) });
      const file = fileOf(size);
      const out = join(OUT, file);
      const enc = spawn(
        ffmpeg,
        [
          "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "pipe:0", "-y", "-an",
          "-vf", "scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
          "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-profile:v", "high", "-level:v", "4.2",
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
      if (voiceLines) {
        const voiced = join(OUT, voicedOf(size));
        const heard = addVoice({ ffmpeg, video: out, lines: voiceLines, total, out: voiced });
        console.log([`${voicedOf(size)}: ${voiceLines.length} lines, measured ${heard.measured} LUFS, brought to -16, ${statSync(voiced).size.toLocaleString("en-US")} bytes`, ...heard.volume, ...heard.silence].join("\n"));
      }
    }
    await context.close();
    if (errors.length) throw new Error(errors.join("\n"));
  }
  if (!stillsDir) writeFileSync(join(SRC, "data", "launch-cut.json"), `${JSON.stringify({ files: SIZES.map(fileOf), posters: SIZES.map(posterOf), ...plan }, null, 2)}\n`);
} finally {
  await browser.close();
}

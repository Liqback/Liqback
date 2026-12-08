/**
 * The cut list and the caption track of the captioned demo video (demo-cut.mjs draws it, demo.html shows it).
 *
 * It follows the full cut of docs/DEMO_VIDEO_SCRIPT.md row by row, in the script's order, from two takes of
 * the same local build with the same test wallet:
 *   rows 3 to 5   the product take (product-take.mjs): activate, the simulated wick, the claim;
 *   every other   the demo take (demo-take.mjs): the home page, the sandbox position, a real Phoenix position
 *                 and its pool, the pool resolved, /proof, /safety, /guide#judges.
 * The captions are the script's spoken lines, shortened to read in the time the row is on screen. The script's
 * [PREMIUM] and [PAYOUT] are the amounts the page showed in the take, never numbers written here, and each is
 * named for what it is: before the tap the card's two numbers are its estimate, and row 3 says so; once the
 * cover is armed the row gives the premium paid and the payout the policy pays, which can differ by cents.
 *
 * WHAT IS CUT, AND HOW IT SHOWS. Every piece plays at the speed it was recorded. A wait is cut, never sped up:
 * the two long ones (the cover window running out, rows 5 and 8) get a card that says how long was skipped,
 * measured from the take; a wait trimmed inside a row gets a chip beside the caption with the seconds cut. A row
 * whose scene the take could not record (no real trader held a position, the pool did not resolve in time) is
 * left out, with the reason printed; nothing stands in for it.
 *
 * WHERE THE FRAME LOOKS. The footage stands in the frame at the size the browser drew it. While a row talks
 * about one thing (the cover card, the triggered banner, the claim, the real position, a page's own figures),
 * the frame closes in on that part of the same footage, so it reads at a glance: a row's `looks` name the part
 * (in the take's own pixels) and the seconds of the take it stands for. Nothing is drawn or added: it is a crop.
 *
 * CUT TO THE VOICE. The demo is narrated, one recorded line per caption (the voice folder's durations.json:
 * key, caption, seconds), and the picture is cut to the voice, line by line: each line has its own footage and,
 * where it names something, a sync, the moment of the take that must be on screen as a given phrase of the line
 * begins (the phrases are found in the recording by its pauses: demo-cut.mjs). Where the footage comes too
 * soon, the frame holds on a moment of the take where the page stands still (the camera keeps its slow drift);
 * where it comes too late, the start of the piece is trimmed (a wait, never the thing itself). A line ends with
 * a little air, and two lines on nearly the same moment of one take run on into each other instead of cutting.
 * Nothing is sped up or slowed down. The caption is the line's own caption, shown while it is spoken; every
 * figure in it is checked against what the take recorded, and a caption that disagrees stops the cut.
 *
 * This file only reads the two takes' records and returns the plan, so it can be checked without a browser:
 *   node launch-assets/v2/src/demo-cut.mjs --product=<folder> --demo=<folder> --plan
 */

/** The script's hard cap for the full cut. A plan longer than this is an error, not a video. */
export const CAP_SECS = 120;
/** Words the kit never uses (the launch brief's list). A caption that has one stops the cut. */
export const BANNED = /\b(token|airdrop|reward|instant|guarantee|risk[- ]free|insurance)\w*|money is safe/i;

const TITLE_SECS = 3.4;
const END_SECS = 4.6;
const CARD_SECS = 1.5;
/** A row's first line starts this long after the row (its join), a line after a card this long into the card. */
const ROW_LEAD = 0.25;
const CARD_LEAD = 0.2;
/** The air after each line, before the next begins. */
const AIR = 0.35;
/** The end card's line starts once its mark and wordmark have landed. */
const END_LINE_AT = 0.9;
/** A trimmed piece keeps at least this much before its sync; a sync later than this is reported. */
const MIN_LEAD = 0.3;
const SLACK = 0.25;
/** Two lines on one take this close (seconds of the take between them) run on instead of cutting. */
const RUN_ON = 1.2;

/** The parts of the page the frame closes in on, in the take's pixels (x, y, width; the height follows the screen's shape). */
const LOOK = {
  // Each look stands clear of the text around it, the camera's slow close-in (DRIFT in demo.html) included:
  // no line is sliced at an edge and no column shows in part.
  position: { x: 40, y: 80, w: 880 }, // the position card with its chart: the mark, entry and liquidation price, above the three buttons
  quote: { x: 737, y: 288, w: 540 }, // the cover card before the tap, sandbox position: the two numbers, the key and the line under it
  policy: { x: 745, y: 196, w: 520 }, // the same card once armed: the policy, the wick key, the claim
  policyTop: { x: 676, y: 128, w: 590 }, // the policy with the page back at its top: triggered, the counter, the claim's countdown
  realQuote: { x: 700, y: 135, w: 580, exact: "the real position's cover card, framed clear of the hero beside it" }, // the cover card on the real position, with its settings open: the two numbers and 5m Fast
  realGo: { x: 700, y: 219, w: 580, exact: "the real position's cover card, framed clear of the hero beside it" }, // the same card once the page has scrolled to Activate Liqback
  realPolicy: { x: 745, y: 60, w: 520 }, // the real position's cover once armed: its value now, and what resolves it
  banner: { x: 60, y: 60, w: 640 }, // the triggered banner and the payout counter, on the chart
  chart: { x: 39, y: 0, w: 1202 }, // the whole position card under the page's bar: the wick down at the liquidation line, "Position liquidated" and the axis labels, down to the Guardian row (a tighter frame would cut the labels beside the chart)
  poolProof: { x: 135, y: 342, w: 590, exact: "the pool's resolution proof, framed clear of the policy card beside it" }, // the pool page: how this pool is resolved
  poolResult: { x: 130, y: 183, w: 1020 }, // the pool page: the outcome
  proofCounts: { x: 33, y: 76, w: 894 }, // /proof: the heading, what the two kinds of numbers are, and the first counts
  proofLinks: { x: 40, y: 56, w: 1200 }, // /proof: the keeper, solvency and the explorer links, whole: their notes run the full width
  safety: { x: 40, y: 83, w: 945 }, // /safety: the badge and the ledger, up to the premiums column
  guide: { x: 300, y: 105, w: 840 }, // /guide: the judges' tour, its first four stops, clear of the page's contents list
};

/** How far a 1x take's pixels are enlarged at most (a close-up of it is widened until it holds). */
const MAX_UP = 1.6;

const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** How long a cut skipped, in the words the card shows. Never rounder than the truth by more than 20 s. */
export function later(secs) {
  if (secs < 90) return `${Math.round(secs)} seconds later`;
  const mins = Math.round(secs / 60);
  return Math.abs(secs - mins * 60) <= 20 ? `${mins} minutes later` : `${Math.floor(secs / 60)} min ${Math.round(secs % 60)} s later`;
}

function reader(manifest, what) {
  const marks = manifest.marks ?? [];
  const find = (name) => marks.find((m) => m.name === name);
  const tapMark = (label) => marks.find((m) => m.name === "tap" && label.test(m.label ?? "")) ?? null;
  // When the capture rested: nothing was drawn between an "off" mark and the next "on" mark.
  const rests = [];
  let off = null;
  for (const m of marks) {
    if (m.name === "capture-off" || m.name === "capture-paused") off ??= m.t;
    else if ((m.name === "capture-on" || m.name === "capture-resumed") && off !== null) {
      rests.push([off, m.t]);
      off = null;
    }
  }
  if (off !== null) rests.push([off, Infinity]);
  return {
    has: (name) => Boolean(find(name)),
    at: (name) => {
      const m = find(name);
      if (!m) throw new Error(`the ${what} has no "${name}" mark`);
      return m.t;
    },
    tapMark,
    tap: (label) => tapMark(label)?.t ?? null,
    rests,
  };
}

/**
 * @param P the product take's manifest (or its record in data/product-take.json)
 * @param D the demo take's manifest
 * @param name the product's name, from config.json
 * @param voice the narration, line by line: { [key]: { secs, phrases, caption, file } }, where `phrases` are
 *   the seconds into the recording at which each of its phrases begins (the first is 0)
 * @param spoken false for the export with captions and no audio track: the same cut, labelled so
 */
export function buildPlan(P, D, { name, voice, spoken = true }) {
  if (!voice) throw new Error("the demo is cut to its voice: give the voice folder (--voice)");
  if (P.error) throw new Error(`the product take ended in an error: ${String(P.error).split("\n")[0]}`);
  if (D.kind !== "demo") throw new Error("--demo is not a take made by demo-take.mjs (its record has no kind: demo)");
  if (P.kind === "demo") throw new Error("--product is a demo take: give the folder of the take made by product-take.mjs");
  if (P.keeper !== D.keeper || P.base !== D.base) throw new Error(`the two takes are not of the same build: ${P.base} keeper ${P.keeper}, and ${D.base} keeper ${D.keeper}`);
  if (JSON.stringify(P.viewport) !== JSON.stringify(D.viewport)) throw new Error("the two takes were recorded at different screen sizes");
  const p = reader(P, "product take");
  const d = reader(D, "demo take");
  const rests = { product: p.rests, demo: d.rests };
  const ok = (scene) => D.scenes?.[scene]?.ok === true;
  const why = (scene) => D.scenes?.[scene]?.why ?? (D.error ? `the demo take stopped first: ${String(D.error).split("\n")[0]}` : "the demo take did not record it");
  const amount = (s) => String(s ?? "").match(/\$[\d,]+(?:\.\d+)?/)?.[0] ?? null;
  // A piece of footage: from and to on its take's clock (null: run on from the line before / as long as the line
  // needs), and its syncs: { t: the take's moment, phrase: which phrase of the line, plus: seconds after the
  // phrase begins, hold: where to stand if the moment comes too soon (default 0.4 s before it) }.
  const piece = (src, from, to, syncs = []) => ({ src, from, to, syncs });

  const rows = [];
  const leftOut = [];
  const DEVNET = "Devnet · test money";

  // ---- row 1 [A1]: the hook, on the home page ----
  if (ok("home")) {
    const a = d.at("home");
    rows.push({
      n: 1, clip: "A1", title: "The hook", tags: [], room: d.at("sandbox-end"),
      lines: [{ key: "01a", pieces: [piece("demo", a + 1.0, null)] }, { key: "01b", pieces: [piece("demo", null, null)] }],
    });
  } else leftOut.push({ n: 1, clip: "A1", title: "The hook", why: why("home") });

  // ---- row 2 [A1]: what it is; the page scrolls down from the headline to the simulated position ----
  if (ok("sandbox")) {
    const s = d.at("sandbox");
    rows.push({
      n: 2, clip: "A1", title: "What it is", tags: [DEVNET], room: d.at("sandbox-end"),
      lines: [
        { key: "02a", pieces: [piece("demo", ok("home") ? null : s - 0.3, null)] },
        // "simulated" while the close-up shows the position's Simulated badge and its title.
        { key: "02b", pieces: [piece("demo", null, null, [{ t: s + 3.7, phrase: 0, plus: 1.0 }])] },
      ],
      looks: [{ from: s + 3.0, to: Infinity, ...LOOK.position }],
    });
  } else leftOut.push({ n: 2, clip: "A1", title: "What it is", why: why("sandbox") });

  // ---- rows 3 to 5 [A2 to A4]: the product take ----
  const quoted = p.at("quoted");
  const armed = p.at("armed");
  const locked = p.at("locked");
  const wickSent = p.at("wick-sent");
  const tapAct = p.tap(/^Activate /) ?? quoted + 3;
  const accept = p.tapMark(/^Accept /);
  const tapWick = p.tap(/Scam Wick/) ?? wickSent;
  const claimOpen = p.at("claim-open");
  const tapClaim = p.tap(/^Claim /) ?? claimOpen + 2;
  const claimed = p.at("claimed");
  // What the page showed. Before the tap: the card's estimate (shown.youPay, shown.youGet). After it: what was
  // paid and what the policy pays (shown.premiumPaid, shown.policyLine), the figures every later frame shows.
  const premium = amount(P.shown?.youPay);
  const payout = amount(P.shown?.youGet);
  const policyPays = amount(P.shown?.policyLine);
  const lockedAmount = amount(P.shown?.counter) ?? amount(P.shown?.claimKey);
  const claimAmount = amount(P.shown?.claimKey);
  const premiumPaid = amount(P.shown?.premiumPaid);
  if (!premium || !payout) throw new Error("the product take did not record the card's two numbers (shown.youPay, shown.youGet)");
  rows.push({
    n: 3, clip: "A2", title: "Two numbers, one tap", tags: [DEVNET], room: p.at("capture-paused"),
    lines: [
      // "One tap" on the tap; the card's two numbers in close-up until then.
      { key: "03a", pieces: [piece("product", quoted + 0.1, tapAct + 1.0, [{ t: tapAct, phrase: -1, plus: 0.05, hold: tapAct - 0.7 }]), ...(accept ? [piece("product", accept.t - 0.8, accept.t + 1.0)] : [])] },
      // "Armed" as LIQBACK ARMED appears; the premium paid is in the close-up.
      { key: "03b", pieces: [piece("product", armed - 0.3, null, [{ t: armed, phrase: 0, plus: -0.1 }])] },
    ],
    looks: [
      { from: quoted, to: armed - 0.2, ...LOOK.quote },
      { from: armed - 0.2, to: Infinity, ...LOOK.policy },
    ],
  });
  rows.push({
    n: 4, clip: "A3", title: "The simulated wick", tags: [DEVNET, "Simulated wick"], room: p.at("capture-paused"),
    lines: [
      // The tap on the wick key on "wick"; "Simulated" once the chart with its Simulated wick badge is in.
      // From there the page stands still until the banner: that is where the frame holds.
      { key: "04a", pieces: [piece("product", tapWick - 0.6, wickSent + 0.5, [{ t: tapWick, phrase: 0, plus: 0.55 }, { t: wickSent + 0.3, phrase: 1, plus: -0.1 }])] },
      {
        key: "04b",
        pieces: [
          piece("product", wickSent + 0.55, null, [
            { t: locked, phrase: 2, plus: -0.1, hold: locked - 0.6 }, // "triggered" with the banner
            { t: locked + 0.7, phrase: 3, plus: 0, hold: locked + 0.35 }, // the locked payout in close-up
          ]),
        ],
      },
    ],
    looks: [
      // The whole card from the moment the wick is sent: the page glides down to the chart then, and the
      // policy's close-up would show the card beside it cut in half.
      { from: -Infinity, to: wickSent, ...LOOK.policy },
      // The banner look takes over just before the lock: there the page adds the policy's row below the
      // card and everything under the chart moves, which the whole-card frame would show cut at its foot.
      { from: wickSent, to: locked - 0.2, ...LOOK.chart },
      { from: locked - 0.2, to: Infinity, ...LOOK.banner },
    ],
  });
  const row5From = Math.max(claimOpen - 0.3, tapClaim - 2.2);
  rows.push({
    n: 5, clip: "A4", title: "The claim", tags: [DEVNET], wait: true, room: p.at("end"),
    lines: [
      // "The window ends" on the card that says how long was cut; "I claim it" on the tap.
      { key: "05a", card: "The cover window runs out. The keeper resolves the pool on-chain.", pieces: [piece("product", row5From, null, [{ t: tapClaim, phrase: -1, plus: 1.4 }])] },
      { key: "05b", pieces: [piece("product", claimed - 0.4, null, [{ t: claimed, phrase: 0, plus: -0.1 }])] },
    ],
    looks: [{ from: -Infinity, to: Infinity, ...LOOK.policy }],
  });

  // ---- row 6 [B1]: a real Phoenix position, the 5-minute window, one tap ----
  const REAL_POOL = "Real pool · devnet · test money";
  const realPaid = amount(D.shown?.realPremiumPaid) ?? amount(D.shown?.realPay);
  if (ok("real")) {
    const tapReal = d.tap(/^Try a real trader/);
    const loaded = d.at("real-loaded");
    const adjust = d.at("adjust-open");
    const tapFast = d.tap(/^5m Fast/) ?? adjust;
    const tapGo = d.tap(/^Activate /) ?? d.at("real-quoted") + 1;
    rows.push({
      n: 6, clip: "B1", title: "A real Phoenix position",
      room: Math.min(d.at("real-end"), (d.tap(/^Policy page/) ?? Infinity) - 0.5),
      tags: ["Position: mainnet, read-only", "Cover pool: devnet · test money", ...(D.shown?.realCoverSize ? [`Cover size ${D.shown.realCoverSize}`] : [])],
      lines: [
        { key: "06a", pieces: [piece("demo", (tapReal ?? loaded - 0.4) - 0.6, null, [{ t: loaded, phrase: 0, plus: 0.9 }])] },
        // "Five minutes" as 5m Fast is selected, "Activate" on the tap.
        { key: "06b", pieces: [piece("demo", tapFast - 0.9, tapFast + 1.2, [{ t: tapFast + 0.5, phrase: 1, plus: 0 }]), piece("demo", tapGo - 0.6, null, [{ t: tapGo, phrase: 2, plus: 0.05 }])] },
      ],
      looks: [
        { from: loaded + 0.3, to: loaded + 2.9, ...LOOK.position },
        { from: adjust + 0.2, to: tapGo - 0.2, ...LOOK.realQuote },
        // The tap scrolls the page to the button: the frame follows it.
        { from: tapGo - 0.2, to: Infinity, ...LOOK.realGo },
      ],
    });
  } else leftOut.push({ n: 6, clip: "B1", title: "A real Phoenix position", why: why("real") });

  // ---- row 7 [B2]: the pool's own page, open ----
  if (ok("real") && ok("pool")) {
    const tapPage = d.tap(/^Policy page/);
    const open = d.at("pool-open");
    rows.push({
      n: 7, clip: "B2", title: "The pool", tags: [REAL_POOL], room: Math.min(open + 8.8, d.at("pool-end")),
      lines: [
        { key: "07a", pieces: [piece("demo", tapPage === null ? open - 0.2 : tapPage - 0.5, null, [{ t: open, phrase: 0, plus: 1.1 }])] },
        // "No simulator here" on the page's resolution proof: "Open — watching the price".
        { key: "07b", pieces: [piece("demo", open + 3.5, null, [{ t: open + 3.9, phrase: 0, plus: 0 }])] },
      ],
      looks: [{ from: open + 3.2, to: Infinity, ...LOOK.poolProof }],
    });
  } else leftOut.push({ n: 7, clip: "B2", title: "The pool", why: ok("real") ? why("pool") : "row 6 is left out, and this pool is the one it buys cover on" });

  // ---- row 8 [B3]: the pool resolved ----
  if (rows.some((r) => r.n === 7) && ok("resolved")) {
    const resolved = d.at("pool-resolved");
    const yes = D.shown?.resolved === "YES";
    rows.push({
      n: 8, clip: "B3", title: yes ? "Resolved YES" : "Resolved NO", tags: [REAL_POOL], wait: true, room: d.at("resolved-end"),
      lines: [
        // "No wick this time" on the card; "resolved NO" on the page's own "Resolved NO — not touched".
        { key: "08a", card: "The cover window runs out. The keeper resolves the pool from recorded prices.", pieces: [piece("demo", resolved - 0.3, null, [{ t: resolved + 0.9, phrase: 1, plus: 0 }])] },
        { key: "08b", pieces: [piece("demo", null, null)] },
      ],
      looks: [{ from: resolved + 0.2, to: Infinity, ...LOOK.poolResult }],
    });
  } else leftOut.push({ n: 8, clip: "B3", title: "The pool resolved", why: rows.some((r) => r.n === 7) ? why("resolved") : "row 7 is left out, and this is the same pool later" });

  // ---- rows 9 to 11 [C1 to C3]: the three pages, as this build's test keeper answers them ----
  const THIS_BUILD = "Local test build · its own keeper's figures";
  if (ok("proof")) {
    const a = d.at("proof");
    const events = d.at("proof-events");
    rows.push({
      n: 9, clip: "C1", title: "/proof", tags: [THIS_BUILD], room: d.at("proof-end"),
      lines: [
        { key: "09a", pieces: [piece("demo", a + 0.5, null, [{ t: a + 1.9, phrase: 1, plus: 0 }])] },
        { key: "09b", pieces: [piece("demo", events + 0.3, null, [{ t: events + 1.0, phrase: 0, plus: 0 }])] },
      ],
      looks: [
        { from: a + 1.2, to: events - 2.6, ...LOOK.proofCounts },
        { from: events + 0.3, to: Infinity, ...LOOK.proofLinks },
      ],
    });
  } else leftOut.push({ n: 9, clip: "C1", title: "/proof", why: why("proof") });
  if (ok("safety")) {
    const a = d.at("safety");
    rows.push({
      n: 10, clip: "C2", title: "/safety", tags: [THIS_BUILD], room: d.at("safety-end"),
      // "the money backing it" with the ledger's backing figure in close-up.
      lines: [{ key: "10a", pieces: [piece("demo", a + 0.3, null, [{ t: a + 1.7, phrase: 1, plus: 0 }])] }],
      looks: [{ from: a + 1.0, to: Infinity, ...LOOK.safety }],
    });
  } else leftOut.push({ n: 10, clip: "C2", title: "/safety", why: why("safety") });
  if (ok("guide")) {
    const a = d.at("guide");
    rows.push({
      n: 11, clip: "C3", title: "/guide", tags: [], room: d.at("guide-end"),
      lines: [{ key: "11a", pieces: [piece("demo", a + 0.2, null)] }],
      looks: [{ from: a + 0.9, to: Infinity, ...LOOK.guide }],
    });
  } else leftOut.push({ n: 11, clip: "C3", title: "/guide", why: why("guide") });

  rows.sort((x, y) => x.n - y.n);
  if (!rows.some((r) => r.lines.some((l) => l.pieces.some((x) => x.src === "demo")))) throw new Error("the demo take recorded none of its scenes: there is nothing to add to the product video");

  // ---- the captions: the voice folder's own, styled, and checked against the takes ----
  const known = [premium, payout, premiumPaid, policyPays, lockedAmount, claimAmount, realPaid, amount(D.shown?.realPolicyLine), amount(D.shown?.realGet)].filter(Boolean).map((x) => Number(x.slice(1).replace(/,/g, "")));
  const HIGHLIGHT = {
    "01b": [[`${name} pays you`, "orange"]],
    "02a": [["all test money.", "orange"]],
    "02b": [["simulated", "orange"]],
    "03a": [["One tap.", "orange"]],
    "03b": [[/\$[\d,.]+ paid\./, "orange fig"]],
    "04a": [["Simulated,", "orange"]],
    "04b": [[`${name} triggered:`, "orange"], [/\$[\d,.]+ locked\./, "fig"]],
    "05a": [["I claim it.", "orange"]],
    "05b": [[/\$[\d,.]+ in\./, "fig"], [/\$[\d,.]+ claimed,/, "orange fig"]],
    "06a": [["read live from mainnet.", "orange"]],
    "06b": [["Activate.", "orange"]],
    "07b": [["Only recorded Phoenix prices can settle it.", "orange"]],
    "08a": [[/\bNO\b/, "orange"], [/\$[\d,.]+/, "fig"]],
    "09b": [["real ones on the explorer.", "orange"]],
    "10a": [["the money backing it.", "orange"]],
    "11a": [["sixty-second tour.", "orange"]],
  };
  const notes = [];
  const caption = (key) => {
    const v = voice[key];
    if (!v) throw new Error(`the voice folder has no line ${key}`);
    const text = v.caption;
    for (const m of text.matchAll(/(about )?\$([\d,]+(?:\.\d+)?)/g)) {
      const value = Number(m[2].replace(/,/g, ""));
      const fits = known.some((k) => (m[1] ? Math.round(k) === value : Math.abs(k - value) < 0.005));
      if (!fits) throw new Error(`line ${key} says "${m[0]}", and no figure the takes recorded is that (${known.map((k) => `$${k}`).join(", ")}): "${text}"`);
    }
    const said = text.match(/resolved (YES|NO)\b/)?.[1];
    if (said && said !== D.shown?.resolved) throw new Error(`line ${key} says it resolved ${said}, and the take recorded ${D.shown?.resolved}`);
    let html = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    for (const [what, cls] of HIGHLIGHT[key] ?? []) {
      const found = typeof what === "string" ? (html.includes(what) ? what : null) : html.match(what)?.[0];
      if (!found) notes.push(`line ${key}: "${what}" is not in its caption, so it is not highlighted`);
      else html = html.replace(found, `<span class='${cls}'>${found}</span>`);
    }
    return html;
  };

  // ---- each line, fitted to its voice: footage, holds and trims on the line's own clock ----
  const lineList = rows.flatMap((r) => r.lines.map((l, i) => ({ ...l, row: r, first: i === 0 })));
  const fitted = [];
  let prevEnd = null; // the take and moment the line before ended on
  for (const [li, line] of lineList.entries()) {
    const v = voice[line.key];
    if (!v) throw new Error(`the voice folder has no line ${line.key}`);
    const r = line.row;
    const phraseAt = (i) => {
      const k = i < 0 ? v.phrases.length + i : i;
      if (k < 0 || k >= v.phrases.length) throw new Error(`line ${line.key} has ${v.phrases.length} phrase(s) in its recording; its sync names phrase ${i}`);
      return v.phrases[k];
    };
    // The voice starts this long into the line's picture: after a row's join or into a card, and, for a line
    // whose first words name what its first piece shows, long enough for that piece to show it first.
    const firstSync = line.card ? null : [...line.pieces[0].syncs].sort((x, y) => x.t - y.t)[0];
    const lead = Math.max(line.card ? CARD_LEAD : line.first ? ROW_LEAD : 0, firstSync && line.pieces[0].from !== null ? MIN_LEAD - phraseAt(firstSync.phrase) - (firstSync.plus ?? 0) : 0);
    const segs = [];
    const late = [];
    let vid = line.card ? CARD_SECS : 0;
    // How far on a piece may run: its row's room, the take's next rest, and the next line's own start.
    const nextFrom = lineList.slice(li + 1).find((x) => x.pieces[0].from !== null)?.pieces[0];
    for (const pc of line.pieces) {
      let tk = pc.from ?? (prevEnd && prevEnd.src === pc.src ? prevEnd.to : null);
      if (tk === null) throw new Error(`line ${line.key} runs on from the line before, and there is none on the same take`);
      const limit = Math.min(r.room ?? Infinity, ...rests[pc.src].map(([off]) => off).filter((off) => off > tk + 0.01), nextFrom && nextFrom.src === pc.src && nextFrom.from > tk ? nextFrom.from : Infinity);
      let firstSync = true;
      let lastSync = tk;
      for (const sy of [...pc.syncs].sort((x, y) => x.t - y.t)) {
        const target = lead + phraseAt(sy.phrase) + (sy.plus ?? 0);
        let arrival = vid + (sy.t - tk);
        if (arrival > target + 0.001 && firstSync) {
          // Too late: the piece starts later in the take (a wait cut), keeping a little before the moment...
          const cut = Math.min(arrival - target, sy.t - MIN_LEAD - tk);
          if (cut > 0) {
            tk += cut;
            arrival -= cut;
          }
          // ...and the piece before it in this line gives up its hold, then its tail.
          const prev = segs.at(-1);
          if (arrival > target + 0.001 && prev) {
            let need = arrival - target;
            const h = Math.min(need, prev.hold);
            prev.hold -= h;
            need -= h;
            const t2 = Math.max(0, Math.min(need, prev.to - prev.keepTo));
            prev.to -= t2;
            need -= t2;
            vid -= arrival - target - need;
            arrival = target + need;
          }
        }
        if (arrival < target - 0.001) {
          // Too soon: stand on a still moment before it.
          const at = Math.min(sy.t, Math.max(tk, sy.hold ?? sy.t - 0.4));
          segs.push({ src: pc.src, from: tk, to: at, hold: target - arrival, keepTo: at });
          vid += at - tk + (target - arrival);
          tk = at;
        } else if (arrival > target + SLACK) late.push(`${(arrival - target).toFixed(2)} s late at phrase ${sy.phrase}`);
        firstSync = false;
        lastSync = sy.t;
      }
      const to = pc.to ?? tk; // an open piece is given its length below
      segs.push({ src: pc.src, from: tk, to: Math.min(to, limit), hold: 0, keepTo: Math.max(tk + 0.5, lastSync + 0.8), open: pc.to === null, limit });
      vid += Math.min(to, limit) - tk;
    }
    // The line's length: its voice and the air after it. An open piece runs on as far as it may, then holds; a
    // closed one that is too long loses its tail, never the moment after its last sync.
    const need = lead + v.secs + AIR;
    const last = segs.at(-1);
    if (vid < need) {
      const more = Math.min(need - vid, Math.max(0, last.limit - last.to));
      last.to += more;
      last.hold += need - vid - more;
    } else if (vid > need) {
      const less = Math.min(vid - need, Math.max(0, last.to - last.keepTo));
      last.to -= less;
    }
    for (const sg of segs) if (sg.to < sg.from) sg.to = sg.from;
    const kept = segs.filter((sg) => sg.to - sg.from > 0.001 || sg.hold > 0.001);
    fitted.push({ line, lead, segs: kept, late, v });
    prevEnd = { src: last.src, to: last.to };
  }
  // Two lines on nearly the same moment of one take run on: the earlier keeps the footage up to the later one.
  for (let i = 0; i + 1 < fitted.length; i++) {
    const a = fitted[i].segs.at(-1);
    const b = fitted[i + 1].segs[0];
    if (fitted[i + 1].line.card || a.src !== b.src) continue;
    const gap = b.from - a.to;
    if (gap > 0.001 && gap < RUN_ON) {
      if (a.hold > 0.001) fitted[i].segs.push({ src: a.src, from: a.to, to: b.from, hold: 0 });
      else a.to = b.from;
    }
  }

  // ---- the timeline: a title card, the rows, line by line, the end card ----
  const segments = [{ kind: "title", at: 0, secs: TITLE_SECS }];
  const captions = [];
  const zooms = [];
  // A take recorded at 1x (no "scale" in its record) is never shown more than MAX_UP times its own pixels,
  // drift included: a close-up of it widens around its middle until it holds. Takes at 2x keep every look.
  const capped = new Set();
  const capLook = (src, look) => {
    const s = (src === "demo" ? D : P).scale ?? 1;
    if (s >= 2) return { x: look.x, y: look.y, w: look.w };
    // A look marked exact is kept as it is: widening it would bring in part of the column beside it.
    if (look.exact) {
      capped.add(`${src} ${look.w} px kept (${((1280 * 1.015) / (look.w * s)).toFixed(2)}x): ${look.exact}`);
      return { x: look.x, y: look.y, w: look.w };
    }
    const w = Math.round(Math.min(1280, Math.max(look.w, (1280 * (1 + 0.015)) / (MAX_UP * s))));
    if (w === look.w) return { x: look.x, y: look.y, w };
    capped.add(`${src} ${look.w} -> ${Math.round(w)} px wide`);
    const h0 = (look.w * 900) / 1280;
    const h = (w * 900) / 1280;
    return { x: Math.round(Math.max(0, Math.min(1280 - w, look.x + (look.w - w) / 2))), y: Math.round(Math.max(0, Math.min(900 - h, look.y + (h0 - h) / 2))), w };
  };
  const summary = [];
  const lines = [];
  let t = TITLE_SECS;
  let last = null;
  for (const r of rows) {
    const rowAt = t;
    const placed = [];
    const mine = fitted.filter((f) => f.line.row === r);
    let wait = null;
    for (const f of mine) {
      const lineAt = t;
      if (f.line.card) {
        // The card says how long the take ran on between the last footage of this take and this row's.
        const before = [...segments].reverse().find((s) => s.kind === "footage" && s.src === f.segs[0].src);
        wait = later(f.segs[0].from - (before ? before.to : f.segs[0].from));
        segments.push({ kind: "card", at: t, secs: CARD_SECS, row: r.n, big: wait, small: f.line.card, src: f.segs[0].src, resumeAt: f.segs[0].from });
        t += CARD_SECS;
      }
      for (const sg of f.segs) {
        const secs = sg.to - sg.from;
        // What stands beside the caption when this piece starts: inside a row, the seconds a trimmed wait cut;
        // at a row's first piece, that it was recorded earlier in the take than the row before it (the three
        // pages are recorded while the real pool's window runs out). A new row on a new page needs neither.
        let chip = null;
        if (last && last.src === sg.src) {
          const gap = sg.from - last.to;
          if (placed.length && gap >= 1.5) chip = `cut · ${Math.round(gap)} s`;
          else if (!placed.length && gap < -1) chip = "recorded during the wait";
        }
        const seg = { kind: "footage", at: t, secs: secs + sg.hold, row: r.n, src: sg.src, from: sg.from, to: sg.to, hold: sg.hold, chip };
        segments.push(seg);
        placed.push(seg);
        last = sg;
        t += secs + sg.hold;
      }
      const at = lineAt + f.lead;
      lines.push({ key: f.line.key, row: r.n, at, lead: f.lead, secs: f.v.secs, file: f.v.file, spoken: f.v.spoken ?? null, late: f.late });
      captions.push({ at, row: r.n, key: f.line.key, html: caption(f.line.key) });
    }
    // Where the frame looks, on the video's clock: each look, for the part of each kept piece it covers (a hold
    // at a piece's end belongs to the look that covers that end).
    for (const look of r.looks ?? []) {
      for (const seg of placed) {
        const a = Math.max(seg.from, look.from);
        const b = Math.min(seg.to, look.to);
        const held = look.to >= seg.to && look.from <= seg.to ? seg.hold : 0;
        if (b < a || b - a + held < 0.4) continue;
        zooms.push({ at: seg.at + (a - seg.from), until: seg.at + (b - seg.from) + held, row: r.n, ...capLook(seg.src, look) });
      }
    }
    const tags = r.wait && wait ? [...r.tags, wait] : r.tags;
    summary.push({ n: r.n, clip: r.clip, title: r.title, at: rowAt, secs: t - rowAt, src: placed[0].src, tags, pieces: placed.length, card: wait });
  }
  // The end card, and its line once the mark and the wordmark have landed.
  const endVoice = voice["11b"];
  if (!endVoice) throw new Error("the voice folder has no line 11b (the end card's)");
  const endSecs = Math.max(END_SECS, END_LINE_AT + endVoice.secs + 1.2);
  segments.push({ kind: "end", at: t, secs: endSecs });
  lines.push({ key: "11b", row: 11, at: t + END_LINE_AT, lead: END_LINE_AT, secs: endVoice.secs, file: endVoice.file, spoken: endVoice.spoken ?? null, late: [], onEndCard: true });
  const total = t + endSecs;
  captions.sort((x, y) => x.at - y.at);
  // A caption has left just before the picture of the next line starts to change.
  const starts = lines.map((l) => l.at - l.lead);
  captions.forEach((c, i) => {
    const next = captions[i + 1];
    c.ends = next ? Math.max(c.at + 0.5, Math.min(next.at, starts[lines.findIndex((l) => l.key === next.key)] - 0.1)) : t;
    c.secs = (next?.at ?? t) - c.at;
    c.words = plain(c.html).split(" ").length;
  });

  const day = (iso) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" });
  const days = day(P.startedAt) === day(D.startedAt) ? day(P.startedAt) : `${day(P.startedAt)} and ${day(D.startedAt)}`;
  const facts = [
    `<b>Recorded ${days}</b> on a local build of the site: two takes, one test wallet.`,
    "Solana devnet. <b>Test mUSDC</b>, no real money.",
    "Sandbox pool: <b>the wick is simulated.</b>",
    ...(rows.some((r) => r.n === 6) ? ["The real position is read from mainnet; its cover pool is on devnet."] : []),
    ...(rows.some((r) => r.n === 9 || r.n === 10) ? ["/proof and /safety show <b>this build's test keeper</b>, not the live site's."] : []),
  ];
  // Beside the footage: one short line. The whole list above stands on the title card and the end card.
  const factsShort = `Recorded ${days} · local test build`;
  const note = `Real product footage at the speed it happened, in the script's order. ${spoken ? "The voice is computer-made." : "No voice."} Waits are cut, never sped up: a card or a chip says how long. Close-ups are crops of the same footage.`;
  const kind = spoken ? "Product demo · voice and captions" : "Product demo · captions, no voice";
  const kindLong = spoken ? "Product demo · real footage · computer voice and captions" : "Product demo · real footage · captions, no voice";

  const said = [...captions.map((c) => c.html), ...facts, factsShort, note, kind, kindLong, ...segments.filter((s) => s.kind === "card").flatMap((s) => [s.big, s.small]), ...summary.flatMap((r) => r.tags)].map(plain);
  const bad = said.find((s) => BANNED.test(s));
  if (bad) throw new Error(`a line of the cut uses a word the kit never uses: "${bad}"`);
  if (total > CAP_SECS) throw new Error(`the cut is ${total.toFixed(1)} s, over the script's ${CAP_SECS} s cap: ${summary.map((r) => `row ${r.n} ${r.secs.toFixed(1)}`).join(", ")}`);

  return {
    total,
    segments,
    captions,
    lines,
    notes,
    zooms: zooms.sort((x, y) => x.at - y.at),
    rows: summary,
    leftOut: leftOut.sort((x, y) => x.n - y.n),
    facts,
    factsShort,
    note,
    kind,
    kindLong,
    spoken,
    said,
    takes: { product: P.startedAt, demo: D.startedAt },
    scales: { product: P.scale ?? 1, demo: D.scale ?? 1 },
    capped: [...capped],
    clockZero: { product: p.at("loaded"), demo: D.marks.find((m) => m.name === "capture-on")?.t ?? 0 },
    amounts: { estimatePay: premium, estimateGet: payout, premiumPaid, policyPays, locked: lockedAmount, claimed: claimAmount, realPaid, resolved: D.shown?.resolved ?? null },
  };
}

/** The plan as lines of text: what demo-cut.mjs prints before it draws anything. */
export function describePlan(plan) {
  const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
  const lines = [`the cut: ${plan.total.toFixed(1)} s (${mmss(plan.total)}), ${plan.rows.length} of the script's 11 rows, cap ${CAP_SECS} s`];
  if (plan.capped.length) lines.push(`  close-ups of a 1x take held to ${MAX_UP}x its pixels: ${plan.capped.join("; ")}`);
  for (const r of plan.rows) {
    lines.push(`  row ${String(r.n).padStart(2)} [${r.clip}] ${mmss(r.at).padStart(6)}  ${r.secs.toFixed(1).padStart(5)} s  ${r.src.padEnd(7)} ${r.pieces} piece(s)${r.card ? `, card "${r.card}"` : ""}  ${r.title}`);
    for (const s of plan.segments.filter((x) => x.kind === "footage" && x.row === r.n)) lines.push(`         ${mmss(s.at).padStart(6)}  take ${s.from.toFixed(2)} to ${s.to.toFixed(2)}${s.hold > 0.01 ? `, then HOLDS ${s.hold.toFixed(1)} s` : ""}`);
    for (const l of plan.lines.filter((x) => x.row === r.n && !x.onEndCard)) {
      const c = plan.captions.find((x) => x.key === l.key);
      lines.push(`     ${l.key} ${mmss(l.at).padStart(6)}  ${l.secs.toFixed(1).padStart(5)} s${l.late.length ? `  LATE: ${l.late.join("; ")}` : ""}  ${plain(c.html)}`);
    }
  }
  const end = plan.lines.find((l) => l.onEndCard);
  if (end) lines.push(`     ${end.key} ${mmss(end.at).padStart(6)}  ${end.secs.toFixed(1).padStart(5)} s  (on the end card)`);
  for (const z of plan.zooms) lines.push(`  close-up ${mmss(z.at).padStart(6)} to ${mmss(z.until)} (row ${z.row}): ${z.w} px wide at ${z.x}, ${z.y}`);
  for (const s of plan.segments.filter((x) => x.chip)) lines.push(`  chip at ${mmss(s.at)} (row ${s.row}): ${s.chip}`);
  for (const n of plan.notes) lines.push(`  NOTE ${n}`);
  for (const r of plan.leftOut) lines.push(`  LEFT OUT row ${r.n} [${r.clip}] ${r.title}: ${r.why}`);
  return lines.join("\n");
}

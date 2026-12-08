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
 * This file only reads the two takes' records and returns the plan, so it can be checked without a browser:
 *   node launch-assets/v2/src/demo-cut.mjs --product=<folder> --demo=<folder> --plan
 */

/** The script's hard cap for the full cut. A plan longer than this is an error, not a video. */
export const CAP_SECS = 120;
/** Words the kit never uses (the launch brief's list). A caption that has one stops the cut. */
export const BANNED = /\b(token|airdrop|reward|instant|guarantee|risk[- ]free|insurance)\w*|money is safe/i;

const TITLE_SECS = 3.2;
const END_SECS = 4.6;
const CARD_SECS = 1.5;
/** Two kept pieces of one take closer than this play as one, so a short wait is shown rather than cut. */
const JOIN_SECS = 2.5;

/** The parts of the page the frame closes in on, in the take's pixels (x, y, width; the height follows the screen's shape). */
const LOOK = {
  position: { x: 60, y: 105, w: 860 }, // the position card with its chart
  quote: { x: 745, y: 268, w: 520 }, // the cover card before the tap, sandbox position: the two numbers and the key
  policy: { x: 745, y: 196, w: 520 }, // the same card once armed: the policy, the wick key, the claim
  policyTop: { x: 676, y: 128, w: 590 }, // the policy with the page back at its top: triggered, the counter, the claim's countdown
  realQuote: { x: 745, y: 226, w: 520 }, // the cover card on the real position, with its settings open
  realPolicy: { x: 745, y: 60, w: 520 }, // the real position's cover once armed: its value now, and what resolves it
  banner: { x: 60, y: 60, w: 640 }, // the triggered banner and the payout counter, on the chart
  poolProof: { x: 120, y: 335, w: 640 }, // the pool page: how this pool is resolved
  poolResult: { x: 130, y: 183, w: 1020 }, // the pool page: the outcome
  proofCounts: { x: 40, y: 267, w: 900 }, // /proof: the counts
  proofLinks: { x: 40, y: 337, w: 800 }, // /proof: the list of pools with their explorer links
  safety: { x: 40, y: 95, w: 940 }, // /safety: the badge and the ledger
  guide: { x: 340, y: 105, w: 800 }, // /guide: the judges' tour
};

const orange = (s) => `<span class='orange'>${s}</span>`;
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

/** Kept pieces of one take, in order: overlapping and near ranges joined, and never across a rest of the capture. */
function spans(src, rests, ranges) {
  const list = ranges
    .filter(Boolean)
    .filter(([a, b]) => b - a > 0.05)
    .sort((x, y) => x[0] - y[0]);
  const joined = [];
  for (const [a, b] of list) {
    const last = joined.at(-1);
    if (last && a - last[1] < JOIN_SECS) last[1] = Math.max(last[1], b);
    else joined.push([a, b]);
  }
  const out = [];
  for (let [a, b] of joined) {
    for (const [off, on] of rests) {
      if (off >= b || on <= a) continue;
      if (off - a > 0.3) out.push({ src, from: a, to: off });
      a = Math.max(a, on);
    }
    if (b - a > 0.3) out.push({ src, from: a, to: b });
  }
  return out;
}

/**
 * @param P the product take's manifest (or its record in data/product-take.json)
 * @param D the demo take's manifest
 * @param name the product's name, from config.json
 */
export function buildPlan(P, D, { name }) {
  if (P.error) throw new Error(`the product take ended in an error: ${String(P.error).split("\n")[0]}`);
  if (D.kind !== "demo") throw new Error("--demo is not a take made by demo-take.mjs (its record has no kind: demo)");
  if (P.kind === "demo") throw new Error("--product is a demo take: give the folder of the take made by product-take.mjs");
  if (P.keeper !== D.keeper || P.base !== D.base) throw new Error(`the two takes are not of the same build: ${P.base} keeper ${P.keeper}, and ${D.base} keeper ${D.keeper}`);
  if (JSON.stringify(P.viewport) !== JSON.stringify(D.viewport)) throw new Error("the two takes were recorded at different screen sizes");
  const p = reader(P, "product take");
  const d = reader(D, "demo take");
  const ok = (scene) => D.scenes?.[scene]?.ok === true;
  const why = (scene) => D.scenes?.[scene]?.why ?? (D.error ? `the demo take stopped first: ${String(D.error).split("\n")[0]}` : "the demo take did not record it");
  const demo = (ranges) => spans("demo", d.rests, ranges);
  const product = (ranges) => spans("product", p.rests, ranges);
  const amount = (s) => String(s ?? "").match(/\$[\d,]+(?:\.\d+)?/)?.[0] ?? null;

  const rows = [];
  const leftOut = [];
  const DEVNET = "Devnet · test money";

  // ---- row 1 [A1]: the hook, on the home page ----
  if (ok("home")) {
    const a = d.at("home");
    rows.push({
      n: 1, clip: "A1", title: "The hook",
      pieces: demo([[a + 1.0, Math.min(d.at("home-end"), a + 8.5)]]),
      beats: [{ html: "You were right about the trade. One wick liquidated you anyway." }, { dt: 4.2, html: `${orange(`${name} pays you`)} when that happens.` }],
      tags: [],
    });
  } else leftOut.push({ n: 1, clip: "A1", title: "The hook", why: why("home") });

  // ---- row 2 [A1]: what it is, on the simulated position and the cover card ----
  if (ok("sandbox")) {
    const s = d.at("sandbox");
    // With row 1 before it, the page's own scroll down from the headline is the join.
    const from = ok("home") ? Math.max(d.at("home-end"), s - 3) : s - 0.3;
    rows.push({
      n: 2, clip: "A1", title: "What it is",
      pieces: demo([[from, Math.min(s + 6.4, d.at("sandbox-end"))]]),
      beats: [{ html: `Cover for Phoenix perp traders. A public beta on Solana devnet: ${orange("all test money.")}` }, { t: s + 3.0, html: `This first position is a ${orange("simulated")} 25x SOL long.` }],
      looks: [{ from: s + 3.0, to: Infinity, ...LOOK.position }],
      tags: [DEVNET],
    });
  } else leftOut.push({ n: 2, clip: "A1", title: "What it is", why: why("sandbox") });

  // ---- rows 3 to 5 [A2 to A4]: the product take ----
  const quoted = p.at("quoted");
  const armed = p.at("armed");
  const locked = p.at("locked");
  const tapTry = p.tap(/^Try it now/);
  const tapAct = p.tap(/^Activate /) ?? quoted + 3;
  const accept = p.tapMark(/^Accept /);
  const tapWick = p.tap(/Scam Wick/) ?? p.at("wick-sent");
  const claimOpen = p.at("claim-open");
  const tapClaim = p.tap(/^Claim /) ?? claimOpen + 2;
  const claimed = p.at("claimed");
  // [PREMIUM] and [PAYOUT]. Before the tap: the card's estimate (shown.youPay, shown.youGet). After it: what was
  // paid and what the policy pays (shown.premiumPaid, shown.policyLine), the figures every later frame shows.
  const premium = amount(P.shown?.youPay);
  const payout = amount(P.shown?.youGet);
  const policyPays = amount(P.shown?.policyLine);
  const lockedAmount = amount(P.shown?.counter) ?? amount(P.shown?.claimKey);
  const claimAmount = amount(P.shown?.claimKey);
  const premiumPaid = amount(P.shown?.premiumPaid);
  if (!premium || !payout) throw new Error("the product take did not record the card's two numbers (shown.youPay, shown.youGet)");
  // Row 3 hands over to row 4 a little before the wick is tapped, so the wick's caption is up before the wick,
  // and not before the armed card's two figures have had their moment.
  const handOver = Math.min(tapWick - 0.5, Math.max(armed + 2.4, tapWick - 1.2));
  rows.push({
    n: 3, clip: "A2", title: "Two numbers, one tap",
    pieces: product([[Math.max(p.at("loaded"), (tapTry ?? quoted) - 0.4), tapAct + 1.4], accept ? [accept.t - 0.8, accept.t + 1.0] : null, [armed - 0.8, handOver]]),
    beats: [
      { html: `Two numbers. The card's estimate: I pay ${premium}, and I get ${payout} if SOL touches my liquidation price in the next five minutes. ${orange("One tap.")}` },
      ...(premiumPaid ? [{ t: armed, html: `Armed. Premium paid: ${orange(premiumPaid)}${policyPays ? `, for ${policyPays} if touched` : ""}.` }] : []),
    ],
    looks: [
      { from: quoted + 0.4, to: armed - 0.2, ...LOOK.quote },
      { from: armed - 0.2, to: Infinity, ...LOOK.policy },
    ],
    tags: [DEVNET],
  });
  const row4End = Math.min(p.at("countdown") + 1.0, locked + 9.5, p.at("capture-paused"));
  rows.push({
    n: 4, clip: "A3", title: "The simulated wick",
    pieces: product([[handOver, tapWick + 1.6], [locked - 0.6, row4End]]),
    beats: [
      { html: `Here comes the wick. This one is ${orange("simulated")}, and the screen says so.` },
      { t: locked, html: `Price touches my liquidation price. Position gone. ${orange(`${name} triggered:`)} ${lockedAmount ?? "the payout is"} locked.` },
    ],
    // The key that sends the wick, then the whole chart for the wick itself, then the banner and the counter.
    looks: [
      { from: 0, to: p.at("wick-sent") + 0.15, ...LOOK.policy },
      { from: locked + 0.2, to: locked + 4.8, ...LOOK.banner },
      { from: p.at("countdown") - 0.8, to: Infinity, ...LOOK.policyTop },
    ],
    tags: [DEVNET, "Simulated wick"],
  });
  const row5From = Math.max(claimOpen - 0.3, tapClaim - 2.2);
  const sandboxWait = later(row5From - row4End);
  rows.push({
    n: 5, clip: "A4", title: "The claim",
    card: { big: sandboxWait, small: "The cover window runs out. The keeper resolves the pool on-chain." },
    pieces: product([[row5From, tapClaim + 1.2], [claimed - 0.5, Math.min(claimed + 3.6, p.at("end"))]]),
    beats: [
      { html: `When the window ends, the pool settles on-chain, and ${orange("I claim it.")}` },
      { t: claimed, html: claimAmount ? `Claimed: ${orange(claimAmount)} in test mUSDC${premiumPaid ? `, for a ${premiumPaid} premium` : ""}.` : `Claimed, in ${orange("test mUSDC.")}` },
    ],
    looks: [{ from: 0, to: Infinity, ...LOOK.policy }],
    tags: [DEVNET, sandboxWait],
  });

  // ---- row 6 [B1]: a real Phoenix position, the 5-minute window, one tap ----
  const REAL_POOL = "Real pool · devnet · test money";
  if (ok("real")) {
    const tapReal = d.tap(/^Try a real trader/);
    const loaded = d.at("real-loaded");
    const adjust = d.at("adjust-open");
    const tapFast = d.tap(/^5m Fast/) ?? adjust;
    const tapHalf = d.tap(/^50%$/);
    const tapGo = d.tap(/^Activate /) ?? d.at("real-quoted") + 1;
    const again = d.tap(/^Accept /);
    const arm = d.at("real-armed");
    rows.push({
      n: 6, clip: "B1", title: "A real Phoenix position",
      pieces: demo([
        tapReal === null ? null : [tapReal - 0.6, tapReal + 1.0],
        [loaded - 0.3, loaded + 2.9],
        [adjust - 0.3, tapFast + 1.6],
        tapHalf === null ? null : [tapHalf - 0.6, tapHalf + 1.2],
        [tapGo - 1.4, tapGo + 1.3],
        again === null ? null : [again - 0.8, again + 1.0],
        [arm - 0.5, arm + 2.3],
      ]),
      beats: [{ html: `Now a real Phoenix position, ${orange("read live from mainnet.")}` }, { t: adjust - 0.3, html: `Same card. Five-minute window. ${orange("Activate.")}` }],
      looks: [
        { from: loaded + 0.3, to: loaded + 2.9, ...LOOK.position },
        { from: adjust + 0.2, to: tapGo + 1.3, ...LOOK.realQuote },
        { from: arm + 0.5, to: Infinity, ...LOOK.realPolicy },
      ],
      tags: ["Position: mainnet, read-only", "Cover pool: devnet · test money", ...(D.shown?.realCoverSize ? [`Cover size ${D.shown.realCoverSize}`] : [])],
    });
  } else leftOut.push({ n: 6, clip: "B1", title: "A real Phoenix position", why: why("real") });

  // ---- row 7 [B2]: the pool's own page, open ----
  let poolShownUntil = null;
  if (ok("real") && ok("pool")) {
    const tapPage = d.tap(/^Policy page/);
    const open = d.at("pool-open");
    const pieces = demo([tapPage === null ? null : [tapPage - 0.5, tapPage + 0.9], [open - 0.2, Math.min(open + 8.8, d.at("pool-end"))]]);
    poolShownUntil = pieces.at(-1)?.to ?? open;
    rows.push({
      n: 7, clip: "B2", title: "The pool",
      pieces,
      beats: [
        { html: "The cover is a pool on Solana, priced by Predict's pm-AMM." },
        { t: open + 3.8, html: `No simulator here: a keeper watches the Phoenix price, and ${orange("only recorded prices can settle it.")}` },
      ],
      looks: [{ from: open + 3.9, to: Infinity, ...LOOK.poolProof }],
      tags: [REAL_POOL],
    });
  } else leftOut.push({ n: 7, clip: "B2", title: "The pool", why: ok("real") ? why("pool") : "row 6 is left out, and this pool is the one it buys cover on" });

  // ---- row 8 [B3]: the pool resolved ----
  if (poolShownUntil !== null && ok("resolved")) {
    const resolved = d.at("pool-resolved");
    const link = d.has("resolve-link") ? d.at("resolve-link") : null;
    const realWait = later(resolved - 0.3 - poolShownUntil);
    const yes = D.shown?.resolved === "YES";
    const paid = amount(D.shown?.realPremiumPaid) ?? amount(D.shown?.realPay);
    rows.push({
      n: 8, clip: "B3", title: yes ? "Resolved YES" : "Resolved NO",
      card: { big: realWait, small: "The cover window runs out. The keeper resolves the pool from recorded prices." },
      pieces: demo([[resolved - 0.3, resolved + 3.6], link === null ? [resolved + 3.6, resolved + 4.4] : [link - 1.2, Math.min(link + 4.2, d.at("resolved-end"))]]),
      beats: yes
        ? [{ html: `The price did touch. It resolved ${orange("YES")}: the payout is locked and the claim is open.` }]
        : [
            { html: `No wick. It resolved ${orange("NO")}, and the premium${paid ? ` (${paid})` : ""} is what the cover cost.` },
            { t: (link ?? resolved + 4.5) - 0.9, html: "A small, known cost, for a payout on the day the wick does come." },
          ],
      looks: [{ from: resolved + 0.2, to: Infinity, ...LOOK.poolResult }],
      tags: [REAL_POOL, realWait],
    });
  } else leftOut.push({ n: 8, clip: "B3", title: "The pool resolved", why: poolShownUntil === null ? "row 7 is left out, and this is the same pool later" : why("resolved") });

  // ---- rows 9 to 11 [C1 to C3]: the three pages, as this build's test keeper answers them ----
  const THIS_BUILD = "Local test build · its own keeper's figures";
  if (ok("proof")) {
    const a = d.at("proof");
    const events = d.at("proof-events");
    rows.push({
      n: 9, clip: "C1", title: "/proof",
      pieces: demo([[a + 0.5, Math.min(events + 4.0, d.at("proof-end"))]]),
      beats: [{ html: "Don't take my word for it. The proof page counts every pool the keeper has created and settled," }, { t: events + 0.3, html: `and links ${orange("real ones on the explorer.")}` }],
      looks: [
        { from: a + 1.2, to: events - 2.6, ...LOOK.proofCounts },
        { from: events + 0.3, to: Infinity, ...LOOK.proofLinks },
      ],
      tags: [THIS_BUILD],
    });
  } else leftOut.push({ n: 9, clip: "C1", title: "/proof", why: why("proof") });
  if (ok("safety")) {
    const a = d.at("safety");
    const full = (D.shown?.safetyBadge ?? "").trim().toUpperCase() === "FULLY BACKED";
    rows.push({
      n: 10, clip: "C2", title: "/safety",
      pieces: demo([[a + 0.3, Math.min(a + 6.8, d.at("safety-end"))]]),
      beats: [{ html: full ? `The safety page shows every open pool, and the money backing it, ${orange("in its own vault.")}` : `The safety page shows every pool and ${orange("the money backing it.")}` }],
      looks: [{ from: a + 1.0, to: Infinity, ...LOOK.safety }],
      tags: [THIS_BUILD],
    });
  } else leftOut.push({ n: 10, clip: "C2", title: "/safety", why: why("safety") });
  if (ok("guide")) {
    const a = d.at("guide");
    rows.push({
      n: 11, clip: "C3", title: "/guide",
      pieces: demo([[a + 0.2, Math.min(a + 4.8, d.at("guide-end"))]]),
      beats: [{ html: `Judges: the guide has a ${orange("sixty-second tour.")}` }],
      looks: [{ from: a + 0.9, to: Infinity, ...LOOK.guide }],
      tags: [],
    });
  } else leftOut.push({ n: 11, clip: "C3", title: "/guide", why: why("guide") });

  rows.sort((x, y) => x.n - y.n);
  if (!rows.some((r) => r.pieces.some((x) => x.src === "demo"))) throw new Error("the demo take recorded none of its scenes: there is nothing to add to the product video");

  // ---- the timeline: a title card, the rows, the end card ----
  const segments = [{ kind: "title", at: 0, secs: TITLE_SECS }];
  const captions = [];
  const zooms = [];
  const summary = [];
  let t = TITLE_SECS;
  let last = null;
  for (const r of rows) {
    if (!r.pieces.length) throw new Error(`row ${r.n} has no footage left after the capture's rests were taken out`);
    const rowAt = t;
    if (r.card) {
      segments.push({ kind: "card", at: t, secs: CARD_SECS, row: r.n, big: r.card.big, small: r.card.small, src: r.pieces[0].src, resumeAt: r.pieces[0].from });
      t += CARD_SECS;
    }
    const placed = [];
    r.pieces.forEach((piece, i) => {
      const secs = piece.to - piece.from;
      // What stands beside the caption when this piece starts: inside a row, the seconds a trimmed wait cut;
      // at a row's first piece, that it was recorded earlier in the take than the row before it (the three
      // pages are recorded while the real pool's window runs out). A new row on a new page needs neither.
      let chip = null;
      if (last && last.src === piece.src) {
        const gap = piece.from - last.to;
        if (i > 0 && gap >= 1.5) chip = `cut · ${Math.round(gap)} s`;
        else if (i === 0 && gap < -1) chip = "recorded during the wait";
      }
      const seg = { kind: "footage", at: t, secs, row: r.n, src: piece.src, from: piece.from, to: piece.to, chip };
      segments.push(seg);
      placed.push(seg);
      last = piece;
      t += secs;
    });
    // Where the frame looks, on the video's clock: each look, for the part of each kept piece it covers.
    for (const look of r.looks ?? []) {
      for (const seg of placed) {
        const a = Math.max(seg.from, look.from);
        const b = Math.min(seg.to, look.to);
        if (b - a < 0.4) continue;
        zooms.push({ at: seg.at + (a - seg.from), until: seg.at + (b - seg.from), row: r.n, x: look.x, y: look.y, w: look.w });
      }
    }
    // A beat stands from its moment of the take; if that moment was cut, from the next kept piece.
    r.beats.forEach((b, i) => {
      let at = rowAt;
      if (i > 0 && b.dt !== undefined) at = rowAt + b.dt;
      else if (i > 0) {
        const seg = placed.find((s) => b.t < s.to) ?? placed.at(-1);
        at = seg.at + Math.max(0, b.t - seg.from);
      }
      captions.push({ at: Math.min(at, t - 0.5), row: r.n, html: b.html });
    });
    summary.push({ n: r.n, clip: r.clip, title: r.title, at: rowAt, secs: t - rowAt, src: r.pieces[0].src, tags: r.tags, pieces: r.pieces.length, card: r.card?.big ?? null });
  }
  segments.push({ kind: "end", at: t, secs: END_SECS });
  const total = t + END_SECS;
  captions.sort((x, y) => x.at - y.at);
  captions.forEach((c, i) => {
    c.secs = (captions[i + 1]?.at ?? t) - c.at;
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
  const note = "Real product footage at the speed it happened, in the script's order. No voice. Waits are cut, never sped up: a card or a chip says how long. Close-ups are crops of the same footage.";

  const said = [...captions.map((c) => c.html), ...facts, factsShort, note, ...segments.filter((s) => s.kind === "card").flatMap((s) => [s.big, s.small]), ...rows.flatMap((r) => r.tags)].map(plain);
  const bad = said.find((s) => BANNED.test(s));
  if (bad) throw new Error(`a line of the cut uses a word the kit never uses: "${bad}"`);
  if (total > CAP_SECS) throw new Error(`the cut is ${total.toFixed(1)} s, over the script's ${CAP_SECS} s cap: ${summary.map((r) => `row ${r.n} ${r.secs.toFixed(1)}`).join(", ")}`);

  return {
    total,
    segments,
    captions,
    zooms: zooms.sort((x, y) => x.at - y.at),
    rows: summary,
    leftOut: leftOut.sort((x, y) => x.n - y.n),
    facts,
    factsShort,
    note,
    said,
    takes: { product: P.startedAt, demo: D.startedAt },
    clockZero: { product: p.at("loaded"), demo: D.marks.find((m) => m.name === "capture-on")?.t ?? 0 },
    amounts: { estimatePay: premium, estimateGet: payout, premiumPaid, policyPays, locked: lockedAmount, claimed: claimAmount },
  };
}

/** The plan as lines of text: what demo-cut.mjs prints before it draws anything. */
export function describePlan(plan) {
  const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
  const lines = [`the cut: ${plan.total.toFixed(1)} s (${mmss(plan.total)}), ${plan.rows.length} of the script's 11 rows, cap ${CAP_SECS} s`];
  for (const r of plan.rows) {
    lines.push(`  row ${String(r.n).padStart(2)} [${r.clip}] ${mmss(r.at).padStart(6)}  ${r.secs.toFixed(1).padStart(5)} s  ${r.src.padEnd(7)} ${r.pieces} piece(s)${r.card ? `, card "${r.card}"` : ""}  ${r.title}`);
    for (const c of plan.captions.filter((x) => x.row === r.n)) {
      const rate = c.words / c.secs;
      lines.push(`         ${mmss(c.at).padStart(6)}  ${c.secs.toFixed(1).padStart(5)} s  ${String(c.words).padStart(2)} words${rate > 3.6 ? "  FAST TO READ" : ""}  ${plain(c.html)}`);
    }
  }
  for (const z of plan.zooms) lines.push(`  close-up ${mmss(z.at).padStart(6)} to ${mmss(z.until)} (row ${z.row}): ${z.w} px wide at ${z.x}, ${z.y}`);
  for (const s of plan.segments.filter((x) => x.chip)) lines.push(`  chip at ${mmss(s.at)} (row ${s.row}): ${s.chip}`);
  for (const r of plan.leftOut) lines.push(`  LEFT OUT row ${r.n} [${r.clip}] ${r.title}: ${r.why}`);
  return lines.join("\n");
}

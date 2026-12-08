/**
 * A second take of the real product, for the captioned demo video (demo-cut.mjs): the scenes of
 * docs/DEMO_VIDEO_SCRIPT.md that product-take.mjs does not record. It never repeats that take's sandbox run
 * (activate, simulated wick, claim): the demo cut takes those from the product take.
 *
 *   node launch-assets/v2/src/demo-take.mjs --state=<.data/e2e/burner.json> --keeper=<test keeper address> --out=<folder for the frames>
 *   ... --need-tape     do not start while the home page's liquidation tape reads "unavailable" (nothing is recorded or bought)
 *   ... --scale=2       device pixels per CSS pixel of the frames, 2 by default (2560x1800 frames of the same 1280x900
 *                       page, about 10 to 12 a second); 1 is the 1280x900 screencast at about 30. See frameCapture in lib.mjs
 *
 * WHERE IT MAY RUN. The same place as product-take.mjs and nowhere else: the local e2e build on
 * http://localhost:3100, answering as the test keeper named on the command line (never the live keeper), with
 * the e2e suite's own funded devnet burner. It refuses anything else, funds nothing and reads no key. Run it
 * after product-take.mjs has ended, not beside it: both use the same burner.
 *
 * WHAT IT RECORDS, in this order (the script's clip names in brackets):
 *   home      [A1] the top of the home page: the headline and the liquidation tape. Nothing is tapped.
 *   sandbox   [A1] the page scrolls down to the simulated position: its heading, the badge "Simulated", the chart.
 *                  Nothing is tapped. (The cover card, "Crash cover" and "SANDBOX", is on screen in the home scene.)
 *   real      [B1] "Try a real trader": a public Phoenix position read live from mainnet; Adjust, "5m Fast",
 *                  "Activate Liqback", "LIQBACK ARMED". A real devnet purchase with test mUSDC, on a real pool
 *                  (no simulator on it).
 *   pool      [B2] "Policy page": the pool's page while it is open.
 *   proof     [C1] /proof, as far as "Real events on the explorer". The block badged "Simulated" stays off screen.
 *   safety    [C2] /safety: the headline, the badge and the totals row.
 *   guide     [C3] /guide#judges.
 *   resolved  [B3] the pool's page after the keeper resolved it, and the pointer on the resolveMarket link.
 * The three pages are recorded while the 5-minute window runs out, as the script says to. The capture rests
 * for the rest of the wait; the cut says so on screen.
 *
 * A scene that cannot be recorded is left out and the take goes on: no real trader holds a position right
 * now, cover is not on sale, the premium is more than this take may spend, the pool did not resolve in time.
 * The take's record says which and why, and demo-cut.mjs then leaves those rows of the script out. Nothing
 * is made up in their place.
 *
 * WHAT IT WRITES. Like product-take.mjs: JPEG frames, each with the time it was drawn, at --scale, into
 * --out, and manifest.json: every frame's time, a mark for each scene, step and tap, what the page showed
 * and the Solscan links. Nothing is drawn onto the page. The frames stay outside the repo.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frameCapture, launchChromium } from "./lib.mjs";

const arg = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const BASE = "http://localhost:3100";
/** The hosted keeper on Fly (scripts/lib/test-keeper.ts LIVE_KEEPER). This script never runs against it. */
const LIVE_KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const VIEWPORT = { width: 1280, height: 900 };
/** Device pixels per CSS pixel of the frames (frameCapture in lib.mjs): 2 by default, so close-ups are drawn from real pixels. */
const SCALE = Number(process.argv.slice(2).find((a) => a.startsWith("--scale="))?.slice(8) ?? 2);
if (![1, 2, 3].includes(SCALE)) throw new Error("--scale must be 1, 2 or 3");
/** What the sticky bar covers at the top of the screen. */
const HEADER_H = 84;
/** The most test mUSDC this take spends on the real pool's premium. Above it, half the cover is tried, then the scene is left out. */
const MAX_PREMIUM = 150;
const statePath = arg("state");
const keeper = arg("keeper");
const out = arg("out");
const needTape = process.argv.includes("--need-tape");
if (!statePath || !keeper || !out) throw new Error("usage: demo-take.mjs --state=<burner.json> --keeper=<test keeper address> --out=<folder> [--need-tape]");
if (keeper === LIVE_KEEPER) throw new Error("that is the live keeper: refusing");
mkdirSync(out, { recursive: true });

const t0 = Date.now() / 1000;
const now = () => Date.now() / 1000 - t0;
const manifest = { kind: "demo", notes: ["Every scroll during the take is stepped between grabs (an eased glide over about 0.7 s): it changes only how the page moves between two positions, never what the page shows."], base: BASE, viewport: VIEWPORT, scale: SCALE, frameSize: null, keeper, startedAt: new Date().toISOString(), t0, frames: [], marks: [], scenes: {}, links: {}, shown: {}, console: [], error: null };
const save = () => writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest));
const mark = (name, extra = {}) => {
  manifest.marks.push({ name, t: Number(now().toFixed(3)), ...extra });
  console.log(`${now().toFixed(1).padStart(7)} s  ${name}${extra.label ? `: ${extra.label}` : ""}`);
  save();
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await launchChromium({ full: SCALE > 1 });
let page;
try {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE, colorScheme: "dark", storageState: statePath, baseURL: BASE });

  // The build must be the test keeper's. Asked before any page opens.
  const keeperState = async () => {
    const res = await context.request.get("/api/keeper/state", { timeout: 60_000 }).catch(() => null);
    return res?.ok() ? await res.json().catch(() => null) : null;
  };
  let answered = null;
  for (let i = 0; i < 10 && !answered; i++) {
    answered = (await keeperState())?.keeper ?? null;
    if (!answered) await sleep(3000);
  }
  if (answered !== keeper || answered === LIVE_KEEPER) throw new Error(`the build's keeper is ${answered}, not the test keeper ${keeper}: refusing`);

  /** Room for one more pool of that asset on the test keeper's book (e2e/helpers.ts waitForPoolRoom): at most one open. */
  const waitForPoolRoom = async (symbol) => {
    for (const deadline = Date.now() + 8 * 60_000; ; ) {
      const body = await keeperState();
      const open = (body?.markets ?? []).filter((m) => m.symbol === symbol && !m.resolved && !(m.pull && (m.pull.state === "landed" || m.pull.state === "none"))).length;
      if (body && open <= 1) return open;
      if (Date.now() > deadline) throw new Error(`the test keeper still has ${open} open ${symbol} pools after 8 minutes: no room for the take's pool`);
      await sleep(10_000);
    }
  };

  page = await context.newPage();
  page.on("pageerror", (e) => manifest.console.push({ t: now(), kind: "pageerror", text: String(e).slice(0, 300) }));
  page.on("console", (m) => m.type() === "error" && manifest.console.push({ t: now(), kind: "console", text: m.text().slice(0, 300) }));

  // ---- the frames: what the browser drew, when (frameCapture in lib.mjs) ----
  const frames = await frameCapture({ context, page, out, t0, scale: SCALE, viewport: VIEWPORT, frames: manifest.frames });
  manifest.frameSize = await frames.check();
  manifest.grabs = frames.counts; // grabs the page scrolled under (grabbed again) and grabs left out
  mark("frames", { label: `${manifest.frameSize} (scale ${SCALE})` });
  let capturing = false;
  const capture = async (on) => {
    if (on === capturing) return;
    capturing = on;
    await frames.set(on);
    mark(on ? "capture-on" : "capture-off");
  };

  const hold = (ms) => page.waitForTimeout(ms);
  const still = (name) => frames.still(join(out, `still-${name}.jpg`));
  /** Moves the pointer to the control, notes where and when (the cut draws a ring there), then presses it. */
  const tap = async (locator, label) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error(`nothing to tap: ${label}`);
    await frames.layout();
    // On the control's left third (at least 24 px in), so the cut's ring does not sit on the label's figures.
    const dx = Math.max(box.width / 6, Math.min(box.width / 2, 24));
    const x = box.x + dx;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y, { steps: 12 });
    mark("tap", { label, x: Math.round(x), y: Math.round(y), w: Math.round(box.width), h: Math.round(box.height) });
    await hold(450);
    await locator.click({ position: { x: dx, y: box.height / 2 } });
  };
  const scrollTo = async (top) => {
    const t = Date.now();
    await frames.scrollTo(top);
    await hold(Math.max(300, 1100 - (Date.now() - t)));
  };
  const docBox = (locator) =>
    locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY };
    });
  const text = async (locator) => ((await locator.textContent()) ?? "").trim();
  /** The text if the element is there now; null otherwise, without waiting for it. */
  const textIf = async (locator) => ((await locator.count()) > 0 ? text(locator.first()).catch(() => null) : null);
  const walletUsdc = async () => {
    const m = (await page.locator("header button[aria-haspopup='dialog']").locator("span").allTextContents()).join(" ").match(/([\d,]+(?:\.\d+)?)\s*mUSDC/);
    return m ? Number(m[1].replace(/,/g, "")) : 0;
  };
  /**
   * One scene. Its marks are "<name>" (given by the scene itself, when what it shows is on screen) and
   * "<name>-end". A scene that throws is recorded as not there, with the reason, and the take goes on.
   */
  const scene = async (name, fn) => {
    try {
      await fn();
      mark(`${name}-end`);
      manifest.scenes[name] = { ok: true };
      await still(name);
    } catch (e) {
      const why = String(e?.message ?? e).split("\n")[0].slice(0, 300);
      manifest.scenes[name] = { ok: false, why };
      mark(`${name}-left-out`, { label: why });
      await frames.still(join(out, `still-${name}-left-out.jpg`));
    }
    save();
    return manifest.scenes[name].ok;
  };

  // ---- before the capture starts: the page as a first visit sees it, with the funded burner ----
  await page.goto("/");
  await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 60_000 });
  const card = page.locator("#cover-quote");
  const instrument = page.locator("#instrument");
  const source = page.getByRole("group", { name: "Position source" });
  for (const deadline = Date.now() + 150_000; ; ) {
    manifest.shown.walletBefore = await walletUsdc();
    if (manifest.shown.walletBefore >= 60) break;
    if (Date.now() > deadline) throw new Error("the burner never showed a usable mUSDC balance: run the suite's setup project first");
    await hold(1000);
  }
  if ((await page.locator("html").getAttribute("data-theme")) !== "dark") {
    await page.locator("header").getByRole("button", { name: "Dark theme" }).click();
    await hold(600);
  }
  manifest.shown.theme = await page.locator("html").getAttribute("data-theme");
  // --need-tape: the home page's "LATEST PHOENIX LIQUIDATIONS" line must show the tape before anything is
  // recorded or bought. On a build whose keeper cannot read Phoenix right now it reads "unavailable", in
  // every frame of the home page; the take then stops here, with nothing spent, to be run again later.
  if (needTape) {
    const tapeLine = page.locator("[data-part='liq-tape']").first();
    for (const deadline = Date.now() + 45_000; ; ) {
      const words = ((await textIf(tapeLine)) ?? "").replace(/\s+/g, " ");
      if (words && !/unavailable/i.test(words)) break;
      if (Date.now() > deadline) throw new Error(`the liquidation tape reads "${words || "nothing"}" on this build: the take is not started (--need-tape)`);
      await hold(3000);
    }
  }
  // The chip "New here? 20-second tour" is closed with its own ×, as the script says to before recording.
  const hint = page.locator("[data-part='tour-hint'] button").last();
  if ((await hint.count()) > 0 && (await hint.isVisible().catch(() => false))) await hint.click().catch(() => {});
  // A policy this browser still shows (ended or not) would stand where the scenes need a free card.
  const another = page.getByRole("button", { name: "Insure another position" });
  if ((await another.count()) > 0) await another.first().click();
  if ((await page.locator("[data-part='source-locked']").count()) > 0) throw new Error("this burner has an open policy on the page: wait until it has settled, then run the take again");
  const simulated = instrument.getByRole("heading", { name: "25x Long SOL" });
  if (!(await simulated.waitFor({ timeout: 8000 }).then(() => true, () => false))) await source.getByRole("button", { name: "Demo position" }).click();
  await simulated.waitFor({ timeout: 60_000 });
  const pay = page.getByText("You pay").locator("xpath=following-sibling::div[1]");
  const get = page.getByText("You get if touched").locator("xpath=following-sibling::div[1]");
  const priced = /^\$\d[\d,]*\.\d{2}$/;
  // The sandbox card's two numbers, if the page prices it without a tap; the sandbox scene says what it showed.
  await pay.filter({ hasText: priced }).waitFor({ timeout: 60_000 }).catch(() => {});
  await page.evaluate(() => window.scrollTo(0, 0));
  await hold(800);

  // ---- home [A1]: the headline and the tape ----
  await capture(true);
  await scene("home", async () => {
    manifest.shown.headline = (await text(page.getByRole("heading", { level: 1 }).first())).replace(/\s+/g, " ");
    manifest.shown.tape = ((await textIf(page.locator("[data-part='liq-tape']"))) ?? "").replace(/\s+/g, " ").slice(0, 200) || null;
    mark("home", { label: `wallet ${manifest.shown.walletBefore} mUSDC, theme ${manifest.shown.theme}` });
    await hold(8500);
  });

  // ---- sandbox [A1]: down to the simulated position ----
  await scene("sandbox", async () => {
    await scrollTo((await docBox(instrument)).top - HEADER_H - 16);
    manifest.shown.simulatedLabel = await text(instrument.locator("[data-part='simulated-label']"));
    manifest.shown.sandboxPay = (await textIf(pay)) ?? "";
    manifest.shown.sandboxGet = (await textIf(get)) ?? "";
    mark("sandbox", { label: `${manifest.shown.simulatedLabel} · you pay ${manifest.shown.sandboxPay}, you get if touched ${manifest.shown.sandboxGet}` });
    await hold(7000);
  });

  // ---- real [B1]: a public Phoenix position, the 5-minute window, one tap ----
  let poolUrl = null;
  const realOk = await scene("real", async () => {
    await scrollTo(0);
    const answer = page.waitForResponse((r) => r.url().includes("/api/phoenix/real-trader"), { timeout: 90_000 });
    await tap(source.getByRole("button", { name: "Try a real trader" }), "Try a real trader");
    const body = await (await answer).json().catch(() => null);
    if (!body?.ok || !body.authority) throw new Error(`no real trader was picked (${body?.reason ?? "no answer"}): the page stayed on the simulated position`);
    await instrument.getByText(/on-chain · mainnet read/i).first().waitFor({ timeout: 60_000 });
    if ((await instrument.locator("[data-part='simulated-label']").count()) > 0) throw new Error("the position card still says Simulated after a real trader was picked");
    const title = await text(instrument.getByRole("heading", { level: 2 }).first());
    const symbol = title.match(/(SOL|BTC|ETH)$/)?.[1];
    if (!symbol) throw new Error(`the real position's heading is "${title}": not a SOL, BTC or ETH perp`);
    manifest.shown.realTitle = title;
    manifest.shown.realSymbol = symbol;
    manifest.shown.realSource = body.source ?? null;
    manifest.shown.realLine = await textIf(instrument.locator("[data-part='real-trader-line']"));
    // The position card first, then back up to the cover card.
    const pos = await docBox(instrument);
    await scrollTo(pos.top - HEADER_H - 16);
    mark("real-loaded", { label: `${title} · ${body.source ?? "?"}` });
    await hold(4500);

    // Room on the test keeper's book for one more pool of this asset: waited for off camera.
    await capture(false);
    const open = await waitForPoolRoom(symbol);
    mark("pool-room", { label: `${open} open ${symbol} pool(s)` });
    await scrollTo(0);
    await capture(true);
    await hold(600);

    const adjust = card.locator("details[data-part='adjust']");
    if ((await adjust.count()) > 0 && !(await adjust.evaluate((el) => el.open))) await tap(adjust.locator("summary"), "Adjust");
    const fast = page.getByRole("group", { name: "Cover window" }).getByRole("button", { name: "5m Fast" });
    await fast.waitFor({ timeout: 30_000 });
    mark("adjust-open");
    await hold(900);
    await tap(fast, "5m Fast");
    await hold(900);
    await pay.filter({ hasText: priced }).waitFor({ timeout: 90_000 }).catch(() => {
      throw new Error("no price was offered for cover on this position (cover may be paused for it right now)");
    });
    const premium = async () => Number((await text(pay)).replace(/[$,]/g, ""));
    const limit = Math.min(MAX_PREMIUM, (await walletUsdc()) - 10);
    if ((await premium()) > limit) {
      await tap(page.getByRole("group", { name: "Cover size" }).getByRole("button", { name: "50%" }), "50%");
      await hold(2500);
      await pay.filter({ hasText: priced }).waitFor({ timeout: 60_000 });
      manifest.shown.realCoverSize = "50%";
    }
    if ((await premium()) > limit) throw new Error(`the smallest cover on this position costs $${(await premium()).toFixed(2)}, more than this take may spend ($${limit.toFixed(2)})`);
    manifest.shown.realPay = await text(pay);
    manifest.shown.realGet = await text(get);
    manifest.shown.realPaysIf = await textIf(card.getByText(/^Pays if /));
    mark("real-quoted", { label: `you pay ${manifest.shown.realPay}, you get if touched ${manifest.shown.realGet}` });
    await hold(2000);

    const armed = page.getByText("LIQBACK ARMED", { exact: true }).first();
    const accept = page.getByRole("button", { name: /^Accept \$[\d.,]+ and activate$/ }).first();
    await tap(page.getByRole("button", { name: "Activate Liqback", exact: true }), "Activate Liqback");
    for (let i = 0; i < 3; i++) {
      await armed.or(accept).first().waitFor({ timeout: 120_000 });
      if (await armed.isVisible()) break;
      await tap(accept, await text(accept));
    }
    await armed.waitFor({ timeout: 120_000 });
    mark("real-armed");
    // From here on the cover is bought: nothing below may fail the scene.
    manifest.links.realCover = await page.getByRole("link", { name: /^cover tx / }).first().getAttribute("href", { timeout: 15_000 }).catch(() => null);
    manifest.shown.realPolicyLine = await textIf(card.locator("[data-part='policy-line']"));
    manifest.shown.realPremiumPaid = await textIf(page.getByText("Premium paid").locator("xpath=following-sibling::dd[1]"));
    manifest.shown.realPoolNote = (await card.getByText("This is a real pool: it resolves from recorded Phoenix prices only.").count().catch(() => 0)) > 0;
    save();
    await hold(4500);
  });

  // ---- pool [B2]: the pool's own page, open ----
  const poolOk =
    realOk &&
    (await scene("pool", async () => {
      await tap(card.getByRole("link", { name: /^Policy page/ }), "Policy page");
      await page.waitForURL(/\/cover\//, { timeout: 60_000 });
      await page.getByText("Resolution proof", { exact: true }).first().waitFor({ timeout: 60_000 });
      await page.getByText("Open — watching the price").first().waitFor({ timeout: 60_000 });
      poolUrl = page.url();
      manifest.links.pool = poolUrl;
      manifest.shown.poolBadge = (await page.getByText("Resolves from recorded prices", { exact: true }).count()) > 0;
      manifest.shown.poolHeadline = ((await textIf(page.getByRole("heading", { level: 1 }).first())) ?? "").replace(/\s+/g, " ").slice(0, 200) || null;
      await page.evaluate(() => window.scrollTo(0, 0));
      await hold(500);
      mark("pool-open", { label: manifest.shown.poolHeadline ?? "" });
      await hold(10_000);
    }));
  const openedAt = now();

  // ---- the three pages [C1 to C3], while the window runs out ----
  await capture(true);
  await scene("proof", async () => {
    await page.goto("/proof");
    await page.getByRole("heading", { level: 1, name: "Check it yourself." }).waitFor({ timeout: 60_000 });
    await page.locator("[data-part='proof-markets'] [data-part='proof-value']").first().waitFor({ timeout: 60_000 });
    await hold(1500);
    mark("proof");
    await hold(4500);
    // Down to "Real events on the explorer", and never so far that the block badged "Simulated" comes on screen.
    const events = await docBox(page.locator("[data-part='proof-links']"));
    const simulated = page.locator("[data-part='proof-simulated']");
    const simTop = (await simulated.count()) > 0 ? (await docBox(simulated)).top : Infinity;
    await scrollTo(Math.min(events.top - HEADER_H - 24, simTop - VIEWPORT.height - 12));
    manifest.shown.proofSimulatedOffScreen = await page.evaluate((vh) => {
      const el = document.querySelector("[data-part='proof-simulated']");
      return !el || el.getBoundingClientRect().top >= vh;
    }, VIEWPORT.height);
    if (!manifest.shown.proofSimulatedOffScreen) throw new Error('the block badged "Simulated" is on screen on /proof: the scene is left out');
    mark("proof-events");
    await hold(5000);
  });
  await scene("safety", async () => {
    await page.goto("/safety");
    await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 60_000 });
    const badge = page.locator("[data-part='safety-badge']").first();
    await badge.waitFor({ timeout: 90_000 });
    await page.locator("[data-part='safety-totals']").waitFor({ timeout: 90_000 });
    manifest.shown.safetyHeadline = (await text(page.getByRole("heading", { level: 1 }).first())).replace(/\s+/g, " ");
    manifest.shown.safetyBadge = (await text(badge)).replace(/\s+/g, " ");
    await hold(1200);
    mark("safety", { label: manifest.shown.safetyBadge });
    await hold(8000);
  });
  await scene("guide", async () => {
    await page.goto("/guide#judges");
    const title = page.locator("#judges-title");
    await title.waitFor({ timeout: 60_000 });
    manifest.shown.guideTitle = (await text(title)).replace(/\s+/g, " ");
    await scrollTo((await docBox(page.locator("#judges"))).top - HEADER_H - 24);
    mark("guide", { label: manifest.shown.guideTitle });
    await hold(5500);
  });
  await capture(false);

  // ---- resolved [B3]: the pool's page after the keeper resolved it ----
  if (poolOk)
    await scene("resolved", async () => {
      const verdict = page.getByText(/Resolved (NO — not touched|YES — touched)/).first();
      await page.goto(poolUrl);
      for (const deadline = Date.now() + 14 * 60_000; ; ) {
        if ((await verdict.count()) > 0) break;
        if (Date.now() > deadline) throw new Error("the pool had not resolved 14 minutes after its page was last opened");
        await hold(20_000);
        if ((await verdict.count()) === 0) await page.reload().catch(() => {});
        await page.getByText("Resolution proof", { exact: true }).first().waitFor({ timeout: 60_000 }).catch(() => {});
      }
      manifest.shown.resolvedText = ((await text(verdict)).match(/Resolved (NO — not touched|YES — touched)/) ?? [""])[0];
      manifest.shown.resolved = manifest.shown.resolvedText.startsWith("Resolved YES") ? "YES" : "NO";
      manifest.shown.waitSecs = Math.round(now() - openedAt);
      await page.evaluate(() => window.scrollTo(0, 0));
      await capture(true);
      await hold(900);
      mark("pool-resolved", { label: `${manifest.shown.resolvedText}, ${manifest.shown.waitSecs} s after the open page` });
      await hold(4500);
      const tx = page.getByRole("link", { name: /^resolveMarket / }).first();
      if ((await tx.count()) > 0) {
        manifest.links.resolution = await tx.getAttribute("href");
        await tx.scrollIntoViewIfNeeded();
        await hold(900);
        const box = await tx.boundingBox();
        if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 });
        mark("resolve-link", box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : {});
        await hold(5500);
      }
    });
  await capture(false);
  mark("end", { label: Object.entries(manifest.scenes).map(([k, v]) => `${k} ${v.ok ? "ok" : "left out"}`).join(", ") });
} catch (e) {
  manifest.error = String(e?.stack ?? e).slice(0, 2000);
  mark("error", { label: String(e).slice(0, 300) });
  if (page) await page.screenshot({ path: join(out, "still-error.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  save();
  await browser.close();
  console.log(`${manifest.frames.length} frames, ${manifest.marks.length} marks, manifest in ${join(out, "manifest.json")}`);
}

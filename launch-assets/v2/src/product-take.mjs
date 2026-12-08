/**
 * One take of the real product, for the launch kit: the sandbox position on the home page, Activate Liqback,
 * the simulated wick, "LIQBACK TRIGGERED — PAYOUT LOCKED", the wait for the window to end, the claim.
 *
 * WHAT IT FINDS THE PAGE BY. The page's own labels, as the renamed site prints them: "Try it now — no wallet
 * needed", "Activate Liqback", "LIQBACK ARMED", "Simulate ±N% Scam Wick", "Claim in m:ss", "Claim $N". The
 * banner that says the payout is locked ("LIQBACK TRIGGERED — PAYOUT LOCKED" since the rename) is found by its
 * part name (data-part="payout-locked", src/components/PositionCard.tsx), not by its words, so a change of its
 * wording does not stop a take; the words it showed are kept in the take's record (shown.lockedBanner).
 *
 *   node launch-assets/v2/src/product-take.mjs --state=<.data/e2e/burner.json> --keeper=<test keeper address> --out=<folder for the frames>
 *
 * WHERE IT MAY RUN. Only against the local e2e build on http://localhost:3100, and only when that build
 * answers as the test keeper named on the command line (never the live keeper): it buys cover, sends a
 * simulated wick and claims, all real devnet transactions with test mUSDC. It refuses anything else. The
 * wallet is the e2e suite's own devnet burner (its saved browser storage), funded by the suite's setup
 * project; run `playwright test --project=setup` first. This script funds nothing and reads no key.
 *
 * WHAT IT WRITES. The page as the browser drew it, in real time: JPEG frames, each with the time it was
 * drawn, into --out (at --scale=2, the default, 2560x1800 frames of the same 1280x900 page, about 10 to 12
 * a second; --scale=1 is the 1280x900 screencast at about 30: see frameCapture in lib.mjs), plus manifest.json: every frame's time, a mark for each step and tap, the
 * figures the page showed and the Solscan links of the transactions. Nothing is drawn onto the page. The
 * frames stay outside the repo; product-cut.mjs makes the video from them.
 *
 * The capture stops while the cover window runs out (the page only counts down) and starts again shortly
 * before the claim opens; the cut says so on screen.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frameCapture, launchChromium } from "./lib.mjs";

const arg = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const BASE = "http://localhost:3100";
/** The hosted keeper on Fly (scripts/lib/test-keeper.ts LIVE_KEEPER). This script never runs against it. */
const LIVE_KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const VIEWPORT = { width: 1280, height: 900 };
const statePath = arg("state");
const keeper = arg("keeper");
const out = arg("out");
/** Opt-in: do not start while the home page's liquidation tape reads "unavailable". Without it the take is as before. */
const needTape = process.argv.includes("--need-tape");
/** Device pixels per CSS pixel of the frames (frameCapture in lib.mjs): 2 by default, so close-ups are drawn from real pixels. */
const SCALE = Number(arg("scale") ?? 2);
if (![1, 2, 3].includes(SCALE)) throw new Error("--scale must be 1, 2 or 3");
if (!statePath || !keeper || !out) throw new Error("usage: product-take.mjs --state=<burner.json> --keeper=<test keeper address> --out=<folder>");
if (keeper === LIVE_KEEPER) throw new Error("that is the live keeper: refusing");
mkdirSync(out, { recursive: true });

const t0 = Date.now() / 1000;
const now = () => Date.now() / 1000 - t0;
const manifest = { base: BASE, notes: ["Every scroll during the take is stepped between grabs (an eased glide over about 0.7 s): it changes only how the page moves between two positions, never what the page shows."], viewport: VIEWPORT, scale: SCALE, frameSize: null, keeper, startedAt: new Date().toISOString(), t0, frames: [], marks: [], links: {}, shown: {}, console: [], error: null };
const save = () => writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest));
const mark = (name, extra = {}) => {
  manifest.marks.push({ name, t: Number(now().toFixed(3)), ...extra });
  console.log(`${now().toFixed(1).padStart(7)} s  ${name}${extra.label ? `: ${extra.label}` : ""}`);
  save();
};

const browser = await launchChromium({ full: SCALE > 1 });
let page;
try {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE, colorScheme: "dark", storageState: statePath, baseURL: BASE });

  // The build must be the test keeper's. Asked before any page opens.
  let answered = null;
  for (let i = 0; i < 10 && !answered; i++) {
    const res = await context.request.get("/api/keeper/state", { timeout: 60_000 }).catch(() => null);
    if (res?.ok()) answered = (await res.json()).keeper ?? null;
    if (!answered) await new Promise((r) => setTimeout(r, 3000));
  }
  if (answered !== keeper || answered === LIVE_KEEPER) throw new Error(`the build's keeper is ${answered}, not the test keeper ${keeper}: refusing`);

  // Room for one more SOL pool on the test keeper's book (e2e/helpers.ts waitForPoolRoom): at most one open.
  for (const deadline = Date.now() + 8 * 60_000; ; ) {
    const res = await context.request.get("/api/keeper/state", { timeout: 60_000 }).catch(() => null);
    const body = res?.ok() ? await res.json().catch(() => null) : null;
    const open = (body?.markets ?? []).filter((m) => m.symbol === "SOL" && !m.resolved && !(m.pull && (m.pull.state === "landed" || m.pull.state === "none"))).length;
    if (body && open <= 1) {
      mark("pool-room", { label: `${open} open SOL pool(s)` });
      break;
    }
    if (Date.now() > deadline) throw new Error(`the test keeper still has ${open} open SOL pools after 8 minutes: no room for the take's pool`);
    await new Promise((r) => setTimeout(r, 10_000));
  }

  page = await context.newPage();
  page.on("pageerror", (e) => manifest.console.push({ t: now(), kind: "pageerror", text: String(e).slice(0, 300) }));
  page.on("console", (m) => m.type() === "error" && manifest.console.push({ t: now(), kind: "console", text: m.text().slice(0, 300) }));

  // ---- the frames: what the browser drew, when (frameCapture in lib.mjs) ----
  const frames = await frameCapture({ context, page, out, t0, scale: SCALE, viewport: VIEWPORT, frames: manifest.frames });
  manifest.frameSize = await frames.check();
  manifest.grabs = frames.counts; // grabs the page scrolled under (grabbed again) and grabs left out
  mark("frames", { label: `${manifest.frameSize} (scale ${SCALE})` });
  const capture = (on) => frames.set(on);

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
  const docTop = (locator) => locator.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const text = async (locator) => ((await locator.textContent()) ?? "").trim();
  /** The text if the element is there now; null otherwise, without waiting for it. */
  const textIf = async (locator) => ((await locator.count()) > 0 ? text(locator.first()).catch(() => null) : null);

  await capture(true);
  await page.goto("/");
  await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 60_000 });
  const card = page.locator("#cover-quote");
  const instrument = page.locator("#instrument");

  // The burner's balance on the wallet pill, as the suite waits for it (e2e/helpers.ts waitForFundedWallet).
  const pill = page.locator("header button[aria-haspopup='dialog']");
  for (const deadline = Date.now() + 150_000; ; ) {
    const m = (await pill.locator("span").allTextContents()).join(" ").match(/([\d,]+(?:\.\d+)?)\s*mUSDC/);
    const balance = m ? Number(m[1].replace(/,/g, "")) : 0;
    if (balance >= 60) {
      manifest.shown.walletBefore = balance;
      break;
    }
    if (Date.now() > deadline) throw new Error("the burner never showed a usable mUSDC balance: run the suite's setup project first");
    await hold(1000);
  }
  // The dark theme, the one a first visit gets. If the saved browser storage carries the light one, switch with the header's own key.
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
  mark("loaded", { label: `wallet ${manifest.shown.walletBefore} mUSDC, theme ${manifest.shown.theme}` });
  await hold(3000);

  // 1. The sandbox position.
  await tap(page.getByRole("button", { name: "Try it now — no wallet needed" }), "Try it now");
  await instrument.getByRole("heading", { name: "25x Long SOL" }).waitFor({ timeout: 30_000 });
  manifest.shown.simulatedLabel = await text(instrument.locator("[data-part='simulated-label']"));
  const pay = page.getByText("You pay").locator("xpath=following-sibling::div[1]");
  const get = page.getByText("You get if touched").locator("xpath=following-sibling::div[1]");
  await pay.filter({ hasText: /^\$\d[\d,]*\.\d{2}$/ }).waitFor({ timeout: 90_000 });
  manifest.shown.youPay = await text(pay);
  manifest.shown.youGet = await text(get);
  await scrollTo(0);
  mark("quoted", { label: `you pay ${manifest.shown.youPay}, you get if touched ${manifest.shown.youGet}` });
  await still("1-quoted");
  await hold(3500);

  // 2. One tap. If the live pool priced above the estimate the key asks once more, with the real number.
  const armed = page.getByText("LIQBACK ARMED", { exact: true });
  const accept = page.getByRole("button", { name: /^Accept \$[\d.,]+ and activate$/ }).first();
  await tap(page.getByRole("button", { name: "Activate Liqback", exact: true }), "Activate Liqback");
  for (let i = 0; i < 3; i++) {
    await armed.or(accept).first().waitFor({ timeout: 120_000 });
    if (await armed.isVisible()) break;
    await tap(accept, await text(accept));
  }
  await armed.waitFor({ timeout: 120_000 });
  mark("armed");
  manifest.links.cover = await page.getByRole("link", { name: /^cover tx / }).getAttribute("href");
  manifest.shown.policyLine = await textIf(card.locator("[data-part='policy-line']"));
  manifest.shown.premiumPaid = await textIf(page.getByText("Premium paid").locator("xpath=following-sibling::dd[1]"));
  save();
  await still("2-armed");
  await hold(3500);

  // 3. The simulated wick. When the key and the chart fit on screen together, show both before the tap.
  const wick = card.getByRole("button", { name: /^Simulate [+-]\d+% Scam Wick$/ });
  await wick.waitFor({ timeout: 30_000 });
  manifest.shown.wickKey = await text(wick);
  const stage = page.locator("#wick-stage");
  const stageBox = await stage.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY };
  });
  // What the sticky bar covers at the top of the screen (the nav keeps its place while the page scrolls).
  const headerH = 84;
  const both = stageBox.bottom + 60 - VIEWPORT.height;
  const wickTop = await docTop(wick);
  const together = wickTop >= both + headerH + 12;
  if (together) {
    await scrollTo(both);
    mark("wick-and-chart-in-view");
    await hold(2000);
  }
  await tap(wick, manifest.shown.wickKey);
  mark("wick-sent", { together });
  // 210 and not 150: the share receipt that appears under the chart prints the page's host in its footer, which
  // on this build is localhost:3100. In the Dec 7 take, at 150, that line sat on the last 11 px of the screen;
  // 60 px more room above keeps it below the screen. Check a new take all the same (README, `covers`).
  if (!together) await scrollTo(stageBox.top - headerH - 210);
  const lockedBanner = instrument.locator("[data-part='payout-locked']").first();
  await lockedBanner.waitFor({ timeout: 120_000 });
  mark("locked");
  manifest.shown.lockedBanner = (await textIf(lockedBanner.locator("div"))) ?? null;
  manifest.shown.simulatedTrigger = await instrument.getByText("Simulated trigger", { exact: true }).isVisible().catch(() => false);
  manifest.shown.simulatedWick = await instrument.getByText("Simulated wick", { exact: true }).isVisible().catch(() => false);
  const counter = instrument.locator(".text-green", { hasText: /^\+\$[\d,.]+\s*USDC$/ }).first();
  await counter.waitFor({ timeout: 15_000 }).catch(() => {});
  await hold(2500);
  manifest.shown.counter = await textIf(counter);
  mark("counter", { label: manifest.shown.counter ?? "not read" });
  await still("3-locked-chart");
  await hold(3500);

  // 4. Back to the policy: locked, and the claim counting down.
  await scrollTo(0);
  const countdown = page.getByRole("button", { name: /^Claim in \d+:\d{2}$/ }).first();
  await countdown.waitFor({ timeout: 15_000 }).catch(() => {});
  if ((await countdown.count()) > 0) await countdown.scrollIntoViewIfNeeded().catch(() => {});
  manifest.shown.countdown = await textIf(countdown);
  mark("countdown", { label: manifest.shown.countdown ?? "not read" });
  await still("4-countdown");
  await hold(4500);

  // 5. The window runs out. The capture rests until shortly before the claim opens.
  await capture(false);
  mark("capture-paused");
  const claim = page.locator("section.card").getByRole("button", { name: /^Claim \$[\d,.]+$/ }).first();
  let resumed = false;
  for (const deadline = Date.now() + 10 * 60_000; ; ) {
    const open = (await claim.count()) > 0 && (await claim.isEnabled().catch(() => false));
    const left = ((await textIf(countdown)) ?? "").match(/(\d+):(\d{2})$/);
    const secs = left ? Number(left[1]) * 60 + Number(left[2]) : 0;
    if (!resumed && (open || !left || secs <= 8)) {
      await capture(true);
      resumed = true;
      mark("capture-resumed", { label: left ? `Claim in ${left[0]}` : "countdown over" });
    }
    if (open) break;
    if (Date.now() > deadline) throw new Error("the claim did not open within 10 minutes of the countdown");
    await hold(resumed ? 500 : 2000);
  }
  await claim.scrollIntoViewIfNeeded();
  manifest.shown.claimKey = await text(claim);
  const hrefIf = async (locator) => ((await locator.count()) > 0 ? locator.first().getAttribute("href").catch(() => null) : null);
  manifest.links.resolution = await hrefIf(page.getByRole("link", { name: /^keeper resolution / }));
  mark("claim-open", { label: manifest.shown.claimKey });
  await still("5-claim-open");
  await hold(3000);

  // 6. The claim: a real devnet transaction.
  await tap(claim, manifest.shown.claimKey);
  const claimed = page.getByText(/claimed to your wallet for a/).first();
  await claimed.waitFor({ timeout: 150_000 });
  mark("claimed");
  manifest.shown.claimedLine = (await text(claimed)).slice(0, 200);
  await hold(800);
  manifest.links.claim = await hrefIf(page.getByRole("link", { name: /^claim tx [1-9A-HJ-NP-Za-km-z]{6}…/ }));
  await hold(1500);
  const after = (await pill.locator("span").allTextContents()).join(" ").match(/([\d,]+(?:\.\d+)?)\s*mUSDC/);
  manifest.shown.walletAfter = after ? Number(after[1].replace(/,/g, "")) : null;
  await still("6-claimed");
  await hold(4000);
  mark("end", { label: `wallet ${manifest.shown.walletAfter} mUSDC` });
  await capture(false);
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

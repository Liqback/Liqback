/**
 * The control-room home page: the "How a payout happens" panel (its copy, its loop, its chart), the status
 * strip above the header and the one-row tape of Phoenix liquidations. Unit tests of the pure modules
 * (src/lib/home) and of the markup the components render; the page itself is checked in a browser by
 * e2e/home-control-room.spec.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TAPE_STALE_SECS } from "@/config/tape";
import { LiquidationTapeView, WICK_TAPE_ID } from "@/components/LiquidationTape";
import { PayoutStory } from "@/components/PayoutStory";
import {
  barState,
  candleState,
  candleX,
  nextStoryStep,
  STORY_BEATS,
  STORY_CANDLES,
  STORY_CHARTS,
  STORY_EXAMPLE_LABEL,
  STORY_EXAMPLE_NOTE,
  STORY_STAGGER_S,
  STORY_STEP_MS,
  STORY_STILL_MS,
  STORY_TITLE,
  storyCard,
  storyOffset,
  type StoryStep,
} from "@/lib/home/story";
import { fmtCstClock } from "@/lib/format";
import { regimeChips } from "@/lib/risk/breaker";
import { MEASURING_TAKES, measuringWords, SETTLE_AS_USUAL, unmeasuredLiveRefusal } from "@/lib/risk/regime";
import { assetStripStatus, STRIP_NOT_MEASURED, STRIP_PAUSED, STRIP_READING, STRIP_UNAVAILABLE, tape24h, TAPE_CHIPS, tapeChips, tapeRead } from "@/lib/home/strip";
import type { TapeRow, TapeSnapshot } from "@/lib/tape/tape";
import type { AssetRisk, KeeperState, Sym } from "@/lib/types";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const count = (text: string, needle: string) => text.split(needle).length - 1;
const STEPS: StoryStep[] = [1, 2, 3];

const NOW = 1_800_000_000;
const SIG = (n: number) => `${n}`.repeat(64).slice(0, 64);
const row = (n: number, over: Partial<TapeRow> = {}): TapeRow => ({
  ts: NOW - 60 * n,
  asset: "SOL",
  liquidated: "long",
  baseQty: 10,
  notionalUsd: 1234,
  price: 123.4,
  fills: 1,
  sig: SIG(n),
  ...over,
});
const stat = (fills: number, complete = true) => ({ fills, txs: fills, notionalUsd: fills * 100, complete, pages: 1 });
const snapshot = (over: Partial<TapeSnapshot> = {}): TapeSnapshot => ({
  asOf: NOW - 30,
  windowStart: NOW - 86_400,
  windowEnd: NOW,
  byAsset: { SOL: stat(1000), BTC: stat(150), ETH: stat(54) },
  total: { fills: 1204, txs: 900, notionalUsd: 1_320_000, complete: true },
  latest: [row(1), row(2, { asset: "BTC", liquidated: "short", notionalUsd: 250_000 }), row(3, { asset: "ETH" })],
  requests: 9,
  source: "phoenix-mainnet",
  ...over,
});
const risk = (over: Partial<AssetRisk>): AssetRisk => ({ sigmaEff: 0.8, realizedSigma: 0.5, crisis: null, ...over });
const keeper = (r: Partial<Record<Sym, AssetRisk>> | undefined): KeeperState => ({ risk: r }) as unknown as KeeperState;

describe("How a payout happens: the copy", () => {
  it("is three beats in order, Arm → Wick → Paid, each with its example ticket", () => {
    expect(STORY_TITLE).toBe("How a payout happens");
    expect(STORY_BEATS.map((b) => [b.step, b.n, b.word, b.ticket])).toEqual([
      [1, "01", "Arm", "Cover ticket"],
      [2, "02", "Wick", "Touch recorded"],
      [3, "03", "Paid", "Payout receipt"],
    ]);
    expect(STORY_BEATS.map((b) => b.line)).toEqual([
      "Cover at your exact liquidation price.",
      "Price touches your line.",
      "Payout locks the second it's touched.",
    ]);
    // The fast payout is qualified honestly: locked at the touch, cash at expiry, from 5 minutes.
    expect(STORY_BEATS[2].note).toBe("Cash at expiry, from 5 minutes.");
    for (const b of STORY_BEATS) expect(b.rows.length, b.word).toBeGreaterThanOrEqual(2);
  });

  it("is labelled an illustration, and names no source it cannot stand behind", () => {
    expect(STORY_EXAMPLE_LABEL).toBe("Illustration · example values");
    expect(STORY_EXAMPLE_NOTE).toMatch(/Not live data\.$/);
    const copy = JSON.stringify(STORY_BEATS);
    // Pyth is off on this beta (the sponsor strip says so): the touch is read from Phoenix prices.
    expect(copy).not.toMatch(/pyth/i);
    // No transaction, signature or address is made up for the example.
    expect(copy).not.toMatch(/solscan|[1-9A-HJ-NP-Za-km-z]{32,}/);
    // The example's one dollar figure is the same everywhere.
    expect([...copy.matchAll(/\$[\d,]+/g)].map((m) => m[0]).every((v) => v === "$400")).toBe(true);
  });
});

describe("How a payout happens: the loop", () => {
  it("holds the still chart 2.4 s, then steps for 3.2 s, 5 s and 6.5 s, and starts again", () => {
    expect(STORY_STILL_MS).toBe(2400);
    expect(STORY_STEP_MS).toEqual({ 1: 3200, 2: 5000, 3: 6500 });
    expect([nextStoryStep(1), nextStoryStep(2), nextStoryStep(3)]).toEqual([2, 3, 1]);
  });

  it("the still chart is the finished story: the Paid card, every candle drawn without motion, every bar full", () => {
    expect(storyCard(0)).toBe(3);
    expect(STEPS.map((g) => candleState(g, 0))).toEqual(["still", "still", "still"]);
    expect(STEPS.map((b) => barState(b, 0, false))).toEqual(["full", "full", "full"]);
  });

  it("in the loop each step draws its candles in and the later ones are faded out", () => {
    expect(STEPS.map((g) => candleState(g, 1))).toEqual(["on", "off", "off"]);
    expect(STEPS.map((g) => candleState(g, 2))).toEqual(["on", "on", "off"]);
    expect(STEPS.map((g) => candleState(g, 3))).toEqual(["on", "on", "on"]);
    expect(STEPS.map((p) => storyCard(p))).toEqual([1, 2, 3]);
  });

  it("the progress bar runs on the step the loop is on, and stands full once a step is picked by hand", () => {
    expect(STEPS.map((b) => barState(b, 2, true))).toEqual(["full", "running", "empty"]);
    expect(STEPS.map((b) => barState(b, 2, false))).toEqual(["full", "full", "empty"]);
    expect(STEPS.map((b) => barState(b, 1, true))).toEqual(["running", "empty", "empty"]);
    expect(STEPS.map((b) => barState(b, 3, false))).toEqual(["full", "full", "full"]);
  });

  it("the wick and the recovery draw in one candle every 0.2 s", () => {
    expect(STORY_STAGGER_S[2]).toBe(0.2);
    expect(STORY_STAGGER_S[3]).toBe(0.2);
  });
});

describe("How a payout happens: the chart", () => {
  it("has a wide drawing and a small-screen one with larger labels, both inside their frames", () => {
    const { wide, small } = STORY_CHARTS;
    expect([wide.w, wide.h]).toEqual([820, 320]);
    expect([small.w, small.h]).toEqual([400, 300]);
    // A label's size on screen is font × (drawn width / viewBox width): the small one is over twice the wide one's.
    expect(small.font / small.w).toBeGreaterThan(2 * (wide.font / wide.w));
    const total = STORY_CANDLES[1].length + STORY_CANDLES[2].length + STORY_CANDLES[3].length;
    expect(storyOffset(1)).toBe(0);
    expect(storyOffset(2)).toBe(STORY_CANDLES[1].length);
    expect(storyOffset(3)).toBe(STORY_CANDLES[1].length + STORY_CANDLES[2].length);
    for (const chart of [wide, small]) {
      expect(candleX(chart, 0) - chart.body / 2, `${chart.id}: first candle inside`).toBeGreaterThanOrEqual(0);
      expect(candleX(chart, total - 1) + chart.body / 2, `${chart.id}: last candle inside`).toBeLessThanOrEqual(chart.w);
      for (const step of STEPS) {
        const mark = chart.marks[step];
        expect(mark.at, `${chart.id}: mark ${step} sits on a candle`).toBeLessThan(total);
        expect(mark.textY, `${chart.id}: mark ${step} label inside`).toBeGreaterThan(chart.font);
        expect(mark.textY).toBeLessThan(chart.h);
      }
      // The touch: exactly one candle's wick runs through the liquidation line, and no other candle reaches it.
      expect(chart.wickLow).toBeGreaterThan(chart.liqY);
      const lows = STEPS.flatMap((s) => STORY_CANDLES[s].map((c) => (Number.isNaN(c.lo) ? chart.wickLow : c.lo)));
      expect(lows.filter((lo) => lo >= chart.liqY)).toHaveLength(1);
    }
    // The touching candle is the last of step 2, where the ring is drawn.
    expect(Number.isNaN(STORY_CANDLES[2][STORY_CANDLES[2].length - 1].lo)).toBe(true);
    expect(wide.marks[2].at).toBe(storyOffset(2) + STORY_CANDLES[2].length - 1);
    expect(small.marks[2].at).toBe(wide.marks[2].at);
  });
});

describe("How a payout happens: the panel's markup", () => {
  const html = renderToStaticMarkup(createElement(PayoutStory));

  it("is the #how section with its title, the illustration label and three step buttons", () => {
    expect(html).toMatch(/^<section id="how" aria-label="How a payout happens" data-part="payout-story" data-phase="0" data-auto="false" data-motion="full"/);
    expect(html).toMatch(/<h2[^>]*>How a payout happens<\/h2>/);
    expect(html).toMatch(/data-part="story-example">Illustration · example values<\/span>/);
    expect(html).toMatch(/data-part="story-example-note">An example cover: \$400 payout, 1-hour window\. Not live data\.<\/p>/);
    const buttons = [...html.matchAll(/<button type="button" aria-pressed="(true|false)" data-step="(\w+)" class="step-pill mono">([^<]*)<\/button>/g)];
    expect(buttons.map((m) => [m[2], m[3]])).toEqual([
      ["arm", "01 ARM"],
      ["wick", "02 WICK"],
      ["paid", "03 PAID"],
    ]);
    // Before the loop starts (and with reduced motion, where it never does) the finished story shows.
    expect(buttons.map((m) => m[1])).toEqual(["false", "false", "true"]);
    expect(html).toMatch(/<div role="group" aria-label="Step"/);
  });

  it("draws the still chart twice (wide and small-screen), all candles in, nothing animating", () => {
    const charts = [...html.matchAll(/<svg viewBox="0 0 (\d+) (\d+)" role="img" aria-label="[^"]+" data-part="story-chart" data-chart="(\w+)" class="([^"]*)"/g)];
    expect(charts.map((m) => [m[3], m[1], m[2]])).toEqual([
      ["wide", "820", "320"],
      ["small", "400", "300"],
    ]);
    expect(charts[0][4]).toContain("hidden sm:block");
    expect(charts[1][4]).toContain("block sm:hidden");
    expect(count(html, `data-part="story-candles"`)).toBe(6);
    expect(count(html, `data-state="still"`)).toBe(6);
    expect(html).not.toMatch(/class="story-(on|off)"/);
    // The three bars stand full, none running.
    const progress = html.match(/data-part="story-progress">([\s\S]*?)<\/div>/);
    expect([...progress![1].matchAll(/data-state="(\w+)"/g)].map((m) => m[1])).toEqual(["full", "full", "full"]);
    expect(html).not.toContain("story-fill");
  });

  it("keeps all three cards in the page, stacked in one cell, so a step never changes the panel's height", () => {
    const cards = [...html.matchAll(/<div data-part="story-card" data-step="(\w+)" data-active="(true|false)" aria-hidden="(true|false)" class="([^"]*)"/g)];
    expect(cards.map((m) => [m[1], m[2], m[3]])).toEqual([
      ["arm", "false", "true"],
      ["wick", "false", "true"],
      ["paid", "true", "false"],
    ]);
    for (const m of cards) expect(m[4]).toContain("[grid-area:1/1]");
    expect(cards.filter((m) => m[4].includes("invisible"))).toHaveLength(2);
    for (const b of STORY_BEATS) {
      // React writes an apostrophe as &#x27; in markup.
      expect(count(html, b.line.replace(/'/g, "&#x27;")), b.line).toBe(1);
      expect(html).toContain(`${b.ticket} <span class="font-medium text-ink-3">· example</span>`);
    }
  });

  it("the receipt's one link goes to a real page, never to a made-up transaction", () => {
    const links = [...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>/g)].map((m) => m[1]);
    // No stats in hand in this render: /stats. With a settled pool on record: that pool's page.
    expect(links).toEqual(["/stats"]);
    expect(html).toMatch(/data-part="story-real-link"[^>]*>See real settled pools <span aria-hidden="true">→<\/span><\/a>/);
    const src = read("src/components/PayoutStory.tsx");
    expect(src).toContain("href={proof ? `/cover/${proof.pda}` : \"/stats\"}");
    expect(src).not.toMatch(/solscan/i);
  });

  it("stops for reduced motion and when a step is tapped", () => {
    const src = read("src/components/PayoutStory.tsx");
    // Reduced motion: the loop never starts, and the chart is drawn complete and still whatever step is picked.
    expect(src).toContain(`if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setReduced(true);
      return;
    }`);
    expect(src).toContain("const drawn: StoryPhase = reduced ? 0 : phase;");
    expect(src.match(/<Chart chart=\{STORY_CHARTS\.(wide|small)\} phase=\{drawn\}/g)).toHaveLength(2);
    expect(src).toMatch(/const pick = useCallback\(\(step: StoryStep\) => \{\n\s+picked\.current = true;\n\s+if \(timer\.current\) clearTimeout\(timer\.current\);\n\s+setAuto\(false\);/);
    const css = read("src/styles/globals.css");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.story,\s*\.story \* \{[^}]*animation: none !important;/);
    // The candles of a step that restarts fade out over half a second.
    expect(css).toContain(".story .cdl { transition: opacity 0.5s ease; }");
    expect(css).toContain(".story .story-off .cdl { opacity: 0; }");
  });
});

describe("the status strip: each asset's cover right now", () => {
  it("a failed read says unavailable, a first read still in flight says reading…", () => {
    expect(assetStripStatus(null, true, "SOL")).toEqual({ text: STRIP_UNAVAILABLE, tone: "quiet" });
    expect(assetStripStatus(keeper({ SOL: risk({ regime: "NORMAL" }) }), true, "SOL").text).toBe("unavailable");
    expect(assetStripStatus(null, false, "SOL")).toEqual({ text: STRIP_READING, tone: "quiet" });
    expect(assetStripStatus(undefined, false, "BTC").text).toBe("reading…");
  });

  it("an older keeper with no risk for the asset is unavailable, never a made-up NORMAL", () => {
    expect(assetStripStatus(keeper(undefined), false, "SOL").text).toBe(STRIP_UNAVAILABLE);
    expect(assetStripStatus(keeper({ BTC: risk({ regime: "NORMAL" }) }), false, "SOL").text).toBe(STRIP_UNAVAILABLE);
    expect(assetStripStatus(keeper({ SOL: risk({}) }), false, "SOL").text).toBe(STRIP_UNAVAILABLE);
  });

  it("a regime the keeper could not measure says so", () => {
    expect(assetStripStatus(keeper({ SOL: risk({ regime: null }) }), false, "SOL")).toEqual({ text: STRIP_NOT_MEASURED, tone: "quiet" });
  });

  it("not measured (the minutes after a keeper restart) is never NORMAL, a pause or a fault, with or without a mode", () => {
    const mode = (m: string) => ({ mode: m }) as unknown as AssetRisk["mode"];
    const v = assetStripStatus(keeper({ SOL: risk({ regime: null, mode: mode("NORMAL") }), BTC: risk({ regime: "NORMAL" }) }), false, "SOL");
    expect(v).toEqual({ text: "not measured", tone: "quiet" });
    expect(v.text).not.toMatch(/normal|open|paused|unavailable|error/i);
    // The other assets keep their own reading.
    expect(assetStripStatus(keeper({ SOL: risk({ regime: null }), BTC: risk({ regime: "NORMAL" }) }), false, "BTC").text).toBe("NORMAL");
    // A pause the keeper reports still reads PAUSED.
    expect(assetStripStatus(keeper({ SOL: risk({ regime: null, mode: mode("HARD") }) }), false, "SOL").text).toBe(STRIP_PAUSED);
  });

  it("while the keeper measures volatility again after a restart: measuring, as the regime chip says it, and the card's one sentence", () => {
    const until = 1_780_000_000;
    const k = keeper({ SOL: risk({ regime: null, measuringUntil: until }), BTC: risk({ regime: null }), ETH: risk({ regime: "NORMAL" }) });
    const chips = regimeChips(k, false);
    const sol = assetStripStatus(k, false, "SOL");
    // The strip is short; the chip's words, with the time, are its note.
    expect(sol).toEqual({ text: "measuring", tone: "quiet", note: `SOL: Measuring volatility · live cover ~${fmtCstClock(until)}` });
    expect(chips[0].text.toLowerCase().startsWith(sol.text)).toBe(true);
    expect(sol.text).not.toMatch(/normal|open|paused|unavailable|error/i);
    // No time from the keeper: "not measured", as the chip says it.
    expect(chips[1].text).toBe(STRIP_NOT_MEASURED);
    expect(assetStripStatus(k, false, "BTC")).toEqual({ text: chips[1].text, tone: "quiet" });
    expect(assetStripStatus(k, false, "ETH").text).toBe("NORMAL");
    // The cover card's sentence is the keeper's own refusal (src/lib/risk/regime.ts), with the time left when
    // the keeper gives one. The hook holds a live position on any regime reported as null, never the sandbox.
    expect(unmeasuredLiveRefusal("SOL", { regime: null, measuringUntil: until }, until - 290)).toBe(
      `The keeper is still measuring SOL volatility, which takes ${MEASURING_TAKES} after it restarts (about 5 min left). Live SOL cover opens as soon as it is measured. ${SETTLE_AS_USUAL}`,
    );
    expect(unmeasuredLiveRefusal("BTC", { regime: null }, until)).toBe(measuringWords("BTC"));
    expect(measuringWords("BTC")).not.toMatch(/error|failed|unavailable|paused|circuit breaker/i);
    expect(unmeasuredLiveRefusal("ETH", { regime: "NORMAL" }, until)).toBeNull();
    // `!hl`: a Hyperliquid position answers to the keeper's Hyperliquid view instead (src/lib/venues/hl-sale.ts).
    expect(read("src/lib/use-cover.ts")).toMatch(/position && !demo && !hl && regime === null\s+\? unmeasuredLiveRefusal\(/);
  });

  it("shows the risk mode where the keeper publishes one, else the volatility regime", () => {
    const mode = (m: string) => ({ mode: m }) as unknown as AssetRisk["mode"];
    expect(assetStripStatus(keeper({ SOL: risk({ regime: "ELEVATED", mode: mode("NORMAL") }) }), false, "SOL")).toEqual({ text: "NORMAL", tone: "ok" });
    expect(assetStripStatus(keeper({ SOL: risk({ regime: "NORMAL", mode: mode("SURGE") }) }), false, "SOL")).toEqual({ text: "SURGE", tone: "warn" });
    expect(assetStripStatus(keeper({ ETH: risk({ regime: "NORMAL" }) }), false, "ETH")).toEqual({ text: "NORMAL", tone: "ok" });
    expect(assetStripStatus(keeper({ ETH: risk({ regime: "ELEVATED" }) }), false, "ETH")).toEqual({ text: "ELEVATED", tone: "warn" });
  });

  it("an asset that sells no new cover reads PAUSED, in both schemes", () => {
    const mode = (m: string) => ({ mode: m }) as unknown as AssetRisk["mode"];
    expect(assetStripStatus(keeper({ SOL: risk({ regime: "NORMAL", mode: mode("HARD") }) }), false, "SOL")).toEqual({ text: STRIP_PAUSED, tone: "warn" });
    expect(assetStripStatus(keeper({ BTC: risk({ regime: "CRISIS" }) }), false, "BTC")).toEqual({ text: STRIP_PAUSED, tone: "warn" });
  });
});

describe("the status strip: Phoenix liquidations over 24 hours", () => {
  it("reads fills and dollars from the snapshot the Wick Tape reads", () => {
    expect(tape24h(snapshot(), NOW, false)).toEqual({ text: "1,204 fills · $1.32M", tone: "ok", state: "fresh" });
  });

  it("zero is zero", () => {
    const quiet = snapshot({ total: { fills: 0, txs: 0, notionalUsd: 0, complete: true }, latest: [] });
    expect(tape24h(quiet, NOW, false).text).toBe("0 fills · $0");
  });

  it("a pass that ran out of its request budget is a lower bound", () => {
    const partial = snapshot({ total: { fills: 800, txs: 700, notionalUsd: 912_345, complete: false } });
    expect(tape24h(partial, NOW, false).text).toBe("≥ 800 fills · ≥ $912.3K");
  });

  it("a stale snapshot carries no number; none at all is unavailable; a first read is reading…", () => {
    const old = snapshot({ asOf: NOW - TAPE_STALE_SECS - 1 });
    expect(tape24h(old, NOW, false)).toEqual({ text: "stale", tone: "warn", state: "stale" });
    expect(tape24h(null, NOW, false)).toEqual({ text: STRIP_UNAVAILABLE, tone: "quiet", state: "unavailable" });
    expect(tape24h({ asOf: NOW } as unknown as TapeSnapshot, NOW, false).state).toBe("unavailable");
    expect(tape24h(undefined, NOW, true)).toEqual({ text: STRIP_READING, tone: "quiet", state: "loading" });
    // A snapshot already in hand is shown even while the next read is in flight.
    expect(tapeRead(snapshot(), NOW, true)).toBe("fresh");
  });
});

describe("the tape of the latest Phoenix liquidations", () => {
  it("makes one chip per liquidation, newest first, at most six", () => {
    const many = snapshot({ latest: Array.from({ length: 9 }, (_, i) => row(i + 1)) });
    const chips = tapeChips(many, NOW);
    expect(TAPE_CHIPS).toBe(6);
    expect(chips).toHaveLength(6);
    expect(chips[0]).toEqual({ key: `${SIG(1)}:SOL:long`, text: "SOL · LONG · $1.2K · 1m ago", sig: SIG(1) });
    expect(tapeChips(snapshot(), NOW).map((c) => c.text)).toEqual(["SOL · LONG · $1.2K · 1m ago", "BTC · SHORT · $250.0K · 2m ago", "ETH · LONG · $1.2K · 3m ago"]);
    expect(tapeChips(null, NOW)).toEqual([]);
  });

  const view = (tape: TapeSnapshot | null | undefined, loading = false) => renderToStaticMarkup(createElement(LiquidationTapeView, { tape, now: NOW, loading }));
  const chipsIn = (html: string) => [...html.matchAll(/<a href="([^"]+)" target="_blank" rel="noreferrer" data-part="liq-tape-chip"[^>]*><span[^>]*>([^<]*)<\/span><\/a>/g)];

  it("each chip opens its transaction on Solscan mainnet, and the row ends with the way to the full list", () => {
    const html = view(snapshot());
    expect(html).toMatch(/^<section aria-label="Phoenix liquidation tape" data-part="liq-tape" data-state="fresh" class="scroll-x /);
    // One label; the break in it is a phone's (hidden from `sm` up), so a wide screen reads it as one line.
    expect(html).toContain('LATEST PHOENIX <br class="sm:hidden"/>LIQUIDATIONS <span class="font-medium text-ink-3">· MAINNET</span>');
    expect(html).toContain("· MAINNET");
    const chips = chipsIn(html);
    expect(chips.map((m) => m[2])).toEqual(["SOL · LONG · $1.2K · 1m ago", "BTC · SHORT · $250.0K · 2m ago", "ETH · LONG · $1.2K · 3m ago"]);
    expect(chips.map((m) => m[1])).toEqual([1, 2, 3].map((n) => `https://solscan.io/tx/${SIG(n)}`));
    expect(WICK_TAPE_ID).toBe("wick-tape");
    expect(html).toMatch(/<a href="#wick-tape" data-part="liq-tape-more"[^>]*>Wick Tape <span aria-hidden="true"[^>]*>→<\/span><\/a><\/section>$/);
    // The full list it links to is on the page under that id.
    expect(read("src/app/page.tsx")).toMatch(/<section id=\{WICK_TAPE_ID\}[^>]*data-part="wick-tape-mount" data-tour="wick-tape">/);
    // It does not pose as the Wick Tape's own parts (e2e/wick-tape.spec.ts counts those).
    expect(html).not.toMatch(/data-part="wick-tape/);
  });

  it("says reading…, unavailable, stale or that the window is empty: never an invented row", () => {
    const loading = view(undefined, true);
    expect(loading).toContain(`data-state="loading"`);
    expect(loading).toMatch(/data-part="liq-tape-state">reading…<\/span>/);
    expect(chipsIn(loading)).toHaveLength(0);

    const down = view(null);
    expect(down).toContain(`data-state="unavailable"`);
    expect(down).toMatch(/data-part="liq-tape-state">unavailable<\/span>/);
    expect(chipsIn(down)).toHaveLength(0);
    expect(down).not.toContain("liq-tape-empty");

    // Older than 30 minutes: the row collapses to one line pointing at the Wick Tape (trader walkthrough #21).
    const old = view(snapshot({ asOf: NOW - TAPE_STALE_SECS - 60 }));
    expect(old).toContain(`data-state="stale"`);
    expect(old).toMatch(/data-part="liq-tape-paused"[^>]*>Phoenix liquidations: feed paused · see <a href="#wick-tape" data-part="liq-tape-more"[^>]*>Wick Tape<\/a><\/span><\/section>$/);
    expect(chipsIn(old)).toHaveLength(0);
    expect(old).not.toMatch(/last read|LATEST PHOENIX/);

    const empty = view(snapshot({ latest: [] }));
    expect(empty).toContain(`data-state="fresh"`);
    expect(empty).toMatch(/data-part="liq-tape-empty">No SOL, BTC or ETH liquidations in the window\.<\/span>/);
    expect(chipsIn(empty)).toHaveLength(0);
  });
});

describe("the status strip's markup source", () => {
  const src = read("src/components/StatusStrip.tsx");

  it("carries the release label, the keeper, the three assets and the 24h liquidations, all from live state", () => {
    expect(src).toMatch(/\{RELEASE_LABEL\}/);
    expect(src).toMatch(/\{RELEASE_NOTE\}/);
    expect(src).toContain(`data-part="release"`);
    expect(src).toContain(`data-tour="beta"`);
    expect(src).toContain(`<dt>KEEPER</dt>`);
    expect(src).toContain(`data-part="keeper-status"`);
    expect(src).toContain("keeperStatus(keeper, keeperUnreachable)");
    expect(src).toContain("SYMBOLS.map((s) =>");
    expect(src).toContain("assetStripStatus(keeper, keeperUnreachable, s)");
    expect(src).toContain("tape24h(keeper?.tape, now, !keeper && !keeperUnreachable)");
    // One row that scrolls sideways on a narrow screen rather than wrap.
    expect(src).toMatch(/className="scroll-x mono /);
    // No figure is typed into the strip.
    expect(src).not.toMatch(/>\s*\$?\d[\d,.]*\s*</);
  });

  it("sits above the header on every page: the top bar mounts it first", () => {
    const bar = read("src/components/TopBar.tsx");
    expect(bar).toMatch(/<header className="contents">\n\s+<StatusStrip \/>/);
    expect(count(bar, "<StatusStrip />")).toBe(1);
    // The release label and the keeper's status moved into it: said once, not twice.
    expect(bar).not.toMatch(/RELEASE_LABEL|keeperStatus|data-part="release"/);
  });
});

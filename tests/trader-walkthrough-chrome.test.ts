/**
 * The trader walkthrough's page-chrome findings (E:\Claude\scratch\liqback-trader-test\FINDINGS.md):
 *   #16 the hero keeps "Try it now" and "How it works"; the judges' tour moves to the footer, the hint chip goes
 *       (the header's Tour key starts the tour), and the trust tick says "No wallet to connect";
 *   #19 a 44px place to tap on a phone for every control drawn smaller, with its look unchanged;
 *   #20 the strips fade at the right edge, and the wallet pill always carries its unit;
 *   #21 a liquidation feed older than 30 minutes collapses the hero's tape to one line and leaves the header;
 *   #25 "Skip to cover" is the first Tab stop, and the tape's chips are one Tab stop (roving focus).
 * The same on a real page is e2e/home-control-room.spec.ts, e2e/guide.spec.ts and e2e/visual-audit.spec.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TAPE_STALE_SECS } from "@/config/tape";
import { Footer, JUDGES_FOOTER_LABEL } from "@/components/Footer";
import { AT_A_GLANCE, Hero } from "@/components/Hero";
import { LiquidationTapeView, rovingTarget } from "@/components/LiquidationTape";
import { TAPE_PAUSED_LEAD, tape24h, tapeFeedPaused } from "@/lib/home/strip";
import { HOME_SIMPLE } from "@/lib/config";
import type { TapeRow, TapeSnapshot } from "@/lib/tape/tape";

const ROOT = join(__dirname, "..");
/** Source text with every run of white space as one space (and no CRLF to trip over). */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

const NOW = 1_800_000_000;
const SIG = (n: number) => `${n}`.repeat(64).slice(0, 64);
const row = (n: number): TapeRow => ({ ts: NOW - 60 * n, asset: "SOL", liquidated: "long", baseQty: 10, notionalUsd: 1234, price: 123.4, fills: 1, sig: SIG(n) });
const stat = (fills: number) => ({ fills, txs: fills, notionalUsd: fills * 100, complete: true, pages: 1 });
const snapshot = (over: Partial<TapeSnapshot> = {}): TapeSnapshot => ({
  asOf: NOW - 30,
  windowStart: NOW - 86_400,
  windowEnd: NOW,
  byAsset: { SOL: stat(10), BTC: stat(2), ETH: stat(1) },
  total: { fills: 13, txs: 13, notionalUsd: 1300, complete: true },
  latest: [1, 2, 3, 4, 5, 6, 7].map(row),
  requests: 3,
  source: "phoenix-mainnet",
  ...over,
});

describe("#16: one call to action in the hero", () => {
  const hero = renderToStaticMarkup(createElement(Hero));

  it("keeps Try it now and How it works, and nothing else in the button row", () => {
    expect(hero).toContain("Try it now — no wallet needed");
    expect(hero).toContain("How it works");
    expect(hero).not.toMatch(/Judges|60-second|20-second|guide#judges|tour-hint|<a /);
    expect(existsSync(join(ROOT, "src/components/tour/TourHint.tsx")), "the hint chip is gone").toBe(false);
  });

  it("the trust tick says there is no wallet to connect (the header already shows one)", () => {
    expect(AT_A_GLANCE).toEqual(["No wallet to connect", "Settles on-chain", "Pays in minutes"]);
    // HOME_SIMPLE (Nathan, Dec 9) drops the three facts from the hero: the key already says it.
    if (HOME_SIMPLE) expect(hero).not.toContain('aria-label="At a glance"');
    else {
      const facts = hero.slice(hero.indexOf('aria-label="At a glance"'));
      expect(facts).toContain("No wallet to connect</li>");
      expect(facts).not.toMatch(/no wallet needed/i);
    }
    // The call to action keeps its words.
    expect(hero).toContain(">Try it now — no wallet needed</button>");
  });

  it("the header's Tour key is still the way to start the tour", () => {
    expect(read("src/components/TopBar.tsx")).toContain("<TourButton />");
    expect(read("src/components/tour/TourButton.tsx")).toContain('aria-label="Take the tour"');
  });

  it("the judges' 60-second tour is the footer's judging link until Dec 15", () => {
    expect(JUDGES_FOOTER_LABEL).toBe("JUDGES: 60-SECOND TOUR →");
    const footer = renderToStaticMarkup(createElement(Footer));
    expect(footer).toMatch(/<a data-part="judges-footer-link"[^>]*href="\/guide#judges">JUDGES: 60-SECOND TOUR →<\/a>/);
    expect(footer.match(/href="\/guide#judges"/g)).toHaveLength(1);
  });
});

describe("#19: a 44px place to tap on a phone, the look unchanged", () => {
  const css = read("src/styles/globals.css");

  it(".hit draws nothing: a 44px box centred on the control, at least as big as the control", () => {
    expect(css).toContain(".hit { position: relative; }");
    expect(css).toContain('.hit::after { content: ""; position: absolute; left: 50%; top: 50%; width: max(100%, 44px); height: max(100%, 44px); transform: translate(-50%, -50%); }');
  });

  it("is on the header's keys, the info keys and every tx link", () => {
    expect(read("src/components/tour/TourButton.tsx")).toMatch(/className=\{`hit bar-key /);
    expect(read("src/components/ThemeToggle.tsx")).toContain('className="hit bar-key w-9"');
    expect(read("src/components/WalletPill.tsx")).toContain('className="hit bar-key mono ');
    expect(read("src/components/InfoTip.tsx")).toContain('className="hit inline-flex items-center gap-1.5 text-[12.5px]');
    expect(read("src/components/ui.tsx")).toContain('className="hit mono text-[12px] text-ink underline');
    expect(read("src/components/ProofStrip.tsx")).toContain('className="hit mono whitespace-nowrap text-[11.5px]');
    expect(read("src/components/PreviewCycle.tsx")).toContain('className="hit mono text-[11px] underline decoration-ink/30 underline-offset-2 hover:decoration-orange" data-part="preview-link"');
    const feed = read("src/components/PolicyFeed.tsx");
    expect(feed).toContain('<a className="hit mono ml-auto text-[11px] text-ink-3 underline underline-offset-2" href={solscanTx(e.sig)}');
    expect(feed).toMatch(/className="hit mono ml-auto text-\[11px\] text-ink-3 underline underline-offset-2" href=\{r\.sig \?/);
    expect(read("src/components/WickTapeView.tsx")).toMatch(/className="hit mono ml-auto text-\[11px\] text-ink-3 underline underline-offset-2 hover:text-orange" href=\{solscanMainnetTx/);
  });

  it("the footer's links are 44px tall on a phone and as tight as before from `lg` up", () => {
    const footer = renderToStaticMarkup(createElement(Footer));
    const links = [...footer.matchAll(/<a [^>]*data-part="([a-z-]+)"[^>]*class="([^"]*)"/g)].filter((m) => !["phoenix-link", "x-link"].includes(m[1]));
    expect(links.map((m) => m[1])).toEqual(expect.arrayContaining(["proof-footer-link", "stats-footer-link", "safety-link", "replay-footer-link", "embed-footer-link", "guide-footer-link", "judges-footer-link"]));
    for (const [, part, cls] of links) {
      expect(cls, part).toMatch(/^hit mono inline-flex min-h-\[44px\] items-center text-\[10\.5px\] .* lg:min-h-0$/);
    }
  });
});

describe("#20: the strips fade at the edge; the pill always has its unit", () => {
  it("both strips fade over their last 48px on a phone", () => {
    expect(read("src/styles/globals.css")).toContain(
      ".strip-fade { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 48px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 48px), transparent); }",
    );
    expect(read("src/components/StatusStrip.tsx")).toContain('className="scroll-x mono strip-fade ');
    expect(read("src/components/LiquidationTape.tsx")).toContain("className={`scroll-x mono strip-fade ");
  });

  it('the wallet pill reads "0.00 mUSDC" at every width', () => {
    const pill = read("src/components/WalletPill.tsx");
    expect(pill).toContain("{fmtNum(burner.balances.usdc, 2)} <span> mUSDC</span>");
    expect(pill).not.toMatch(/hidden sm:inline"> mUSDC/);
  });
});

describe("#21: a feed older than 30 minutes is paused, on the first screen", () => {
  it("the rule: older than 30 minutes; none at all is not a pause", () => {
    expect(TAPE_STALE_SECS).toBe(30 * 60);
    expect(tapeFeedPaused(snapshot({ asOf: NOW - 30 * 60 }), NOW)).toBe(false);
    expect(tapeFeedPaused(snapshot({ asOf: NOW - 30 * 60 - 1 }), NOW)).toBe(true);
    expect(tapeFeedPaused(snapshot({ asOf: NOW - 3 * 3600 }), NOW)).toBe(true);
    expect(tapeFeedPaused(snapshot(), NOW)).toBe(false);
    expect(tapeFeedPaused(null, NOW)).toBe(false);
    expect(tapeFeedPaused(undefined, NOW)).toBe(false);
    expect(tapeFeedPaused({ asOf: NOW - 9999 } as unknown as TapeSnapshot, NOW), "not a snapshot").toBe(false);
    // The same rule as the strip's own "stale".
    expect(tape24h(snapshot({ asOf: NOW - 30 * 60 - 1 }), NOW, false).state).toBe("stale");
  });

  it("the hero's tape collapses to one line, pointing at the Wick Tape: no chips, no clock", () => {
    const html = renderToStaticMarkup(createElement(LiquidationTapeView, { tape: snapshot({ asOf: NOW - 3 * 3600 }), now: NOW }));
    expect(TAPE_PAUSED_LEAD).toBe("Phoenix liquidations: feed paused · see");
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toBe("Phoenix liquidations: feed paused · see Wick Tape");
    expect(html).toMatch(/<a href="#wick-tape" data-part="liq-tape-more"[^>]*>Wick Tape<\/a>/);
    expect(html).not.toContain("liq-tape-chip");
    // It wraps rather than scroll and fade: the whole line is on a phone's screen.
    expect(html).not.toMatch(/scroll-x|strip-fade/);
  });

  it("the status strip leaves its 24h item out while the feed is paused", () => {
    const strip = read("src/components/StatusStrip.tsx");
    expect(strip).toContain("const liqPaused = tapeFeedPaused(keeper?.tape, now);");
    expect(strip).toMatch(/\{!liqPaused && \( <div className="flex items-center gap-1\.5" data-part="strip-liq24" data-state=\{liq\.state\}>/);
  });
});

describe("#25: the keyboard reaches the cover sooner", () => {
  it('"Skip to cover" is the home page\'s first element, to the cover card\'s column', () => {
    const page = read("src/app/page.tsx");
    const skip = page.indexOf('<a href={`#${COVER_ID}`} className="skip-link" data-part="skip-to-cover"> {SKIP_TO_COVER} </a>');
    expect(skip).toBeGreaterThan(-1);
    expect(skip).toBeLessThan(page.indexOf("<TopBar"));
    expect(page).toContain('const COVER_ID = "cover-quote";');
    expect(page).toContain('const SKIP_TO_COVER = "Skip to cover";');
    expect(read("src/components/ProtectView.tsx")).toContain('id="cover-quote"');
  });

  it("it is out of sight until focused, then drawn with the page's 2px orange ring", () => {
    const css = read("src/styles/globals.css");
    expect(css).toMatch(/\.skip-link \{ position: absolute; [^}]*transform: translateY\(-200%\); \}/);
    expect(css).toContain(".skip-link:focus, .skip-link:focus-visible { transform: none; }");
    expect(css).toContain(":focus-visible { outline: 2px solid var(--orange); outline-offset: 2px; }");
  });

  it("the tape's chips are one Tab stop: only the first is tabbable at first", () => {
    const html = renderToStaticMarkup(createElement(LiquidationTapeView, { tape: snapshot(), now: NOW }));
    const tabs = [...html.matchAll(/<a [^>]*data-part="liq-tape-chip"[^>]*tabindex="(-?\d)"/g)].map((m) => m[1]);
    expect(tabs).toEqual(["0", "-1", "-1", "-1", "-1", "-1"]);
    // The way to the full list stays its own stop.
    expect(html).toMatch(/<a href="#wick-tape" data-part="liq-tape-more" class="[^"]*">/);
    expect(html.match(/<a href="#wick-tape"[^>]*tabindex/)).toBeNull();
  });

  it("the arrow keys, Home and End move between the chips, wrapping at the ends", () => {
    expect(rovingTarget("ArrowRight", 0, 6)).toBe(1);
    expect(rovingTarget("ArrowDown", 5, 6)).toBe(0);
    expect(rovingTarget("ArrowLeft", 0, 6)).toBe(5);
    expect(rovingTarget("ArrowUp", 3, 6)).toBe(2);
    expect(rovingTarget("Home", 4, 6)).toBe(0);
    expect(rovingTarget("End", 1, 6)).toBe(5);
    expect(rovingTarget("Tab", 1, 6), "Tab leaves the row").toBeNull();
    expect(rovingTarget("Enter", 1, 6), "Enter opens the chip").toBeNull();
    expect(rovingTarget("ArrowRight", 0, 0)).toBeNull();
    const src = read("src/components/LiquidationTape.tsx");
    expect(src).toContain("tabIndex={c.key === stop ? 0 : -1} onFocus={() => setCurrent(c.key)} onKeyDown={(e) => onKey(e, i)}");
  });
});

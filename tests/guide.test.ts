/**
 * E1 (MASTER_DEV_HANDOFF SESSION E, GUIDE_AND_TOUR_SPEC §5): the /guide judge path, the links into it, the branded 404
 * and the one-line roadmap note (SESSION M, M1). The pages themselves are checked in a browser by e2e/guide.spec.ts;
 * this pins the words and where the links point.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as guide from "@/app/guide/guideContent";
import { guideNumbers, type GuideNumbers } from "@/app/guide/guideNumbers";
import { judgeCoverPaused } from "@/app/guide/judgePause";
import { SIM_DOC } from "@/config/proof";
import { WICK_TOOL_LABEL } from "@/lib/policy-face";
import { hintRecord, hintShows, readTourStored, TOUR_HINT_DISMISS, TOUR_HINT_LABEL, TOUR_STEPS, TOUR_STORAGE_KEY, tourParam, tourRecord } from "@/components/tour/steps";
import { CRISIS_CLEAR_SECS, RISK } from "@/lib/risk/config";
import { SURGE_CARD_COPY } from "@/lib/risk/modes";
import type { KeeperState } from "@/lib/types";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

/** Every string the guide module exports, its sections worked with today's figures, flattened. */
const allCopy = (): string => {
  const out: string[] = [];
  const n = guideNumbers();
  const visit = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (typeof v === "function") visit((v as (x: GuideNumbers) => unknown)(n));
    else if (Array.isArray(v)) v.forEach(visit);
    // Ids and links are not copy.
    else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => k !== "id" && k !== "href" && visit(x));
  };
  for (const [k, v] of Object.entries(guide)) if (k !== "BANNED_COPY") visit(v);
  return out.join("\n");
};

/** The only sentences that may mention a token: the negations and the Earn Yield line (MASTER_DEV_HANDOFF §0). */
const TOKEN_OK = ["“Token boost: not live.”", "No token.", "Liqback has no token.", "Is there a token?"];

/** A site path is a real page when the app router has a page file for it. */
const pageExists = (href: string) => {
  const path = href.split("#")[0].replace(/^\//, "");
  return existsSync(join(ROOT, "src/app", path, "page.tsx"));
};

describe("E1: the 60-second judge path", () => {
  it("has six stops; the first four buy nothing and only the cover stop buys", () => {
    expect(guide.JUDGE_STOPS.map((s) => s.id)).toEqual(["home", "replay", "safety", "earn", "cover", "stats"]);
    expect(guide.JUDGE_STOPS.slice(0, 4).every((s) => !s.buys)).toBe(true);
    expect(guide.JUDGE_STOPS.filter((s) => s.buys).map((s) => s.id)).toEqual(["cover"]);
    expect(guide.JUDGES_NO_PURCHASE).toMatch(/no wallet, no test funds and no purchase/);
  });

  it("links only to pages that exist", () => {
    for (const s of guide.JUDGE_STOPS) expect(pageExists(s.href), s.href).toBe(true);
    expect(pageExists("/guide")).toBe(true);
  });

  it("names the controls by the labels the pages use", () => {
    const todo = (id: string) => guide.JUDGE_STOPS.find((s) => s.id === id)!.todo;
    expect(read("src/components/Hero.tsx")).toContain("Try it now — no wallet needed");
    expect(todo("cover")).toContain("Try it now — no wallet needed");
    expect(read("src/components/ReplayView.tsx")).toContain("Try a liquidated trader");
    expect(todo("replay")).toContain("Try a liquidated trader");
    expect(read("src/components/StatsView.tsx")).toContain("Check one pool end to end");
    expect(todo("stats")).toContain("Check one pool end to end");
    expect(read("src/lib/replay/copy.ts")).toContain("Modelled, not a quote.");
    expect(read("src/components/EarnYieldPanel.tsx")).toContain("Token boost: not live.");
  });

  it("the paused cover stop says the safety system is working and offers something to do", () => {
    expect(guide.JUDGE_COVER_PAUSED).toMatch(/paused right now by the safety system/);
    expect(guide.JUDGE_COVER_PAUSED).toMatch(/about 20 minutes/);
    expect(guide.JUDGES_PAUSE_NOTE).toMatch(/safety system working/);
    expect(guide.JUDGES_PAUSE_NOTE).toContain("settle as usual");
  });
});

describe("the written proof, linked from the judge card", () => {
  it("is one link, named as the README names it", () => {
    expect(guide.WHY_DOC).toEqual({ href: "/why-liqback-works.md", label: "Why Liqback works (math + proof)", note: "Opens as a text file." });
    const page = read("src/app/guide/page.tsx");
    expect(page.match(/href=\{WHY_DOC\.href\}/g)).toHaveLength(1);
    expect(page.indexOf("WHY_DOC.href"), "inside the judge card").toBeGreaterThan(page.indexOf('<section id="judges"'));
    expect(page.indexOf("WHY_DOC.href"), "inside the judge card").toBeLessThan(page.indexOf('<section id="earn"'));
    expect(read("README.md")).toContain(`[${guide.WHY_DOC.label}](docs/WHY_LIQBACK_WORKS.md)`);
  });

  it("the site serves the committed document itself, as UTF-8 text", async () => {
    expect(existsSync(join(ROOT, "src/app", guide.WHY_DOC.href, "route.ts"))).toBe(true);
    const route = await import("@/app/why-liqback-works.md/route");
    // A route file may export only route fields: anything else fails `next build`'s route type check.
    expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
    const { GET, dynamic } = route;
    // The file it reads is the one /proof names.
    expect(SIM_DOC).toBe("docs/WHY_LIQBACK_WORKS.md");
    expect(read("src/app/why-liqback-works.md/route.ts")).toContain("...SIM_DOC.split(\"/\")");
    expect(dynamic).toBe("force-static");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const text = (await res.text()).replace(/\r\n/g, "\n");
    expect(text).toBe(read("docs/WHY_LIQBACK_WORKS.md"));
    expect(text).toMatch(/^# Why Liqback works/);
  });

  it("the address it had before the rename still serves the same document, not a redirect", async () => {
    expect(existsSync(join(ROOT, "src/app/why-airbag-works.md/route.ts"))).toBe(true);
    const old = await import("@/app/why-airbag-works.md/route");
    expect(Object.keys(old).sort()).toEqual(["GET", "dynamic"]);
    expect(old.dynamic).toBe("force-static");
    const res = await old.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect((await res.text()).replace(/\r\n/g, "\n")).toBe(read("docs/WHY_LIQBACK_WORKS.md"));
  });
});

describe("the cover stop reads the keeper's pause (GUIDE_AND_TOUR_SPEC §5, dev note a)", () => {
  const asset = (regime: "NORMAL" | "ELEVATED" | "CRISIS" | null) => ({
    sigmaEff: 0.85,
    realizedSigma: null,
    crisis: null,
    regime,
    regimeReason: regime === "CRISIS" ? "moved 1.6% in 5 min" : null,
    feedAgeSecs: 1,
  });
  const keeper = (sol: "NORMAL" | "ELEVATED" | "CRISIS" | null, btc: "NORMAL" | "CRISIS" = "NORMAL") =>
    ({ risk: { SOL: asset(sol), BTC: asset(btc), ETH: asset("NORMAL") } }) as unknown as KeeperState;

  it("is paused only while SOL (the demo position's asset) is in CRISIS", () => {
    expect(judgeCoverPaused(keeper("CRISIS"), false)).toBe(true);
    expect(judgeCoverPaused(keeper("NORMAL", "CRISIS"), false)).toBe(false);
    expect(judgeCoverPaused(keeper("ELEVATED"), false)).toBe(false);
    expect(judgeCoverPaused(keeper(null), false)).toBe(false);
  });

  it("an unread or unreachable keeper is not a pause: the plain step shows, the note below covers it", () => {
    expect(judgeCoverPaused(undefined, false)).toBe(false);
    expect(judgeCoverPaused(null, true)).toBe(false);
    expect(judgeCoverPaused(keeper("CRISIS"), true)).toBe(false);
  });
});

describe("guide copy rules (GUIDE_AND_TOUR_SPEC §4)", () => {
  it("no banned claims, and no token copy beyond the allowed lines", () => {
    const text = allCopy();
    expect(text).not.toMatch(guide.BANNED_COPY);
    const tokenLines = text.split(/(?<=[.!?”])\s+/).filter((s) => /token/i.test(s));
    expect(tokenLines.length).toBeGreaterThan(0);
    for (const line of tokenLines) expect(TOKEN_OK, line).toContain(line);
  });

  it("says parametric, test money only, estimate and max loss, and never promises a yield", () => {
    const text = allCopy();
    expect(text).toMatch(/parametric/);
    expect(text).toMatch(/test money only, no real money/);
    expect(text).toMatch(/backtest estimates?/);
    expect(text).toMatch(/can lose its whole deposit/);
    expect(text).toMatch(/You can lose your deposit\./);
    expect(text).not.toMatch(/\bAPY\b/);
  });
});

describe("T2: the rest of /guide (GUIDE_AND_TOUR_SPEC §2)", () => {
  const n = guideNumbers();

  it("has the eight sections in reading order: what it is and getting covered first, then the judge path", () => {
    expect(guide.TOC.map((t) => t.id)).toEqual(["what", "get-covered", "judges", "earn", "safety", "why-paused", "faq", "glossary"]);
    const page = read("src/app/guide/page.tsx");
    for (const t of guide.TOC) expect(page, t.id).toContain(`id="${t.id}"`);
    // The page itself is in the same order as its table of contents.
    const at = guide.TOC.map((t) => page.indexOf(`<section id="${t.id}"`));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it("a judge gets one line under the title, straight to the checklist at #judges", () => {
    expect(guide.JUDGES_LINK).toBe("Judging? Your 60-second path →");
    const page = read("src/app/guide/page.tsx");
    const header = page.slice(page.indexOf('data-part="guide-header"'), page.indexOf("</header>"));
    expect(header).toMatch(/<a href="#judges" className=\{LINK\} data-part="guide-judges-link">\s+\{JUDGES_LINK\}\s+<\/a>/);
    expect(page).not.toContain("Judge quick-start ↓");
  });

  it("states the figures the pages use, not typed-in copies", () => {
    expect(n.crisisX).toBe(RISK.CRISIS_X);
    expect(n.move5Pct).toBe(RISK.CRISIS_MOVE_5M_PCT);
    expect(n.move60Pct).toBe(RISK.CRISIS_MOVE_60M_PCT);
    expect(n.calmMin).toBe(CRISIS_CLEAR_SECS / 60);
    expect(n.haltPct).toBe(RISK.HALT_ZONE_PCT);
    expect(n.maxPayoutUsd).toBe(RISK.MAX_PAYOUT_PER_COVER_USDC);
    expect(n.windows).toEqual(["5m Fast", "15m", "1h", "24h"]);
    expect(n.yield, "the Earn Yield backtest file is read").not.toBeNull();
    const why = guide.whyPaused(n);
    expect(why.intro).toContain(`${RISK.CRISIS_X}× its usual level`);
    expect(why.intro).toContain(`${RISK.CRISIS_MOVE_5M_PCT}% in 5 minutes`);
    expect(why.steps.join(" ")).toContain(`after ${CRISIS_CLEAR_SECS / 60} calm minutes`);
    const earn = guide.earnParagraphs(n).map((p) => p.body).join(" ");
    expect(earn).toContain(n.yield!.safeTypical);
    expect(earn).toContain(n.yield!.boostRange);
  });

  it("#why-paused uses the circuit-breaker words of FINAL_SWEEP J2 and the surge words of PAUSE_REDUCTION_SPEC §4.5", () => {
    expect(guide.CIRCUIT_BREAKER_TITLE).toBe("Circuit breaker on — Liqback's safety system is working");
    expect(guide.whyPaused(n).banner).toContain(guide.CIRCUIT_BREAKER_TITLE);
    expect(guide.whyPaused(n).banner).toMatch(/never red/);
    expect(guide.SURGE_TERMS).toContain(
      "Markets are fast, so cover is on surge terms: 1-hour windows, strikes at least 4% away, smaller size, price includes a fast-market premium.",
    );
    expect(guide.SURGE_TERMS).toContain(SURGE_CARD_COPY);
  });

  it("twelve FAQs with their own anchors, including the ones the spec requires", () => {
    const f = guide.faqs(n);
    expect(f).toHaveLength(12);
    expect(new Set(f.map((x) => x.id)).size).toBe(12);
    for (const q of [/Is this real money/, /When is mainnet/, /Why is cover paused/, /token/]) expect(f.some((x) => q.test(x.q)), String(q)).toBe(true);
  });

  it("the glossary is alphabetical", () => {
    const terms = guide.glossary(n).map((g) => g.term);
    expect(terms).toEqual([...terms].sort((a, b) => a.localeCompare(b)));
  });
});

describe("T1: the tour (GUIDE_AND_TOUR_SPEC §1)", () => {
  it("seven steps with the spec's titles, eyebrow-free copy under 28 words, no banned claims", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(["welcome", "wallet", "position", "cover", "safety", "extras", "nav"]);
    expect(TOUR_STEPS[0].title).toBe("Liqback pays you when a wick hits your liquidation line.");
    expect(TOUR_STEPS[6].links?.map((l) => l.href)).toEqual(["/earn", "/replay", "/safety", "/guide"]);
    for (const s of TOUR_STEPS) {
      expect(s.body.split(/\s+/).length, s.id).toBeLessThanOrEqual(28);
      expect(`${s.title} ${s.body} ${s.note ?? ""}`, s.id).not.toMatch(guide.BANNED_COPY);
    }
  });

  it("every anchor a step names is on the page it tours", () => {
    const sources = [
      "src/components/TopBar.tsx",
      "src/components/StatusStrip.tsx",
      "src/components/WalletPill.tsx",
      "src/components/ProtectView.tsx",
      "src/components/RiskRules.tsx",
      "src/components/ProofStrip.tsx",
      "src/components/GuardianPanel.tsx",
      "src/app/page.tsx",
    ]
      .map(read)
      .join("\n");
    for (const a of TOUR_STEPS.flatMap((s) => s.anchors)) expect(sources, a).toContain(`data-tour="${a}"`);
  });

  it("never starts by itself: ?tour=1 is the one address that opens it, and ?tour=auto is retired (DECLUTTER_SPEC §1.5)", () => {
    expect(tourParam("?tour=1")).toBe("1");
    expect(tourParam("?tour=0")).toBe("0");
    expect(tourParam("?tour=auto")).toBeNull();
    expect(tourParam("?tour=yes")).toBeNull();
    expect(tourParam("?judge=1")).toBeNull();
    const tour = read("src/components/tour/Tour.tsx").replace(/\s+/g, " ");
    expect(tour).toContain('if (tourParam(window.location.search) !== "1") return; startedRef.current = true; start();');
    // No timer, no first-visit rule, no webdriver rule: nothing else calls start() in the tour itself.
    expect(tour.match(/\bstart\(\);/g)).toHaveLength(1);
    expect(tour).not.toMatch(/shouldAutoStart|AUTO_DELAY|navigator\.webdriver|setInterval/);
    expect(read("src/components/tour/steps.ts")).not.toContain("shouldAutoStart");
  });

  it("the hint chip shows on a first visit to the home page only, and never with ?tour=0 or ?tour=1", () => {
    const first = { pathname: "/", param: null, stored: null } as const;
    expect(hintShows(first)).toBe(true);
    for (const pathname of ["/guide", "/earn", "/stats", "/replay"]) expect(hintShows({ ...first, pathname }), pathname).toBe(false);
    expect(hintShows({ ...first, param: "0" })).toBe(false);
    expect(hintShows({ ...first, param: "1" })).toBe(false);
    // Finished, skipped or dismissed: it does not come back.
    expect(hintShows({ ...first, stored: tourRecord("done", 5) })).toBe(false);
    expect(hintShows({ ...first, stored: tourRecord("skipped", 5) })).toBe(false);
    expect(hintShows({ ...first, stored: hintRecord(5) })).toBe(false);
    // A record with neither (or one that is not a record) hides nothing.
    for (const stored of ["{}", '{"at":5}', "not json", "null", '"done"', '{"state":"later"}']) expect(hintShows({ ...first, stored }), stored).toBe(true);
  });

  it("the storage shape: { state?, hint?, at }, each write keeping what the other wrote", () => {
    expect(TOUR_STORAGE_KEY).toBe("airbag.tour.v1");
    expect(JSON.parse(tourRecord("done", 5))).toEqual({ state: "done", at: 5 });
    expect(JSON.parse(hintRecord(7))).toEqual({ hint: "dismissed", at: 7 });
    expect(JSON.parse(tourRecord("skipped", 9, hintRecord(7)))).toEqual({ state: "skipped", hint: "dismissed", at: 9 });
    expect(JSON.parse(hintRecord(11, tourRecord("done", 5)))).toEqual({ state: "done", hint: "dismissed", at: 11 });
    expect(readTourStored('{"state":"done","hint":"dismissed","at":3,"extra":1}')).toEqual({ state: "done", hint: "dismissed", at: 3 });
    expect(readTourStored("oops")).toEqual({});
    expect(readTourStored(null)).toEqual({});
  });

  it("the chip: exactly its two names, a quiet outline, in the hero's button row, hidden by a dialog or an armed cover", () => {
    expect(TOUR_HINT_LABEL).toBe("New here? 20-second tour");
    expect(TOUR_HINT_DISMISS).toBe("Dismiss tour hint");
    const chip = read("src/components/tour/TourHint.tsx").replace(/\s+/g, " ");
    expect(chip).toContain('data-part="tour-hint"');
    expect(chip).toContain("onClick={tour.start}> {TOUR_HINT_LABEL} </button>");
    expect(chip).toContain("aria-label={TOUR_HINT_DISMISS} onClick={dismiss}> × </button>");
    expect(chip).toContain("localStorage.setItem(TOUR_STORAGE_KEY, hintRecord(Date.now(), stored()));");
    expect(chip).toContain("if (!tour || !show || open) return null;");
    expect(chip).not.toMatch(/bg-orange|key-primary|role="dialog"|data-tour=/);
    const hero = read("src/components/Hero.tsx").replace(/\s+/g, " ");
    expect(hero).toMatch(/Judges: 60-second tour → <\/Link> \{\/\*[^*]*\*\/\} <TourHint \/> <\/div>/);
    // On the home page only: the hero is the one place it is mounted.
    for (const file of ["src/components/TopBar.tsx", "src/components/Footer.tsx", "src/app/guide/page.tsx", "src/components/Providers.tsx"]) expect(read(file), file).not.toContain("TourHint");
    const css = read("src/styles/globals.css").replace(/\s+/g, " ");
    expect(css).toContain('body:has([role="dialog"]) [data-part="tour-hint"], body:has(#policy-top) [data-part="tour-hint"] { display: none; }');
    // Skip or Done keeps a dismissed hint dismissed.
    expect(read("src/components/tour/TourButton.tsx").replace(/\s+/g, " ")).toContain("tourRecord(how, Date.now(), localStorage.getItem(TOUR_STORAGE_KEY))");
  });

  it("the header key is named Take the tour, never How it works, and is not a toggle", () => {
    const src = read("src/components/tour/TourButton.tsx");
    expect(src).toContain('aria-label="Take the tour"');
    expect(src).not.toContain("How it works");
    expect(src).not.toMatch(/aria-pressed=/);
  });
});

describe("M1: the roadmap note", () => {
  it("is the exact line, said once, on /guide only", () => {
    expect(guide.ROADMAP_LINE).toBe("Multi-venue next: Drift, Jupiter Perps, Hyperliquid.");
    expect(read("src/app/guide/page.tsx")).toContain("{ROADMAP_LINE}");
    expect(read("src/app/page.tsx")).not.toMatch(/Hyperliquid|Multi-venue/);
    expect(read("src/components/Hero.tsx")).not.toMatch(/Hyperliquid|Multi-venue/);
    expect(read("src/components/TopBar.tsx")).not.toMatch(/Hyperliquid|Multi-venue/);
  });
});

describe("links into the guide", () => {
  it("Home's hero links the judge path, in the button row", () => {
    const html = renderToStaticMarkup(createElement(Hero));
    expect(html).toMatch(/<a[^>]*href="\/guide#judges"[^>]*>Judges: 60-second tour →<\/a>/);
  });

  it("the footer links GUIDE and the judge path", () => {
    const html = renderToStaticMarkup(createElement(Footer));
    expect(html).toMatch(/<a[^>]*href="\/guide"[^>]*>GUIDE<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/guide#judges"[^>]*>JUDGING\? START HERE<\/a>/);
  });
});

describe("the branded 404 (MASTER_DEV_HANDOFF D6)", () => {
  it("links Get Covered, Earn Yield, Safety, Replay and Guide, each to a real page", () => {
    const src = read("src/app/not-found.tsx");
    const links = [...src.matchAll(/\{ href: "([^"]+)", label: "([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ["/", "Get Covered"],
      ["/earn", "Earn Yield"],
      ["/safety", "Safety"],
      ["/replay", "Replay"],
      ["/guide", "Guide"],
    ]);
    for (const [href] of links) expect(pageExists(href), href).toBe(true);
  });
});

// The site's copy rules ban two whole words the product is not: it is cover that pays on a price touch, not a policy
// on an account, and a payout locks at the touch and is claimed when the window ends, not at once. Both words had
// crept into the home page and /earn. This reads every source file, so they cannot come back anywhere.
describe("two words the site never uses for the product", () => {
  const WORDS = /\b(insurance|instant(ly)?)\b/i;

  const sources = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.(ts|tsx|css)$/.test(e.name) ? [`${dir}/${e.name}`] : [],
    );

  it("BANNED_COPY catches both, in any sentence but the one denial", () => {
    expect(guide.NOT_COVER_OF_ACCOUNT).toBe("It is not insurance on your Phoenix account.");
    expect(guide.NOT_COVER_OF_ACCOUNT).not.toMatch(guide.BANNED_COPY);
    for (const bad of [
      "Insurance that triggers before the liquidation does.",
      "Short-dated, exact-strike insurance is illiquid.",
      "You are selling crash insurance.",
      "It is not insurance.",
      "It is not insurance on your account.",
      "This is insurance on your Phoenix account.",
      "traders get instant fixed-cost cover",
      "Paid instantly.",
      "instant payout",
    ])
      expect(bad, bad).toMatch(guide.BANNED_COPY);
    // Words that only share letters with them are not the claim: the stats label, its API key, the owner's two lines, a longer word.
    for (const fine of ["over the cap · not counted", "over-insured", "Cover another position", "Earn estimated yield covering degens.", "an instantaneous rate"])
      expect(fine, fine).not.toMatch(guide.BANNED_COPY);
  });

  it("the FAQ's answer on liquidation still ends with the denial", () => {
    const liquidated = guide.faqs(guideNumbers()).find((f) => f.id === "liquidated")!;
    expect(liquidated.a.endsWith(` doesn't. ${guide.NOT_COVER_OF_ACCOUNT}`)).toBe(true);
  });

  it("no source file under src/ has either word, but for the denial and a browser's scroll setting", () => {
    const hits = sources("src").flatMap((f) =>
      read(f)
        .split("\n")
        .filter((line) => WORDS.test(line))
        .map((line) => `${f}: ${line.trim()}`),
    );
    const allowed = (hit: string) =>
      hit === `src/app/guide/guideContent.ts: export const NOT_COVER_OF_ACCOUNT = "${guide.NOT_COVER_OF_ACCOUNT}";` ||
      // `behavior: "instant"` is the scroll option's own value (and the comment that says why), not copy.
      (hit.startsWith("src/lib/viewport.ts: ") && hit.includes('"instant"'));
    expect(hits.filter((h) => !allowed(h))).toEqual([]);
    expect(hits.filter(allowed)).toHaveLength(3);
  });

  it("the four lines that had them say cover", () => {
    const why = read("src/components/WhyPmAmm.tsx");
    expect(why).toContain("Cover that triggers before the liquidation does.");
    expect(why).toContain("Short-dated, exact-strike cover is illiquid.");
    expect(why).toContain("and traders get fixed-cost cover with no book.");
    expect(read("src/components/UnderwriteView.tsx")).toContain("You are selling crash cover. A touched pool pays policyholders $1 per YES from pool collateral.");
  });

  it("the judge list names the label the screen shows after the demo wick", () => {
    // The chart's badge reads "Simulated wick" and is drawn in capitals (.badge is uppercase), as the share card's is.
    expect(read("src/components/PositionCard.tsx")).toContain('<span className="badge badge-red flash">Simulated wick</span>');
    expect(guide.JUDGE_STOPS.find((s) => s.buys)!.see).toBe("LIQBACK ARMED, then PAYOUT LOCKED, labelled SIMULATED WICK. The claim opens when the 5-minute window ends.");
    // The guide's own paragraph on the wick tool says the same, and names the tool by the badge above its key.
    const tool = guide.getCoveredSteps(guideNumbers()).find((s) => s.title === "The wick simulator.")!;
    expect(tool.body).toBe(
      "On the demo position, and only on sandbox pools, a DEMO TOOL button simulates a wick so you can watch a payout in seconds. The payout it locks is labelled SIMULATED WICK, and it cannot make a real pool pay.",
    );
    expect(WICK_TOOL_LABEL).toBe("Demo tool");
    expect(read("src/components/WickTool.tsx")).toContain('<span className="badge">{WICK_TOOL_LABEL}</span>');
    // “SIMULATED · DEMO” is another label, on a simulated position in Guardian's list and on a demo pool named on
    // /stats and /proof. The FAQ explains that one; no sentence of the guide puts it on the wick's result.
    expect(read("src/components/GuardianPanel.tsx")).toContain(">SIMULATED · DEMO</span>");
    expect(read("src/components/ProofStrip.tsx")).toContain("SIMULATED · DEMO");
    expect(allCopy().match(/SIMULATED · DEMO/g)).toHaveLength(1);
    expect(guide.faqs(guideNumbers()).find((f) => f.id === "demo")!.q).toBe("What does “SIMULATED · DEMO” mean?");
  });
});

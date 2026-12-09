import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Hero } from "@/components/Hero";
import { MORE_TITLE, TAPE_ROW_LABEL } from "@/components/HomeMore";
import { HOW_ROW_LABEL } from "@/components/WhyPmAmm";
import { HOME_SIMPLE } from "@/lib/config";

/**
 * The simpler Get Covered page (HOME_SIMPLE, Nathan Dec 9: "too much stuff on the get covered screen"). Source pins
 * match whitespace with \s+ (core.autocrlf=true checks files out with CRLF).
 */
const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

describe.skipIf(!HOME_SIMPLE)("HOME_SIMPLE: the simpler Get Covered page", () => {
  const page = read("src/app/page.tsx");
  const more = read("src/components/HomeMore.tsx");

  it("the page renders the More card in place of the rules, the two link cards, the feed and How it works", () => {
    expect(page).toMatch(/\{HOME_SIMPLE \? \(\s+\/\/[^\n]*\s+\/\/[^\n]*\s+<HomeMore className="mt-5" \/>/);
    // The story panel (the hero's "How it works" lands there) and the proof strip stay open blocks, before it.
    const at = (s: string) => page.indexOf(s);
    expect(at('<PayoutStory className="mt-5" />')).toBeGreaterThan(-1);
    expect(at('<PayoutStory className="mt-5" />')).toBeLessThan(at("<ProofStrip"));
    expect(at("<ProofStrip")).toBeLessThan(at("<HomeMore"));
  });

  it("the More card holds four closed rows, each with its test hook and tour anchor", () => {
    expect(MORE_TITLE).toBe("More about Liqback");
    expect(TAPE_ROW_LABEL).toBe("Latest Phoenix liquidations");
    expect(HOW_ROW_LABEL).toBe("How it works");
    expect(more).toContain('aria-label={MORE_TITLE} data-part="home-more"');
    const rows = ["<RiskRules inCard />", 'data-part="wick-tape-mount"', "<HowItWorksRow />", "<WhatIsRealRow />"];
    const pos = rows.map((r) => more.indexOf(r));
    for (const [i, p] of pos.entries()) expect(p, rows[i]).toBeGreaterThan(-1);
    expect(pos).toEqual([...pos].sort((a, b) => a - b));
    expect(more).toMatch(/id=\{WICK_TAPE_ID\}[\s\S]*data-tour="wick-tape"/);
    // The tape line's "Wick Tape" link (#wick-tape) opens the row it lands on.
    expect(more).toMatch(/<Fold part="tape-fold" label=\{TAPE_ROW_LABEL\} note=\{TAPE_ROW_NOTE\} defaultOpen=\{tapeLinked\}>/);
  });

  it("the safety rules in the card stay closed through a pause (the banner and the card's chips say it)", () => {
    const rules = read("src/components/RiskRules.tsx");
    expect(rules).toContain("const pauseOn = !inCard && !loading");
  });

  it("the hero has no three-fact list; its keys keep their words", () => {
    const hero = renderToStaticMarkup(createElement(Hero));
    expect(hero).not.toContain('aria-label="At a glance"');
    expect(hero).toContain(">Try it now — no wallet needed</button>");
    expect(hero).toContain(">How it works</button>");
  });

  it("on a phone the quick bar (price, payout, Activate) is up from the first screen", () => {
    const card = read("src/components/CoverCard.tsx");
    expect(card).toContain("const reached = HOME_SIMPLE || instrument.getBoundingClientRect().top < window.innerHeight * 0.6;");
  });
});

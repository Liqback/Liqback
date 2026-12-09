/**
 * P0-7: the "Liqback for Phoenix" brand, the differentiator copy on the first screen, and the private posture until
 * launch behind one switch. The page itself is checked in a browser by e2e/brand.spec.ts; this pins the sources and
 * the markup the components render.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import robots from "@/app/robots";
import { Footer } from "@/components/Footer";
import { Hero, TAGLINE_ACCENT } from "@/components/Hero";
import { PayoutStory } from "@/components/PayoutStory";
import { SponsorStrip } from "@/components/SponsorStrip";
import { HowItWorks } from "@/components/WhyPmAmm";
import { PRIVATE_ROBOTS, SEARCH_INDEXING } from "@/config/launch";
import { PAGE_TITLE } from "@/lib/brand";
import { BRAND, BRAND_LINE, HOME_SIMPLE, TAGLINE } from "@/lib/config";
import { STORY_BEATS } from "@/lib/home/story";
import { SITE_DESCRIPTION } from "@/lib/seo";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
  });
const count = (text: string, needle: string) => text.split(needle).length - 1;

/** The three differentiator lines (DEV_POLISH_ROUND P0-7), each said exactly once on the home page. */
const DIFFERENTIATORS = [
  "Payout locks the second it's touched.",
  "Cover at your exact liquidation price.",
  "Both sides of the market: get covered or earn yield.",
];

/** The home page's own copy around the instrument: hero, the payout story, how it works, the sponsor credits, footer (as page.tsx mounts them). */
const homeCopy = () =>
  renderToStaticMarkup(createElement(Hero)) +
  renderToStaticMarkup(createElement(PayoutStory)) +
  renderToStaticMarkup(createElement(HowItWorks)) +
  renderToStaticMarkup(createElement(SponsorStrip, { className: "mt-8" })) +
  renderToStaticMarkup(createElement(Footer, { sponsors: false }));

describe("Liqback for Phoenix branding (P0-7)", () => {
  it("names the product Liqback for Phoenix; the H1 stays the locked tagline", () => {
    expect(BRAND).toBe("Liqback for Phoenix");
    expect(BRAND_LINE).toBe("liquidation cover priced by pm-AMM");
    expect(TAGLINE).toBe("One tap and your liquidation pays you.");
    const hero = renderToStaticMarkup(createElement(Hero));
    // One H1, the tagline word for word; its last two words ("pays you.") are the part said in orange.
    const h1 = [...hero.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)];
    expect(h1).toHaveLength(1);
    expect(h1[0][1].replace(/<[^>]+>/g, "")).toBe("One tap and your liquidation pays you.");
    expect(TAGLINE_ACCENT).toBe("pays you.");
    expect(h1[0][1]).toMatch(/^One tap and your liquidation <span class="text-orange">pays you\.<\/span>$/);
    // Who it is for, above the headline.
    expect(hero.indexOf("LIQBACK FOR PHOENIX")).toBeGreaterThan(-1);
    expect(hero.indexOf("LIQBACK FOR PHOENIX")).toBeLessThan(hero.indexOf("<h1"));
  });

  it("the title, link previews and Twitter card carry the brand", () => {
    const layout = read("src/app/layout.tsx");
    // The title is the name and what it is (src/lib/brand.ts PAGE_TITLE, pinned in tests/liqback-brand.test.ts).
    expect(layout).toMatch(/const title = PAGE_TITLE;/);
    expect(PAGE_TITLE).toBe("Liqback — liquidation cover for Phoenix perps");
    // The description lives with the other search copy (src/lib/seo.ts) and still opens with the long name.
    expect(layout).toMatch(/const description = SITE_DESCRIPTION;/);
    expect(SITE_DESCRIPTION.startsWith(`${BRAND}: `)).toBe(true);
    expect(layout).toMatch(/template: `%s · \$\{BRAND\}`/);
    expect(layout).toMatch(/applicationName: BRAND,/);
    expect(layout).toMatch(/openGraph: \{ title, description, type: "website", siteName: BRAND, url: "\.\/" \}/);
    expect(layout).toMatch(/twitter: \{ card: "summary_large_image", title, description, site: X_HANDLE \}/);
    // The link-preview image: its alt text, and the line under the tagline drawn in the picture.
    expect(read("src/app/opengraph-image.tsx")).toMatch(/alt = `\$\{PAGE_TITLE\} \(\$\{RELEASE_LABEL\}\)`;/);
    expect(read("src/lib/server/og.tsx")).toMatch(/\{`\$\{BRAND\} — \$\{BRAND_LINE\}\.`\}/);
    // A shared policy's preview names the site the same way.
    expect(read("src/app/cover/[market]/page.tsx")).toMatch(/siteName: BRAND,/);
  });

  it("the manifest, the footer and the README H1 say Liqback for Phoenix", () => {
    const m = manifest();
    expect(m.name).toBe("Liqback for Phoenix");
    expect(m.short_name).toBe("Liqback");
    expect(m.start_url).toBe("/");
    expect(m.icons).toEqual([
      { src: "/icon", sizes: "64x64", type: "image/png" },
      { src: "/app-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
    const footer = renderToStaticMarkup(createElement(Footer));
    expect(footer).toContain(`<b class="font-display font-bold text-ink">Liqback for Phoenix</b>`);
    expect(read("README.md").split("\n")[0]).toBe("# Liqback for Phoenix");
  });

  it('"NO CUSTOM PROGRAM" reads as a strength: built on Predict\'s pm-AMM, no new on-chain program', () => {
    const footer = renderToStaticMarkup(createElement(Footer));
    expect(footer).toContain("Built on Predict&#x27;s pm-AMM — no new on-chain program.");
    expect(footer).toContain("NO TOKEN · 100% TYPESCRIPT");
    for (const f of [...walk("src"), "README.md", "docs/TECHNICAL.md"].filter((p) => /\.(tsx?|md)$/.test(p))) {
      expect(read(f), f).not.toMatch(/no custom program/i);
    }
  });

  it("the footer links the X account: the black-and-white X logo and @LiqbackTrade, in a new tab, a 44px tap target on a phone", () => {
    const footer = renderToStaticMarkup(createElement(Footer));
    const link = footer.match(/<a [^>]*data-part="x-link"[^>]*>[^]*?<\/a>/)?.[0] ?? "";
    expect(link).toContain(
      '<a href="https://x.com/LiqbackTrade" target="_blank" rel="noopener noreferrer" aria-label="Liqback on X: @LiqbackTrade" data-part="x-link"',
    );
    expect(link).toMatch(/class="mono inline-flex min-h-\[44px\] items-center [^"]*text-\[10\.5px\] tracking-\[0\.08em\] text-ink-2 hover:text-orange lg:min-h-0"/);
    // The logo: 24-unit box, drawn in currentColor at 16px, the ink colour and never the accent.
    expect(link).toContain(
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" class="shrink-0 text-ink" data-part="x-logo"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path></svg>',
    );
    expect(link.match(/<svg[^>]*>/)?.[0]).not.toMatch(/orange|#[0-9a-f]{3,6}/i);
    expect(link).toContain(">@LiqbackTrade</span></a>");
    // It sits in the strip of footer links, after the source link and before the closing line.
    expect(footer.indexOf('data-part="x-link"')).toBeGreaterThan(footer.indexOf('data-part="judges-footer-link"'));
    expect(footer.indexOf('data-part="x-link"')).toBeLessThan(footer.indexOf("NO TOKEN · 100% TYPESCRIPT"));
  });
});

describe("the first screen and how it works (P0-7)", () => {
  it("each differentiator line appears exactly once in the home page's copy", () => {
    const html = homeCopy();
    // React writes an apostrophe as &#x27; in markup.
    for (const line of DIFFERENTIATORS) expect(count(html, line.replace(/'/g, "&#x27;")), line).toBe(1);
    // ...and nowhere else in the product's source, so no other card repeats it.
    const sources = walk("src").filter((f) => /\.tsx?$/.test(f));
    for (const line of DIFFERENTIATORS) {
      const files = sources.filter((f) => read(f).includes(line));
      expect(files, line).toHaveLength(1);
    }
  });

  it("the fast payout is qualified honestly: locked at the touch, cash at expiry, from 5 minutes", () => {
    const story = renderToStaticMarkup(createElement(PayoutStory));
    // FINAL_SWEEP B8: "minutes after the wick, not tomorrow" overstated a 1h or 24h cover.
    expect(story).toContain("Price touches your line.");
    expect(story).toContain("Payout locks the second it&#x27;s touched.");
    expect(story).toContain(STORY_BEATS[2].note);
    expect(story).not.toMatch(/not tomorrow|minutes after the wick|paid minutes later/i);
    // No "or cash out now": after a touch the pool stops trading and buys no cover back (config/cashout.ts).
    expect(story).not.toMatch(/cash out now/i);
    expect(STORY_BEATS[2].note).toMatch(/^Cash at expiry, from 5\sminutes\.$/);
    // The hero's short form of it says minutes, never "instant".
    const hero = renderToStaticMarkup(createElement(Hero));
    // HOME_SIMPLE drops the hero's three facts, "Pays in minutes" with them; the story says "from 5 minutes".
    if (HOME_SIMPLE) expect(hero).not.toContain("At a glance");
    else expect(hero).toContain("Pays in minutes");
    expect(hero + story).not.toMatch(/instant/i);
    // FINAL_SWEEP B8: "minutes after the wick, not tomorrow" overstated a 1h or 24h cover.
    expect(hero + story).not.toMatch(/not tomorrow|minutes after the wick/i);
    // No "or cash out now": after a touch the pool stops trading and buys no cover back (config/cashout.ts).
    expect(hero + story).not.toMatch(/cash out now/i);
  });

  it("the hero keeps its plain sentence and its keys; Arm → Wick → Paid is the three-step story panel after it", () => {
    const hero = renderToStaticMarkup(createElement(Hero));
    expect(hero).toContain(`data-part="page-subtitle">Pay a small premium. If you get liquidated, Liqback pays you.</p>`);
    // In order: the headline, the plain sentence, the call to action, "How it works", three facts. The judges' tour
    // is in the footer and the tour starts from the header (trader walkthrough #16): nothing else in the button row.
    const at = (s: string) => hero.indexOf(s);
    // HOME_SIMPLE: no three facts after the keys (the key says "no wallet needed"; the story says the rest).
    const order = ["<h1", "page-subtitle", "Try it now — no wallet needed", "How it works", ...(HOME_SIMPLE ? [] : [`aria-label="At a glance"`])];
    for (const s of order) expect(at(s), s).toBeGreaterThan(-1);
    expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
    const facts = hero.match(/<ul aria-label="At a glance"[^>]*>([\s\S]*?)<\/ul>/);
    if (HOME_SIMPLE) expect(facts, "no three facts in the simpler hero").toBeNull();
    else {
      expect(facts, "the three facts are a list").not.toBeNull();
      expect([...facts![1].matchAll(/<\/svg>([^<]+)<\/li>/g)].map((m) => m[1])).toEqual(["No wallet to connect", "Settles on-chain", "Pays in minutes"]);
    }
    expect(hero).not.toMatch(/Judges: 60-second tour|20-second tour|tour-hint|judges-link/);
    // The strip the hero used to carry is the story panel now, said once: not in the hero as well.
    expect(hero).not.toContain("arm-wick-paid");
    const story = renderToStaticMarkup(createElement(PayoutStory));
    const steps = [...story.matchAll(/<button[^>]*data-step="(\w+)"[^>]*>/g)].map((m) => m[1]);
    expect(steps).toEqual(["arm", "wick", "paid"]);
    const cards = [...story.matchAll(/data-part="story-card" data-step="(\w+)"/g)].map((m) => m[1]);
    expect(cards).toEqual(["arm", "wick", "paid"]);
    // On the page the hero comes first, then the panel; "How it works" opens it.
    const page = read("src/app/page.tsx");
    expect(page.indexOf("lead={<Hero />}")).toBeGreaterThan(-1);
    expect(page.indexOf("lead={<Hero />}")).toBeLessThan(page.indexOf("<PayoutStory"));
    expect(read("src/components/Hero.tsx")).toContain(`onClick={() => scrollTo("how")}`);
    expect(story).toMatch(/^<section id="how" /);
    // The old paragraph that said the same thing in prose is gone.
    expect(hero).not.toContain("One-click crash cover for Solana perps.");
  });

  it("the L·√(T−t) math sits in a For nerds disclosure, collapsed by default, drawn once", () => {
    const how = renderToStaticMarkup(createElement(HowItWorks));
    // The disclosure that holds the math, by its name: since DECLUTTER_SPEC W1/W4 the three items above it and
    // "What is real here" below it open on a tap too.
    const details = how.match(/<details([^>]*data-part="for-nerds"[^>]*)>([\s\S]*?)<\/details>/);
    expect(details, "one disclosure").not.toBeNull();
    expect(count(how, 'data-part="for-nerds"'), "one For nerds disclosure").toBe(1);
    expect(details![1]).toContain(`data-part="for-nerds"`);
    expect(details![1], "collapsed by default").not.toMatch(/\bopen\b/);
    expect(details![2]).toMatch(/<summary[^>]*>[\s\S]*For nerds[\s\S]*<\/summary>/);
    expect(count(how, "L·√(T−t)"), "the math once, not a phone and a desktop copy").toBe(1);
    expect(details![2]).toContain("L·√(T−t)");
    expect(how.replace(details![0], "")).not.toMatch(/L·√|LVR|loss-versus-rebalancing/);
    expect(how).not.toContain("<table");
  });

  it("one revenue line, marked planned", () => {
    const how = renderToStaticMarkup(createElement(HowItWorks));
    const line = how.match(/<p[^>]*data-part="revenue-line"[^>]*>([\s\S]*?)<\/p>/);
    expect(line).not.toBeNull();
    expect(line![1]).toMatch(/>Planned<\/span>/);
    expect(line![1]).toContain("a protocol fee on each cover, not charged during the beta.");
    expect(line![1]).toContain("LPs earn the premium.");
    expect(count(how, "data-part=\"revenue-line\"")).toBe(1);
  });

  it("the sponsor strip shows once on each page, with Powered by Phoenix as a link", () => {
    // Home: once, at the end of the page's own content (the hero no longer carries it, and the home footer leaves it out).
    expect(count(homeCopy(), "Powered by:")).toBe(1);
    expect(count(renderToStaticMarkup(createElement(Hero)), "Powered by:")).toBe(0);
    const page = read("src/app/page.tsx");
    expect(count(page, "<SponsorStrip")).toBe(1);
    expect(page).toMatch(/<SponsorStrip className="mt-8" \/>\n\s+<\/main>\n\s+<Footer sponsors=\{false\} \/>/);
    // Every other page: in the footer.
    expect(count(renderToStaticMarkup(createElement(Footer)), "Powered by:")).toBe(1);
    expect(read("src/app/earn/page.tsx")).toMatch(/<Footer \/>/);
    const strip = renderToStaticMarkup(createElement(SponsorStrip));
    expect(strip).toMatch(
      /<a href="https:\/\/phoenix\.trade" target="_blank" rel="noopener noreferrer" data-part="phoenix-link"[^>]*><b[^>]*>Phoenix<\/b><\/a>/,
    );
  });
});

describe("private until launch: one switch (P0-7)", () => {
  it("robots.txt follows the switch", () => {
    expect(robots().rules).toEqual(SEARCH_INDEXING ? { userAgent: "*", allow: "/" } : { userAgent: "*", disallow: "/" });
  });

  it("the page metadata and the X-Robots-Tag header follow the same switch", () => {
    expect(PRIVATE_ROBOTS).toBe("noindex, nofollow");
    expect(read("src/app/layout.tsx")).toMatch(
      /robots: SEARCH_INDEXING\n\s+\? \{ index: true, follow: true \}\n\s+: \{ index: false, follow: false, googleBot: \{ index: false, follow: false \} \},/,
    );
    const next = read("next.config.ts");
    expect(next).toMatch(/import \{ PRIVATE_ROBOTS, SEARCH_INDEXING \} from "\.\/src\/config\/launch";/);
    expect(next).toMatch(/SEARCH_INDEXING \? \[\] : \[\{ source: "\/:path\*", headers: \[\{ key: "X-Robots-Tag", value: PRIVATE_ROBOTS \}\] \}\]/);
  });

  it("there is exactly one switch: no other file decides indexing on its own", () => {
    const files = [...walk("src"), "next.config.ts"].filter((f) => /\.tsx?$/.test(f));
    const deciding = files.filter((f) => /noindex|X-Robots-Tag|disallow:|index: (true|false)/i.test(read(f)));
    // The embed card (F6) is a widget for other sites: never indexed, before or after launch.
    const alwaysNoindex = ["src/app/embed/route.ts", "src/lib/embed/card.ts"];
    expect(deciding.sort()).toEqual(["next.config.ts", "src/app/layout.tsx", "src/app/robots.ts", ...alwaysNoindex, "src/config/launch.ts"].sort());
    for (const f of deciding.filter((f) => f !== "src/config/launch.ts" && !alwaysNoindex.includes(f))) {
      expect(read(f), f).toMatch(/SEARCH_INDEXING/);
    }
    for (const f of alwaysNoindex) {
      expect(read(f), f).toMatch(/noindex/);
      expect(read(f), f).not.toMatch(/SEARCH_INDEXING|index: true|allow:/i);
    }
    expect(read("src/config/launch.ts")).toMatch(/^export const SEARCH_INDEXING = (true|false);$/m);
  });
});

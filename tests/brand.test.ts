/**
 * P0-7: the "Airbag for Phoenix" brand, the differentiator copy on the first screen, and the private posture until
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
import { Hero } from "@/components/Hero";
import { HowItWorks } from "@/components/WhyPmAmm";
import { PRIVATE_ROBOTS, SEARCH_INDEXING } from "@/config/launch";
import { BRAND, BRAND_LINE, TAGLINE } from "@/lib/config";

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

/** The home page's own copy around the instrument: hero, how it works, footer (as page.tsx mounts it). */
const homeCopy = () =>
  renderToStaticMarkup(createElement(Hero)) +
  renderToStaticMarkup(createElement(HowItWorks)) +
  renderToStaticMarkup(createElement(Footer, { sponsors: false }));

describe("Airbag for Phoenix branding (P0-7)", () => {
  it("names the product Airbag for Phoenix; the H1 stays the locked tagline", () => {
    expect(BRAND).toBe("Airbag for Phoenix");
    expect(BRAND_LINE).toBe("liquidation cover priced by pm-AMM");
    expect(TAGLINE).toBe("One tap and your liquidation pays you.");
    const hero = renderToStaticMarkup(createElement(Hero));
    expect(hero).toMatch(/<h1[^>]*>One tap and your liquidation pays you\.<\/h1>/);
  });

  it("the title, link previews and Twitter card carry the brand", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toMatch(/const title = `\$\{BRAND\} \(\$\{RELEASE_LABEL\}\) — \$\{BRAND_LINE\}`/);
    expect(layout).toMatch(/const description = `\$\{BRAND\}: /);
    expect(layout).toMatch(/template: `%s · \$\{BRAND\}`/);
    expect(layout).toMatch(/applicationName: BRAND,/);
    expect(layout).toMatch(/openGraph: \{ title, description, type: "website", siteName: BRAND \}/);
    expect(layout).toMatch(/twitter: \{ card: "summary_large_image", title, description \}/);
    // The link-preview image: its alt text, and the line under the tagline drawn in the picture.
    expect(read("src/app/opengraph-image.tsx")).toMatch(/alt = `\$\{BRAND\} \(\$\{RELEASE_LABEL\}\) — \$\{BRAND_LINE\}`/);
    expect(read("src/lib/server/og.tsx")).toMatch(/\{`\$\{BRAND\} — \$\{BRAND_LINE\}\.`\}/);
    // A shared policy's preview names the site the same way.
    expect(read("src/app/cover/[market]/page.tsx")).toMatch(/siteName: BRAND,/);
  });

  it("the manifest, the footer and the README H1 say Airbag for Phoenix", () => {
    const m = manifest();
    expect(m.name).toBe("Airbag for Phoenix");
    expect(m.short_name).toBe("Airbag");
    expect(m.start_url).toBe("/");
    expect(m.icons).toEqual([{ src: "/icon", sizes: "64x64", type: "image/png" }]);
    const footer = renderToStaticMarkup(createElement(Footer));
    expect(footer).toContain(`<b class="font-display font-bold text-ink">Airbag for Phoenix</b>`);
    expect(read("README.md").split("\n")[0]).toBe("# Airbag for Phoenix");
  });

  it('"NO CUSTOM PROGRAM" reads as a strength: built on Predict\'s pm-AMM, no new on-chain trust', () => {
    const footer = renderToStaticMarkup(createElement(Footer));
    expect(footer).toContain("Built on Predict&#x27;s pm-AMM — no new on-chain trust.");
    expect(footer).toContain("NO TOKEN · 100% TYPESCRIPT");
    for (const f of [...walk("src"), "README.md"].filter((p) => /\.(tsx?|md)$/.test(p))) {
      expect(read(f), f).not.toMatch(/no custom program/i);
    }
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
    const hero = renderToStaticMarkup(createElement(Hero));
    // FINAL_SWEEP B8: "minutes after the wick, not tomorrow" overstated a 1h or 24h cover.
    expect(hero).toContain("Price touches your line.");
    expect(hero).toContain("Payout locks the second it&#x27;s touched.");
    expect(hero).toContain("Cash at expiry, from 5\u00a0minutes.");
    expect(hero).not.toMatch(/not tomorrow|minutes after the wick/i);
    // No "or cash out now": after a touch the pool stops trading and buys no cover back (config/cashout.ts).
    expect(hero).not.toMatch(/cash out now/i);
  });

  it("the hero keeps its plain sentence, then a three-step Arm → Wick → Paid strip", () => {
    const hero = renderToStaticMarkup(createElement(Hero));
    expect(hero).toContain(`data-part="page-subtitle">Pay a small premium. If you get liquidated, Airbag pays you.</p>`);
    const strip = hero.match(/<ol aria-label="Arm → Wick → Paid" data-part="arm-wick-paid"[^>]*>([\s\S]*?)<\/ol>/);
    expect(strip, "the strip is an ordered list").not.toBeNull();
    const steps = [...strip![1].matchAll(/data-step="(\w+)"/g)].map((m) => m[1]);
    expect(steps).toEqual(["arm", "wick", "paid"]);
    // In that order, after the plain sentence and before the call to action.
    const at = (s: string) => hero.indexOf(s);
    expect(at("page-subtitle")).toBeLessThan(at("arm-wick-paid"));
    expect(at("arm-wick-paid")).toBeLessThan(at("Try it now — no wallet needed"));
    // The old paragraph that said the same thing in prose is gone.
    expect(hero).not.toContain("One-click crash cover for Solana perps.");
  });

  it("the L·√(T−t) math sits in a For nerds disclosure, collapsed by default, drawn once", () => {
    const how = renderToStaticMarkup(createElement(HowItWorks));
    const details = how.match(/<details([^>]*)>([\s\S]*?)<\/details>/);
    expect(details, "one disclosure").not.toBeNull();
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
    // Home: under the hero only.
    expect(count(homeCopy(), "Powered by:")).toBe(1);
    expect(count(renderToStaticMarkup(createElement(Hero)), "Powered by:")).toBe(1);
    expect(read("src/app/page.tsx")).toMatch(/<Footer sponsors=\{false\} \/>/);
    // Every other page: in the footer.
    expect(count(renderToStaticMarkup(createElement(Footer)), "Powered by:")).toBe(1);
    expect(read("src/app/earn/page.tsx")).toMatch(/<Footer \/>/);
    const hero = renderToStaticMarkup(createElement(Hero));
    expect(hero).toMatch(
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

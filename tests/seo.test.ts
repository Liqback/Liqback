/**
 * Search metadata (src/lib/seo.ts): each public page's title and description fit what search results show, say
 * the release, keep the site's copy rules, and reach the page, the sitemap and the link preview; the structured
 * data says only what the site says; the manifest's colours match the page's.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { faqs } from "@/app/guide/guideContent";
import { guideNumbers } from "@/app/guide/guideNumbers";
import manifest from "@/app/manifest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { JsonLd } from "@/components/JsonLd";
import { SEARCH_INDEXING } from "@/config/launch";
import { PAGE_TITLE, SITE_URL } from "@/lib/brand";
import { BRAND, RELEASE_LABEL } from "@/lib/config";
import { faqJsonLd, pageMetadata, PUBLIC_PAGES, SITE_DESCRIPTION, siteJsonLd } from "@/lib/seo";
import { DEFAULT_THEME, THEME_COLOR } from "@/lib/theme";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

/** Words the site's marketing copy never uses (the guide's own list is BANNED_COPY in app/guide/guideContent.ts). */
const NEVER = /\btokens?\b|airdrop|reward|money is safe|\binstant(ly)?\b|guaranteed|risk-free|insurance/i;

const rendered = (path: string, title: string) => (path === "/" ? title : `${title} · ${BRAND}`);

describe("each public page's title and description", () => {
  it("fit: titles within 60 characters as rendered, descriptions within 155", () => {
    for (const p of PUBLIC_PAGES) {
      expect(rendered(p.path, p.title).length, p.path).toBeLessThanOrEqual(60);
      expect(p.description.length, p.path).toBeLessThanOrEqual(155);
    }
    expect(PUBLIC_PAGES.find((p) => p.path === "/")?.title).toBe(PAGE_TITLE);
  });

  it("say the release and keep the copy rules", () => {
    for (const p of PUBLIC_PAGES) {
      expect(p.description, p.path).toContain(RELEASE_LABEL);
      expect(`${p.title} ${p.description}`, p.path).not.toMatch(NEVER);
    }
    expect(SITE_DESCRIPTION.startsWith(`${BRAND}: one-tap liquidation cover`)).toBe(true);
  });

  it("reach their pages: every page but home sets its metadata from the list", () => {
    const file: Record<string, string> = {
      "/guide": "src/app/guide/page.tsx",
      "/proof": "src/app/proof/page.tsx",
      "/stats": "src/app/stats/page.tsx",
      "/safety": "src/app/safety/page.tsx",
      "/earn": "src/app/earn/page.tsx",
      "/replay": "src/app/replay/page.tsx",
      "/embed/docs": "src/app/embed/docs/page.tsx",
    };
    expect(Object.keys(file).sort()).toEqual(PUBLIC_PAGES.filter((p) => p.path !== "/").map((p) => p.path).sort());
    for (const [path, f] of Object.entries(file)) {
      expect(existsSync(join(ROOT, f)), f).toBe(true);
      expect(read(f), f).toContain(`export const metadata: Metadata = pageMetadata("${path}");`);
    }
    expect(read("src/app/layout.tsx")).toMatch(/const description = SITE_DESCRIPTION;/);
  });

  it("carry the same title and description into the link preview, with the site's preview image", () => {
    const m = pageMetadata("/proof");
    const og = m.openGraph as { title: string; description: string; images: { url: string }[] };
    expect(og.title).toBe(`Proof: every pool, checkable on-chain · ${BRAND}`);
    expect(og.description).toBe(m.description);
    expect(og.images[0].url).toBe("/opengraph-image");
    expect((m.twitter as { title: string }).title).toBe(og.title);
  });
});

describe("sitemap and robots", () => {
  it("the sitemap lists the public pages on the site's own address, and nothing while the site is private", () => {
    const urls = sitemap().map((e) => e.url);
    if (!SEARCH_INDEXING) {
      expect(urls).toEqual([]);
      return;
    }
    expect(urls).toEqual(PUBLIC_PAGES.map((p) => (p.path === "/" ? SITE_URL : `${SITE_URL}${p.path}`)));
    expect(urls.some((u) => u.includes("/cover/"))).toBe(false);
    expect(robots().sitemap).toBe(`${SITE_URL}/sitemap.xml`);
  });
});

describe("structured data", () => {
  it("the FAQ is the guide's twelve questions, word for word, each with its anchor", () => {
    const list = faqs(guideNumbers());
    const ld = faqJsonLd(list);
    expect(ld.mainEntity).toHaveLength(12);
    ld.mainEntity.forEach((q, i) => {
      expect(q.name).toBe(list[i].q);
      expect(q.acceptedAnswer.text).toBe(list[i].a);
      expect(q.url).toBe(`${SITE_URL}/guide#faq-${list[i].id}`);
    });
    expect(read("src/app/guide/page.tsx")).toContain("<JsonLd data={faqJsonLd(faqs(n))} />");
  });

  it("the site's graph names the organisation, the site and the app, and rates or prices nothing", () => {
    const text = JSON.stringify(siteJsonLd());
    expect(siteJsonLd()["@graph"].map((n) => n["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication"]);
    expect(text).not.toMatch(/"(aggregateRating|review|offers|price|priceCurrency)"/);
    expect(text).toContain("https://x.com/LiqbackTrade");
    expect(text).toContain("https://github.com/Liqback/Liqback");
    expect(text).not.toMatch(NEVER);
  });

  it("a string can't close the script tag early", () => {
    const html = renderToStaticMarkup(createElement(JsonLd, { data: { a: "</script><b>" } }));
    expect(html).toBe('<script type="application/ld+json">{"a":"\\u003c/script>\\u003cb>"}</script>');
  });
});

describe("manifest", () => {
  it("uses the default theme's colour, the same as the page's meta theme-color", () => {
    const m = manifest();
    expect(m.theme_color).toBe(THEME_COLOR[DEFAULT_THEME]);
    expect(m.background_color).toBe(THEME_COLOR[DEFAULT_THEME]);
    expect(read("src/app/layout.tsx")).toMatch(/themeColor: THEME_COLOR\[DEFAULT_THEME\],/);
  });

  it("lists home-screen icons up to 512 px, one of them maskable", () => {
    const sizes = (manifest().icons ?? []).map((i) => i.sizes);
    expect(sizes).toEqual(["64x64", "192x192", "512x512", "512x512"]);
    expect((manifest().icons ?? []).filter((i) => i.purpose === "maskable")).toHaveLength(1);
    expect(existsSync(join(ROOT, "src/app/apple-icon.tsx"))).toBe(true);
  });
});

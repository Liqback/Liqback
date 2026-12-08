import type { Metadata } from "next";
import { BRAND_NAME, PAGE_TITLE, REPO, SITE_URL, X_HANDLE, X_URL } from "@/lib/brand";
import { BRAND, RELEASE_LABEL } from "@/lib/config";

/**
 * Search and link-preview metadata in one place: each public page's title and description, the sitemap's list,
 * and the structured data (JSON-LD) the root layout and /guide print. Titles stay within 60 characters once the
 * layout's template adds " · Liqback for Phoenix"; descriptions within 155. tests/seo.test.ts holds both limits
 * and the site's copy rules.
 */

/** The root layout's description: the home page's, and every page's that sets none. */
export const SITE_DESCRIPTION = `${BRAND}: one-tap liquidation cover for Solana perp traders. If price touches your line, a fixed payout locks. ${RELEASE_LABEL}.`;

/** The site-wide link preview (app/opengraph-image.tsx), named outright so a page that sets its own openGraph keeps it. */
const OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: `${PAGE_TITLE} (${RELEASE_LABEL})` };

export interface PublicPage {
  path: string;
  /** The page's part of the title; the layout's template adds " · Liqback for Phoenix". */
  title: string;
  description: string;
  changeFrequency: "hourly" | "daily" | "weekly" | "monthly";
  priority: number;
}

/** Every page meant for search, in sitemap order. Pool pages (/cover/…) are left out: one per pool, short-lived. */
export const PUBLIC_PAGES: readonly PublicPage[] = [
  { path: "/", title: PAGE_TITLE, description: SITE_DESCRIPTION, changeFrequency: "daily", priority: 1 },
  {
    path: "/guide",
    title: "Liquidation protection, explained",
    description: `How Liqback protects a Phoenix perp from a liquidation wick: the cover line, the window, the payout, pauses and a 12-question FAQ. ${RELEASE_LABEL}.`,
    changeFrequency: "weekly",
    priority: 0.9,
  },
  {
    path: "/proof",
    title: "Proof: every pool, checkable on-chain",
    description: `Liqback on Solana devnet, checkable: pm-AMM markets created and settled, settle time and solvency, each linked on Solscan. ${RELEASE_LABEL}.`,
    changeFrequency: "hourly",
    priority: 0.8,
  },
  {
    path: "/stats",
    title: "Stats: pm-AMM cover pools, live",
    description: `Live counts from Solana devnet: cover pools opened and settled, average settle time, swaps and outside users, test activity left out. ${RELEASE_LABEL}.`,
    changeFrequency: "hourly",
    priority: 0.7,
  },
  {
    path: "/safety",
    title: "Proof of Solvency: every cover pool",
    description: `Every open Liqback cover pool, its vault balance and what it owes, read from Solana devnet with Solscan links. Plus a crash test. ${RELEASE_LABEL}.`,
    changeFrequency: "hourly",
    priority: 0.7,
  },
  {
    path: "/earn",
    title: "Earn Yield: back liquidation cover",
    description: `Back liquidation cover pools on Predict's pm-AMM and earn the premiums traders pay. Yield is a backtest estimate; you can lose money. ${RELEASE_LABEL}.`,
    changeFrequency: "weekly",
    priority: 0.6,
  },
  {
    path: "/replay",
    title: "Replay real Phoenix liquidations",
    description: `Paste a Phoenix wallet to see its real liquidations and what Liqback cover would have paid. Modelled, not a quote. ${RELEASE_LABEL}.`,
    changeFrequency: "weekly",
    priority: 0.6,
  },
  {
    path: "/embed/docs",
    title: "Embed liquidation cover in a perp UI",
    description: `Add Liqback cover to any perp trading UI with one URL: a cover link, an embeddable card and a link button. ${RELEASE_LABEL}, test money.`,
    changeFrequency: "monthly",
    priority: 0.5,
  },
];

export function publicPage(path: string): PublicPage {
  const page = PUBLIC_PAGES.find((p) => p.path === path);
  if (!page) throw new Error(`no public page ${path}`);
  return page;
}

/**
 * A page's metadata: its title and description, and the same pair in its link preview. A page that sets only a
 * title and description would share the home page's og:title and og:description, because Next.js does not carry
 * a page's title into openGraph; this sets them, with the site's preview image.
 */
export function pageMetadata(path: string): Metadata {
  const { title, description } = publicPage(path);
  const full = `${title} · ${BRAND}`;
  return {
    title,
    description,
    openGraph: { title: full, description, type: "website", siteName: BRAND, url: "./", images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title: full, description, site: X_HANDLE, images: [OG_IMAGE.url] },
  };
}

const ORG_ID = `${SITE_URL}/#organization`;

/** Organization, WebSite and SoftwareApplication, printed once by the root layout. Nothing here rates or prices anything. */
export function siteJsonLd() {
  const sameAs = [X_URL, `https://github.com/${REPO}`];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORG_ID,
        name: BRAND_NAME,
        alternateName: BRAND,
        url: SITE_URL,
        logo: `${SITE_URL}/app-icon/512`,
        sameAs,
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: BRAND_NAME,
        alternateName: BRAND,
        url: SITE_URL,
        inLanguage: "en",
        publisher: { "@id": ORG_ID },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: BRAND,
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        isAccessibleForFree: true,
        publisher: { "@id": ORG_ID },
        sameAs,
      },
    ],
  };
}

/** FAQPage for /guide, from the questions the page prints, word for word (search engines want the two to match). */
export function faqJsonLd(items: readonly { id: string; q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${SITE_URL}/guide#faq`,
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q,
      url: `${SITE_URL}/guide#faq-${f.id}`,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

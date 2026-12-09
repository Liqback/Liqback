/**
 * The rename (Airbag → Liqback, Dec 7 2026): the name's one module, the strings the video script and the tester
 * packet quote, the head of every page, the display mapping for text the deployed keeper still writes with the old
 * name, and the internal identifiers that must NOT have moved (a visitor's burner wallet lives under one of them).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { JUDGES_TITLE, WHY_DOC } from "@/app/guide/guideContent";
import { INFOTIP_CLOSE } from "@/components/InfoTip";
import { TOUR_STORAGE_KEY } from "@/components/tour/steps";
import {
  BRAND_LONG,
  BRAND_NAME,
  BRAND_TAGLINE,
  displayBrand,
  displayBrandDeep,
  OTHER_SITE_HOSTS,
  PAGE_TITLE,
  REPO,
  SITE_HOST,
  SITE_HOSTS,
  SITE_URL,
  WORDMARK,
  X_HANDLE,
  X_URL,
} from "@/lib/brand";
import { BRAND, GET_COVERED_SUBTITLE, PARAMETRIC_LINE } from "@/lib/config";
import { STATUS_LABEL } from "@/lib/engine/policy";
import { QUOTE_KEY_LABEL } from "@/lib/server/quote-token";
import { LAST_SOLFLARE_KEY } from "@/lib/solflare-core";
import { TEST_FUNDS_LABEL } from "@/lib/test-funds";
import { THEME_KEY } from "@/lib/theme";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

describe("the name, in one module (src/lib/brand.ts)", () => {
  it("holds the name, the wordmark, the tagline, the addresses, the handle and the repo", () => {
    expect(BRAND_NAME).toBe("Liqback");
    expect(WORDMARK).toBe("LIQBACK");
    expect(BRAND_TAGLINE).toBe("Liqback, liquidation cover for Phoenix perps.");
    expect(BRAND_LONG).toBe("Liqback for Phoenix");
    expect(PAGE_TITLE).toBe("Liqback — liquidation cover for Phoenix perps");
    expect(SITE_URL).toBe("https://liqback.fun");
    expect(SITE_HOST).toBe("liqback.fun");
    expect(OTHER_SITE_HOSTS).toEqual(["www.liqback.fun", "liqback.vercel.app", "airbag-seven.vercel.app"]);
    expect(SITE_HOSTS).toEqual(["liqback.fun", "www.liqback.fun", "liqback.vercel.app", "airbag-seven.vercel.app"]);
    expect(X_HANDLE).toBe("@LiqbackTrade");
    expect(X_URL).toBe("https://x.com/LiqbackTrade");
    expect(REPO).toBe("Liqback/Liqback");
  });

  it("the strings the video script and the tester packet quote come out exactly", () => {
    expect(read("src/components/CoverCard.tsx")).toContain('export const ACTIVATE_LABEL = "Activate Liqback";');
    expect(STATUS_LABEL.active).toBe("LIQBACK ARMED");
    expect(STATUS_LABEL.triggered).toBe("LIQBACK TRIGGERED — PAYOUT LOCKED");
    expect(TEST_FUNDS_LABEL).toBe("Get test funds from Liqback");
    expect(JUDGES_TITLE).toBe("Judging Liqback? Sixty seconds, in this order.");
    expect(BRAND).toBe("Liqback for Phoenix");
    expect(read("src/components/Hero.tsx")).toContain('{brandFor(VENUE_META[app?.shownVenue ?? "phoenix"].name).toUpperCase()}');
    expect(GET_COVERED_SUBTITLE).toBe("Pay a small premium. If you get liquidated, Liqback pays you.");
    expect(PARAMETRIC_LINE).toBe("Liqback pays on a price touch (parametric), not on your account's liquidation event.");
  });

  it("the wordmark's text is written once: the header lockup, the link previews and the share card read it from the module", () => {
    expect(read("src/components/AirbagLogo.tsx")).toMatch(/\{WORDMARK\}/);
    expect(read("src/lib/server/og.tsx")).toMatch(/\{WORDMARK\}/);
    expect(read("src/lib/share-card.ts")).toMatch(/const word = WORDMARK;/);
    for (const f of ["src/components/AirbagLogo.tsx", "src/lib/server/og.tsx", "src/app/icon.tsx", "src/app/opengraph-image.tsx"]) {
      expect(read(f), f).not.toMatch(/>\s*LIQBACK\s*</);
    }
  });
});

describe("the head of every page", () => {
  const layout = read("src/app/layout.tsx");

  it("the title is the name and what it is; the application name and the site name are the long form", () => {
    expect(layout).toMatch(/const title = PAGE_TITLE;/);
    expect(layout).toMatch(/applicationName: BRAND,/);
    expect(layout).toMatch(/siteName: BRAND,/);
    // The link-preview picture's alt text is the title plus the release label.
    expect(read("src/app/opengraph-image.tsx")).toMatch(/export const alt = `\$\{PAGE_TITLE\} \(\$\{RELEASE_LABEL\}\)`;/);
  });

  it("the canonical link and og:url are the page's own path on the site's one address, and twitter:site is the handle", () => {
    expect(layout).toMatch(/alternates: \{ canonical: "\.\/" \},/);
    expect(layout).toMatch(/openGraph: \{ title, description, type: "website", siteName: BRAND, url: "\.\/" \},/);
    expect(layout).toMatch(/twitter: \{ card: "summary_large_image", title, description, site: X_HANDLE \},/);
    // In production that address is the constant, whichever of the two hosts was asked and whatever the env says.
    expect(layout).toMatch(/process\.env\.VERCEL_ENV === "production"\s+\? SITE_URL\s+: process\.env\.NEXT_PUBLIC_APP_URL \|\|/);
    // A shared policy's preview sets its own Open Graph block, so it names its address and the handle itself.
    const policy = read("src/app/cover/[market]/page.tsx");
    expect(policy).toMatch(/siteName: BRAND, url: "\.\/", images: \[image\]/);
    expect(policy).toMatch(/site: X_HANDLE, images: \[image\]/);
  });

  it("the manifest says Liqback", () => {
    const m = manifest();
    expect(m.name).toBe("Liqback for Phoenix");
    expect(m.short_name).toBe("Liqback");
    expect(m.description).toBe("Liqback for Phoenix: liquidation cover priced by pm-AMM.");
  });

  it("the embed page's copyable snippets name the site's address on either production host", () => {
    const docs = read("src/app/embed/docs/page.tsx");
    expect(docs).toMatch(/h\.get\("host"\) \?\? SITE_HOST;/);
    expect(docs).toMatch(/if \(SITE_HOSTS\.includes\(host\)\) return SITE_URL;/);
  });

  it("the judge document is linked at its new address", () => {
    expect(WHY_DOC.href).toBe("/why-liqback-works.md");
    expect(WHY_DOC.label).toBe("Why Liqback works (math + proof)");
  });
});

describe("text the site shows but did not write (the deployed keeper's words, names already on chain)", () => {
  it("whole words become today's name, with the article fixed", () => {
    expect(displayBrand("Airbag's test-funds wallet can serve 19 more claims (under 20): refill it.")).toBe(
      "Liqback's test-funds wallet can serve 19 more claims (under 20): refill it.",
    );
    expect(displayBrand("Daily limit reached: Airbag has sent its 40 test-fund claims for the last 24 hours.")).toBe(
      "Daily limit reached: Liqback has sent its 40 test-fund claims for the last 24 hours.",
    );
    expect(displayBrand("AIRBAG ARMED")).toBe("LIQBACK ARMED");
    expect(displayBrand("what an Airbag cover pays. An Airbag pool.")).toBe("what a Liqback cover pays. A Liqback pool.");
    expect(displayBrand("Liqback pays you.")).toBe("Liqback pays you.");
  });

  it("identifiers, hosts, pool names and addresses pass through untouched", () => {
    for (const s of [
      "airbag.tour.v1",
      "airbag-theme",
      "x-airbag-client-ip",
      "__airbagStore",
      "https://airbag-seven.vercel.app/api/health",
      "https://airbag-keeper.fly.dev",
      "ABG:SOL:DN:67.5900:1765238400",
      "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn",
      "someone/AirBag",
      "AirbagLogo",
      "Airbags",
      "",
    ]) {
      expect(displayBrand(s), s).toBe(s);
    }
    expect(displayBrand(null)).toBeNull();
    expect(displayBrand(undefined)).toBeUndefined();
  });

  it("over a JSON answer: string values only; keys, numbers and shape as they were, and the input is not changed", () => {
    const answer = {
      status: "amber",
      Airbag: "a key is left alone",
      alerts: [{ signal: "test-funds", level: "warn", detail: "Airbag's test-funds wallet can serve 1 more claim (under 20): refill it." }],
      markets: [{ name: "ABG:SOL:DN:67.5900:1765238400", strike: 67.59, resolved: null, demo: true }],
      keeperSol: 4.2,
    };
    const frozen = JSON.stringify(answer);
    expect(displayBrandDeep(answer)).toEqual({
      status: "amber",
      Airbag: "a key is left alone",
      alerts: [{ signal: "test-funds", level: "warn", detail: "Liqback's test-funds wallet can serve 1 more claim (under 20): refill it." }],
      markets: [{ name: "ABG:SOL:DN:67.5900:1765238400", strike: 67.59, resolved: null, demo: true }],
      keeperSol: 4.2,
    });
    expect(JSON.stringify(answer)).toBe(frozen);
    expect(displayBrandDeep(null)).toBeNull();
    expect(displayBrandDeep(7)).toBe(7);
  });

  it("is applied where the keeper's answers enter the site: the proxy, and the health route's in-process branch", () => {
    expect(read("src/lib/server/keeper-proxy.ts")).toMatch(/return \{ status: res\.status, json: displayBrandDeep\(json\) \};/);
    expect(read("src/app/api/health/route.ts")).toMatch(/const h = displayBrandDeep\(await getHealth\(\)\);/);
  });
});

describe("internal identifiers did not move (Rule 0): a wallet or a setting saved before the rename is still found", () => {
  it("browser storage keys, the event name, the quote-token label and the proxy's headers", () => {
    // The burner wallet's secret key lives under this localStorage key.
    expect(read("src/lib/app-context.tsx")).toContain('useLazyBurner({ storageKey: "airbag", rpc: config.rpcUrl })');
    expect(read("src/lib/app-context.tsx")).toContain('const POLICY_KEY = "airbag.policies.v1";');
    expect(TOUR_STORAGE_KEY).toBe("airbag.tour.v1");
    expect(THEME_KEY).toBe("airbag-theme");
    expect(LAST_SOLFLARE_KEY).toBe("airbag.solflare.last");
    expect(INFOTIP_CLOSE).toBe("airbag:infotip-close");
    expect(QUOTE_KEY_LABEL).toBe("airbag/cover-quote/v1");
    const view = read("src/components/ProtectView.tsx");
    for (const key of ["airbag.demo.anchor.v1", "airbag.current-policy.v1", "airbag.renew.v1"]) expect(view, key).toContain(`"${key}"`);
    expect(read("src/lib/alerts.ts")).toContain('const KEY = "airbag.alerts.v1";');
    const guardian = read("src/lib/guardian/use-guardian.ts");
    expect(guardian).toContain('const KEY = "airbag.guardian.v1";');
    expect(guardian).toContain('const LEASE_KEY = "airbag.guardian.lease.v1";');
    const proxy = read("src/lib/server/keeper-proxy.ts");
    expect(proxy).toContain('headers["x-airbag-client-ip"] = init.clientIp;');
    expect(proxy).toContain('headers["x-airbag-proxy"] = proxySecret;');
  });

  it("the package is named liqback; its description, homepage and repository say Liqback", () => {
    const pkg = JSON.parse(read("package.json")) as { name: string; description: string; homepage?: string; repository?: unknown };
    expect(pkg.name).toBe("liqback");
    expect(JSON.parse(read("package-lock.json")).name).toBe("liqback");
    expect(pkg.repository).toEqual({ type: "git", url: `https://github.com/${REPO}` });
    expect(pkg.description).toBe("Liqback, liquidation cover for Phoenix perps. One tap and your liquidation pays you. Priced by Predict's pm-AMM, on Solana devnet.");
    expect(pkg.homepage).toBe(SITE_URL);
  });
});

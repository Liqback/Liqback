import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/extension/privacy/route";
import { PRIVACY_PATH, PRIVACY_SECTIONS, PRIVACY_UPDATED, PRIVACY_URL, PRIVACY_VERSION, renderPrivacyHtml } from "@/lib/extension-privacy";
// The extension's own pure files: the policy is checked against what they really do.
// @ts-expect-error -- untyped JS module (allowJs is off), as in tests/portfolio.test.ts.
import * as core from "../extension/lib/airbag.js";
// @ts-expect-error -- untyped JS module (allowJs is off), as in tests/portfolio.test.ts.
import * as watch from "../extension/lib/watch.js";

const { STORAGE_KEY } = core as { STORAGE_KEY: string };
const { DISMISS_KEY, DISMISS_MAX, REFRESH, WATCH_KEY, poolsUrl, portfolioUrl, positionsUrl } = watch as {
  DISMISS_KEY: string;
  DISMISS_MAX: number;
  REFRESH: { alarmMinutes: number; minGapMs: number; visibleMs: number };
  WATCH_KEY: string;
  poolsUrl: () => string;
  portfolioUrl: (w: string) => string;
  positionsUrl: (w: string) => string;
};

/**
 * The extension's privacy policy (/extension/privacy, src/lib/extension-privacy.ts): every claim it makes
 * about storage, reads, timing and the site's handling of the address is pinned to the code here, so the
 * policy cannot drift from the extension the Chrome Web Store reviews.
 */
const root = path.join(__dirname, "..");
const read = (...p: string[]) => readFileSync(path.join(root, ...p), "utf8").replace(/\r\n/g, "\n");
const html = renderPrivacyHtml();
/** The policy's words, tags dropped. */
const text = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const EXT_FILES = ["popup.js", "background.js", "content/pill.js", "lib/airbag.js", "lib/watch.js"].map((f) => [f, read("extension", f)] as const);
const WALLET = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";

describe("the extension privacy page", () => {
  it("is served at /extension/privacy as a static document with no script", async () => {
    expect(PRIVACY_PATH).toBe("/extension/privacy");
    expect(PRIVACY_URL).toBe("https://liqback.fun/extension/privacy");
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe(html);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).not.toMatch(/<script|<iframe|\son[a-z]+=|javascript:/i);
    const route = read("src/app/extension/privacy/route.ts");
    expect(route).toContain('export const dynamic = "force-static";');
    // A route handler, never a page under the app layout (that would make and fund a test wallet on every visit).
    expect(() => readFileSync(path.join(root, "src/app/extension/privacy/page.tsx"))).toThrow();
  });

  it("states the beta, the date, the version the extension ships, and the short answer", () => {
    const manifest = JSON.parse(read("extension", "manifest.json")) as { version: string };
    expect(PRIVACY_VERSION).toBe(manifest.version);
    expect(text).toContain(`Last updated ${PRIVACY_UPDATED}.`);
    expect(text).toContain("Public Beta · Devnet · test money");
    expect(text).toContain("Nothing is sold or shared. No ads, no analytics, no tracking.");
    expect(text).toContain("Chrome Web Store User Data Policy, including the Limited Use requirements");
    expect(text).toContain("not affiliated with Phoenix");
    expect(PRIVACY_SECTIONS.map((s) => s.id)).toEqual(["short", "stored", "sent", "site", "phoenix", "never", "sharing", "beta", "changes"]);
  });

  it("uses the site's words only: no token, airdrop, reward, insurance, guarantee, instant or risk-free", () => {
    expect(text).not.toMatch(/\b(tokens?|airdrops?|rewards?|instant(ly)?|guarantee[ds]?|risk-free|insur(ance|ed|er))\b/i);
  });

  it("has one accent, #FF4D00, among the site's dark neutrals", () => {
    const colors = new Set([...html.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toUpperCase()));
    const neutrals = new Set(["#1C1B19", "#252420", "#F4F1EA", "#C8C2B6", "#A8A196", "#3A3733", "#111111", "#FFFFFF"]);
    for (const c of colors) expect(c === "#FF4D00" || neutrals.has(c), c).toBe(true);
    expect(colors.has("#FF4D00")).toBe(true);
  });

  it("is linked from the extension's popup", () => {
    expect(read("extension", "popup.html")).toContain(`href="${PRIVACY_URL}"`);
  });
});

describe("what the policy says matches the extension", () => {
  it("storage: three keys in chrome.storage.local, never sync, closed cards capped at 50", () => {
    const keys = new Set<string>();
    for (const [, js] of EXT_FILES) {
      expect(js).not.toMatch(/storage\.sync|storage\.session|localStorage|indexedDB/);
      for (const m of js.matchAll(/\.set\(\{\s*\[([A-Za-z_.]+)\]/g)) keys.add(m[1].replace(/^.*\./, ""));
    }
    expect([...keys].sort()).toEqual(["DISMISS_KEY", "STORAGE_KEY", "WATCH_KEY"]);
    expect([STORAGE_KEY, WATCH_KEY, DISMISS_KEY]).toEqual(["airbag", "liqbackWatch", "liqbackDismissed"]);
    expect(DISMISS_MAX).toBe(50);
    expect(text).toContain("chrome.storage.local");
    expect(text).toContain("at most 50, each named by a position id and its entry price");
  });

  it("reads: the three routes on liqback.fun, without cookies, at the stated pace", () => {
    expect(portfolioUrl(WALLET)).toBe(`https://liqback.fun/api/portfolio?wallet=${WALLET}`);
    expect(positionsUrl(WALLET)).toBe(`https://liqback.fun/api/phoenix/position?authority=${WALLET}`);
    expect(poolsUrl()).toBe("https://liqback.fun/api/keeper/state");
    for (const route of ["GET /api/portfolio?wallet=…", "GET /api/phoenix/position?authority=…", "GET /api/keeper/state"]) expect(text).toContain(route);
    expect(read("extension", "background.js")).toContain('credentials: "omit"');
    expect(text).toContain("These reads carry no cookies.");
    expect(REFRESH.alarmMinutes).toBe(2);
    expect(REFRESH.minGapMs).toBe(15_000);
    expect(REFRESH.visibleMs).toBe(20_000);
    expect(read("extension", "content/pill.js")).toContain("setInterval(ask, 20_000)");
    expect(text).toContain("every 2 minutes in the background, about every 20 seconds while a phoenix.trade tab is in view");
    expect(text).toContain("never more often than every 15 seconds");
  });

  it("the card and the links carry the address to liqback.fun only", () => {
    const manifest = JSON.parse(read("extension", "manifest.json")) as { host_permissions: string[]; content_security_policy: { extension_pages: string } };
    expect(manifest.host_permissions).toEqual(["https://liqback.fun/*"]);
    expect(manifest.content_security_policy.extension_pages).toContain("connect-src https://liqback.fun;");
    expect(manifest.content_security_policy.extension_pages).toContain("frame-src https://liqback.fun;");
    expect(text).toContain("liqback.fun/embed");
    expect(text).toContain("Nothing is bought by a link.");
  });

  it("on phoenix.trade: the path only", () => {
    const pill = read("extension", "content/pill.js");
    expect(new Set([...pill.matchAll(/location\.(\w+)/g)].map((m) => m[1]))).toEqual(new Set(["pathname"]));
    expect(pill).toContain('attachShadow({ mode: "closed" })');
    expect(text).toContain("It reads one thing from the page: the path in the address bar");
  });

  it("the site: Phoenix's public API, two minutes in memory, 5 s at the CDN, a hashed IP for the limit", () => {
    const reader = read("src/lib/server/phoenix-positions.ts");
    expect(reader).toContain('"https://perp-api.phoenix.trade"');
    expect(reader).toContain("const STALE_OK_MS = 120_000;");
    expect(reader).not.toMatch(/writeFile|appendFile|kv\.|redis|sql/i);
    expect(read("src/app/api/portfolio/route.ts")).toContain("s-maxage=5");
    expect(read("src/lib/server/request.ts")).toContain("ipKey: hashIp(ip)");
    expect(text).toContain("perp-api.phoenix.trade");
    expect(text).toContain("for up to two minutes");
    expect(text).toContain("keeps an answer for 5 seconds");
    expect(text).toContain("under a hash of the IP address");
  });
});

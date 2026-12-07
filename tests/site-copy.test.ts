/**
 * The site fixes from BUILD_REVIEW_02671a5 (§2.2, §3.1 items 5 and 8, decisions a and e) that are copy or
 * routing: the sponsor credits say only what is true (Pyth from the keeper's own setting; an RPC sponsor
 * is "live" only when wired), the traction bar says what it leaves out, the policy page names the tab it
 * links to, and a cover link to nothing is "Pool not found".
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PoolNotFound } from "@/components/PoolNotFound";
import { pythCreditNote, pythKnownOff } from "@/components/PythCredit";
import { rpcProvider, SponsorStrip } from "@/components/SponsorStrip";
import { NAV } from "@/components/TopBar";
import { TRACTION_EXCLUDES_NOTE } from "@/components/TractionBar";
import { isSolanaAddress } from "@/lib/engine/guards";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("sponsor strip: credits that are true on this beta", () => {
  const strip = (rpcUrl: string) => text(renderToStaticMarkup(createElement(SponsorStrip, { rpcUrl })));

  it("Pyth follows the keeper's own setting, and claims nothing until a real keeper answer is in", () => {
    const real = { ok: true, lastTickTs: 1_800_000_000 };
    expect(pythCreditNote({ ...real, pythEnabled: false })).toBe("supported, off on this beta");
    expect(pythCreditNote({ ...real, pythEnabled: true })).toBe("price-feed verification, on");
    // No answer yet, or the route's stand-in when the keeper could not be read (ok false, never ticked).
    expect(pythCreditNote(undefined)).toBe("supported");
    expect(pythCreditNote({ ok: false, lastTickTs: null, pythEnabled: false })).toBe("supported");
    expect(pythCreditNote({ ok: true, lastTickTs: null, pythEnabled: false })).toBe("supported");
    // The policy page's touch rule names Pyth as a feed: it adds "Pyth is off on this beta" on the same evidence, and only then.
    expect(pythKnownOff({ ...real, pythEnabled: false })).toBe(true);
    expect(pythKnownOff({ ...real, pythEnabled: true })).toBe(false);
    for (const k of [undefined, null, { ok: false, lastTickTs: null, pythEnabled: false }, { ok: true, lastTickTs: null, pythEnabled: false }]) expect(pythKnownOff(k)).toBe(false);
    const policyPage = read("src/app/cover/[market]/policy-page.tsx");
    expect(policyPage).toMatch(/\{pythKnownOff\(keeper\)\s+&&\s+\(\s+<span\s+data-part="pyth-off">\s*Pyth is off on this beta, so here a touch is the Phoenix mark at or through the strike, in two samples\.<\/span>/);
    // Rendered on its own (no app provider: the footer in a test, a page outside the layout) it still renders.
    expect(strip("https://api.devnet.solana.com")).toContain("Pyth (supported)");
    expect(strip("https://api.devnet.solana.com")).not.toMatch(/optional price-feed verification/);
  });

  it("on the public devnet RPC, Helius and OrbitFlare are thanked and said not to be in use: no 'RPC · live'", () => {
    const s = strip("https://api.devnet.solana.com");
    expect(s).toContain("Thanks to Helius and OrbitFlare (RPC sponsors, not used on this beta)");
    expect(s).not.toContain("RPC · live");
  });

  it("a wired sponsor is live, and only that one", () => {
    expect(rpcProvider("https://devnet.helius-rpc.com/?api-key=x")).toBe("Helius");
    const s = strip("https://devnet.helius-rpc.com/?api-key=x");
    expect(s).toContain("Helius (RPC · live)");
    expect(s).toContain("Thanks to OrbitFlare (RPC sponsor, not used on this beta)");
    expect(s).not.toContain("api-key");
  });

  it("every sponsor is still named once, bold, with Phoenix linked", () => {
    const html = renderToStaticMarkup(createElement(SponsorStrip, { rpcUrl: "https://api.devnet.solana.com" }));
    for (const name of ["Phoenix", "Predict Spark", "Pyth", "Helius", "OrbitFlare"]) {
      expect(html.match(new RegExp(`<b[^>]*>${name}</b>`, "g")), name).toHaveLength(1);
    }
    expect(html).toContain('href="https://phoenix.trade"');
  });
});

describe("traction bar and tab names", () => {
  it("the traction bar says its counts leave our tests out, and the tooltip says what else", () => {
    // DECLUTTER_SPEC H8: the bar left the header for the devnet proof on Get Covered; its words did not change.
    const bar = read("src/components/TractionBar.tsx");
    expect(bar).toContain("(OUR TESTS EXCLUDED)");
    expect(bar).toContain('title={TRACTION_EXCLUDES_NOTE}');
    // Said on every screen size now (in the header it showed from 1280px only).
    expect(bar).toContain('<div className="flex gap-1.5" data-part="traction-excludes" title={TRACTION_EXCLUDES_NOTE}>');
    expect(read("src/components/ProofStrip.tsx")).toContain("<TractionBar ");
    expect(read("src/components/TopBar.tsx")).not.toMatch(/aria-label="On-chain traction"|keeper\?\.traction|CLUSTER_LABEL/);
    // Where the cover lives is on every page still: in the footer.
    expect(read("src/components/Footer.tsx")).toContain("{CLUSTER_LABEL}");
    expect(TRACTION_EXCLUDES_NOTE).toBe(
      "Only real use counts: our test runs, pools with a simulated wick, the keeper and over-insured wallets are left out. The rule is on /stats.",
    );
  });

  it("the policy page names the tab it links to; no page says 'Protect' for it", () => {
    expect(NAV.map((n) => n.label)).toEqual(["Get Covered", "Earn Yield"]);
    expect(read("src/app/cover/[market]/policy-page.tsx")).toContain("Arm one on Get Covered");
    for (const f of ["src/app/cover/[market]/policy-page.tsx", "src/components/PolicyFeed.tsx", "src/components/PoolNotFound.tsx"]) {
      expect(read(f), f).not.toMatch(/\bon Protect\b/);
    }
  });
});

describe("a cover link to nothing", () => {
  it("an id that is not a Solana address is a 404 before anything is read", () => {
    const page = read("src/app/cover/[market]/page.tsx");
    expect(page).toMatch(/if \(!isSolanaAddress\(market\)\) notFound\(\);/);
    for (const junk of ["xyz", "not-a-pool", "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl", "1".repeat(45)]) expect(isSolanaAddress(junk), junk).toBe(false);
    expect(isSolanaAddress("11111111111111111111111111111111")).toBe(true);
    const html = renderToStaticMarkup(createElement(PoolNotFound));
    expect(html).toMatch(/<h1[^>]*>Pool not found<\/h1>/);
    expect(text(html)).toContain("This is not a cover-pool address.");
  });

  it("a real address with no pool says so once the keeper answers, with no explorer link to it", () => {
    const addr = "11111111111111111111111111111111";
    const html = renderToStaticMarkup(createElement(PoolNotFound, { address: addr }));
    expect(html).toMatch(/<h1[^>]*>Pool not found<\/h1>/);
    expect(text(html)).toContain("The keeper knows no cover pool at this address.");
    expect(html).toContain(addr);
    expect(html).not.toContain("solscan");
    expect(read("src/app/cover/[market]/policy-page.tsx")).toMatch(/if \(!market && !policy && source === "unknown"\) \{/);
  });
});

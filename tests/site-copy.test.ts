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
import { keeperRpcSponsor, rpcCredit } from "@/components/RpcCredit";
import { rpcProvider, SponsorStrip } from "@/components/SponsorStrip";
import { NAV } from "@/components/TopBar";
import { TRACTION_EXCLUDES_NOTE } from "@/components/TractionBar";
import { isSolanaAddress } from "@/lib/engine/guards";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("sponsor strip: credits that are true on this beta", () => {
  type KeeperAnswer = Parameters<typeof keeperRpcSponsor>[0];
  /** The strip as text. Without `keeper` it is rendered on its own: no app provider, so no keeper answer. */
  const strip = (rpcUrl: string, keeper?: KeeperAnswer) => text(renderToStaticMarkup(createElement(SponsorStrip, { rpcUrl, keeper })));
  const PUBLIC_RPC = "https://api.devnet.solana.com";
  const HELIUS_RPC = "https://devnet.helius-rpc.com/?api-key=x";
  /** A real keeper answer (it has completed a pass), reading through the given sponsor's RPC or the public one. */
  const keeperOn = (chainProvider: "Helius" | "OrbitFlare" | null) => ({ ok: true, lastTickTs: 1_800_000_000, chainProvider });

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
    // Site and keeper both on the public RPC (the keeper says so itself: chainProvider null on a real answer).
    const s = strip("https://api.devnet.solana.com", keeperOn(null));
    expect(s).toContain("Thanks to Helius and OrbitFlare (RPC sponsors, not used on this beta)");
    expect(s).not.toContain("RPC · live");
  });

  it("the keeper on Helius, the site on the public RPC: Helius is the keeper's RPC and live, OrbitFlare is thanked as not in use", () => {
    const s = strip(PUBLIC_RPC, keeperOn("Helius"));
    expect(s).toContain("Helius (keeper RPC · live)");
    expect(s).toContain("Thanks to OrbitFlare (RPC sponsor, not used on this beta)");
    // Not the site's RPC, and not thanked as unused.
    expect(s).not.toContain("Helius (RPC · live)");
    expect(s).not.toMatch(/Thanks to Helius/);
    expect(s).not.toMatch(/sponsors, not used/);
    // The same for the other sponsor, and both wired apart.
    expect(strip(PUBLIC_RPC, keeperOn("OrbitFlare"))).toContain("OrbitFlare (keeper RPC · live) · Thanks to Helius (RPC sponsor, not used on this beta)");
    const both = strip(HELIUS_RPC, keeperOn("OrbitFlare"));
    expect(both).toContain("Helius (RPC · live) · OrbitFlare (keeper RPC · live)");
    expect(both).not.toContain("Thanks to");
    // Site and keeper on the same sponsor: named once, as the site's.
    const same = strip(HELIUS_RPC, keeperOn("Helius"));
    expect(same).toContain("Helius (RPC · live) · Thanks to OrbitFlare (RPC sponsor, not used on this beta)");
    expect(same).not.toContain("keeper RPC");
  });

  it("until the keeper's RPC is known the strip claims nothing about it: no 'live', no 'not used'", () => {
    const real = { ok: true, lastTickTs: 1_800_000_000 };
    const unread: KeeperAnswer[] = [
      undefined, // rendered on its own, or the first paint: no keeper answer yet
      null,
      { ok: false, lastTickTs: null, chainProvider: null }, // the route's stand-in when the keeper could not be read
      { ok: true, lastTickTs: null, chainProvider: "Helius" }, // never completed a pass
      real, // a keeper older than Dec 7: it does not report its RPC
      { ...real, chainProvider: "https://devnet.helius-rpc.com/?api-key=x" as never }, // anything but a known name is not a report
    ];
    for (const k of unread) {
      expect(keeperRpcSponsor(k), JSON.stringify(k)).toBeUndefined();
      const s = strip(PUBLIC_RPC, k);
      expect(s, JSON.stringify(k)).toMatch(/· Thanks to Helius and OrbitFlare \(RPC sponsors\)$/);
      expect(s).not.toContain("live");
      expect(s).not.toContain("not used");
      expect(s).not.toContain("api-key");
    }
    // The site's own RPC is known without the keeper: it stays live, and the other sponsor gets no claim.
    const wired = strip(HELIUS_RPC);
    expect(wired).toMatch(/Helius \(RPC · live\) · Thanks to OrbitFlare \(RPC sponsor\)$/);
    expect(wired).not.toContain("not used");
    // A real answer is read as it is: a sponsor's name, or null for any other RPC.
    expect(keeperRpcSponsor({ ...real, chainProvider: null })).toBeNull();
    expect(keeperRpcSponsor({ ...real, chainProvider: "Helius" })).toBe("Helius");
    expect(keeperRpcSponsor({ ...real, chainProvider: "OrbitFlare" })).toBe("OrbitFlare");
  });

  it("the keeper's answer only ever adds a claim to the first paint: no sponsor shown as unused is later live, or the reverse", () => {
    // First paint (keeper not known) names every sponsor the later text names, with no claim about the keeper's RPC.
    const first = rpcCredit(null, undefined);
    expect(first).toEqual({ live: [], thanked: ["Helius", "OrbitFlare"], thanksNote: "RPC sponsors" });
    expect(rpcCredit(null, null)).toEqual({ live: [], thanked: ["Helius", "OrbitFlare"], thanksNote: "RPC sponsors, not used on this beta" });
    expect(rpcCredit(null, "Helius")).toEqual({ live: [{ name: "Helius", note: "keeper RPC · live" }], thanked: ["OrbitFlare"], thanksNote: "RPC sponsor, not used on this beta" });
    // The strip follows the app's keeper state where no answer is handed to it (as PythCredit does).
    const src = read("src/components/RpcCredit.tsx");
    expect(src).toMatch(/^"use client";/);
    expect(src).toMatch(/keeperRpcSponsor\(keeper !== undefined \? keeper : app\?\.keeper\)/);
  });

  it("only a sponsor's name reaches the page: it is read from the RPC URL's host, and the URL is not handed on", () => {
    expect(rpcProvider(HELIUS_RPC)).toBe("Helius");
    expect(rpcProvider("https://fra.rpc.orbitflare.com/?api_key=x")).toBe("OrbitFlare");
    expect(rpcProvider(PUBLIC_RPC)).toBeNull();
    // A sponsor's name in the path or the query string is not the host.
    expect(rpcProvider("https://api.devnet.solana.com/helius?ref=orbitflare")).toBeNull();
    expect(rpcProvider("helius")).toBeNull();
    expect(rpcProvider("")).toBeNull();
    const html = renderToStaticMarkup(createElement(SponsorStrip, { rpcUrl: "https://devnet.helius-rpc.com/?api-key=SECRET-TEST-KEY", keeper: keeperOn("Helius") }));
    expect(html).not.toContain("SECRET-TEST-KEY");
    expect(html).not.toContain("helius-rpc.com");
    expect(read("src/components/SponsorStrip.tsx")).toMatch(/<RpcCredit site=\{rpcProvider\(rpcUrl\)\} keeper=\{keeper\} \/>/);
  });

  it("a wired sponsor is live, and only that one", () => {
    expect(rpcProvider("https://devnet.helius-rpc.com/?api-key=x")).toBe("Helius");
    const s = strip("https://devnet.helius-rpc.com/?api-key=x", keeperOn(null));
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
    // Whatever the keeper reports, and with a sponsor wired on the site.
    for (const [url, k] of [[PUBLIC_RPC, keeperOn(null)], [PUBLIC_RPC, keeperOn("Helius")], [PUBLIC_RPC, keeperOn("OrbitFlare")], [HELIUS_RPC, keeperOn("OrbitFlare")], [HELIUS_RPC, keeperOn("Helius")]] as const) {
      const h = renderToStaticMarkup(createElement(SponsorStrip, { rpcUrl: url, keeper: k }));
      for (const name of ["Phoenix", "Predict Spark", "Pyth", "Helius", "OrbitFlare"]) {
        expect(h.match(new RegExp(`<b[^>]*>${name}</b>`, "g")), `${name} with the keeper on ${k.chainProvider}`).toHaveLength(1);
      }
    }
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
    expect(read("src/components/Footer.tsx")).toContain("<VenueClusterLine />");
    expect(read("src/components/VenueBrand.tsx")).toContain("clusterLabelFor(useShownVenueName())");
    expect(TRACTION_EXCLUDES_NOTE).toBe(
      "Only real use counts: our test runs, pools with a simulated wick, the keeper and wallets over the cap are left out. The rule is on /stats.",
    );
  });

  it("the home strip names its figures as /stats does: covers, cover bought and premiums, never a bare 'volume'", () => {
    const bar = read("src/components/TractionBar.tsx");
    const labels = [...bar.matchAll(/<dt(?: [^>]*)?>([A-Z ]+)<\/dt>/g)].map((m) => m[1]);
    // TRACTION is the failed read's one row ("TRACTION unavailable").
    expect(labels).toEqual(["TRACTION", "COVERS", "COVER BOUGHT", "PREMIUMS"]);
    // Each one sits on the figure it has always shown; only the words changed.
    expect(bar).toMatch(/>COVERS<\/dt>\s+<dd className="font-bold text-ink">\{t \? fmtNum\(t\.policies, 0\)/);
    expect(bar).toMatch(/>COVER BOUGHT<\/dt>\s+<dd className="font-bold text-ink">\{t \? fmtUsd\(t\.coverUsd, 0\)/);
    // Premiums are buys only, as on /stats (volumeUsd adds sell-backs), and never stand in for each other.
    expect(bar).toMatch(/>PREMIUMS<\/dt>\s+<dd className="font-bold text-ink">\{t && typeof t\.premiumsUsd === "number" \? fmtUsd\(t\.premiumsUsd, 0\)/);
    expect(bar).not.toMatch(/t\.volumeUsd/);
    expect(bar).not.toMatch(/>(VOLUME|POLICIES|COVERED)</);
    // The names they carry on /stats.
    const stats = read("src/components/StatsView.tsx");
    for (const name of ['label="Covers bought"', 'label="Cover volume"', 'label="Premiums paid"']) expect(stats).toContain(name);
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

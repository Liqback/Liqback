/**
 * DECLUTTER_SPEC N1 (Session 3, Dec 6): the copy and the pure rules of the declutter pass. The page itself is
 * checked in a browser by e2e/declutter.spec.ts.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { breakerShownFor, breakerView, compactChip, regimeChips } from "@/lib/risk/breaker";
import { SURGE_CHIP } from "@/lib/risk/modes";
import type { AssetCrisis, KeeperState, Regime, Sym } from "@/lib/types";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

describe("§4.5: one name for the key that buys cover", () => {
  const card = read("src/components/CoverCard.tsx");

  it("is Activate Liqback on the card and in the phone's quick bar, whose name adds the price", () => {
    expect(card).toContain('export const ACTIVATE_LABEL = "Activate Liqback";');
    expect(card).toContain("idle: ACTIVATE_LABEL,");
    // A full pool cap (finding 9) names the key by its words too, "Full until …".
    expect(card).toContain("aria-label={full || funding || busy || cover.requote ? undefined : `${ACTIVATE_LABEL} for ${fmtUsd(q.premiumUsdc)}`}");
    expect(card).not.toMatch(/Arm now|Arm cover now/);
  });

  it("a re-quote and the funding wait read the same on both keys", () => {
    expect(card).toContain("export const acceptLabel = (price: string) => `Accept ${price} and activate`;");
    expect(card).toContain('export const GETTING_FUNDS = "Getting test funds…";');
    expect(card).not.toMatch(/and arm`|Funding wallet…|"Funding…"/);
    // Both keys take their words from the same three names.
    expect(card.match(/acceptLabel\(fmtUsd\(/g)).toHaveLength(2);
    // Three: the card's key, the quick bar's key, and the quick bar's get-funds key (finding 6).
    expect(card.match(/\? GETTING_FUNDS/g)).toHaveLength(3);
  });

  it("the busy labels are unchanged", () => {
    for (const label of ["Opening cover pool…", "Pricing on pm-AMM…", "Arming…", "Confirming…"]) expect(card).toContain(`"${label}"`);
    expect(card).toContain('export const PAUSED_BY_BREAKER = "Paused by circuit breaker";');
  });
});

describe("§5.3: simulated is said once per section", () => {
  it("the position card carries one label, Simulated, and only for the demo position", () => {
    const pos = read("src/components/PositionCard.tsx");
    expect(pos).toContain('export const SIMULATED_LABEL = "Simulated";');
    expect(pos).toMatch(/pos\?\.source === "simulated" \? \( \/\/[^<]*(?:<> )?<span className="badge" data-part="simulated-label"> \{SIMULATED_LABEL\} <\/span>/);
    expect(pos).not.toContain("Simulated · Demo");
    // A position read from Phoenix keeps its own label.
    expect(pos).toContain("On-chain · Mainnet read");
  });

  it("the feeds are labelled on the section; a row carries a chip only where it differs", () => {
    const feed = read("src/components/PolicyFeed.tsx");
    expect(feed).toContain('export const FEED_SECTION_LABEL = "Sandbox · test wallets";');
    expect(feed.match(/data-part="feed-section-chip"/g)).toHaveLength(1);
    expect(feed).not.toContain("DemoTag");
    // A live pool's row says Live, in both lists; a sandbox pool's row has no chip.
    expect(feed).toContain('{kind === "live" && <LiveTag />}');
    expect(feed).toContain("{!m.demo && <LiveTag />}");
    // Each row still says exactly what it is.
    expect(feed).toContain("data-pool={kind}");
    expect(feed).toContain('data-test-wallet={e.test ? "true" : undefined}');
    expect(feed).toContain("data-pool={feedPoolKind(m)}");
    // Off a sandbox pool a test wallet's row keeps its visible chip; the keeper's other exclusions keep theirs.
    expect(feed).toContain('{e.test && kind !== "sandbox" && (');
    expect(feed).toContain('data-part="feed-excluded-tag"');
  });

  it("the proof row names a sandbox pool in plain words, with no chip", () => {
    const strip = read("src/components/ProofStrip.tsx");
    expect(strip).toContain('export const PROOF_SANDBOX = "sandbox pool";');
    expect(strip).toContain('{proof.demo && ( <span className="mono text-[11px] text-ink-3" data-part="proof-sandbox"> {PROOF_SANDBOX} </span> )}');
    expect(strip).not.toContain("{proof.demo && <DemoTag />}");
  });
});

describe("B1 / RR2: the pause banner is for the asset on screen; the others are chips in the cover card", () => {
  /** 6:31:59 AM CST, Dec 6 2026. */
  const T0631 = 1796560319;
  const keeperWith = (regimes: Partial<Record<Sym, Regime | null>>, crisis: Partial<Record<Sym, AssetCrisis | null>> = {}, extra: Record<string, unknown> = {}): KeeperState =>
    ({
      configured: true,
      now: T0631 + 600,
      demoSimEnabled: true,
      risk: Object.fromEntries(Object.entries(regimes).map(([s, r]) => [s, { regime: r, regimeReason: null, ...((extra[s] as object | undefined) ?? {}) }])),
      crisis,
    }) as unknown as KeeperState;
  const btcMove: AssetCrisis = { since: T0631, trigger: { kind: "move", movePct: 5.4, windowMins: 60 }, poolsPulled: 3, pullLatencySecs: 36, earliestResumeTs: T0631 + 80 * 60 };
  const btcPaused = keeperWith({ SOL: "NORMAL", BTC: "CRISIS", ETH: "ELEVATED" }, { BTC: btcMove });

  it("BTC paused: a SOL or ETH position on screen shows no banner, a BTC one does, and its words are unchanged", () => {
    const v = breakerView(btcPaused, false);
    expect(v?.assets).toEqual(["BTC"]);
    expect(breakerShownFor(v, "SOL")).toBe(false);
    expect(breakerShownFor(v, "ETH")).toBe(false);
    expect(breakerShownFor(v, "BTC")).toBe(true);
    // The rule decides when, never what: the view is the same object either way.
    expect(v?.body.join(" ")).toContain("BTC moved 5.4% in 60 min at 6:31 AM CST.");
  });

  it("a page with no position on it shows the banner while any asset is paused; a lookup with nothing selected shows none", () => {
    const v = breakerView(btcPaused, false);
    expect(breakerShownFor(v, undefined)).toBe(true);
    expect(breakerShownFor(v, null)).toBe(false);
  });

  it("nothing paused, or the keeper not read: no banner for any asset", () => {
    for (const asset of ["SOL", "BTC", "ETH", undefined, null] as const) {
      expect(breakerShownFor(breakerView(keeperWith({ SOL: "NORMAL", BTC: "ELEVATED", ETH: null }), false), asset)).toBe(false);
      expect(breakerShownFor(breakerView(btcPaused, true), asset)).toBe(false);
      expect(breakerShownFor(null, asset)).toBe(false);
    }
  });

  it("every asset paused: the banner shows whichever position is on screen", () => {
    const all = breakerView(keeperWith({ SOL: "CRISIS", BTC: "CRISIS", ETH: "CRISIS" }), false);
    for (const asset of ["SOL", "BTC", "ETH"] as const) expect(breakerShownFor(all, asset)).toBe(true);
  });

  it("the card's chips: the first words on the chip, the whole of it in the note, and no state made to look open", () => {
    const chips = regimeChips(btcPaused, false).map(compactChip);
    expect(chips).toEqual([
      { text: "Open", note: "SOL: Open" },
      { text: "Paused", note: "BTC: Paused · price move · resumes ~7:51 AM CST if calm" },
      // Cut to "Open" this one would hide that 24h cover is paused: it stays whole.
      { text: "Open · 24h cover paused", note: "ETH: Open · 24h cover paused" },
    ]);
    // Measuring, not measured, unavailable and surge keep their own words.
    const until = T0631 + 900;
    const odd = keeperWith({ SOL: null, BTC: null, ETH: "NORMAL" }, {}, { SOL: { measuringUntil: until }, ETH: { mode: { mode: "SURGE" } } });
    expect(regimeChips(odd, false).map((c) => compactChip(c).text)).toEqual(["Measuring volatility", "not measured", SURGE_CHIP]);
    expect(compactChip(regimeChips(odd, false)[0]).note).toMatch(/^SOL: Measuring volatility · live cover ~\d{1,2}:\d{2} AM CST$/);
    expect(regimeChips(null, true).map((c) => compactChip(c).text)).toEqual(["unavailable", "unavailable", "unavailable"]);
  });

  it("Get Covered gives the banner the asset on screen; the other pages do not", () => {
    expect(read("src/app/page.tsx")).toContain('<CircuitBreakerBanner className="mb-4 mt-0!" asset={asset} />');
    // Any position mode (docs/ANY_POSITION.md): before a typed-in position is on the card, the asset picked in its form.
    expect(read("src/components/ProtectView.tsx")).toContain(
      'const assetOnScreen: Sym | null = position?.symbol ?? (mode === "demo" ? "SOL" : mode === "any" ? (anyApplied?.symbol ?? null) : null);',
    );
    expect(read("src/components/TopBar.tsx")).toContain("<CircuitBreakerBanner />");
    const card = read("src/components/CoverCard.tsx");
    // Finding 15: the card's chip is the card's asset only; the other assets' state is in the status strip and Risk rules.
    expect(card).toMatch(/<RegimeChips\s+chips=\{cardChips\(regimeChips\(keeper, keeperUnreachable\), position\?\.symbol \?\? null, now\)\}\s+compact\s+part="cover-asset-chips"\s+label="Cover by asset"/);
  });

  it("a chip in the card may wrap: `.badge` is one line, and a chip that keeps its whole text is wider than a phone's card", () => {
    expect(read("src/styles/globals.css")).toMatch(/\.badge \{[^}]*white-space: nowrap;/);
    const chip = read("src/components/RegimeChip.tsx");
    // Both sizes of chip say so themselves, and the row they sit in wraps.
    expect(chip).toContain('const COMPACT_STYLE = { padding: "2px 7px", whiteSpace: "normal", borderRadius: 12 } as const;');
    expect(chip).toContain('style={compact ? COMPACT_STYLE : { whiteSpace: "normal" }}');
    expect(chip).toContain("className={`flex flex-wrap gap-1.5 ${className}`}");
  });
});

describe("§1.1: beside the hero the card's spare height is under its name, not above the key", () => {
  it("the spare height comes after the chips and before the price; the key's block follows Adjust and is not pushed down", () => {
    const card = read("src/components/CoverCard.tsx");
    const v2 = card.slice(card.indexOf("{DECLUTTER_V2 ? ("), card.indexOf('<span className="label">Activate Liqback</span>'));
    const spare = v2.indexOf('<div aria-hidden className="flex-1" data-part="card-spare" />');
    expect(spare).toBeGreaterThan(v2.indexOf("{assetChips}"));
    expect(v2.indexOf("{quoteArea(")).toBeGreaterThan(spare);
    expect(v2).toContain('<div className="px-3 pt-3" data-part="key-block"> {activateKey}');
    expect(v2.indexOf('data-part="key-block"')).toBeGreaterThan(v2.indexOf('data-part="adjust-block"'));
    // One place takes the spare height: nothing in the new layout is pushed to the foot by an auto margin.
    expect(v2).not.toContain("mt-auto");
  });
});

describe("§2.1: the header is the status strip and one bar, no third row", () => {
  const bar = read("src/components/TopBar.tsx");

  it("H7, H8: the cluster line and the traction counts are not in the header", () => {
    expect(bar).toMatch(/<header className="contents"> <StatusStrip \/> <div className="sticky top-0 z-20 border-b-\[1\.5px\] border-ink bg-bone" data-part="top-bar">/);
    expect(bar).not.toMatch(/data-part="status-strip"|aria-label="On-chain traction"|\{CLUSTER_LABEL\}|sm:sticky/);
    // After the bar, only a phone's tab row (the bar's own two links, which the bar has no room for there): the
    // last thing in the header, and not drawn from `sm` up.
    expect(bar).toMatch(/<\/div> \{\/\*[^*]*\*\/\} <nav aria-label="Main" data-tour="nav" data-part="nav-tabs" className="grid grid-cols-2 border-b border-line bg-bone sm:hidden">/);
    expect(bar).toMatch(/<\/nav> <\/header>/);
    expect(bar.match(/<nav /g)).toHaveLength(2);
  });

  it("H7: where the position is read and where the cover lives is in every page's footer", () => {
    const footer = read("src/components/Footer.tsx");
    expect(footer).toContain('<p className="mono mt-1.5 text-[10.5px] leading-[1.4] text-ink-3" data-part="cluster-line"> <VenueClusterLine /> </p>');
    // The line names the venue of the position on screen; CLUSTER_LABEL is its Phoenix wording (src/components/VenueBrand.tsx).
  });

  it("H8: the traction counts sit with the devnet proof, with what they leave out said on every screen", () => {
    const strip = read("src/components/ProofStrip.tsx");
    expect(strip).toContain('<TractionBar className="mt-2.5 px-1" /> <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1" data-part="proof-pool">');
    const traction = read("src/components/TractionBar.tsx");
    expect(traction).toContain('aria-label="On-chain traction" data-part="traction-bar"');
    // Zero is 0, a read in flight is a grey bar, a failed read says unavailable.
    expect(traction).toContain("{!t && keeperUnreachable ? (");
    expect(traction).toContain('<dd className="font-bold text-ink" data-part="traction-unavailable"> unavailable </dd>');
    expect(traction).toContain('{t ? fmtNum(t.wallets, 0) : <Skeleton w="1.2em" />}');
    expect(traction).not.toMatch(/hidden[^"]*" data-part="traction-excludes"/);
  });
});

describe("§6: #FF4D00 is the only accent, and it means what to do or where you are", () => {
  const css = readFileSync(join(ROOT, "src/styles/globals.css"), "utf8");

  it("one hover in both themes: the dark theme's yellower orange is retired", () => {
    expect(css).not.toMatch(/#FF6A26/i);
    expect(css.match(/--orange-hover: #E04300;/g)).toHaveLength(2);
    expect(css.match(/--orange: #FF4D00;/g)).toHaveLength(1);
    // The embed card has a stylesheet of its own: the same one hover in both of its themes.
    const embed = read("src/lib/embed/card.ts");
    expect(embed).not.toMatch(/FF6A26/i);
    expect(embed.match(/--orange-hover:#E04300/g)).toHaveLength(2);
  });

  it("the release label, a paused or surge chip and the modelled labels are outlines, not orange fills", () => {
    expect(read("src/components/StatusStrip.tsx")).toContain('<span className="badge" style={{ padding: "2px 8px", lineHeight: 1 }} data-part="release-badge" data-tour="beta">');
    const chip = read("src/components/RegimeChip.tsx");
    expect(chip).toContain('surge: "badge badge-strong",');
    expect(chip).toContain('paused: "badge badge-strong",');
    expect(css).toMatch(/\.badge-strong \{ font-weight: 700; \}/);
    for (const file of [
      "src/components/StatusStrip.tsx",
      "src/components/RegimeChip.tsx",
      "src/components/ReplayView.tsx",
      "src/components/tour/Tour.tsx",
      "src/app/safety/SafetyView.tsx",
      "src/app/guide/page.tsx",
      "src/app/guide/JudgeCoverTodo.tsx",
    ]) {
      expect(read(file), file).not.toContain("badge-orange");
    }
  });

  it("orange text is 18px bold or larger: the three headlines, and nothing else", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
        else if (rel.endsWith(".tsx")) files.push(rel);
      }
    };
    walk("src");
    const orangeText = files.filter((f) => /(?<![:\w-])text-orange/.test(read(f)));
    // The hero's "pays you." (36px and up), Earn Yield's "covering degens." (40px and up) and the policy page's
    // strike in its 30px headline; `Stat` keeps an "orange" tone nobody passes.
    expect(orangeText.sort()).toEqual(["src/app/cover/[market]/policy-page.tsx", "src/components/Hero.tsx", "src/components/UnderwriteView.tsx", "src/components/ui.tsx"]);
    // On Earn Yield it is the headline's last words and nothing else: the hero's pattern, one span in the 40 / 56px bold h1.
    const earn = read("src/components/UnderwriteView.tsx");
    expect(earn.match(/(?<![:\w-])text-orange/g)).toHaveLength(1);
    expect(earn.replace(/\s+/g, " ")).toContain(
      '<h1 className="font-display max-w-[18ch] text-[40px] font-bold leading-[1.02] tracking-[-0.02em] sm:text-[56px]"> {EARN_HEADLINE.slice(0, -EARN_HEADLINE_ACCENT.length)} <span className="text-orange">{EARN_HEADLINE_ACCENT}</span> </h1>',
    );
    expect(earn).toContain('export const EARN_HEADLINE = "Earn estimated yield covering degens.";');
    expect(earn).toContain('export const EARN_HEADLINE_ACCENT = "covering degens.";');
    // A small warning is ink with the accent under it.
    expect(read("src/components/ui.tsx")).toContain('export const WARN_TEXT = "text-ink underline decoration-orange decoration-2 underline-offset-[3px]";');
    for (const file of ["src/components/StatusStrip.tsx", "src/components/RiskRules.tsx"]) expect(read(file), file).toContain("warn: WARN_TEXT,");
  });

  it("the strike is ink in the cover card and on the armed policy: the chart carries the orange", () => {
    const card = read("src/components/CoverCard.tsx");
    expect(card).toContain('<dd className="mono mt-1 text-[15px] font-bold text-ink">{fmtPrice(policy.symbol, policy.strike)}</dd>');
    expect(card).not.toMatch(/(?<![:\w-])text-orange/);
  });

  // A visitor may pick their own accent (src/lib/accent.ts). It reaches the page only through the accent's CSS
  // variables, set on <html> in the browser; the source still hard-codes no accent but rescue orange.
  it("no accent but #FF4D00 is hard-coded in source: a visitor's own colour arrives through the CSS variables", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
        else if (/\.(tsx?|css)$/.test(rel)) files.push(rel);
      }
    };
    walk("src");
    // The site's palette: rescue orange and its hover, the semantic red and green (#047857: the light theme's green
    // since claude/vigilant-kirch-3161c9's contrast fix), the papers, inks and grays.
    const palette = new Set(
      "FF4D00 E04300 DC2626 F87171 059669 047857 34D399 ECFDF5 0F2A21 FFFFFF 000000 111111 F4F1EA FAF8F3 E5E0D5 525252 6B645F 1C1B19 23221F 252420 F4F1EA C8C2B6 A8A196 3A3733 6B665E 4A4640 34322E".split(" "),
    );
    // The picker's swatches are offered in one place, and only there.
    const accentModule = "src/lib/accent.ts";
    const swatches = (readFileSync(join(ROOT, accentModule), "utf8").match(/hex: "#([0-9A-F]{6})"/g) ?? []).map((m) => m.slice(7, 13));
    expect(swatches.length).toBeGreaterThanOrEqual(6);
    const strays: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(ROOT, f), "utf8");
      const hexes = [...text.matchAll(/#([0-9A-Fa-f]{6})\b/g)].map((m) => m[1].toUpperCase());
      const rgbs = [...text.matchAll(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/g)].map((m) => m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join("").toUpperCase());
      for (const c of [...hexes, ...rgbs]) {
        if (palette.has(c)) continue;
        if (f === accentModule && swatches.includes(c)) continue;
        strays.push(`${f}: #${c}`);
      }
      // Only the accent module writes the accent's variables from script.
      if (f !== accentModule) expect(text, f).not.toMatch(/setProperty\(\s*["'`]--(orange|on-orange|orange-hover|hatch)/);
      // No stylesheet or style object gives the accent's variables a colour of their own.
      for (const m of text.matchAll(/--(orange|orange-hover)\s*:\s*(#[0-9A-Fa-f]{3,8})/g)) expect(["#FF4D00", "#E04300"], `${f}: ${m[0]}`).toContain(m[2].toUpperCase());
    }
    expect(strays).toEqual([]);
    // The stylesheet still sets rescue orange as the accent, once; the logo and every server-drawn image keep it.
    expect(css.match(/--orange: #FF4D00;/g)).toHaveLength(1);
    expect(read("src/lib/logo.ts")).toContain('export const LOGO_ORANGE = "#FF4D00";');
  });
});

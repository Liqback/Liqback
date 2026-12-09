/**
 * The Portfolio panel on the home page (src/components/PortfolioPanel.tsx, mounted by ProtectView).
 * There is no DOM library in this suite, so these read the source: the panel must take its words and
 * states from src/lib/portfolio.ts (the extension's labels), say "(estimate)" beside every estimate,
 * remember a closed card per wallet, add no second Phoenix read for a pasted wallet, and load "Cover
 * this" into the existing cover flow. e2e/portfolio.spec.ts sees it in a browser.
 * Patterns use \s+ and never a newline (the checkout may turn LF into CRLF).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countLine } from "@/lib/portfolio";

const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const panel = read("src/components/PortfolioPanel.tsx");
const view = read("src/components/ProtectView.tsx");

describe("Portfolio panel", () => {
  it("takes its labels, foot, line and dismissal rule from the shared module", () => {
    for (const name of ["PORTFOLIO_LABEL", "PORTFOLIO_FOOT", "buildPortfolio", "nudgeLine", "nudgeVisible", "nudgeDismissKey", "readNudgeClosed"]) {
      expect(panel, name).toMatch(new RegExp(`\\b${name}\\b`));
    }
    // No state words of its own: the chip is PORTFOLIO_LABEL[row.state].
    expect(panel).toMatch(/PORTFOLIO_LABEL\[row\.state\]/);
    expect(panel).not.toMatch(/"Covered"|"Not covered"|Pool open/);
  });

  it("passes this browser's receipts, so Covered is true only where a receipt says so", () => {
    expect(panel).toMatch(/buildPortfolio\(\{[^}]*receipts:\s*policies/);
  });

  it("labels every estimate and never prints one that is not there", () => {
    expect(panel).toMatch(/row\.estimate\s*&&/);
    expect(panel).toMatch(/fmtUsd\(row\.estimate\.premiumUsdc\)\}\s*\(estimate\)/);
  });

  it("remembers a closed card per wallet, with the count at closing", () => {
    expect(panel).toMatch(/localStorage\.setItem\(nudgeDismissKey\(wallet\),\s*String\(about\)\)/);
    expect(panel).toMatch(/const about = portfolio \? nudgeCount\(portfolio\) : 0/);
    expect(panel).toMatch(/nudgeVisible\(about,\s*closedAt\)/);
    expect(panel).toMatch(/aria-label="Close this notice"/);
  });

  it("labels the dollar figure as the size, and says what Pool open means beside its one-line chip", () => {
    expect(panel).toMatch(/\{sizeLabel\(row\.notionalUsd, row\.marginShared > 1 \? null : row\.collateralUsd\)\}/);
    expect(panel).toMatch(/row\.state === "pool-open" \? POOL_OPEN_NOTE :/);
    expect(panel).toMatch(/aria-description=\{note \?\? undefined\}/);
    expect(panel).toMatch(/data-part="portfolio-note"/);
    // The chip no longer forces a wrap.
    expect(panel).not.toMatch(/whiteSpace/);
  });

  it("offers no Cover this on a position too small to cover, and says why beside its chip", () => {
    expect(panel).toMatch(/row\.state === "too-small" \? tooSmallNote\(row\.collateralUsd\)/);
    expect(panel).toMatch(/\) : row\.state === "too-small" \? null : \(\s*<button[^>]*onClick=\{onCover\}/);
  });

  it("gives every distance from the live mark when the feed has one, and the leverage as the position card does", () => {
    expect(panel).toMatch(/liqDistance\(row\.side, liveMark, row\.liqPrice\)/);
    expect(panel).toMatch(/fmtLeverage\(row\.leverage\)/);
  });

  it("hides the card's See positions while the list is open, and keeps its close button", () => {
    expect(panel).toMatch(/\{!open && \(\s*<button[^>]*onClick=\{seePositions\}/);
    expect(panel).toMatch(/aria-label="Close this notice"/);
  });

  it("shows zero as zero", () => {
    expect(panel).toMatch(/data-part="portfolio-count">\s+\{countLine\(portfolio\)\}/);
    expect(countLine({ rows: [{}, {}, {}] as never, uncovered: 2, tooSmall: 0 })).toBe("3 open · 2 not covered");
    expect(countLine({ rows: [{}, {}, {}] as never, uncovered: 0, tooSmall: 3 })).toBe("3 open · 0 not covered · 3 too small");
  });

  it("says Public Beta, devnet and test money, and none of the banned words", () => {
    expect(panel).toMatch(/PORTFOLIO_FOOT/);
    expect(panel).toMatch(/test money/);
    const words = /\b(tokens?|airdrops?|rewards?|instant(ly)?|guarantee[ds]?|risk-free|insur(ance|ed|er)|money is safe)\b/i;
    const visible = panel.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    expect(visible).not.toMatch(words);
  });

  it("uses no colour of its own: the accent comes from the theme classes", () => {
    expect(panel).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(panel).not.toMatch(/\b(text|bg|border)-(red|blue|yellow|purple|pink|amber|emerald|sky)-\d/);
  });
});

describe("ProtectView mounts it without a second read of the pasted wallet", () => {
  it("shows the pasted wallet, else the connected Solflare wallet, and not a real trader's", () => {
    expect(view).toMatch(/portfolioWallet\s*=\s*mode === "live" && isSolanaAddress\(authority\) \? authority : solflareAddress/);
    expect(view).toMatch(/walletKind === "solflare"/);
  });

  it("hands the card's own positions over when the card is on that wallet", () => {
    expect(view).toMatch(/portfolioPositions\s*=[^;]*portfolioWallet === authority \? livePositions : undefined/);
    expect(view).toMatch(/<PortfolioPanel[\s\S]*?positions=\{portfolioPositions\}/);
  });

  it("loads Cover this into the existing cover flow: wallet, position, 1h window, then the quote", () => {
    const start = view.indexOf("const onPortfolioCover");
    const fn = view.slice(start, view.indexOf("[leavePolicy, requestFunds]", start));
    expect(fn.length).toBeGreaterThan(100);
    expect(fn).toMatch(/if \(!leavePolicy\(\)\) return;/);
    expect(fn).toMatch(/setMode\("live"\)/);
    expect(fn).toMatch(/setAuthority\(wallet\)/);
    expect(fn).toMatch(/setSelectedId\(row\.id\)/);
    expect(fn).toMatch(/setDuration\("1h"\)/);
    expect(fn).toMatch(/getElementById\("cover-quote"\)/);
    // It never presses Activate.
    expect(fn).not.toMatch(/activate\(/);
  });

  it("keeps Cover this off while an open policy holds the card", () => {
    expect(view).toMatch(/locked=\{sourceLocked\}/);
    expect(panel).toMatch(/disabled=\{locked\}/);
  });
});

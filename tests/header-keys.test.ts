// The header's four keys (Connect Solflare, Tour, the theme switch, the wallet) are one shape, pinned in source.
// Drawn on a real screen: e2e/visual-audit.spec.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SOLFLARE_ICON } from "@/lib/solflare-icon";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
const count = (text: string, needle: string) => text.split(needle).length - 1;
const css = read("src/styles/globals.css");
const bar = read("src/components/TopBar.tsx");
const tour = read("src/components/tour/TourButton.tsx");
const theme = read("src/components/ThemeToggle.tsx");
const wallet = read("src/components/WalletPill.tsx");

describe("the header's keys are one shape", () => {
  it("one rule: 36px tall, a 10px radius, the card's fill, the page's key edge (1.5px on paper, 1px in the control room)", () => {
    expect(css).toContain(
      ".bar-key { display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; height: 36px; border: 1.5px solid var(--edge); border-radius: 10px; background: var(--card); color: var(--ink); cursor: pointer; transition: background-color 120ms; }",
    );
    expect(css).toContain(".bar-key:hover:not(:disabled) { background: var(--bone); }");
    expect(css).toContain(".bar-key:disabled { opacity: 0.5; cursor: not-allowed; }");
    expect(css).toContain('[data-theme="dark"] .bar-key { border-width: 1px; }');
    // In `components`, with `.hit`: a key's own padding, width and type utilities still apply.
    expect(css).toMatch(/@layer components \{ \.hit \{ position: relative; \}.*\.bar-key \{[^}]*\}.*\[data-theme="dark"\] \.bar-key \{ border-width: 1px; \} \}/);
  });

  it("all four use it, and none keeps a height, radius, border or fill of its own", () => {
    expect(bar).toContain('className="bar-key gap-2 px-3 text-[12px] font-semibold"');
    expect(tour).toContain("className={`hit bar-key w-9 gap-1.5 text-[12px] font-semibold lg:w-auto lg:pl-2.5 lg:pr-3 ${className}`.trim()}");
    expect(theme).toContain('className="hit bar-key w-9"');
    expect(wallet).toContain('className="hit bar-key mono flex gap-1.5 px-2.5 text-[11.5px] max-[379px]:h-auto max-[379px]:min-h-9 sm:gap-2 sm:px-3"');
    for (const [name, src] of [
      ["Connect Solflare", bar.slice(bar.indexOf('className="bar-key'), bar.indexOf("<TourButton"))],
      ["Tour", tour.slice(tour.indexOf("export function TourButton"))],
      ["the theme switch", theme],
      ["the wallet", wallet.slice(wallet.indexOf('aria-haspopup="dialog"'), wallet.indexOf("<span className={`h-2 w-2"))],
    ] as const) {
      expect(src, name).not.toMatch(/rounded-|border-\[|border-ink|border-edge|(?<![-\w])h-[89]\b|py-2|bg-card|key-outline/);
    }
    // The header no longer has a `.key` of the page's taller kind.
    expect(bar).not.toContain("key key-outline");
  });

  it("Tour is a drawn question mark, sized and stroked like the sun and moon, with its word set like Connect Solflare", () => {
    expect(tour).toContain(
      '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" data-part="tour-icon">',
    );
    expect(theme).toContain('<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">');
    // No typed "?" glyph, no mono face on the key.
    expect(tour).not.toMatch(/>\s*\?\s*</);
    expect(tour.slice(tour.indexOf("export function TourButton"))).not.toContain("mono");
    expect(tour).toContain('<span aria-hidden className="hidden lg:inline"> Tour </span>');
    // What the key is to a screen reader, the tour and its tests has not moved.
    for (const attr of ['aria-label="Take the tour"', 'title="Take the tour"', "data-tour-button", 'data-part="tour-button"', "onClick={start}"]) expect(tour).toContain(attr);
    expect(count(bar, "<TourButton />")).toBe(1);
  });

  it("Connect Solflare has a 16px place for Solflare's own mark, empty until the official file is named", () => {
    expect(SOLFLARE_ICON).toBeNull();
    expect(read("src/lib/solflare-icon.ts")).toContain("export const SOLFLARE_ICON: string | null = null;");
    expect(bar).toContain('import { SOLFLARE_ICON } from "@/lib/solflare-icon";');
    expect(bar).toContain(
      '{SOLFLARE_ICON && ( <span aria-hidden data-part="solflare-icon" className="h-4 w-4 shrink-0 bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url(${SOLFLARE_ICON})` }} /> )} {solflare.connecting ? "Waiting for Solflare…" : "Connect Solflare"}',
    );
    // Nothing of Solflare's is drawn by hand in the bar.
    expect(count(bar, "<svg")).toBe(0);
    expect(count(bar, "<path")).toBe(0);
  });
});

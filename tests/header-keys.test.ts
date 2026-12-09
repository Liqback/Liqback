// The header's four keys (Connect wallet, Tour, the theme switch, the wallet) are one shape, pinned in source.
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
    // The colour key beside it (from `sm` up) is the same shape.
    expect(read("src/components/AccentPicker.tsx")).toContain('data-part="accent-key" className="hit bar-key w-9"');
    expect(wallet).toContain('className="hit bar-key mono flex gap-1.5 px-2 text-[11.5px] max-[379px]:h-auto max-[379px]:min-h-9 sm:gap-2 sm:px-3"');
    for (const [name, src] of [
      ["Connect wallet", bar.slice(bar.indexOf('className="bar-key'), bar.indexOf("<TourButton"))],
      ["Tour", tour.slice(tour.indexOf("export function TourButton"))],
      ["the theme switch", theme],
      ["the wallet", wallet.slice(wallet.indexOf('aria-haspopup="dialog"'), wallet.indexOf("<span className={`h-2 w-2"))],
    ] as const) {
      expect(src, name).not.toMatch(/rounded-|border-\[|border-ink|border-edge|(?<![-\w])h-[89]\b|py-2|bg-card|key-outline/);
    }
    // The header no longer has a `.key` of the page's taller kind.
    expect(bar).not.toContain("key key-outline");
  });

  it("Tour is a drawn compass, sized and stroked like the sun and moon, with its word set like Connect wallet", () => {
    expect(tour).toContain(
      '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" data-part="tour-icon"> <circle cx="12" cy="12" r="9" /> <path d="m15.5 8.5-2.1 5-4.9 2 2.1-5z" /> </svg>',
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

  it("Connect wallet opens the picker: a drawn wallet icon at 16px, left of the label, in the header key and the wallet menu", () => {
    expect(bar).toContain('<Wallet size={16} strokeWidth={1.75} aria-hidden className="shrink-0" /> {external.connecting ? `Waiting for ${external.connecting}…` : "Connect wallet"}');
    expect(wallet).toContain('<Wallet size={14} aria-hidden /> {external.connecting ? `Waiting for ${external.connecting}…` : "Connect wallet"}');
    expect(count(bar, 'aria-label="Connect wallet"')).toBe(1);
    expect(count(wallet, 'aria-label="Connect wallet"')).toBe(1);
    expect(count(bar, "onClick={external.openPicker}")).toBe(1);
    // The picker is its own chunk, fetched when it first opens.
    expect(bar).toContain('const WalletPicker = lazy(() => import("./WalletPicker"));');
    expect(bar).toContain("{external.pickerOpen && ( <Suspense fallback={null}> <WalletPicker /> </Suspense> )}");
    // Nothing is drawn by hand in the bar.
    expect(count(bar, "<svg")).toBe(0);
    expect(count(bar, "<path")).toBe(0);
  });

  it("Solflare's own app icon is the unmodified file, shown only in the picker beside Solflare's name", () => {
    expect(SOLFLARE_ICON).toBe("/brand/solflare.svg");
    // The file is Solflare's, as downloaded: 1,643 bytes, paths only, no script and nothing fetched from elsewhere.
    const file = readFileSync(join(__dirname, "..", "public/brand/solflare.svg"), "utf8").replace(/\r\n/g, "\n");
    expect(file.length).toBe(1643);
    expect(file.startsWith('<svg width="290" height="290" viewBox="0 0 290 290" fill="none" xmlns="http://www.w3.org/2000/svg">')).toBe(true);
    expect(file).toContain('fill="#FFEF46" stroke="#EEDA0F"');
    expect(file).not.toMatch(/<script|href=|url\((?!#)|<image|<foreignObject|\son\w+=/i);
    const picker = read("src/components/WalletPicker.tsx");
    // The picker shows it through the catalog's icon field (wallet-catalog.ts), like the other wallets' marks.
    expect(read("src/lib/wallet-catalog.ts")).toContain("icon: SOLFLARE_ICON,");
    expect(picker).toContain("<WalletIcon name={w.name} icon={w.icon} />");
    expect(bar).not.toContain("SOLFLARE_ICON");
    expect(wallet).not.toContain("SOLFLARE_ICON");
    // The README says whose it is.
    expect(read("README.md")).toContain("belongs to Solflare. It is shown only in the wallet picker, beside Solflare's name, to identify the wallet.");
  });
});

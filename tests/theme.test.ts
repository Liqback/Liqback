// The opt-in dark theme (cycle 30) and logo C. Light is the default: only an explicit choice of
// dark in this browser switches it, never the system setting. Brand images stay light.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOGO_BAR, LOGO_DOME, LOGO_DOME_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "@/lib/logo";
import { THEME_BOOT, THEME_COLOR, THEME_KEY } from "@/lib/theme";

const src = (...p: string[]) => readFileSync(join(__dirname, "..", ...p), "utf8");

/** Runs the <head> boot script against a stand-in document and storage. */
function boot(stored: string | null | Error) {
  const dataset: Record<string, string> = {};
  const meta = { content: THEME_COLOR.light, setAttribute(_: string, v: string) { this.content = v; } };
  const document = { documentElement: { dataset }, querySelector: () => meta };
  const localStorage = {
    getItem(key: string) {
      if (stored instanceof Error) throw stored;
      return key === THEME_KEY ? stored : null;
    },
  };
  let asked = false;
  const matchMedia = () => {
    asked = true;
    return { matches: true };
  };
  new Function("document", "localStorage", "matchMedia", THEME_BOOT)(document, localStorage, matchMedia);
  return { theme: dataset.theme, themeColor: meta.content, askedSystem: asked };
}

describe("theme boot script", () => {
  it("applies dark, and the dark browser colour, only when dark was picked", () => {
    expect(boot("dark")).toEqual({ theme: "dark", themeColor: THEME_COLOR.dark, askedSystem: false });
  });

  it("leaves the light default alone otherwise, and never asks the system", () => {
    for (const stored of [null, "light", "DARK", "", "system"]) {
      expect(boot(stored)).toEqual({ theme: undefined, themeColor: THEME_COLOR.light, askedSystem: false });
    }
  });

  it("does not throw when storage is blocked", () => {
    expect(() => boot(new Error("SecurityError"))).not.toThrow();
    expect(boot(new Error("SecurityError")).theme).toBeUndefined();
  });

  it("the theme colours are the two papers", () => {
    expect(THEME_COLOR).toEqual({ light: "#F4F1EA", dark: "#1C1B19" });
  });
});

describe("stylesheet", () => {
  const css = src("src", "styles", "globals.css");

  it("dark is a data-theme override, never a system media query", () => {
    expect(css).toMatch(/\[data-theme="dark"\]\s*\{[^}]*--bone:\s*#1C1B19;/);
    expect(css).not.toMatch(/prefers-color-scheme/);
  });

  it("orange surfaces keep jet ink in the dark theme", () => {
    expect(css).toMatch(/--on-orange:\s*#111111;/);
    expect(css).toMatch(/\[data-theme="dark"\] :is\(\.bg-orange, \.key-primary, \.badge-orange,[^)]*\)\s*\{\s*--ink: var\(--on-orange\);/);
  });

  it("the layout boots the theme in <head> and the chart draws in theme colours", () => {
    expect(src("src", "app", "layout.tsx")).toMatch(/<head>\s*<script dangerouslySetInnerHTML=\{\{ __html: THEME_BOOT \}\} \/>/);
    // Fixed ink only for text on the orange K tag; everything else follows the theme.
    const chart = src("src", "components", "PriceChart.tsx");
    expect(chart.match(/#(?:F4F1EA|E5E0D5|FAF8F3|6B645F|DC2626)/g)).toBeNull();
    expect(chart.match(/#111111/g)).toHaveLength(1);
  });

  it("brand images stay light: the share card and link previews never read theme variables", () => {
    for (const f of [["src", "lib", "share-card.ts"], ["src", "lib", "server", "og.tsx"], ["src", "app", "icon.tsx"]]) {
      expect(src(...f), f.join("/")).not.toMatch(/var\(--/);
    }
  });
});

describe("logo C (Catch)", () => {
  it("one geometry: an orange tile, a falling bar, a half-dome cushion", () => {
    expect(LOGO_ORANGE).toBe("#FF4D00");
    expect(LOGO_TILE_RX).toBe(22);
    expect(LOGO_BAR).toEqual({ x: 56, y: 16, width: 16, height: 40, rx: 3 });
    expect(LOGO_DOME_PATH).toBe("M20 108A44 44 0 0 1 108 108Z");
    // The bar falls on the centre line, clear of the dome, and everything sits inside the tile.
    expect(LOGO_BAR.x + LOGO_BAR.width / 2).toBe(LOGO_DOME.cx);
    expect(LOGO_BAR.y + LOGO_BAR.height).toBeLessThan(LOGO_DOME.cy - LOGO_DOME.r);
    expect(LOGO_DOME.cx - LOGO_DOME.r).toBeGreaterThan(0);
    expect(LOGO_DOME.cy).toBeLessThan(128);
  });

  it("every place that draws the logo uses the shared geometry, and the old A is gone", () => {
    const users = [
      ["src", "components", "AirbagLogo.tsx"],
      ["src", "app", "icon.tsx"],
      ["src", "lib", "server", "og.tsx"],
      ["src", "lib", "share-card.ts"],
      ["src", "components", "PriceChart.tsx"],
    ];
    for (const f of users) {
      const s = src(...f);
      expect(s, f.join("/")).toMatch(/from "(?:@\/lib|\.)\/logo"/);
      expect(s, f.join("/")).not.toMatch(/64,16 20,110|<polygon/);
    }
  });
});

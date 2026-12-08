// The themes and the logo's mark. Dark (the control room) is the default, written on <html> by the server: only an
// explicit choice of light in this browser switches it, never the system setting. Brand images stay light.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOGO_MARK_PATH, LOGO_MARK_POINTS, LOGO_ORANGE, LOGO_TILE_RX } from "@/lib/logo";
import { DEFAULT_THEME, THEME_BOOT, THEME_COLOR, THEME_KEY } from "@/lib/theme";

const src = (...p: string[]) => readFileSync(join(__dirname, "..", ...p), "utf8");

/** Runs the <head> boot script against a stand-in document (as the server sends it: dark) and storage. */
function boot(stored: string | null | Error) {
  const dataset: Record<string, string> = { theme: "dark" };
  const meta = { content: THEME_COLOR.dark, setAttribute(_: string, v: string) { this.content = v; } };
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
  it("dark is the default, and the server writes it on <html>", () => {
    expect(DEFAULT_THEME).toBe("dark");
    const layout = src("src", "app", "layout.tsx");
    expect(layout).toMatch(/<html lang="en" data-theme=\{DEFAULT_THEME\}/);
    expect(layout).toMatch(/themeColor: THEME_COLOR\[DEFAULT_THEME\],\s*colorScheme: DEFAULT_THEME,/);
  });

  it("applies light only when light was picked, and leaves the head's theme-color tag to the header switch (one tag, never two)", () => {
    expect(boot("light")).toEqual({ theme: undefined, themeColor: THEME_COLOR.dark, askedSystem: false });
    expect(THEME_BOOT).not.toContain("theme-color");
    // The switch sets it once the page is running, for the theme in use.
    expect(src("src", "components", "ThemeToggle.tsx")).toContain(`document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);`);
  });

  it("leaves the dark default alone otherwise, and never asks the system", () => {
    for (const stored of [null, "dark", "LIGHT", "", "system"]) {
      expect(boot(stored)).toEqual({ theme: "dark", themeColor: THEME_COLOR.dark, askedSystem: false });
    }
  });

  it("does not throw when storage is blocked", () => {
    expect(() => boot(new Error("SecurityError"))).not.toThrow();
    expect(boot(new Error("SecurityError")).theme).toBe("dark");
  });

  it("the theme colours are the two papers", () => {
    expect(THEME_COLOR).toEqual({ light: "#F4F1EA", dark: "#1C1B19" });
  });
});

describe("stylesheet", () => {
  const css = src("src", "styles", "globals.css");

  it("dark is a data-theme override, never a system media query; the light tokens are the root's", () => {
    expect(css).toMatch(/\[data-theme="dark"\]\s*\{[^}]*--bone:\s*#1C1B19;/);
    expect(css).toMatch(/:root\s*\{[^}]*color-scheme:\s*light;[^}]*--bone:\s*#F4F1EA;/);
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

describe("the logo's mark (Return)", () => {
  it("one geometry: an orange tile and a white Return arrow, down the right side then back to the left", () => {
    expect(LOGO_ORANGE).toBe("#FF4D00");
    expect(LOGO_TILE_RX).toBe(22);
    expect(LOGO_MARK_POINTS).toEqual([
      [88, 24],
      [104, 24],
      [104, 88],
      [56, 88],
      [56, 106],
      [24, 80],
      [56, 54],
      [56, 72],
      [88, 72],
    ]);
    expect(LOGO_MARK_PATH).toBe("M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z");
    const [stemL, stemR, corner, footEnd, headLow, tip, headHigh, footTop, inner] = LOGO_MARK_POINTS;
    // The stem and the foot are the same 16 units thick and meet at a square corner.
    expect(stemR[0] - stemL[0]).toBe(16);
    expect(corner[1] - inner[1]).toBe(16);
    expect([corner[0], inner[0]]).toEqual([stemR[0], stemL[0]]);
    expect([footEnd[1], footTop[1]]).toEqual([corner[1], inner[1]]);
    // The head points left: its tip is on the foot's centre line, and it is as tall above that line as below.
    expect(tip[1]).toBe((footTop[1] + footEnd[1]) / 2);
    expect(tip[1] - headHigh[1]).toBe(headLow[1] - tip[1]);
    expect(tip[0]).toBeLessThan(headHigh[0]);
    expect([headLow[0], headHigh[0], footTop[0]]).toEqual([footEnd[0], footEnd[0], footEnd[0]]);
    // The arrow sits inside the tile with the same margin left and right, and the stem's and foot's edges
    // are on multiples of 8, whole pixels in the 16px favicon.
    const xs = LOGO_MARK_POINTS.map((p) => p[0]);
    const ys = LOGO_MARK_POINTS.map((p) => p[1]);
    expect(Math.min(...xs)).toBe(128 - Math.max(...xs));
    expect(Math.min(...xs, ...ys)).toBeGreaterThan(0);
    expect(Math.max(...xs, ...ys)).toBeLessThan(128);
    for (const p of [stemL, stemR, corner, footEnd, footTop, inner]) expect(p.map((v) => v % 8)).toEqual([0, 0]);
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
      // The mark before this one (a bar falling onto a dome) is gone too.
      expect(s, f.join("/")).not.toMatch(/LOGO_BAR|LOGO_DOME|M20 108/);
    }
  });
});

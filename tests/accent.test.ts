// A visitor's own accent (src/lib/accent.ts): the colour logic, the no-flash boot script, and what stays rescue
// orange. Drawn in a browser by e2e/accent-profile.spec.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACCENT_BOOT,
  ACCENT_KEY,
  accentRefusal,
  contrast,
  DEFAULT_ACCENT,
  deriveAccent,
  INK_ON,
  isDefaultAccent,
  luminance,
  mix,
  normalizeHex,
  nudgeForPage,
  PAGE_CONTRAST,
  parseStoredAccent,
  SWATCHES,
  TEXT_CONTRAST,
  textOn,
  WHITE_ON,
} from "@/lib/accent";
import { LOGO_ORANGE } from "@/lib/logo";
import { THEME_COLOR } from "@/lib/theme";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");

describe("colour arithmetic", () => {
  it("normalises #RGB and #RRGGBB in any case; anything else is not a colour", () => {
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(normalizeHex("ff4d00")).toBe("#FF4D00");
    expect(normalizeHex(" #3d6bff ")).toBe("#3D6BFF");
    for (const bad of ["", "#12", "#12345", "#GGGGGG", "red", "rgb(1,2,3)", "#1234567", null, undefined]) expect(normalizeHex(bad as string)).toBeNull();
  });

  it("WCAG luminance and contrast: black on white is 21:1, a colour on itself 1:1, and the order does not matter", () => {
    expect(luminance("#000000")).toBe(0);
    expect(luminance("#FFFFFF")).toBeCloseTo(1, 6);
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 6);
    expect(contrast("#3D6BFF", "#3D6BFF")).toBeCloseTo(1, 6);
    expect(contrast("#FFFFFF", "#3D6BFF")).toBeCloseTo(contrast("#3D6BFF", "#FFFFFF"), 9);
    // The figure the stylesheet's own comment gives: rescue orange on the light paper is 2.95:1.
    expect(contrast(DEFAULT_ACCENT, THEME_COLOR.light)).toBeCloseTo(2.95, 2);
  });

  it("text on the accent is jet ink when that reaches 4.5:1, else white, and always reaches 4.5:1", () => {
    expect(textOn(DEFAULT_ACCENT)).toBe(INK_ON);
    expect(textOn("#F5B700")).toBe(INK_ON);
    expect(textOn("#1F2A80")).toBe(WHITE_ON);
    // Every grey from black to white: one of the two always reads.
    for (let v = 0; v <= 255; v += 5) {
      const hex = `#${v.toString(16).padStart(2, "0").repeat(3)}`.toUpperCase();
      expect(contrast(textOn(hex), hex), hex).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    }
  });

  it("a colour that cannot reach 3:1 on the paper is nudged: darker on light paper, lighter on dark, same hue", () => {
    const light = nudgeForPage("#F5B700", THEME_COLOR.light);
    expect(light.adjusted).toBe(true);
    expect(contrast(light.hex, THEME_COLOR.light)).toBeGreaterThanOrEqual(PAGE_CONTRAST);
    expect(luminance(light.hex)).toBeLessThan(luminance("#F5B700"));
    const dark = nudgeForPage("#1F2A80", THEME_COLOR.dark);
    expect(dark.adjusted).toBe(true);
    expect(contrast(dark.hex, THEME_COLOR.dark)).toBeGreaterThanOrEqual(PAGE_CONTRAST);
    expect(luminance(dark.hex)).toBeGreaterThan(luminance("#1F2A80"));
    // Already fine: left exactly as picked.
    expect(nudgeForPage("#3D6BFF", THEME_COLOR.dark)).toEqual({ hex: "#3D6BFF", adjusted: false });
    // The nudge keeps the hue: still a blue.
    const [r, , b] = [1, 3, 5].map((i) => parseInt(dark.hex.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(r);
  });

  it("mix moves toward the target in sRGB", () => {
    expect(mix("#000000", "#FFFFFF", 0.5)).toBe("#808080");
    expect(mix("#FF4D00", "#000000", 0)).toBe("#FF4D00");
  });
});

describe("every accent a visitor can end up with is readable, in both themes", () => {
  const candidates = [
    ...SWATCHES.map((s) => s.hex).filter((h) => !isDefaultAccent(h)),
    // Custom picks at the edges: near-white, near-black, mid grey, a saturated purple, a pale pink.
    "#FFFFFF", "#000000", "#777777", "#6A00FF", "#FFC0E0", "#00FFFF", "#202020",
  ];
  for (const hex of candidates) {
    it(hex, () => {
      const s = deriveAccent(hex);
      expect(s, hex).not.toBeNull();
      for (const theme of ["light", "dark"] as const) {
        const v = s![theme];
        expect(contrast(v.on, v.a), `${hex} ${theme}: text on it`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
        expect(contrast(v.on, v.h), `${hex} ${theme}: text on its hover`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
        expect(contrast(v.a, THEME_COLOR[theme]), `${hex} ${theme}: on the paper`).toBeGreaterThanOrEqual(PAGE_CONTRAST);
        expect(v.adjusted).toBe(v.a !== normalizeHex(hex));
        expect(v.t).toMatch(/^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, 0\.\d+\)$/);
      }
      expect(parseStoredAccent(JSON.stringify(s))).toEqual(s);
    });
  }

  it("the curated set is 6 to 8 swatches, the default first, none near the semantic red or green", () => {
    expect(SWATCHES.length).toBeGreaterThanOrEqual(6);
    expect(SWATCHES.length).toBeLessThanOrEqual(8);
    expect(SWATCHES[0].hex).toBe(LOGO_ORANGE);
    for (const s of SWATCHES) expect(accentRefusal(s.hex), s.name).toBeNull();
  });

  it("colours that pass for the liquidation red or the payout green are refused, in either theme's shade", () => {
    for (const hex of ["#DC2626", "#E02020", "#F87171", "#059669", "#10A070", "#34D399", "#40D0A0"]) {
      expect(accentRefusal(hex), hex).toMatch(/Too close to the (liquidation red|payout green)/);
      expect(deriveAccent(hex)).toBeNull();
    }
    expect(accentRefusal("not a colour")).toBe("Enter a colour as #RRGGBB.");
  });

  it("picking rescue orange is a reset: the default is never stored, so it is never nudged", () => {
    expect(isDefaultAccent("#ff4d00")).toBe(true);
    expect(isDefaultAccent("#3D6BFF")).toBe(false);
    expect(read("src/lib/accent.ts")).toContain("if (!hex || isDefaultAccent(hex)) localStorage.removeItem(ACCENT_KEY);");
  });
});

/** Runs the <head> accent script against a stand-in <html> (theme already decided) and storage. */
function boot(stored: string | null | Error, theme: "dark" | "light" = "dark") {
  const props: Record<string, string> = {};
  const document = { documentElement: { dataset: theme === "dark" ? { theme } : {}, style: { setProperty: (k: string, v: string) => (props[k] = v) } } };
  const localStorage = {
    getItem(key: string) {
      if (stored instanceof Error) throw stored;
      return key === ACCENT_KEY ? stored : null;
    },
  };
  new Function("document", "localStorage", ACCENT_BOOT)(document, localStorage);
  return props;
}

describe("no flash: the server sends rescue orange, the boot script applies the stored accent before paint", () => {
  const blue = deriveAccent("#3D6BFF")!;

  it("sets the four accent variables for the theme already on <html>", () => {
    expect(boot(JSON.stringify(blue), "dark")).toEqual({ "--orange": blue.dark.a, "--on-orange": blue.dark.on, "--orange-hover": blue.dark.h, "--hatch": blue.dark.t });
    expect(boot(JSON.stringify(blue), "light")).toEqual({ "--orange": blue.light.a, "--on-orange": blue.light.on, "--orange-hover": blue.light.h, "--hatch": blue.light.t });
  });

  it("nothing stored, blocked storage, junk or a value that is not a colour: nothing is set (the default stays)", () => {
    expect(boot(null)).toEqual({});
    expect(boot(new Error("SecurityError"))).toEqual({});
    expect(boot("{not json")).toEqual({});
    expect(boot(JSON.stringify({ ...blue, dark: { ...blue.dark, a: "red;background:url(x)" } }))).toEqual({});
    expect(boot(JSON.stringify({ ...blue, v: 2 }))).toEqual({});
    expect(parseStoredAccent(JSON.stringify({ ...blue, light: { ...blue.light, t: "url(x)" } }))).toBeNull();
  });

  it("is small, inline in <head> right after the theme's, and touches only <html>'s style", () => {
    expect(ACCENT_BOOT.length).toBeLessThan(700);
    expect(ACCENT_BOOT).not.toMatch(/fetch|eval|innerHTML|document\.write|createElement/);
    expect(read("src/app/layout.tsx")).toMatch(
      /<script dangerouslySetInnerHTML=\{\{ __html: THEME_BOOT \}\} \/> \{\/\*[^*]*\*\/\} <script dangerouslySetInnerHTML=\{\{ __html: ACCENT_BOOT \}\} \/>/,
    );
    // The report-only CSP already allows the inline scripts Next itself needs ('unsafe-inline'); nothing new is loaded.
    expect(read("src/config/headers.ts")).toContain('["script-src", ["\'self\'", "\'unsafe-inline\'"');
  });

  it("a new localStorage key; the theme's key is untouched", () => {
    expect(ACCENT_KEY).toBe("liqback.accent.v1");
    expect(read("src/lib/theme.ts")).toContain('export const THEME_KEY = "airbag-theme";');
  });
});

describe("what keeps rescue orange", () => {
  it("the stylesheet, the logo constant, the icon, link previews, share card and embed card are unchanged", () => {
    expect(read("src/styles/globals.css")).toContain("--orange: #FF4D00;");
    expect(LOGO_ORANGE).toBe("#FF4D00");
    expect(read("src/app/icon.tsx")).toContain("fill={LOGO_ORANGE}");
    expect(read("src/lib/server/og.tsx")).toContain('orange: "#FF4D00",');
    expect(read("src/lib/share-card.ts")).toContain('orange: "#FF4D00",');
    expect(read("src/lib/embed/card.ts")).toContain("--orange:#FF4D00;");
    for (const f of ["src/app/icon.tsx", "src/lib/server/og.tsx", "src/lib/share-card.ts", "src/lib/embed/card.ts", "src/app/manifest.ts", "src/app/opengraph-image.tsx"]) {
      expect(read(f), f).not.toContain("accent");
    }
  });

  it("the header's logo keeps the brand orange as its attribute and follows the page's accent through its style", () => {
    const logo = read("src/components/AirbagLogo.tsx");
    expect(logo).toContain("fill={LOGO_ORANGE} style={{ fill: `var(--orange, ${LOGO_ORANGE})` }}");
  });

  it("text on accent surfaces takes --on-orange in both themes; a pressed pill in the control room stays jet ink", () => {
    const css = read("src/styles/globals.css");
    expect(css).toContain(':root:not([data-theme="dark"]) :is(.bg-orange, .key-primary, .badge-orange, .pill[aria-pressed="true"], .pill[aria-selected="true"], .step-pill[aria-pressed="true"]) { --ink: var(--on-orange);');
    expect(css).toContain('[data-theme="dark"] :is(.pill[aria-pressed="true"], .pill[aria-selected="true"]) { --ink: #111111;');
  });
});

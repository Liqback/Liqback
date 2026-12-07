// What the browser draws itself follows the site's theme: scrollbars, the fill of a checkbox, radio, slider or
// progress bar, select menus and spinners (through color-scheme), and selected text. These rules are easy to
// lose in a stylesheet tidy-up, so they are pinned here, with the contrast each one has to keep.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (...p: string[]) => readFileSync(join(__dirname, "..", ...p), "utf8");
/** A stylesheet without its comments. */
const sheet = (...p: string[]) => src(...p).replace(/\/\*[\s\S]*?\*\//g, "");
const css = sheet("src", "styles", "globals.css");

/** The declarations of every rule whose selector is exactly `selector`, joined. */
function rule(text: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = [...text.matchAll(new RegExp(`(?:^|[};])\\s*${esc}\\s*\\{([^}]*)\\}`, "gm"))];
  if (!found.length) throw new Error(`no rule for ${selector}`);
  return found.map((m) => m[1]).join("\n");
}
/** A token's value inside one rule's declarations. */
function token(decls: string, name: string): string {
  const m = decls.match(new RegExp(`(?:^|[\\s;])${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`no ${name}`);
  return m[1].trim();
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(c: number[]): number {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** `color-mix(in srgb, var(--ink) N%, var(--bone))` worked out for one theme's ink and paper. */
function thumb(decls: string, ink: string, bone: string): number[] {
  const m = token(decls, "--scroll-thumb").match(/^color-mix\(in srgb, var\(--ink\) (\d+)%, var\(--bone\)\)$/);
  if (!m) throw new Error("the thumb is not a mix of ink and paper");
  const p = Number(m[1]) / 100;
  const [a, b] = [rgb(ink), rgb(bone)];
  return a.map((v, i) => v * p + b[i] * (1 - p));
}

const light = rule(css, ":root");
const dark = rule(css, '[data-theme="dark"]');

describe("browser-drawn controls follow the theme", () => {
  it("each theme names its colour scheme on the root, so menus, spinners and autofill match it", () => {
    expect(token(light, "color-scheme")).toBe("light");
    expect(token(dark, "color-scheme")).toBe("dark");
  });

  it("the page's scrollbar is a gray thumb on the paper; inner scrollers get the same thumb, thin, with no track", () => {
    expect(token(rule(css, "html"), "scrollbar-color")).toBe("var(--scroll-thumb) var(--bone)");
    expect(token(rule(css, "body"), "scrollbar-color")).toBe("var(--scroll-thumb) transparent");
    expect(token(rule(css, "body *"), "scrollbar-width")).toBe("thin");
    // The page's own bar keeps the browser's width, and nothing swaps overlay bars for fixed ones: the only
    // ::-webkit-scrollbar rule is the one that hides the bar of a sideways row.
    expect(rule(css, "html")).not.toMatch(/scrollbar-width/);
    expect(css.match(/[^\s{}]*::-webkit-scrollbar/g)).toEqual([".scroll-x::-webkit-scrollbar"]);
    expect(token(rule(css, ".scroll-x"), "scrollbar-width")).toBe("none");
  });

  it("no scrollbar is orange, and the thumb reads at 3:1 or better on the paper and on a card, in both themes", () => {
    for (const m of css.matchAll(/scrollbar-color:\s*([^;]+);/g)) expect(m[1]).not.toMatch(/orange|#FF4D00/i);
    for (const [name, decls] of [["light", light], ["dark", dark]] as const) {
      const [ink, bone, card] = ["--ink", "--bone", "--card"].map((t) => token(decls, t));
      const t = thumb(decls, ink, bone);
      expect(contrast(t, rgb(bone)), `${name}: thumb on paper`).toBeGreaterThanOrEqual(3);
      expect(contrast(t, rgb(card)), `${name}: thumb on a card`).toBeGreaterThanOrEqual(3);
      // Quiet: nearer the paper than the ink is.
      expect(contrast(t, rgb(bone)), `${name}: quiet`).toBeLessThan(contrast(rgb(ink), rgb(bone)) / 3);
    }
  });

  it("checkboxes, radios, sliders and progress bars fill with the one accent, from its token", () => {
    expect(token(rule(css, "html"), "accent-color")).toBe("var(--orange)");
    expect(css.match(/#FF4D00/gi)).toHaveLength(1);
    expect(token(light, "--orange")).toBe("#FF4D00");
  });

  it("selected text is jet ink on the accent (4.5:1 or better), not white", () => {
    const sel = rule(css, "::selection");
    expect(token(sel, "background")).toBe("var(--orange)");
    expect(token(sel, "color")).toBe("var(--on-orange)");
    expect(contrast(rgb(token(light, "--on-orange")), rgb(token(light, "--orange")))).toBeGreaterThanOrEqual(4.5);
    // The dark theme redefines neither.
    expect(dark).not.toMatch(/--on-orange:|--orange:/);
  });

  it("the focus ring is still drawn", () => {
    expect(token(rule(css, ":focus-visible"), "outline")).toBe("2px solid var(--orange)");
  });
});

describe("the two separate documents", () => {
  it("the embed card: selected text in its own colours, and no colour scheme (its corners stay see-through on any host)", () => {
    const card = src("src", "lib", "embed", "card.ts");
    expect(card).toContain("::selection{background:var(--orange);color:var(--on-orange)}");
    expect(card).not.toMatch(/color-scheme\s*:/);
    // Our own preview frame says the card's scheme, so the dark page paints no backdrop behind it.
    expect(src("src", "app", "embed", "docs", "page.tsx")).toMatch(/data-part="embed-preview"/);
    expect(src("src", "app", "embed", "docs", "page.tsx")).toContain('style={{ border: 0, display: "block", colorScheme: "light" }}');
  });

  it("the extension's popup and panel: a gray thumb on its paper, the one accent, selected text in the palette", () => {
    const popup = sheet("extension", "popup.css");
    const html = rule(popup, "html");
    expect(token(html, "scrollbar-color")).toBe("color-mix(in srgb, var(--ink) 40%, var(--bone)) var(--bone)");
    expect(token(html, "accent-color")).toBe("var(--orange)");
    const root = rule(popup, ":root");
    const [ink, bone] = [token(root, "--ink"), token(root, "--bone")];
    const t = rgb(ink).map((v, i) => v * 0.4 + rgb(bone)[i] * 0.6);
    expect(contrast(t, rgb(bone))).toBeGreaterThanOrEqual(3);
    const sel = rule(popup, "::selection");
    expect(token(sel, "background")).toBe("var(--orange)");
    expect(token(sel, "color")).toBe("var(--on-orange)");
    // The embedded card is light-scheme; a scheme here would put an opaque backdrop behind its corners.
    expect(popup).not.toMatch(/color-scheme\s*:/);
  });
});

// The page behind the cards is flat in both themes (no grid lines, no gradient), a card stands off it by its own
// fill and edge, and the cards' corner marks hang on one switch. Pinned in source; on a real screen:
// e2e/visual-audit.spec.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const count = (text: string, needle: string) => text.split(needle).length - 1;
const css = readFileSync(join(__dirname, "..", "src/styles/globals.css"), "utf8").replace(/\s+/g, " ");

describe("the page behind the cards", () => {
  it("is flat in both themes: one colour, no grid lines, no gradient", () => {
    // The body's rule, less its comments (which say what is not there).
    const body = (css.match(/(?:^|\} )body \{ [^}]*background-color: var\(--bone\);[^}]*\}/)?.[0] ?? "").replace(/\/\*.*?\*\//g, "");
    expect(body).toContain("background-color: var(--bone);");
    expect(body).not.toMatch(/background-image|background-size|gradient/);
    expect(css).not.toContain("background-size: 24px 24px");
    // The only gradients left in the stylesheet draw a mark or a fade, never the page.
    for (const m of css.matchAll(/([^{}]+)\{[^{}]*gradient\([^{}]*\}/g)) expect(m[1].trim()).toMatch(/\.crosshair$|\.strip-fade$|hatch|stripe/);
  });

  it("a card still stands off the page by its fill and its edge, in both themes", () => {
    expect(css).toContain(".card { position: relative; background: var(--card); border: var(--card-edge-w) solid var(--card-edge); border-radius: var(--card-radius); }");
    expect(css).toContain("--bone: #F4F1EA;");
    expect(css).toContain("--card: #FAF8F3;");
    expect(css).toContain("--card-edge: var(--ink);");
    expect(css).toContain("--bone: #1C1B19;");
    expect(css).toContain("--card: #252420;");
    expect(css).toContain("--card-edge: #4A4640;");
  });

  it("the cards' corner marks hang on one switch, on for now", () => {
    expect(count(css, "--corner-marks:")).toBe(1);
    expect(css).toContain("--corner-marks: block;");
    expect(css).toContain(".crosshair { display: var(--corner-marks); position: absolute;");
  });
});

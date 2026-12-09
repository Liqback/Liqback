/**
 * The first-time-trader walk-through of 2026-12-08 (findings 3 onward; 1 and 2 are in portfolio.test.ts
 * and real-trader.test.ts). Pure helpers are called; components are read as source (no DOM library in
 * this suite). Patterns use \s+ and never a newline (the checkout may turn LF into CRLF).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RISK } from "@/lib/risk/config";
import { tooSmallCardText, verifyMargin } from "@/lib/risk/margin";

const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");

describe("3. a cover card that cannot be bought gives a way forward", () => {
  const card = read("src/components/CoverCard.tsx");
  const useCover = read("src/lib/use-cover.ts");

  it("says the margin, the rule and what would work", () => {
    expect(tooSmallCardText(2.2103)).toBe("Margin $2.21 is under the $10 cover needs. Pick a larger position, or try cover on the demo position.");
    expect(tooSmallCardText(-3)).toMatch(/^Margin \$0\.00 /);
    // Only for the margin refusal; the server's own words stay as they were.
    const r = verifyMargin({ positions: [{ symbol: "SOL", side: "long", sizeBase: 1, liqPrice: 50, collateralUsd: 2.21, markPrice: 60 } as never], symbol: "SOL", side: "long", payoutUsdc: 1 });
    expect(r).toMatchObject({ ok: false, code: "collateral" });
    expect(RISK.MIN_COLLATERAL_USD).toBe(10);
    expect(useCover).toMatch(/marginCheck\.code === "collateral"/);
    expect(useCover).toMatch(/tooSmallCardText\(position\.collateralUsd\)/);
  });

  it("swaps the dimmed Activate for a secondary key to the demo position", () => {
    expect(card).toMatch(/export const USE_DEMO_LABEL = "Use the demo position instead"/);
    expect(card).toMatch(/const activateKey = cover\.tooSmall && p\.onSandbox \? \(\s*<button[^>]*className="key key-outline[^"]*"[^>]*onClick=\{p\.onSandbox\}/);
  });

  it("shows (changed) only after the user has changed a choice", () => {
    expect(card).toMatch(/const changed = p\.touched && adjustChanged\(/);
    expect(card).toMatch(/fund\.request\(\);\s+p\.onTouched\(\);\s+f\(v\);/);
  });
});

describe("4. Stop Guardian can be read on the orange strip", () => {
  const panel = read("src/components/GuardianPanel.tsx");
  const css = read("src/styles/globals.css");

  it("is ink text with an ink border on transparent, in both themes", () => {
    expect(panel).toMatch(/className="key key-on-orange[^"]*"[^>]*onClick=\{g\.turnOff\}>\s*Stop Guardian/);
    expect(css).toMatch(/\.key-on-orange \{ background: transparent; color: var\(--on-orange\); border: 1\.5px solid var\(--on-orange\); \}/);
    // --on-orange is the same dark ink in both themes; on #FF4D00 that is 5.7:1.
    expect(css).toMatch(/--on-orange: #111111;/);
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    expect((lum("#FF4D00") + 0.05) / (lum("#111111") + 0.05)).toBeGreaterThan(4.5);
  });
});

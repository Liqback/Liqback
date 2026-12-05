// The payout share card's footer (cycle 29): on the production host the left
// text ran into the protocol line on the right. These checks use a width model
// of the card's fonts (Inter ≈ 0.53 em per character, JetBrains Mono 0.6 em).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TAGLINE } from "@/lib/config";
import { CARD_W, FOOTER_GAP, FOOTER_RIGHT, fitFooterLeft } from "@/lib/share-card";

const L = 88;
const R = CARD_W - 88;
const inter = (text: string, px: number) => text.length * px * 0.53;
const room = R - L - FOOTER_RIGHT.length * 15 * 0.6 - FOOTER_GAP;

describe("share card footer", () => {
  it("keeps the tagline at full size beside a short host", () => {
    expect(fitFooterLeft("airbag.app", room, inter)).toEqual({ text: `airbag.app · ${TAGLINE}`, px: 20 });
  });

  it("the production host no longer runs into the protocol line", () => {
    const out = fitFooterLeft("airbag-seven.vercel.app", room, inter);
    expect(inter(`airbag-seven.vercel.app · ${TAGLINE}`, 20)).toBeGreaterThan(room); // the old layout overlapped
    expect(out.text).toBe(`airbag-seven.vercel.app · ${TAGLINE}`);
    expect(out.px).toBeLessThan(20);
    expect(out.px).toBeGreaterThanOrEqual(16);
    expect(inter(out.text, out.px)).toBeLessThanOrEqual(room);
  });

  it("drops the tagline, not the host, when even 16 px is too wide", () => {
    const host = "airbag-git-cover-window-preview-abc123def.vercel.app";
    const out = fitFooterLeft(host, room, inter);
    expect(out.text).toBe(host);
    expect(inter(out.text, out.px)).toBeLessThanOrEqual(room);
  });

  it("whatever the host, the left text fits whenever the host alone can", () => {
    for (const host of ["localhost:3000", "localhost:3100", "airbag-seven.vercel.app", "x".repeat(40), "x".repeat(80)]) {
      const out = fitFooterLeft(host, room, inter);
      expect(out.px).toBeGreaterThanOrEqual(16);
      expect(out.px).toBeLessThanOrEqual(20);
      if (inter(host, 16) <= room) expect(inter(out.text, out.px)).toBeLessThanOrEqual(room);
      else expect(out).toEqual({ text: host, px: 16 });
    }
  });

  it("the card draws its footer through the fit, never at a fixed size", () => {
    const src = readFileSync(join(__dirname, "..", "src", "lib", "share-card.ts"), "utf8");
    expect(src).toMatch(/fitFooterLeft\(d\.host, room,/);
    expect(src).not.toMatch(/fillText\(`\$\{d\.host\} · \$\{TAGLINE\}`/);
  });
});

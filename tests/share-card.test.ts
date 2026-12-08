// The payout share card's footer (cycle 29): on the production host the left
// text ran into the protocol line on the right. These checks use a width model
// of the card's fonts (Inter ≈ 0.53 em per character, JetBrains Mono 0.6 em).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TAGLINE } from "@/lib/config";
import { CARD_COLORS, CARD_H, CARD_W, FOOTER_GAP, FOOTER_RIGHT, drawCardFrame, fitFooterLeft } from "@/lib/share-card";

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

// The site's page has been flat since train 8 (no 24px grid behind it). The cards a visitor shares and the link
// previews are drawn on the same flat paper: nothing but the frame, the lockup and the footer on the bone.
describe("the cards' paper is flat, as the site's page is", () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, "..", "src", ...p), "utf8");

  /** A stand-in 2D context that records every call and the fill or stroke colour it was made with. */
  function recorder() {
    const calls: { op: string; args: number[]; fill: unknown; stroke: unknown }[] = [];
    const state: Record<string, unknown> = {};
    const ctx = new Proxy(state, {
      get: (s, key: string) =>
        key in s
          ? s[key]
          : (...args: number[]) => {
              calls.push({ op: key, args, fill: s.fillStyle, stroke: s.strokeStyle });
              return key === "measureText" ? { width: String(args[0]).length * 9 } : undefined;
            },
      set: (s, key: string, value) => {
        s[key] = value;
        return true;
      },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
  }

  it("the canvas frame (payout and replay share cards) fills the paper once and rules no grid over it", () => {
    const { ctx, calls } = recorder();
    drawCardFrame(ctx, { host: "liqback.vercel.app", fonts: { display: "d", sans: "s", mono: "m" } });
    const paper = calls.filter((c) => c.op === "fillRect" && c.args.join() === [0, 0, CARD_W, CARD_H].join());
    expect(paper).toHaveLength(1);
    expect(paper[0].fill).toBe(CARD_COLORS.bone);
    // A grid line ran from one edge of the card to the other. No line starts or ends on an edge now, and the
    // only straight lines left are the four corner marks (two strokes each) and the footer rule.
    const lines = calls.filter((c) => c.op === "moveTo" || c.op === "lineTo");
    for (const l of lines) {
      expect(l.args[0], `a line touches the card's left or right edge: ${l.op}(${l.args})`).toBeGreaterThan(0);
      expect(l.args[0]).toBeLessThan(CARD_W);
      expect(l.args[1], `a line touches the card's top or bottom edge: ${l.op}(${l.args})`).toBeGreaterThan(0);
      expect(l.args[1]).toBeLessThan(CARD_H);
    }
    // The corner marks stay: four crosses, each two strokes of 18px, drawn in ink inside the frame.
    const marks = calls.filter((c, i) => c.op === "lineTo" && calls[i - 1]?.op === "moveTo" && Math.abs(c.args[0] - calls[i - 1].args[0]) + Math.abs(c.args[1] - calls[i - 1].args[1]) === 18);
    expect(marks).toHaveLength(8);
    for (const m of marks) expect(m.stroke).toBe(CARD_COLORS.ink);
    expect("grid" in CARD_COLORS).toBe(false);
  });

  it("the link previews (site, policy) draw no background image behind the frame", () => {
    const og = src("lib", "server", "og.tsx");
    expect(og).not.toMatch(/backgroundImage|backgroundSize|linear-gradient/);
    expect(og).toContain("background: C.bone,");
    expect(og).not.toMatch(/grid: "#/);
    // The corner marks stay on the previews too.
    expect(og.match(/<Crosshair x="(left|right)" y="(top|bottom)" \/>/g)).toHaveLength(4);
  });

  it("the embed card has no page behind it at all: a transparent document, one flat card", () => {
    const embed = src("lib", "embed", "card.ts");
    expect(embed).toContain("html,body{height:100%;background:transparent}");
    expect(embed).not.toMatch(/linear-gradient|background-size|background-image/);
  });
});

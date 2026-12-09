/**
 * DECLUTTER_SPEC N2, rank 1: what was left of §1.1. The demo's side is Adjust's fifth row, and a choice that
 * is not on offer says why under its control. The page is checked in a browser by e2e/n2-adjust.spec.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DECLUTTER_N2, DECLUTTER_V2 } from "@/lib/config";
import { adjustChanged, DEMO_SIDE_LABEL, whyNotLines } from "@/lib/cover-face";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

describe("the N2 switch", () => {
  it("is its own constant, on, beside the first pass's", () => {
    expect(DECLUTTER_N2).toBe(true);
    expect(DECLUTTER_V2).toBe(true);
    const config = read("src/lib/config.ts");
    expect(config).toContain("export const DECLUTTER_V2: boolean = true;");
    expect(config).toContain("export const DECLUTTER_N2: boolean = true;");
  });
});

describe("§1.1: a choice that is not on offer says why under its control", () => {
  it("one line per reason, naming the choices in the pills' order", () => {
    const past = "Past your liquidation line: use Liquidation instead.";
    const zone = "Inside the 3% zone near the price where live pools sell no cover: pick a wider trigger.";
    expect(
      whyNotLines([
        { label: "Liquidation" },
        { label: "−1%", disabled: true, title: zone },
        { label: "−2%", disabled: true, title: zone },
        { label: "−3%" },
        { label: "−5%", disabled: true, title: past },
        { label: "−8%", disabled: true, title: past },
      ]),
    ).toEqual([`Not on offer: −1%, −2%. ${zone}`, "Not offered: −5% and −8% are past your liquidation price."]);
    // Finding 15: one pill past liquidation is said in the singular.
    expect(whyNotLines([{ label: "−8%", disabled: true, title: past }])).toEqual(["Not offered: −8% is past your liquidation price."]);
  });

  it("says nothing when every choice is on offer, and nothing for a choice with no reason", () => {
    expect(whyNotLines([{ label: "5m Fast" }, { label: "15m" }])).toEqual([]);
    expect(whyNotLines([{ label: "5m Fast", disabled: true }, { label: "15m", title: "a note on a live choice" }])).toEqual([]);
    expect(whyNotLines([])).toEqual([]);
  });

  it("the card writes those lines under the window and the trigger, from the same reasons as the tooltips", () => {
    const card = read("src/components/CoverCard.tsx");
    expect(card).toContain("const whyNot = (options: Parameters<typeof whyNotLines>[0]) => DECLUTTER_N2 && whyNotLines(options).map((line) => (");
    expect(card).toContain('data-part="choice-why"');
    expect(card).toContain("windowPills, whyNot(durationOpts))}");
    expect(card).toContain("triggerPills, whyNot(triggerOpts))}");
    // The reasons themselves are the ones the pills already carry as titles: not a second copy.
    expect(card.match(/: PAST_LIQ_TITLE/g)).toHaveLength(1);
  });
});

describe("§1.1 row 5, C5: the demo's side is in Adjust", () => {
  const card = read("src/components/CoverCard.tsx");
  const position = read("src/components/PositionCard.tsx");
  const view = read("src/components/ProtectView.tsx");

  it("is the last row of Adjust, only while the demo position is on screen and may be changed", () => {
    expect(DEMO_SIDE_LABEL).toBe("Practice position");
    expect(card).toContain("{DECLUTTER_N2 && p.demoSide && p.onDemoSide && (");
    expect(card).toContain('<div data-part="adjust-demo-side">');
    expect(card).toContain("label={DEMO_SIDE_LABEL}");
    expect(card).toContain('options={(["long", "short"] as const).map((s) => ({ value: s, label: `25x ${sideLabel(s)} SOL` }))}');
    // After the four choices, inside the same block.
    expect(card.indexOf('data-part="adjust-demo-side"')).toBeGreaterThan(card.indexOf("TIPS.renew.body, renewPills, renewHelp)}"));
    expect(card.indexOf('data-part="adjust-demo-side"')).toBeGreaterThan(card.indexOf('data-part="adjust-choices"'));
    expect(view).toContain('demoSide={mode === "demo" && !sourceLocked ? demoSide : null}');
    expect(view).toContain("onDemoSide={onDemoSide}");
  });

  it("is no longer a row under the position (it comes back there with either switch off)", () => {
    expect(position).toContain('{p.mode === "demo" && !p.sourceLocked && !(DECLUTTER_V2 && DECLUTTER_N2) && (');
  });

  it("the side is not one of the four choices the summary line speaks for: the position's headline says it", () => {
    expect(adjustChanged({ duration: "5m", trigger: "liq", coverPct: 100, renewLeft: 0 })).toBe(false);
    // "(changed)" only after the user has changed a choice (trader walk-through, finding 3).
    expect(card).toContain("const changed = p.touched && adjustChanged({ duration, trigger, coverPct, renewLeft: p.renewLeft });");
  });
});

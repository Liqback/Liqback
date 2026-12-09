/**
 * DECLUTTER_SPEC §1.1, §4.1–4.3 (Session 3, Dec 6): the cover card's face. One price, one payout, one key; the
 * choices behind Adjust with a line that always says what they are; the math and the fine print one tap away.
 * The pure rules and the copy are here; the card in a browser is e2e/declutter.spec.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DECLUTTER_V2, PARAMETRIC_LINE, SETTLEMENT_LINE } from "@/lib/config";
import {
  ADJUST_DEFAULTS,
  adjustChanged,
  adjustLabel,
  adjustSummary,
  ESTIMATE_WORD,
  fmtClockHm,
  NO_MARGIN_CHECK,
  PARAMETRIC_SHORT,
  practiceBody,
  sizeTipBody,
  TIPS,
  TRIGGER_GAP_MIN,
  triggerSentence,
  triggerTip,
  UNDER_KEY_LINE,
  YOU_GET_LABEL,
  type AdjustChoice,
  type TriggerFacts,
} from "@/lib/cover-face";
import { LIQ_BUFFER, MAX_STRIKE_GAP } from "@/lib/engine/strikes";
import { fmtClock } from "@/lib/format";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

const base: AdjustChoice = { ...ADJUST_DEFAULTS, side: "long", coverBaseKind: "margin" };

describe("§1.1: the line above Adjust always says the current choice", () => {
  it("the card's defaults read as the spec's line, word for word", () => {
    expect(adjustSummary(base)).toBe("5 min · pays at liquidation · covers 100% of margin · no auto-renew");
    expect(adjustChanged(base)).toBe(false);
    expect(adjustLabel(false)).toBe("Adjust");
  });

  it("the defaults are the ones the page starts on", () => {
    const view = read("src/components/ProtectView.tsx");
    expect(view).toContain('useState<DurationPreset>("5m")');
    expect(view).toContain("useState<CoverPct>(100)");
    expect(ADJUST_DEFAULTS).toEqual({ duration: "5m", trigger: "liq", coverPct: 100, renewLeft: 0 });
  });

  it("every window, a price-move trigger on either side, a smaller size and auto-renew are each said", () => {
    expect(adjustSummary({ ...base, duration: "15m" })).toMatch(/^15 min · /);
    expect(adjustSummary({ ...base, duration: "1h" })).toMatch(/^1 hour · /);
    expect(adjustSummary({ ...base, duration: "24h" })).toMatch(/^24 hours · /);
    expect(adjustSummary({ ...base, trigger: 3, coverBaseKind: "move-loss", coverPct: 50 })).toBe("5 min · pays at −3% · covers 50% of the loss at −3% · no auto-renew");
    expect(adjustSummary({ ...base, side: "short", trigger: 5, coverBaseKind: "move-loss" })).toBe("5 min · pays at +5% · covers 100% of the loss at +5% · no auto-renew");
    expect(adjustSummary({ ...base, renewLeft: 3 })).toMatch(/ · auto-renew: 3 windows$/);
    expect(adjustSummary({ ...base, renewLeft: 1 })).toMatch(/ · auto-renew: 1 window$/);
  });

  it("a position on shared collateral is never said to cover margin", () => {
    const shared = adjustSummary({ ...base, coverBaseKind: "liq-loss", coverPct: 80 });
    expect(shared).toBe("5 min · pays at liquidation · covers 80% of the loss at liquidation · no auto-renew");
    expect(shared).not.toContain("margin");
  });

  it("any choice off its default marks the line and the key as changed", () => {
    expect(adjustChanged({ ...base, duration: "1h" })).toBe(true);
    expect(adjustChanged({ ...base, trigger: 2 })).toBe(true);
    expect(adjustChanged({ ...base, coverPct: 80 })).toBe(true);
    expect(adjustChanged({ ...base, renewLeft: 10 })).toBe(true);
    expect(adjustLabel(true)).toBe("Adjust (changed)");
  });

  it("with no position loaded the line still reads (as a long's)", () => {
    expect(adjustSummary({ ...base, side: null, trigger: 2, coverBaseKind: "move-loss" })).toContain("pays at −2%");
  });
});

describe("§4.1, §4.2: the trigger sentence and its info tap", () => {
  /** 09:26:19 local time on Dec 6, 2026, whatever zone the test runs in. */
  const END = Math.floor(new Date(2026, 11, 6, 9, 26, 19).getTime() / 1000);
  const demo: TriggerFacts = { symbol: "SOL", side: "long", simulated: true, trigger: "liq", strike: 59.78, liqPrice: 59.13, markPrice: 61.62 };

  it("the window's end is said without seconds", () => {
    expect(fmtClock(END)).toBe("09:26:19");
    expect(fmtClockHm(END)).toBe("09:26");
  });

  it("a liquidation trigger: where it pays and by when", () => {
    expect(triggerSentence(demo, END)).toBe("Pays if SOL touches $59.78 by 09:26.");
  });

  it("a price-move trigger: how far, to where, by when, and that the position stays open", () => {
    expect(triggerSentence({ ...demo, trigger: 3, strike: 59.83 }, END)).toBe("Pays if SOL falls 3% to $59.83 by 09:26. Your position stays open.");
    expect(triggerSentence({ ...demo, side: "short", trigger: 3, strike: 63.47 }, END)).toBe("Pays if SOL rises 3% to $63.47 by 09:26. Your position stays open.");
  });

  it("the demo: why $59.78 and not $59.13, and it does not say Phoenix liquidates a made-up position", () => {
    const tip = triggerTip(demo);
    expect(tip.title).toBe("Why $59.78 and not $59.13?");
    expect(tip.body).toEqual([
      "$59.13 is where this practice position would be liquidated. Cover pools use shared price lines, so we pick the closest line on the safe side of that price. Price touches $59.78 first, so you are paid before you are liquidated.",
    ]);
    expect(tip.far).toBe("−2.99% from the price right now.");
  });

  it("a position read from Phoenix: the spec's words; a short's line is above its liquidation price", () => {
    expect(triggerTip({ ...demo, simulated: false }).body[0]).toBe(
      "$59.13 is where Phoenix liquidates you. Cover pools use shared price lines, so we pick the closest line on the safe side of that price. Price touches $59.78 first, so you are paid before you are liquidated.",
    );
    const short = triggerTip({ ...demo, simulated: false, side: "short", strike: 64.1, liqPrice: 64.6, markPrice: 62 });
    expect(short.title).toBe("Why $64.10 and not $64.60?");
    expect(short.body[0]).toContain("the closest line on the safe side of that price (above it)");
    expect(short.far).toBe("+3.39% from the price right now.");
  });

  it("the line on the liquidation price (to rounding), or one not known yet: nothing extra is said", () => {
    expect(TRIGGER_GAP_MIN).toBe(0.001);
    expect(triggerTip({ ...demo, strike: 59.13 * (1 + TRIGGER_GAP_MIN / 2) })).toMatchObject({ title: "Pays on a price touch", body: [] });
    expect(triggerTip({ ...demo, strike: null })).toEqual({ title: "Pays on a price touch", body: [], far: null });
    expect(triggerTip({ ...demo, liqPrice: null }).body).toEqual([]);
    // The explanation is the strike rule's own: a line sits 0.5% to 1.5% on the safe side of the liquidation price.
    expect(LIQ_BUFFER).toBe(0.005);
    expect(MAX_STRIKE_GAP).toBe(0.015);
    expect(LIQ_BUFFER).toBeGreaterThan(TRIGGER_GAP_MIN);
  });

  it("a price-move trigger: says what was chosen, for a long and a short", () => {
    const long = triggerTip({ ...demo, trigger: 3, strike: 59.83 });
    expect(long.title).toBe("A price move, not your liquidation line");
    expect(long.body).toEqual(["You chose a price move instead of your liquidation line. Liqback pays when SOL has fallen that much, even if you are not near liquidation."]);
    expect(triggerTip({ ...demo, side: "short", trigger: 3, strike: 63.47 }).body[0]).toContain("when SOL has risen that much");
  });
});

describe("§4.1, §4.3: the copy, word for word", () => {
  it("the face", () => {
    expect(YOU_GET_LABEL).toBe("You get if touched");
    expect(UNDER_KEY_LINE).toBe("Test money. You claim your payout when the window ends.");
    expect(ESTIMATE_WORD).toBe("Estimate");
  });

  it("the info taps", () => {
    expect(PARAMETRIC_SHORT).toBe("Liqback pays when price touches the line. It does not check your account or your liquidation.");
    expect(TIPS.price).toMatchObject({
      title: "What you pay",
      body: "The price comes from a live market on Predict's pm-AMM, so it moves with price and time. You see the exact amount before you tap.",
    });
    expect(TIPS.math).toMatchObject({
      label: "See the math",
      title: "The math, short",
      body: "Pool price is the market's chance of a touch. Your average price is a little higher after fees and price impact.",
      link: { href: "/guide#get-covered", label: "How the price is set →" },
    });
    expect(TIPS.window.body).toBe("How long the cover lasts. Shorter is cheaper. 5 minutes is the fastest way to see a payout.");
    expect(TIPS.trigger).toMatchObject({
      title: "Pay when price hits",
      body: "Liquidation pays at your liquidation line. A percent pays when price has moved that far, and your position stays open.",
    });
    expect(sizeTipBody("margin")).toBe("How much of your margin to protect. 100% pays back about all of it.");
    for (const kind of ["move-loss", "liq-loss"] as const) expect(sizeTipBody(kind)).not.toContain("margin");
    expect(TIPS.renew.body).toBe("Buys the same cover again when a window ends with no touch. Works only while this tab is open. Never costs more than 1.5× the first premium.");
    expect(TIPS.stopLoss).toMatchObject({ label: "Liqback vs a stop-loss", title: "vs a stop-loss" });
    expect(TIPS.simulated.title).toBe("Practice position");
    expect(practiceBody("long")).toBe("A made-up 25x long, priced against the live SOL price, with test money. Nothing real is at risk.");
    expect(practiceBody("short")).toContain("A made-up 25x short,");
    expect(NO_MARGIN_CHECK).toBe("No margin check is run on it.");
  });

  it("the guide's anchor the math link points at exists", () => {
    expect(read("src/app/guide/page.tsx")).toContain('<section id="get-covered"');
  });
});

describe("the card: one flag, both layouts, every control still in the page", () => {
  const card = read("src/components/CoverCard.tsx");

  it("DECLUTTER_V2 is one constant in the config module, on, and read by no environment variable", () => {
    expect(DECLUTTER_V2).toBe(true);
    const config = read("src/lib/config.ts");
    expect(config).toContain("export const DECLUTTER_V2: boolean = true;");
    expect(config).not.toMatch(/DECLUTTER_V2[^;]*process\.env/);
    expect(card).toContain("{DECLUTTER_V2 ? (");
  });

  it("the four pill groups keep their names, once each, and sit inside Adjust in the new layout", () => {
    for (const name of ["Cover window", "Cover trigger", "Cover size", "Auto-renew"]) expect(card.match(new RegExp(`<Pills label="${name}"`, "g")), name).toHaveLength(1);
    expect(card).toContain('<details data-part="adjust" open={p.adjustOpen} onToggle={(e) => p.onAdjustOpen(e.currentTarget.open)}>');
    const inside = card.slice(card.indexOf('<details data-part="adjust"'), card.indexOf("</details>"));
    for (const pills of ["windowPills", "triggerPills", "sizePills", "renewPills"]) expect(inside, pills).toContain(pills);
    // Closed on first load; the card keeps it as the user left it.
    expect(card).toContain("const [adjustOpen, setAdjustOpen] = useState(false);");
    // The line above it, bold once a choice is off its default.
    expect(card).toContain('<p className={`text-[12.5px] leading-snug ${changed ? "font-bold text-ink" : "text-ink-2"}`} data-part="adjust-summary">');
  });

  it("the new face: no label over the title, two figures with no sub-lines, the trigger sentence, the key, one line", () => {
    const face = card.slice(card.indexOf("{DECLUTTER_V2 ? ("), card.indexOf(") : ( <> <header"));
    expect(face.length).toBeGreaterThan(1000);
    expect(face).not.toContain('<span className="label">Activate Liqback</span>');
    // Finding 15: the payout row names the asset and the trigger price once a strike is known.
    expect(face).toContain("{youGetLabel(position.symbol, cover.strike != null ? fmtPrice(position.symbol, cover.strike) : null)}");
    expect(face).not.toMatch(/x payout<\/div>|You receive if touched/);
    expect(face).toContain("{triggerSentence({ symbol: position.symbol, side: position.side, trigger, strike: cover.strike }, endsAt)}");
    expect(face).toContain("{UNDER_KEY_LINE}");
    // What left the face is one tap away, not gone.
    expect(face).toContain('<span data-part="parametric-line">{PARAMETRIC_SHORT}</span>');
    expect(face).toContain("<span>{SETTLEMENT_LINE}</span>");
    expect(face).toContain('<span className="mono text-[11px] leading-relaxed text-ink-3" data-part="math-line"> {mathLine} </span>');
    expect(face).toContain('<span data-part="stop-loss-line">{stopLossLine}</span>');
    expect(face).toContain("{priceShare} · {q.payoutMultiple.toFixed(1)}x payout");
    // An estimate says so in one word until the live pool is read.
    expect(face).toContain("{cover.indicative && (");
    expect(face).toContain("{ESTIMATE_WORD}");
    // States stay on the face: surge terms, why auto-renew stopped, the quote's own notes, the key's notices.
    for (const piece of ["{surgeNote &&", "{renewStopped}", "{quoteNotes}", "{activateKey}", "{keyNotices}", "{assetChips}", "{sandboxBadge}"]) expect(face, piece).toContain(piece);
  });

  it("flag off: the old layout, every line where it was", () => {
    const old = card.slice(card.indexOf(") : ( <> <header"));
    expect(old).toContain('<span className="label">Activate Liqback</span>');
    expect(old).toContain("You receive if touched");
    expect(old).toContain('<p className="mono mt-2 text-[11px] leading-relaxed text-ink-3">{mathLine}</p>');
    expect(old).toContain('<p className="mb-1 text-[12.5px] font-medium text-ink-2">{SETTLEMENT_LINE}</p>');
    expect(old).toContain("{PARAMETRIC_LINE}");
    expect(old).toContain("Simulated · demo · no margin check");
    expect(old).not.toContain("<details");
    expect(old).not.toContain("<InfoTip");
    expect(SETTLEMENT_LINE).toBe("Payout locks in on touch, claimable at settlement.");
    expect(PARAMETRIC_LINE).toBe("Liqback pays on a price touch (parametric), not on your account's liquidation event.");
  });

  it("the demo position's Simulated label has its tap, where no margin check is said", () => {
    const pos = read("src/components/PositionCard.tsx");
    expect(pos).toContain('{DECLUTTER_V2 && ( <InfoTip topic={TIPS.simulated.topic} title={TIPS.simulated.title} part="tip-simulated"> <span>{practiceBody(pos.side)}</span> <span data-part="margin-exempt">{NO_MARGIN_CHECK}</span> </InfoTip> )}');
  });
});

describe("§4.7: the one info component", () => {
  const tip = read("src/components/InfoTip.tsx");

  it("a named key that says whether it is open; its body is in the page only while open", () => {
    expect(tip).toContain("aria-label={label ?? `More about ${topic}`}");
    expect(tip).toContain("aria-expanded={open}");
    expect(tip).toContain("{open && ( <span id={id} role=\"note\" aria-label={title}");
  });

  it("a tap toggles it; Esc, a tap outside, another tip or the tour closes it; hover does nothing", () => {
    expect(tip).toContain("onClick={toggle}");
    expect(tip).toContain('if (e.key !== "Escape") return;');
    expect(tip).toContain("if (!wrap.current?.contains(e.target as Node)) setOpen(false);");
    expect(tip).toContain("window.addEventListener(INFOTIP_CLOSE, close);");
    expect(tip).not.toMatch(/onMouseEnter|onPointerEnter|onMouseOver|:hover\]/);
    expect(read("src/components/tour/TourButton.tsx")).toMatch(/const start = useCallback\(\(\) => \{ \/\/[^{}]*closeInfoTips\(\);/);
  });

  it("a sheet under 768px, a popover from it up; ink only, and never the tour's attribute", () => {
    expect(tip).toContain("export const INFOTIP_SHEET_BELOW = 768;");
    expect(tip).toContain('data-sheet={pos ? undefined : "true"}');
    expect(tip).not.toMatch(/data-tour|bg-orange|text-orange|border-orange/);
  });
});

describe("§9: the tour and the guide follow the card", () => {
  it("tour step 4 points at the price and the key, and at Adjust for the choices", () => {
    const steps = read("src/components/tour/steps.ts");
    expect(steps).toContain('body: "Here is your price and your payout. Tap Activate Liqback. Want to change the window or trigger? Open Adjust.",');
    expect(steps).not.toContain("Pick a window (5m to 24h)");
  });

  it("the judge path no longer asks for a window pick: 5m is the default", () => {
    const guide = read("src/app/guide/guideContent.ts");
    expect(guide).toContain("todo: \"Tap “Try it now — no wallet needed”, then “Activate Liqback”, then simulate a wick on the demo position.\",");
    expect(guide).not.toContain("pick 5m Fast");
  });
});

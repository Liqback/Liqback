/**
 * Any position mode (src/config/any-position.ts, docs/ANY_POSITION.md): the checks on a typed-in position, the
 * position built from it, and the words said before purchase. The flag stays off in this build.
 */
import { describe, expect, it } from "vitest";
import { ANY_POSITION, ANY_POSITION_REFERENCE, MEASURED_GAPS, type MeasuredGap } from "../src/config/any-position";
import {
  EMPTY_DRAFT,
  NO_GAP_MEASURED,
  NOTHING_CHECKED,
  VENUE_CAN_DIFFER,
  basisBox,
  capLine,
  checkAnyPosition,
  declaredFromReceipt,
  declaredPosition,
  gapLines,
  paysIf,
  parseTyped,
  TOUCH_RULE,
  type AnyPositionDraft,
} from "../src/lib/any-position";
import { AGREE_RATIO, PERSIST_MS } from "../src/lib/engine/barrier";
import { LIQ_BUFFER, MAX_STRIKE_GAP, strikeBounds, strikeInBand } from "../src/lib/engine/strikes";

const draft = (over: Partial<AnyPositionDraft> = {}): AnyPositionDraft => ({ ...EMPTY_DRAFT, liq: "90", margin: "250", ...over });
const refusal = (r: ReturnType<typeof checkAnyPosition>) => {
  if (r.ok) throw new Error("expected a refusal");
  return r;
};

/** Words Liqback never uses (brand rules). */
const BANNED = [/\btoken/i, /airdrop/i, /\breward/i, /insurance/i, /guaranteed/i, /\binstant/i, /risk-free/i, /money is safe/i];
const clean = (s: string) => BANNED.filter((re) => re.test(s)).map(String);

describe("the switch", () => {
  it("is off in this build", () => {
    expect(ANY_POSITION.ENABLED).toBe(false);
  });
  it("caps a typed-in cover below the per-cover cap, and the pools typed-in asks may open", () => {
    expect(ANY_POSITION.MAX_PAYOUT_USDC).toBe(100);
    expect(ANY_POSITION.MAX_OPEN_POOLS).toBe(2);
  });
  it("has no measured gap yet, so none is shown", () => {
    expect(MEASURED_GAPS).toEqual([]);
  });
});

describe("parseTyped", () => {
  it.each([
    ["142.5", 142.5],
    ["$142.50", 142.5],
    ["1,234.5", 1234.5],
    [" 142 ", 142],
    [".5", 0.5],
  ])("reads %j", (t, v) => expect(parseTyped(t)).toBe(v));
  it.each(["", "abc", "1.2.3", "12abc", "-5", "1e5", "$"])("never guesses %j", (t) => expect(parseTyped(t)).toBeNull());
});

describe("checkAnyPosition", () => {
  it("passes a long whose line is 10% under the Phoenix mark, and names a strike the keeper would open", () => {
    const r = checkAnyPosition(draft(), 100, "15m");
    expect(r).toMatchObject({ ok: true, liqPrice: 90, marginUsd: 250, entryPrice: null, leverage: null });
    if (!r.ok) return;
    expect(r.distancePct).toBeCloseTo(10, 9);
    const { lo, hi } = strikeBounds("long", 90);
    expect(r.newPoolStrike).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(r.newPoolStrike).toBeLessThanOrEqual(hi + 1e-9);
    expect(strikeInBand("SOL", "long", 100, r.newPoolStrike, { duration: "15m", demo: false })).toBe(true);
  });

  it("passes a short whose line is above the mark", () => {
    const r = checkAnyPosition(draft({ side: "short", liq: "108" }), 100, "1h");
    expect(r).toMatchObject({ ok: true, liqPrice: 108 });
  });

  it("asks for the liquidation price, then for a number", () => {
    expect(refusal(checkAnyPosition(draft({ liq: " " }), 100, "15m"))).toEqual({ ok: false, field: "liq", reason: "Type your venue's liquidation price for this position." });
    expect(refusal(checkAnyPosition(draft({ liq: "ninety" }), 100, "15m"))).toMatchObject({ field: "liq", reason: "That is not a price. Type it as a number, like 142.50." });
    expect(refusal(checkAnyPosition(draft({ liq: "0" }), 100, "15m"))).toMatchObject({ field: "liq" });
  });

  it("asks for the margin, which cover % applies to", () => {
    expect(refusal(checkAnyPosition(draft({ margin: "" }), 100, "15m"))).toMatchObject({ field: "margin", reason: expect.stringMatching(/margin/) });
    expect(refusal(checkAnyPosition(draft({ margin: "lots" }), 100, "15m"))).toMatchObject({ field: "margin" });
  });

  it("refuses a long whose line is above the price, and says which side of the price it belongs on", () => {
    const r = refusal(checkAnyPosition(draft({ liq: "110" }), 100, "15m"));
    expect(r).toEqual({
      ok: false,
      field: "liq",
      reason: "A long is liquidated when the price falls, so its liquidation price is below the current price. $110.00 is above the Phoenix mark of $100.00. Check the side, or the price you typed.",
    });
  });

  it("refuses a short whose line is below the price", () => {
    const r = refusal(checkAnyPosition(draft({ side: "short", liq: "95" }), 100, "15m"));
    expect(r.reason).toMatch(/^A short is liquidated when the price rises, so its liquidation price is above the current price\. \$95\.00 is below the Phoenix mark of \$100\.00\./);
  });

  it("refuses a line the price is already at (inside the trigger's buffer)", () => {
    const r = refusal(checkAnyPosition(draft({ liq: "99.7" }), 100, "15m"));
    expect(r.field).toBe("liq");
    expect(r.reason).toMatch(/within 0\.5% of the Phoenix mark \(\$100\.00\)/);
    expect(LIQ_BUFFER).toBe(0.005);
  });

  it("refuses a line too close for any live pool (the 1% halt zone), in the trader's terms", () => {
    const r = refusal(checkAnyPosition(draft({ liq: "99.2" }), 100, "15m"));
    expect(r.reason).toBe("$99.20 is too close to the Phoenix mark ($100.00): a cover's trigger must sit more than 1% from the price, where pools sell no cover.");
  });

  it("refuses a 5-minute window when the trigger would sit under 1.5% away, and passes 15 minutes", () => {
    const five = refusal(checkAnyPosition(draft({ liq: "98.3" }), 100, "5m"));
    expect(five.reason).toBe("A 5-minute cover needs its trigger at least 1.5% from the Phoenix mark ($100.00), and yours would be closer. Pick a 15m or longer window.");
    expect(checkAnyPosition(draft({ liq: "98.3" }), 100, "15m").ok).toBe(true);
  });

  it("refuses a line more than 15% away, with the distance", () => {
    const r = refusal(checkAnyPosition(draft({ liq: "80" }), 100, "24h"));
    expect(r.reason).toBe(
      "$80.00 is 20.0% from the Phoenix mark ($100.00). Cover is sold on liquidation prices up to 15% away: further than that, a window of 24 hours or less is very unlikely to reach it.",
    );
  });

  it("says when there is no Phoenix price to check against, and checks nothing else against a missing one", () => {
    const r = refusal(checkAnyPosition(draft(), null, "15m"));
    expect(r.field).toBe("price");
    expect(r.reason).toMatch(/no live Phoenix price for SOL right now/);
  });

  it("checks the optional entry and leverage only when typed", () => {
    expect(checkAnyPosition(draft({ entry: "", leverage: "" }), 100, "15m").ok).toBe(true);
    expect(refusal(checkAnyPosition(draft({ entry: "85" }), 100, "15m"))).toMatchObject({ field: "entry", reason: expect.stringMatching(/A long is liquidated below its entry/) });
    expect(refusal(checkAnyPosition(draft({ side: "short", liq: "108", entry: "110" }), 100, "15m"))).toMatchObject({ field: "entry" });
    expect(refusal(checkAnyPosition(draft({ leverage: "0.5" }), 100, "15m"))).toMatchObject({ field: "leverage" });
    expect(refusal(checkAnyPosition(draft({ leverage: "5000" }), 100, "15m"))).toMatchObject({ field: "leverage" });
    expect(checkAnyPosition(draft({ entry: "101", leverage: "10x" }), 100, "15m")).toMatchObject({ ok: true, entryPrice: 101, leverage: 10 });
  });

  it("never says a banned word, in any refusal", () => {
    const cases: [AnyPositionDraft, number | null, "5m" | "15m" | "24h"][] = [
      [draft({ liq: "" }), 100, "15m"],
      [draft({ liq: "x" }), 100, "15m"],
      [draft({ margin: "" }), 100, "15m"],
      [draft({ margin: "x" }), 100, "15m"],
      [draft({ entry: "85" }), 100, "15m"],
      [draft({ leverage: "0" }), 100, "15m"],
      [draft(), null, "15m"],
      [draft({ liq: "110" }), 100, "15m"],
      [draft({ liq: "99.7" }), 100, "15m"],
      [draft({ liq: "99.2" }), 100, "15m"],
      [draft({ liq: "98.3" }), 100, "5m"],
      [draft({ liq: "80" }), 100, "24h"],
    ];
    for (const [d, spot, w] of cases) expect(clean(refusal(checkAnyPosition(d, spot, w)).reason)).toEqual([]);
  });
});

describe("declaredPosition", () => {
  it("carries only what was typed and the live price, marked as typed in", () => {
    const p = declaredPosition({ symbol: "ETH", side: "short", liqPrice: 3300, marginUsd: 200, entryPrice: null, leverage: null }, { mark: 3000, oracle: 2999 });
    expect(p).toMatchObject({
      id: "declared:ETH:short",
      source: "declared",
      authority: "declared",
      symbol: "ETH",
      side: "short",
      collateralUsd: 200,
      entryPrice: 0,
      leverage: 0,
      liqPrice: 3300,
      markPrice: 3000,
      oraclePrice: 2999,
      sizeBase: 0,
      unrealizedPnlUsd: 0,
    });
    expect(p.distanceToLiqPct).toBeCloseTo(10, 9);
    expect(p.marginShared).toBeUndefined();
  });

  it("works out size from entry and leverage when both are typed", () => {
    const p = declaredPosition({ symbol: "SOL", side: "long", liqPrice: 90, marginUsd: 100, entryPrice: 100, leverage: 10 }, { mark: 95, oracle: 95 });
    expect(p.sizeBase).toBeCloseTo(10, 9);
    expect(p.notionalUsd).toBeCloseTo(950, 9);
    expect(p.unrealizedPnlUsd).toBeCloseTo(-50, 9);
  });

  it("is drawn again from its receipt, as bought; never from another kind of receipt", () => {
    const r = { positionSource: "declared", symbol: "SOL" as const, side: "long" as const, collateralUsd: 250, leverage: 0, liqPrice: 90 };
    expect(declaredFromReceipt(r, { mark: 100, oracle: 100 })).toMatchObject({ source: "declared", liqPrice: 90, collateralUsd: 250, recorded: "as-bought" });
    expect(declaredFromReceipt({ ...r, positionSource: "phoenix-live" }, { mark: 100, oracle: 100 })).toBeNull();
    expect(declaredFromReceipt(r, null)).toBeNull();
  });
});

describe("the words before purchase", () => {
  it("name the pool's own trigger, how far ahead of the price typed it sits, and the window", () => {
    expect(paysIf({ symbol: "SOL", side: "long", strike: 90.5, liqPrice: 90 })).toBe(
      "Pays if the Phoenix price falls to $90.50 before the window ends. That trigger is 0.6% above the $90.00 you typed, so it can pay before your price is reached.",
    );
    expect(paysIf({ symbol: "SOL", side: "short", strike: 107.46, liqPrice: 108 })).toBe(
      "Pays if the Phoenix price rises to $107.46 before the window ends. That trigger is 0.5% below the $108.00 you typed, so it can pay before your price is reached.",
    );
  });

  it("before a trigger is known, say where it will sit, from the keeper's own band", () => {
    expect(paysIf({ symbol: "SOL", side: "long", strike: null, liqPrice: 90 })).toBe(
      "Pays if the Phoenix price falls to the cover's trigger before the window ends. The trigger is set 0.5% to 1.5% above the liquidation price you typed.",
    );
    expect([LIQ_BUFFER, MAX_STRIKE_GAP]).toEqual([0.005, 0.015]);
  });

  it("never say the payout waits for the mark alone, or for the price typed", () => {
    for (const s of [paysIf({ symbol: "SOL", side: "long", strike: 90.5, liqPrice: 90 }), paysIf({ symbol: "BTC", side: "short", strike: null, liqPrice: 99_000 })]) {
      expect(s).not.toMatch(/touches your price|mark price touches/);
    }
  });

  it("say the touch rule in plain words, from the keeper's constants: the mark, or two of three feeds", () => {
    expect([AGREE_RATIO, PERSIST_MS]).toEqual([0.003, 2_000]);
    expect(TOUCH_RULE).toBe(
      "What counts as reaching it: the Phoenix mark at or past the trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth at or past it within 0.3% of each other, so it can pay even if the mark alone does not get there. Either has to hold for two readings at least 2 s apart.",
    );
    expect(VENUE_CAN_DIFFER).toBe("Your venue's price can differ, so you could be liquidated without a payout, or get a payout without being liquidated.");
  });

  it("show no figure for the gap while none is measured", () => {
    expect(gapLines("SOL")).toEqual([NO_GAP_MEASURED]);
    expect(NO_GAP_MEASURED).not.toMatch(/\d/);
  });

  it("show a measured gap with where it came from, for its own asset only", () => {
    const g: MeasuredGap = { venue: "Venue X", symbol: "BTC", medianPct: 0.031, p99Pct: 0.42, source: "data/gaps.json", period: "Dec 1 to Dec 7 2026" };
    expect(gapLines("BTC", [g])).toEqual([
      "Measured gap between the Phoenix mark and Venue X for BTC: typically 0.03%, 0.42% at the 99th percentile (Dec 1 to Dec 7 2026; data/gaps.json).",
    ]);
    expect(gapLines("SOL", [g])).toEqual([NO_GAP_MEASURED]);
  });

  it("build the whole box in order, and use no banned word anywhere", () => {
    const b = basisBox({ symbol: "SOL", side: "long", strike: 90.5, liqPrice: 90 });
    expect(b.pays).toBe(paysIf({ symbol: "SOL", side: "long", strike: 90.5, liqPrice: 90 }));
    expect(b.differs).toBe(VENUE_CAN_DIFFER);
    expect(b.gaps).toEqual([NO_GAP_MEASURED]);
    expect(b.rule).toBe(TOUCH_RULE);
    const all = [b.pays, paysIf({ symbol: "ETH", side: "short", strike: null, liqPrice: 3300 }), b.differs, ...b.gaps, b.rule, NOTHING_CHECKED, capLine(), ANY_POSITION_REFERENCE.name];
    for (const s of all) expect(clean(s)).toEqual([]);
    expect(capLine()).toBe("A typed-in position's cover pays at most 100 mUSDC (test money on devnet), whatever margin you type.");
  });
});

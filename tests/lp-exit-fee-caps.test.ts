/**
 * LP levers 4 (EXIT_FEE) and 5 (CORRELATED_CAPS), with both OFF as built: the pure math, the copy, and proof that
 * the sell-back gate is today's. The levers switched on are tested in tests/lp-levers-on.test.ts.
 */
import { describe, expect, it } from "vitest";
import { LP_LEVERS } from "../src/config/lp-levers";
import { sellBackGate } from "../src/lib/engine/cover-value";
import { exitFeeLine, exitTerms, holdLine } from "../src/lib/engine/exit-fee";
import { correlatedCapCheck, correlatedCapRefusal } from "../src/lib/risk/correlated-caps";
import type { PolicyStatus } from "../src/lib/types";

const BANNED = [/\btoken/i, /airdrop/i, /\breward/i, /insurance/i, /guaranteed/i, /\binstant/i, /risk-free/i, /money is safe/i];
const clean = (s: string) => BANNED.filter((re) => re.test(s)).map(String);
const P = { MIN_HOLD_SECS: 120, FEE_BPS: 300, FEE_DECAY_SECS: 900 };

describe("LP lever 4: early sell-back terms (pure)", () => {
  it("is off by default", () => {
    expect(LP_LEVERS.EXIT_FEE.ENABLED).toBe(false);
  });

  it("holds for MIN_HOLD_SECS, then the fee falls in a straight line to nothing", () => {
    const v = 10_000_000; // $10
    expect(exitTerms({ boughtAt: 1000, now: 1000, valueRaw: v }, P)).toEqual({ holdLeftSecs: 120, feeBps: 300, feeRaw: 300_000, netRaw: 9_700_000 });
    expect(exitTerms({ boughtAt: 1000, now: 1120, valueRaw: v }, P)).toMatchObject({ holdLeftSecs: 0, feeBps: 260, feeRaw: 260_000 });
    expect(exitTerms({ boughtAt: 1000, now: 1450, valueRaw: v }, P)).toMatchObject({ feeBps: 150, feeRaw: 150_000, netRaw: 9_850_000 });
    expect(exitTerms({ boughtAt: 1000, now: 1900, valueRaw: v }, P)).toMatchObject({ feeBps: 0, feeRaw: 0, netRaw: v });
    expect(exitTerms({ boughtAt: 1000, now: 99_999, valueRaw: v }, P)).toMatchObject({ holdLeftSecs: 0, feeRaw: 0 });
  });

  it("never takes more than the value, never goes negative, survives bad input", () => {
    expect(exitTerms({ boughtAt: 1000, now: 1000, valueRaw: 1 }, P)).toMatchObject({ feeRaw: 0, netRaw: 1 });
    expect(exitTerms({ boughtAt: 1000, now: 1000, valueRaw: -5 }, P)).toMatchObject({ feeRaw: 0, netRaw: 0 });
    expect(exitTerms({ boughtAt: Number.NaN, now: 1000, valueRaw: 1_000_000 }, P)).toMatchObject({ holdLeftSecs: 120, feeBps: 300 });
    // A clock behind the purchase reads as "just bought", not as a negative hold.
    expect(exitTerms({ boughtAt: 2000, now: 1000, valueRaw: 1_000_000 }, P)).toMatchObject({ holdLeftSecs: 120, feeBps: 300 });
  });

  it("its words say the numbers the code uses, with no banned word", () => {
    const t = exitTerms({ boughtAt: 0, now: 450, valueRaw: 12_340_000 });
    const line = exitFeeLine(t)!;
    expect(line).toContain(`${t.feeBps / 100}%`);
    expect(line).toContain(`$${(t.feeRaw / 1e6).toFixed(2)}`);
    expect(line).toContain(`${LP_LEVERS.EXIT_FEE.FEE_DECAY_SECS / 60} minutes`);
    expect(exitFeeLine(exitTerms({ boughtAt: 0, now: 10_000, valueRaw: 12_340_000 }))).toBeNull();
    const hold = holdLine(45);
    expect(hold).toContain(`${LP_LEVERS.EXIT_FEE.MIN_HOLD_SECS / 60} min`);
    expect(hold).toContain("45 s");
    expect(clean(line)).toEqual([]);
    expect(clean(hold)).toEqual([]);
  });

  it("off: the sell-back gate ignores how long the cover was held", () => {
    const base = { status: "active" as PolicyStatus, ownsWallet: true, secondsLeft: 200, pool: { closed: null } };
    expect(sellBackGate({ ...base, heldSecs: 0 })).toEqual({ ok: true });
    expect(sellBackGate({ ...base, heldSecs: 5 })).toEqual(sellBackGate(base));
  });
});

describe("LP lever 5: correlated-touch caps (pure)", () => {
  const p = { ASSET_SIDE_FRAC_OF_BOOST: 0.5, SIDE_ALL_ASSETS_FRAC_OF_BOOST: 0.9 };

  it("is off by default", () => {
    expect(LP_LEVERS.CORRELATED_CAPS.ENABLED).toBe(false);
  });

  it("caps one asset and side at its share of Boost", () => {
    const out = { SOL: { long: 400, short: 0 } };
    expect(correlatedCapCheck({ symbol: "SOL", side: "long", payoutUsdc: 100, outstanding: out, boostUsdc: 1000 }, p)).toEqual({ ok: true });
    const c = correlatedCapCheck({ symbol: "SOL", side: "long", payoutUsdc: 100.01, outstanding: out, boostUsdc: 1000 }, p);
    expect(c).toEqual({ ok: false, which: "asset-side", limitUsdc: 500, usedUsdc: 400, roomUsdc: 100 });
    // The other side and the other assets are not this cap's business.
    expect(correlatedCapCheck({ symbol: "SOL", side: "short", payoutUsdc: 450, outstanding: out, boostUsdc: 1000 }, p)).toEqual({ ok: true });
  });

  it("caps one side across every asset at its share of Boost", () => {
    const out = { SOL: { long: 400, short: 0 }, BTC: { long: 300, short: 50 }, ETH: { long: 150, short: 0 } };
    expect(correlatedCapCheck({ symbol: "ETH", side: "long", payoutUsdc: 50, outstanding: out, boostUsdc: 1000 }, p)).toEqual({ ok: true });
    expect(correlatedCapCheck({ symbol: "ETH", side: "long", payoutUsdc: 51, outstanding: out, boostUsdc: 1000 }, p)).toMatchObject({ ok: false, which: "side-all-assets", limitUsdc: 900, usedUsdc: 850 });
    expect(correlatedCapCheck({ symbol: "ETH", side: "short", payoutUsdc: 400, outstanding: out, boostUsdc: 1000 }, p)).toEqual({ ok: true });
  });

  it("no Boost, no new cover; bad numbers count as nothing", () => {
    expect(correlatedCapCheck({ symbol: "SOL", side: "long", payoutUsdc: 1, outstanding: {}, boostUsdc: 0 }, p).ok).toBe(false);
    expect(correlatedCapCheck({ symbol: "SOL", side: "long", payoutUsdc: 1, outstanding: { SOL: { long: Number.NaN, short: -4 } }, boostUsdc: 10 }, p).ok).toBe(true);
  });

  it("the refusal says the cap's share and the room left, with no banned word", () => {
    const a = correlatedCapCheck({ symbol: "SOL", side: "long", payoutUsdc: 200, outstanding: { SOL: { long: 400, short: 0 } }, boostUsdc: 1000 }, p);
    const s = correlatedCapRefusal(a, "SOL", "long", p)!;
    expect(s).toContain("50% of the Boost tranche");
    expect(s).toContain("$100.00");
    const b = correlatedCapCheck({ symbol: "ETH", side: "short", payoutUsdc: 10, outstanding: { SOL: { long: 0, short: 450 }, BTC: { long: 0, short: 450 } }, boostUsdc: 1000 }, p);
    const t = correlatedCapRefusal(b, "ETH", "short", p)!;
    expect(t).toMatch(/^Short cover across SOL, BTC and ETH/);
    expect(t).toContain("90% of the Boost tranche");
    expect(t).not.toContain("still fits");
    expect(correlatedCapRefusal({ ok: true }, "SOL", "long", p)).toBeNull();
    expect(clean(s)).toEqual([]);
    expect(clean(t)).toEqual([]);
  });
});

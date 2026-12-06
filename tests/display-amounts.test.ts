import { describe, expect, it } from "vitest";
import { OVERFILL_ALLOWANCE, policyTotals, shareAmountCeiling } from "@/lib/engine/guards";

describe("shareAmountCeiling: the largest payout one wallet can honestly hold in a pool", () => {
  it("lets a real fill that landed a hair over the cap read as it is", () => {
    // Seen on devnet: a $500 policy filled as 500.29 YES; the preview used to print $500.00.
    expect(shareAmountCeiling(500)).toBe(505);
    expect(500.29).toBeLessThanOrEqual(shareAmountCeiling(500));
  });

  it("still holds a made-up amount to the cap", () => {
    expect(Math.min(9_999_999, shareAmountCeiling(500))).toBe(505);
    expect(OVERFILL_ALLOWANCE).toBeLessThanOrEqual(0.01);
  });

  it("follows the keeper's cap, to the cent", () => {
    expect(shareAmountCeiling(250)).toBe(252.5);
    expect(shareAmountCeiling(333.33)).toBe(336.66);
  });

  it("a missing or nonsense cap allows nothing", () => {
    expect(shareAmountCeiling(0)).toBe(0);
    expect(shareAmountCeiling(-5)).toBe(0);
    expect(shareAmountCeiling(Number.NaN)).toBe(0);
    expect(shareAmountCeiling(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("policyTotals: premiums, payouts and net agree to the cent", () => {
  it("the net is the difference of the two figures shown, not of the raw sums", () => {
    // Seen on devnet: premium 19.034, payout 500.288. Shown as $19.03 and $500.29, with a net of $481.25.
    const t = policyTotals([{ premiumRaw: 19_034_000, proceedsRaw: 500_288_000 }]);
    expect(t.paid).toBe(19.03);
    expect(t.received).toBe(500.29);
    expect(t.net).toBe(481.26);
    expect(Math.round((t.received - t.paid) * 100)).toBe(Math.round(t.net * 100));
  });

  it("adds every policy, and a policy that has paid nothing yet counts as zero received", () => {
    const t = policyTotals([
      { premiumRaw: 10_930_000, proceedsRaw: 250_210_000 },
      { premiumRaw: 19_030_000 },
      { premiumRaw: 5_270_000, proceedsRaw: null },
    ]);
    expect(t.paid).toBe(35.23);
    expect(t.received).toBe(250.21);
    expect(t.net).toBe(214.98);
  });

  it("a losing book is negative, and an empty one is zero", () => {
    expect(policyTotals([{ premiumRaw: 24_440_000 }])).toEqual({ paid: 24.44, received: 0, net: -24.44 });
    expect(policyTotals([])).toEqual({ paid: 0, received: 0, net: 0 });
  });

  it("holds for any pair of amounts: shown net = shown received − shown paid", () => {
    for (let i = 0; i < 500; i++) {
      const premiumRaw = 1_000_000 + ((i * 7_919_003) % 40_000_000);
      const proceedsRaw = 50_000_000 + ((i * 104_729_017) % 460_000_000);
      const t = policyTotals([{ premiumRaw, proceedsRaw }]);
      expect(Math.round(t.net * 100)).toBe(Math.round(t.received * 100) - Math.round(t.paid * 100));
    }
  });
});

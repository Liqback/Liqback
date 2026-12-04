import { describe, expect, it } from "vitest";
import { policyBar } from "@/lib/engine/policy";
import { HEADER_GAP, offScreen, scrollYBelowHeader } from "@/lib/viewport";

// A 390x844 phone with the 110px pinned bar, as measured in the walk.
const SCREEN = 844;
const HEADER = 110;

describe("offScreen: is the chart where the trader can see it?", () => {
  it("a box between the header and the bottom edge is on screen", () => {
    expect(offScreen({ top: 122, bottom: 422 }, SCREEN, HEADER)).toBe(false);
    expect(offScreen({ top: HEADER, bottom: SCREEN }, SCREEN, HEADER)).toBe(false);
  });

  it("a box above the screen, or tucked under the pinned header, is not", () => {
    // Where the chart was when the wick key was tapped on a phone: a screen above.
    expect(offScreen({ top: -640, bottom: -340 }, SCREEN, HEADER)).toBe(true);
    expect(offScreen({ top: 60, bottom: 360 }, SCREEN, HEADER)).toBe(true);
    expect(offScreen({ top: HEADER - 1, bottom: 400 }, SCREEN, HEADER)).toBe(true);
  });

  it("a box cut off by the bottom edge is not", () => {
    expect(offScreen({ top: 700, bottom: 1000 }, SCREEN, HEADER)).toBe(true);
    expect(offScreen({ top: 900, bottom: 1200 }, SCREEN, HEADER)).toBe(true);
  });
});

describe("scrollYBelowHeader: where the page goes to show it", () => {
  it("puts the box's top a small gap under the header", () => {
    const scrollY = 1790;
    const box = { top: -640, bottom: -340 };
    const y = scrollYBelowHeader(box, scrollY, HEADER);
    // After the move the box's top is at (old top) - (distance scrolled).
    expect(box.top - (y - scrollY)).toBe(HEADER + HEADER_GAP);
  });

  it("leaves room under a 300px chart for the result on a phone", () => {
    const y = scrollYBelowHeader({ top: 900, bottom: 1200 }, 0, HEADER);
    const chartBottom = 1200 - y;
    expect(chartBottom).toBe(HEADER + HEADER_GAP + 300);
    expect(SCREEN - chartBottom).toBeGreaterThan(200);
  });

  it("never asks for a position above the top of the page", () => {
    expect(scrollYBelowHeader({ top: 20, bottom: 320 }, 0, HEADER)).toBe(0);
  });
});

describe("policyBar: what the phone's fixed bar says about a policy in play", () => {
  const p = { payout: "$500.42", symbol: "SOL", strike: "$63.89", countdown: "04:12", touched: false, ownsWallet: true };

  it("armed: what it pays, on what, and how long is left", () => {
    expect(policyBar("active", p)).toEqual({ headline: "Armed · pays $500.42", sub: "if SOL touches $63.89 · 04:12 left", action: "view" });
  });

  it("touched: the locked payout and when the claim opens", () => {
    expect(policyBar("triggered", { ...p, touched: true })).toEqual({
      headline: "Payout locked · +$500.42",
      sub: "claim opens in 04:12",
      action: "view",
    });
  });

  it("window closed: a touched policy keeps its payout in view, an untouched one promises nothing", () => {
    expect(policyBar("settling", { ...p, touched: true })?.headline).toBe("Payout locked · +$500.42");
    const untouched = policyBar("settling", p);
    expect(untouched?.headline).toBe("Window closed");
    expect(untouched?.headline).not.toContain("$");
    expect(untouched?.action).toBe("view");
  });

  it("claimable: the claim itself is in the bar, but only for the wallet that holds the cover", () => {
    expect(policyBar("claimable", { ...p, touched: true })).toEqual({ headline: "+$500.42 ready", sub: "resolved YES on-chain", action: "claim" });
    expect(policyBar("claimable", { ...p, touched: true, ownsWallet: false })).toEqual({
      headline: "+$500.42 ready",
      sub: "another wallet holds this cover",
      action: "view",
    });
  });

  it("a claim made from the bar is confirmed there, since the policy itself is off screen", () => {
    expect(policyBar("claimed", { ...p, touched: true, justClaimed: true })).toEqual({
      headline: "+$500.42 claimed",
      sub: "paid to your wallet",
      action: "view",
    });
    // The flag is about the claim that just landed: it changes nothing while the claim is still open.
    expect(policyBar("claimable", { ...p, touched: true, justClaimed: true })?.action).toBe("claim");
  });

  it("nothing left to wait for or press: no bar", () => {
    expect(policyBar("claimed", p)).toBeNull();
    expect(policyBar("expired", p)).toBeNull();
    expect(policyBar("exited", p)).toBeNull();
  });
});

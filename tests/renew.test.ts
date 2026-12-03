import { describe, expect, it } from "vitest";
import { RENEW_BLOCKER_GRACE_SECS, RENEW_MAX_WAIT_SECS, renewDecision } from "@/lib/engine/renew";

const base = { blocker: null, waitedSecs: 3, premiumUsdc: 10, ready: true, maxPremiumUsdc: 15 };
const STALE = "The SOL price is 34s old: Phoenix has stopped answering. Nothing is priced or armed against a stale price; this resumes by itself.";

describe("auto-renew: what happens while waiting to rebuy", () => {
  it("buys as soon as the same cover is quoted within the limit", () => {
    expect(renewDecision(base)).toEqual({ action: "buy" });
    expect(renewDecision({ ...base, premiumUsdc: 15 })).toEqual({ action: "buy" });
    expect(renewDecision({ ...base, maxPremiumUsdc: null, premiumUsdc: 400 })).toEqual({ action: "buy" });
  });

  it("a price feed that is briefly stale does not end auto-renew (regression: it used to stop on the first blocker)", () => {
    expect(renewDecision({ ...base, blocker: STALE, premiumUsdc: null })).toEqual({ action: "wait" });
    expect(renewDecision({ ...base, blocker: STALE, waitedSecs: RENEW_BLOCKER_GRACE_SECS - 1 })).toEqual({ action: "wait" });
    // The feed came back inside the grace period: the renewal goes through.
    expect(renewDecision({ ...base, blocker: null, waitedSecs: 40 })).toEqual({ action: "buy" });
  });

  it("a blocker that outlasts the grace period stops it and says why", () => {
    const d = renewDecision({ ...base, blocker: STALE, waitedSecs: RENEW_BLOCKER_GRACE_SECS });
    expect(d).toEqual({ action: "stop", note: `Auto-renew stopped: ${STALE}` });
  });

  it("waits for the quote and for the wallet, but never forever", () => {
    expect(renewDecision({ ...base, premiumUsdc: null })).toEqual({ action: "wait" });
    expect(renewDecision({ ...base, ready: false })).toEqual({ action: "wait" });
    const d = renewDecision({ ...base, premiumUsdc: null, waitedSecs: RENEW_MAX_WAIT_SECS });
    expect(d.action).toBe("stop");
    expect(d.action === "stop" && d.note).toMatch(/You are not covered/);
  });

  it("never pays more than the trader's ceiling", () => {
    const d = renewDecision({ ...base, premiumUsdc: 15.01 });
    expect(d).toEqual({
      action: "stop",
      note: "Auto-renew paused: this cover now costs $15.01, above your $15.00 limit (1.5x the first premium).",
    });
  });

  it("a blocker wins over a quote that is still on screen", () => {
    expect(renewDecision({ ...base, blocker: STALE, waitedSecs: 200, premiumUsdc: 10 }).action).toBe("stop");
  });
});

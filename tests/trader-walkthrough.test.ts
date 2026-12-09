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

describe("5. nothing reads paid until the claim lands", () => {
  it("says the payout is locked, how much and when, until the claim; paid after", async () => {
    const { POLICY_STEPS, receiptHeadline, receiptLine } = await import("@/lib/policy-face");
    expect(POLICY_STEPS).toEqual(["Arm", "Wick", "Claim"]);
    expect(receiptHeadline({ claimed: false, movePct: null })).toBe("Your payout is locked.");
    expect(receiptHeadline({ claimed: false, movePct: 4 })).toBe("Your payout is locked.");
    expect(receiptHeadline({ claimed: true, movePct: null })).toBe("Your liquidation just paid you.");
    expect(receiptHeadline({ claimed: true, movePct: 4 })).toBe("The wick just paid you.");
    expect(receiptLine({ claimed: false, payoutUsdc: 500.42, secsLeft: 306, simulated: true })).toBe(
      "$500.42 is yours to claim when the window closes, in 05:06. This was a simulated wick on a sandbox pool; the purchase, the keeper's resolution and the claim are real devnet transactions.",
    );
    expect(receiptLine({ claimed: false, payoutUsdc: 499.6, secsLeft: -3, simulated: false })).toBe(
      "$499.60 is yours to claim once the keeper settles the pool. The keeper recorded the touch from Phoenix prices and published the proof receipt on-chain.",
    );
    expect(receiptLine({ claimed: true, payoutUsdc: 500, secsLeft: 0, simulated: true })).toMatch(/^You claimed \$500\.00\. This was a simulated wick/);
    const view = read("src/components/ProtectView.tsx");
    expect(view).toMatch(/receiptHeadline\(\{ claimed: policyView\.status === "claimed"/);
    expect(view).not.toMatch(/"Your liquidation just paid you\."/);
  });
});

describe("7 and 12. the pause reason is said once, and a stale price is not called volatility", async () => {
  const { measuringWords, regimeRefusal, staleOf, staleReason, takeMeasuring, unmeasuredRefusal } = await import("@/lib/risk/regime");
  const { pauseLine } = await import("@/lib/risk/panel");
  const { cashoutHaltLine } = await import("@/config/cashout");
  const SETTLE = "Covers already bought keep tracking and settle as usual.";

  it("12: a stale feed says what is missing and that it resumes by itself", () => {
    expect(staleOf(staleReason("SOL", 35.4))).toEqual({ symbol: "SOL", ageSecs: 35 });
    expect(regimeRefusal("SOL", { regime: "CRISIS", reason: staleReason("SOL", 35) })).toBe(
      `New SOL cover is paused: Phoenix's SOL price is 35 s old. It resumes by itself when the price is fresh. ${SETTLE}`,
    );
    const vol = regimeRefusal("SOL", { regime: "CRISIS", reason: "SOL moved 6.2% within 5 minutes." });
    expect(vol).toMatch(/^New SOL cover is paused \(market volatility\): SOL moved/);
    expect(staleOf("SOL moved 6.2% within 5 minutes.")).toBeNull();
  });

  it("12: the Pause row keeps a stale asset out of the circuit-breaker sentence", () => {
    const reason = staleReason("SOL", 35);
    const halt = regimeRefusal("SOL", { regime: "CRISIS", reason });
    const line = pauseLine({ haltReason: halt, risk: { SOL: { regime: "CRISIS", regimeReason: reason } } as never });
    expect(line).toBe(`New SOL cover is paused: Phoenix's SOL price is 35 s old. It resumes by itself when the price is fresh. ${SETTLE}`);
    expect(line).not.toMatch(/too fast|volatility/);
  });

  it("7: three measuring sentences become one, with the longest wait", () => {
    const now = 1_000_000;
    const view = (left: number) => ({ regime: null, measuringUntil: now + left });
    const halt = [unmeasuredRefusal("SOL", view(230), now), unmeasuredRefusal("BTC", view(170), now), unmeasuredRefusal("ETH", view(40), now)].join(" ");
    expect(takeMeasuring(halt)).toEqual({ found: 3, leftMins: 4, rest: "" });
    const line = pauseLine({ haltReason: halt, risk: {} });
    expect(line).toBe(`New cover is paused for SOL, BTC and ETH: the keeper restarted and is measuring volatility (about 4 min left). ${SETTLE}`);
    expect(line!.match(/settle as usual/g)).toHaveLength(1);
    // Other words the keeper said stay, once.
    expect(pauseLine({ haltReason: `${measuringWords("SOL")} Keeper SOL is under its reserve.`, risk: {} })).toBe(
      `New cover is paused for SOL: the keeper restarted and is measuring volatility. ${SETTLE} Keeper SOL is under its reserve.`,
    );
    expect(takeMeasuring(unmeasuredRefusal("SOL", view(30), now)!).leftMins).toBe(0);
  });

  it("7: Cash-Out says one line and puts the reason behind an info tap; the pause text has no orange underline", () => {
    expect(cashoutHaltLine(measuringWords("SOL", " (about 4 min left)"))).toBe("New cover is paused for a few minutes. Selling back still works.");
    expect(cashoutHaltLine("Cover sales are paused on this deployment.")).toBe("New cover is paused right now. Selling back still works.");
    const panel = read("src/components/CashOutPanel.tsx");
    expect(panel).toMatch(/\{cashoutHaltLine\(risk\.haltReason\)\}/);
    expect(panel).toMatch(/<InfoTip topic="the pause"/);
    expect(panel).not.toMatch(/New cover is paused\{risk\.haltReason/);
    const rules = read("src/components/RiskRules.tsx");
    expect(rules).toMatch(/r\.key === "pause" && r\.tone === "warn" \? PAUSE_TEXT/);
    expect(rules).toMatch(/const PAUSE_TEXT = "text-ink border-l-2 border-orange pl-2"/);
  });
});

describe("8. Cash-Out frames the value against what was paid, in a trader's words", async () => {
  const { cashoutConfirmLine, cashoutKeepLine, cashoutValueLine, signedUsd } = await import("@/config/cashout");

  it("says paid, returns, the difference and why", () => {
    expect(cashoutValueLine({ paidUsd: 19.03, valueUsd: 18.27, chancePct: 4.5, symbol: "SOL", strike: "$58.22", ends: "8:09 PM CST" })).toBe(
      "You paid $19.03. Selling now returns $18.27 (\u2212$0.76): the pool prices the 4.5% chance SOL still touches $58.22 before 8:09 PM CST, less a 2% fee.",
    );
    expect(signedUsd(0.004)).toBe("$0.00");
    expect(signedUsd(0.12)).toBe("+$0.12");
  });

  it("keep and confirm lines carry the real figures, and no desk words", () => {
    expect(cashoutKeepLine({ payoutUsd: 500.29, symbol: "SOL", strike: "$58.22" })).toBe("Or keep it: it pays $500.29 if SOL touches $58.22 before the window closes.");
    expect(cashoutConfirmLine({ valueUsd: 18.27, minUsd: 18.09, slipPct: 1 })).toBe(
      "Sell back for $18.27? You get at least $18.09 (the price can move 1% before it lands). This cannot be undone.",
    );
    const panel = read("src/components/CashOutPanel.tsx");
    expect(panel).not.toMatch(/>\s*market-implied|slippage floor, re-quoted|CASHOUT_COPY\.keepLine/);
    expect(panel).toMatch(/paidUsd: policy\.premiumRaw \/ 1_000_000/);
  });
});

describe("6. an unfunded wallet sees why before tapping, and one orange key gets the funds", async () => {
  const { FUND_FIRST_LABEL, fundsFirst, fundsFirstLine } = await import("@/lib/funding");

  it("the key gets test funds first while the wallet holds less than the cover costs", () => {
    expect(FUND_FIRST_LABEL).toBe("Get test funds to activate");
    expect(fundsFirst({ lowFunds: true, unfunded: false, busy: false, held: false })).toBe(true);
    expect(fundsFirst({ lowFunds: false, unfunded: true, busy: false, held: false })).toBe(true);
    expect(fundsFirst({ lowFunds: false, unfunded: false, busy: false, held: false })).toBe(false);
    expect(fundsFirst({ lowFunds: true, unfunded: false, busy: true, held: false })).toBe(false);
    expect(fundsFirst({ lowFunds: true, unfunded: false, busy: false, held: true })).toBe(false);
  });

  it("says why before any tap, in mUSDC, zero as zero", () => {
    expect(fundsFirstLine(0, 19.03)).toBe("This wallet holds 0.00 mUSDC and this cover costs 19.03 mUSDC. Test funds are free on devnet.");
    expect(fundsFirstLine(null, 19.03)).toBe("This wallet has no test funds yet and this cover costs 19.03 mUSDC. Test funds are free on devnet.");
  });

  it("the card wires it: one key, the notices step aside", () => {
    const card = read("src/components/CoverCard.tsx");
    expect(card).toMatch(/const onActivate = fundFirst \? fundTap/);
    expect(card).toMatch(/<FundingNotice part="wallet-funding" className="mt-3" retry keyAbove=\{fundFirst\} \/>/);
    expect(card).toMatch(/<TestFundsOffer variant="card" part="cover-test-funds" className="mt-3" keyAbove=\{fundFirst\} \/>/);
    expect(card).toMatch(/data-part="funds-first"/);
    expect(read("src/components/FundingNotice.tsx")).toMatch(/\(n\.offerFallback \|\| sending\) && !keyAbove/);
  });
});

describe("9. a full pool cap gives a time, and Guardian agrees with itself", async () => {
  const { fullUntilLabel, isAssetCapRefusal, nextPoolCloses, poolFullText, roomWait, waitingForRoomLabel } = await import("@/lib/engine/pool-full");
  const { fmtCstClock } = await import("@/lib/format");
  const CAP = "Could not open a cover pool: SOL cover is at its cap: at most 40% of the keeper's mUSDC sits in open SOL pools. Try again when one settles.";
  const now = 1_800_000_000;
  const pool = (over: Record<string, unknown>) => ({ symbol: "SOL", demo: false, resolved: null, endTs: now + 600, ...over }) as never;
  const markets = [
    pool({ endTs: now + 170 }),
    pool({ endTs: now + 90, demo: true }), // a sandbox pool: capped apart
    pool({ endTs: now + 30, resolved: { side: "no", sig: null, ts: now } }), // settled
    pool({ endTs: now + 60, pull: { at: now } }), // pulled: no seed in it
    pool({ endTs: now + 50, symbol: "BTC" }),
    pool({ endTs: now - 5 }), // already past
  ];

  it("recognises the keeper's per-asset cap refusal and nothing else", () => {
    expect(isAssetCapRefusal(CAP)).toBe(true);
    expect(isAssetCapRefusal("Could not open a cover pool: keeper is low on devnet SOL (0.050)")).toBe(false);
    expect(isAssetCapRefusal(null)).toBe(false);
  });

  it("finds the asset's next open pool to close, of the same kind", () => {
    expect(nextPoolCloses(markets, "SOL", false, now)).toBe(now + 170);
    expect(nextPoolCloses(markets, "SOL", true, now)).toBe(now + 90);
    expect(nextPoolCloses(markets, "ETH", false, now)).toBeNull();
  });

  it("says when to try again, and the key says until when", () => {
    const at = now + 170;
    expect(poolFullText("SOL", at, now)).toBe(`SOL cover is full right now. The next SOL pool closes at ${fmtCstClock(at)} (in about 3 min); try again then.`);
    expect(poolFullText("SOL", now + 20, now)).toMatch(/\(in under a minute\); try again then\.$/);
    expect(poolFullText("SOL", null, now)).toBe("SOL cover is full right now. Try again when an open SOL pool settles.");
    expect(fullUntilLabel(at)).toBe(`Full until ${fmtCstClock(at)}`);
  });

  it("Guardian: a row held by the cap waits for room; Cover all hides while every row waits", () => {
    const row = { key: "k1", symbol: "SOL", simulated: false, covered: false };
    const log = [{ positionKey: "k1", kind: "skipped" as const, reason: CAP }];
    expect(roomWait(log, row, markets, now)).toEqual({ closesAt: now + 170 });
    expect(roomWait([{ positionKey: "k1", kind: "armed" as const }, ...log], row, markets, now)).toBeNull();
    expect(roomWait(log, { ...row, covered: true }, markets, now)).toBeNull();
    expect(roomWait([{ positionKey: "k1", kind: "skipped" as const, reason: "New cover is paused." }], row, markets, now)).toBeNull();
    expect(waitingForRoomLabel(now + 170)).toBe(`Waiting for room · next try ${fmtCstClock(now + 170)}`);
    const panel = read("src/components/GuardianPanel.tsx");
    expect(panel).toMatch(/g\.on && g\.uncovered > 0 && !allWaiting &&/);
    expect(panel).toMatch(/waitingForRoomLabel\(waits\.get\(w\.key\)!\.closesAt\)/);
    const card = read("src/components/CoverCard.tsx");
    expect(card).toMatch(/\|\| full;/);
    expect(read("src/lib/use-cover.ts")).toMatch(/if \(isAssetCapRefusal\(res\.error\)\)/);
  });
});

describe("10. sell back: progress on a slow devnet, the amount that landed, and an exited cover looks over", async () => {
  const { slowSellLine, soldBackLine, soldFor } = await import("@/lib/engine/sold-back");

  it("records the wallet's difference, and keeps the quote only when the difference is not this sale's", () => {
    expect(soldFor({ beforeRaw: 1_924_580_000, afterRaw: 1_942_810_000, quoteRaw: 18_270_000, minOutRaw: 18_090_000 })).toBe(18_230_000);
    expect(soldFor({ beforeRaw: null, afterRaw: 1, quoteRaw: 18_270_000, minOutRaw: 18_090_000 })).toBe(18_270_000);
    expect(soldFor({ beforeRaw: 0, afterRaw: 118_230_000, quoteRaw: 18_270_000, minOutRaw: 18_090_000 })).toBe(18_270_000); // a faucet landed too
    expect(soldFor({ beforeRaw: 5, afterRaw: 5, quoteRaw: 18_270_000, minOutRaw: 18_090_000 })).toBe(18_270_000);
  });

  it("says a slow sale after 8 s, with the seconds, and that the cover is still yours", () => {
    expect(slowSellLine(7.9)).toBeNull();
    expect(slowSellLine(12.4)).toBe("Still sending… devnet is slow (12 s). Your cover stays yours until this lands.");
  });

  it("the sold line has the landed figure, and the exited card drops the countdown and 'pays'", () => {
    expect(soldBackLine(18.23)).toBe("You sold this cover back for $18.23. It no longer pays out.");
    expect(soldBackLine(null)).toBe("You sold this cover back to the pool. It no longer pays out.");
    const usePolicy = read("src/lib/use-policy.ts");
    expect(usePolicy).toMatch(/proceedsRaw: soldFor\(\{ beforeRaw, afterRaw, quoteRaw: q\.outRaw, minOutRaw: q\.minOutRaw \}\)/);
    expect(usePolicy).not.toMatch(/proceedsRaw: q\.outRaw/);
    const card = read("src/components/CoverCard.tsx");
    expect(card).toMatch(/\{!exited && \(\s+<div>\s+<dt className="label">\{v\.secondsLeft > 0 \? "Window closes in"/);
    expect(card).not.toMatch(/for about \$\{fmtUsd\(policy\.proceedsRaw/);
    expect(read("src/components/MyPolicies.tsx")).toMatch(/v\.status === "exited" \? \(\s+<>sold back · cost/);
    expect(read("src/components/CashOutPanel.tsx")).toMatch(/data-part="sell-slow"/);
  });
});

describe("15. the cover card speaks a trader's words", async () => {
  const { youGetLabel, DEMO_SIDE_LABEL } = await import("@/lib/cover-face");
  const { cardChips } = await import("@/lib/risk/breaker");
  const { DURATION_LABEL } = await import("@/lib/engine/strikes");

  it("names the asset and price on the payout row, the 5-minute window and the practice position", () => {
    expect(youGetLabel("SOL", "$58.24")).toBe("You get if SOL hits $58.24");
    expect(youGetLabel("SOL", null)).toBe("You get if touched");
    expect(DURATION_LABEL["5m"]).toBe("5 min");
    expect(DEMO_SIDE_LABEL).toBe("Practice position");
  });

  it("shows only the card's asset, and when its cover opens", () => {
    const now = 1_800_000_000;
    const chips = [
      { symbol: "SOL", tier: "unmeasured", text: "Measuring volatility · live cover ~8:09 PM CST", until: now + 230 },
      { symbol: "BTC", tier: "unmeasured", text: "Measuring volatility · live cover ~8:09 PM CST", until: now + 230 },
      { symbol: "ETH", tier: "open", text: "Open" },
    ] as never;
    expect(cardChips(chips, "SOL", now)).toEqual([{ symbol: "SOL", tier: "unmeasured", text: "cover opens in ~4 min", until: now + 230 }]);
    expect(cardChips(chips, "ETH", now)).toEqual([{ symbol: "ETH", tier: "open", text: "Open" }]);
    expect(cardChips(chips, null, now)).toHaveLength(3);
  });

  it("the practice pool badge explains itself, the chart tag says PAYS, and auto-renew does not break", () => {
    const card = read("src/components/CoverCard.tsx");
    expect(card).toMatch(/data-part="sandbox-badge" title=\{SANDBOX_BADGE_NOTE\}>\s+Practice pool\s+<\/span>\s+<InfoTip topic="the practice pool"/);
    expect(card).not.toMatch(/>\s*SANDBOX\s*</);
    expect(card).not.toMatch(/auto-renew on|stay covered: auto-renew|"label">Auto-renew</);
    expect(read("src/components/PriceChart.tsx")).toContain("const strikeTag = strike != null ? `PAYS ${fmtPrice(symbol, strike)}` : null;");
    expect(read("src/components/PositionCard.tsx")).toMatch(/aria-label="Practice position"/);
  });
});

describe("18 and 20. one distance everywhere; the phone's locked stamp fits one line", async () => {
  const { liveLiqPct } = await import("@/lib/portfolio");
  const { PAYOUT_LOCKED, STATUS_LABEL } = await import("@/lib/engine/policy");

  it("18: the paste list takes the distance from the live mark, as the card does", () => {
    expect(liveLiqPct("long", 1434.9, 1280.3, 11.0)).toBeCloseTo(10.77, 2);
    expect(liveLiqPct("short", 100, 110, 9)).toBeCloseTo(10, 6);
    expect(liveLiqPct("long", null, 1280.3, 11.0)).toBe(11.0);
    expect(liveLiqPct("long", 1434.9, null, null)).toBeNull();
    const card = read("src/components/PositionCard.tsx");
    expect(card).toMatch(/const distPct = liveLiqPct\(lp\.side, prices\[lp\.symbol\]\?\.mark \?\? null, lp\.liqPrice, lp\.distanceToLiqPct\)/);
    expect(card).not.toMatch(/fmtPct\(lp\.distanceToLiqPct/);
  });

  it("20: on a phone the triggered stamp is PAYOUT LOCKED; the full words stay from sm up", () => {
    expect(STATUS_LABEL.triggered.endsWith(PAYOUT_LOCKED)).toBe(true);
    expect(read("src/components/CoverCard.tsx")).toMatch(/<span className="max-sm:hidden">\{STATUS_LABEL\.triggered\.replace\(PAYOUT_LOCKED, ""\)\}<\/span>\s+\{PAYOUT_LOCKED\}/);
  });
});

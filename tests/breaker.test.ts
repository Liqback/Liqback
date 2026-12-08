/**
 * FINAL_SWEEP §3 J2: the circuit-breaker banner and the per-asset chips (src/lib/risk/breaker.ts).
 * Calm words from the keeper's own crisis record; nothing claimed that the keeper did not publish.
 */
import { describe, expect, it } from "vitest";
import { andList, BREAKER_TITLE, breakerView, regimeChips, triggerSentence, triggerShort } from "../src/lib/risk/breaker";
import { SURGE_CHIP } from "../src/lib/risk/modes";
import type { AssetCrisis, KeeperState, Regime, Sym } from "../src/lib/types";

/** 6:31:59 AM CST, Dec 6 2026 (the morning's BTC pull). */
const T0631 = 1796560319;
/** 6:31:59 + 80 min = 7:51:59 AM CST. */
const RESUME = T0631 + 80 * 60;

const keeperWith = (regimes: Partial<Record<Sym, Regime | null>>, crisis: Partial<Record<Sym, AssetCrisis | null>> = {}, extra: Partial<KeeperState> = {}): KeeperState =>
  ({
    configured: true,
    now: T0631 + 600,
    demoSimEnabled: true,
    risk: Object.fromEntries(Object.entries(regimes).map(([s, r]) => [s, { regime: r, regimeReason: r === "CRISIS" ? `A ${s} price feed moved 3.1% within 5 minutes.` : null }])),
    crisis,
    ...extra,
  }) as unknown as KeeperState;

const move = (since: number, movePct: number, windowMins: number, extra: Partial<AssetCrisis> = {}): AssetCrisis => ({
  since,
  trigger: { kind: "move", movePct, windowMins },
  poolsPulled: 3,
  pullLatencySecs: 36,
  earliestResumeTs: RESUME,
  ...extra,
});
const vol = (since: number, sigmaRatio: number | null, extra: Partial<AssetCrisis> = {}): AssetCrisis => ({
  since,
  trigger: { kind: "volatility", sigmaRatio },
  poolsPulled: 0,
  pullLatencySecs: null,
  earliestResumeTs: null,
  ...extra,
});

describe("chips", () => {
  it("one per asset: open, 24h paused while elevated, paused with its trigger and its resume time", () => {
    const k = keeperWith({ SOL: "NORMAL", BTC: "CRISIS", ETH: "ELEVATED" }, { BTC: move(T0631, 5.4, 60) });
    expect(regimeChips(k, false)).toEqual([
      { symbol: "SOL", tier: "open", text: "Open" },
      { symbol: "BTC", tier: "paused", text: "Paused · price move · resumes ~7:51 AM CST if calm" },
      { symbol: "ETH", tier: "elevated", text: "Open · 24h cover paused" },
    ]);
  });

  it("a live trigger says cooling, a stale price says until it is fresh, and no record says only Paused", () => {
    const k = keeperWith(
      { SOL: "CRISIS", BTC: "CRISIS", ETH: "CRISIS" },
      { SOL: vol(T0631, 1.74), BTC: { since: T0631, trigger: { kind: "stale-feed", feedAgeSecs: 45 }, poolsPulled: 0, pullLatencySecs: null, earliestResumeTs: null }, ETH: null },
    );
    expect(regimeChips(k, false).map((c) => c.text)).toEqual(["Paused · 1.7× · cooling", "Paused · stale price · until the price is fresh", "Paused"]);
  });

  it("a failed read is unavailable and an unmeasured regime says so; never a made-up Open", () => {
    expect(regimeChips(null, false).map((c) => [c.tier, c.text])).toEqual([
      ["unavailable", "unavailable"],
      ["unavailable", "unavailable"],
      ["unavailable", "unavailable"],
    ]);
    const k = keeperWith({ SOL: null, BTC: "NORMAL" });
    expect(regimeChips(k, true).every((c) => c.tier === "unavailable")).toBe(true);
    expect(regimeChips(k, false).map((c) => c.text)).toEqual(["not measured", "Open", "unavailable"]);
  });

  it("RISK_MODES_V2 SURGE: cover still sells, on surge terms; a paused asset stays paused; no published mode, no surge", () => {
    const k = keeperWith({ SOL: "ELEVATED", BTC: "CRISIS", ETH: "NORMAL" }, { BTC: move(T0631, 5.4, 60) });
    const withModes = {
      ...k,
      risk: {
        SOL: { ...k.risk!.SOL, mode: { mode: "SURGE", trigger: "move5", since: T0631, calmAt: null, crashGuard: false, dayRangePct: 3.1, reason: null } },
        // HARD publishes CRISIS; a stray SURGE beside it never reads as open.
        BTC: { ...k.risk!.BTC, mode: { mode: "SURGE", trigger: "move5", since: T0631, calmAt: null, crashGuard: false, dayRangePct: 3.1, reason: null } },
        ETH: { ...k.risk!.ETH, mode: { mode: "NORMAL", trigger: null, since: T0631, calmAt: null, crashGuard: false, dayRangePct: 1.2, reason: null } },
      },
    } as unknown as KeeperState;
    expect(regimeChips(withModes, false)).toEqual([
      { symbol: "SOL", tier: "surge", text: SURGE_CHIP },
      { symbol: "BTC", tier: "paused", text: "Paused · price move · resumes ~7:51 AM CST if calm" },
      { symbol: "ETH", tier: "open", text: "Open" },
    ]);
    expect(SURGE_CHIP).toBe("Surge pricing: 60-min cover only, strikes ≥4%");
    // The flag off: no mode on /state, so the same regimes read as before.
    expect(regimeChips(k, false).map((c) => c.tier)).toEqual(["elevated", "paused", "open"]);
    // A failed read is unavailable whatever the last mode was.
    expect(regimeChips(withModes, true).every((c) => c.tier === "unavailable")).toBe(true);
  });

  it("short triggers", () => {
    expect(triggerShort({ kind: "volatility", sigmaRatio: 2.06 })).toBe("2.1×");
    expect(triggerShort({ kind: "volatility", sigmaRatio: null })).toBe("volatility");
    expect(triggerShort({ kind: "move", movePct: 5.4, windowMins: 60 })).toBe("price move");
    expect(triggerShort({ kind: "stale-feed", feedAgeSecs: null })).toBe("stale price");
  });
});

describe("banner", () => {
  it("the title is J2's", () => {
    expect(BREAKER_TITLE).toBe("Circuit breaker on — Liqback's safety system is working");
  });

  it("no banner while nothing is paused, or when the keeper cannot be read", () => {
    expect(breakerView(keeperWith({ SOL: "NORMAL", BTC: "ELEVATED", ETH: null }), false)).toBeNull();
    expect(breakerView(null, false)).toBeNull();
    expect(breakerView(keeperWith({ BTC: "CRISIS" }, { BTC: move(T0631, 5.4, 60) }), true)).toBeNull();
  });

  it("one asset: the trigger and time, the pull count and how fast, the settle line and the earliest resume", () => {
    const v = breakerView(keeperWith({ SOL: "NORMAL", BTC: "CRISIS", ETH: "NORMAL" }, { BTC: move(T0631, 5.4, 60, { poolsPulled: 4, pullLatencySecs: 28 }) }), false)!;
    expect(v.assets).toEqual(["BTC"]);
    expect(v.body).toEqual([
      "BTC moved 5.4% in 60 min at 6:31 AM CST.",
      "Within 28 s the keeper withdrew its liquidity from 4 pools and paused new cover on BTC, so nobody can buy cover at a stale price.",
      "Covers already bought keep tracking and settle as usual.",
      "New cover on SOL and ETH is on sale as usual.",
      "New cover resumes after 20 calm minutes; earliest ~7:51 AM CST if it stays calm.",
    ]);
    expect(v.chips.map((c) => c.tier)).toEqual(["open", "paused", "open"]);
  });

  it("all three assets: each trigger in the order it began, the pulls summed, the slowest landing, and the first resume by asset", () => {
    const k = keeperWith(
      { SOL: "CRISIS", BTC: "CRISIS", ETH: "CRISIS" },
      {
        SOL: vol(T0631 + 300, 1.7, { poolsPulled: 2, pullLatencySecs: 4, earliestResumeTs: RESUME + 600 }),
        BTC: move(T0631, 5.4, 60, { poolsPulled: 6, pullLatencySecs: 28 }),
        ETH: vol(T0631 + 60, 2.1, { poolsPulled: 4, pullLatencySecs: 12, earliestResumeTs: null }),
      },
    );
    const v = breakerView(k, false)!;
    expect(v.body[0]).toBe("BTC moved 5.4% in 60 min at 6:31 AM CST; ETH volatility hit 2.1× normal at 6:32 AM CST; SOL volatility hit 1.7× normal at 6:36 AM CST.");
    expect(v.body[1]).toBe("Within 28 s the keeper withdrew its liquidity from 12 pools and paused new cover on SOL, BTC and ETH, so nobody can buy cover at a stale price.");
    expect(v.body).not.toContain("New cover on  is on sale as usual.");
    expect(v.body[v.body.length - 1]).toBe("New cover resumes after 20 calm minutes; earliest ~7:51 AM CST on BTC if it stays calm.");
  });

  it("pulls not landed yet, and nothing to pull, are said as they are", () => {
    const pending = breakerView(keeperWith({ SOL: "CRISIS" }, { SOL: move(T0631, 1.6, 5, { poolsPulled: 1, pullLatencySecs: null, earliestResumeTs: null }) }), false)!;
    expect(pending.body[1]).toBe("The keeper is withdrawing its liquidity from 1 pool and has paused new cover on SOL, so nobody can buy cover at a stale price.");
    expect(pending.body[pending.body.length - 1]).toBe("New cover resumes after 20 calm minutes.");
    const none = breakerView(keeperWith({ ETH: "CRISIS" }, { ETH: vol(T0631, null) }), false)!;
    expect(none.body[0]).toBe("ETH volatility passed 2× normal at 6:31 AM CST.");
    expect(none.body[1]).toBe("The keeper paused new cover on ETH, so nobody can buy cover at a stale price. No pool there held its liquidity, so it had none to withdraw.");
  });

  it("a stale price resumes when the price is fresh, not after calm minutes", () => {
    const v = breakerView(keeperWith({ SOL: "CRISIS" }, { SOL: { since: T0631, trigger: { kind: "stale-feed", feedAgeSecs: 45 }, poolsPulled: 0, pullLatencySecs: null, earliestResumeTs: null } }), false)!;
    expect(v.body[0]).toBe("The SOL price went more than 30 s without an update at 6:31 AM CST.");
    expect(v.body[v.body.length - 1]).toBe("New cover resumes as soon as the price is fresh again.");
  });

  it("an older keeper with no crisis record: its regime reason, and no count or time it did not publish", () => {
    const v = breakerView(keeperWith({ SOL: "CRISIS", BTC: "NORMAL" }), false)!;
    expect(v.body).toEqual([
      "SOL: A SOL price feed moved 3.1% within 5 minutes.",
      "The keeper paused new cover on SOL, so nobody can buy cover at a stale price.",
      "Covers already bought keep tracking and settle as usual.",
      "New cover on BTC is on sale as usual.",
      "New cover resumes after 20 calm minutes.",
    ]);
    expect(v.body.join(" ")).not.toMatch(/Within|pools?\b.*withdrew/);
  });

  it("the sandbox button only when the keeper runs its sandbox during a circuit breaker", () => {
    const base = { SOL: "CRISIS" as const };
    const c = { SOL: move(T0631, 1.6, 5) };
    expect(breakerView(keeperWith(base, c), false)!.sandbox).toBe(false);
    expect(breakerView(keeperWith(base, c, { demoInCrisis: true }), false)!.sandbox).toBe(true);
    expect(breakerView(keeperWith(base, c, { demoInCrisis: true, demoSimEnabled: false }), false)!.sandbox).toBe(false);
  });

  it("lists", () => {
    expect(andList([])).toBe("");
    expect(andList(["SOL"])).toBe("SOL");
    expect(andList(["SOL", "BTC"])).toBe("SOL and BTC");
    expect(andList(["SOL", "BTC", "ETH"])).toBe("SOL, BTC and ETH");
    expect(triggerSentence("SOL", move(T0631, 1.56, 5))).toBe("SOL moved 1.6% in 5 min at 6:31 AM CST");
  });
});

import { describe, expect, it } from "vitest";
import { GUARDIAN, GUARDIAN_MAX_PREMIUM_USD_DAY } from "@/config/guardian";
import { readRiskSignals, type RiskSignals } from "@/lib/engine/cover-value";
import { demoPosition } from "@/lib/engine/liq";
import {
  candidates,
  emptyState,
  guardianRisk,
  holdReason,
  isOn,
  mayHold,
  positionKey,
  premiumAllowed,
  readState,
  renewLease,
  riskHold,
  spend,
  turnedOff,
  turnedOn,
  watch,
  withAction,
  type GuardianAction,
  type GuardianState,
} from "@/lib/guardian/engine";
import type { PerpPosition } from "@/lib/types";

const T0 = 1_800_000_000_000; // ms
const WALLET = "Burner1111111111111111111111111111111111111";
const HOUR = 3_600_000;
const NORMAL: RiskSignals = { regime: null, salesHalted: false, haltReason: null };

/** A 25x long at `entry`, marked at `mark` (liquidation 4% under entry). */
const sim = (id: string, entry = 100, mark = entry): PerpPosition => ({ ...demoPosition({ entryPrice: entry, openedAt: 0 }, mark, mark), id, authority: `demo-${id}` });
/** A live-looking position far from liquidation. */
const live = (id: string, entry: number, liq: number | null = entry * 0.7): PerpPosition => ({
  ...demoPosition({ entryPrice: entry, openedAt: 0 }, entry, entry),
  id,
  source: "phoenix-live",
  authority: "Trader11111111111111111111111111111111111111",
  leverage: 3,
  liqPrice: liq,
});

const armed = (key: string, ts: number, premiumUsd = 5, wallet = WALLET, endTs = Math.floor(ts / 1000) + 3600): GuardianAction => ({
  id: `${ts}-${key}`,
  ts,
  kind: "armed",
  wallet,
  positionKey: key,
  label: "25x Long SOL",
  simulated: true,
  premiumUsd,
  endTs,
});
const on = (s: GuardianState = emptyState(), keys: string[] = []) => turnedOn(s, keys, T0);

describe("positions: key, new, covered, risky", () => {
  it("keys a position as authority:symbol:side:entryRounded", () => {
    expect(positionKey(live("p1", 145.123456))).toBe("Trader11111111111111111111111111111111111111:SOL:long:145.12");
    expect(positionKey(sim("a"))).toBe("demo-a:SOL:long:100.00");
  });

  it("a position open when Guardian was turned on is not new; one opened after is", () => {
    const old = live("old", 150);
    const s = on(emptyState(), [positionKey(old)]);
    const w = watch([old, live("fresh", 151)], s, T0);
    expect(w.map((x) => x.isNew)).toEqual([false, true]);
  });

  it("risky means under 5% from the liquidation price (a 25x long at entry is 4% away)", () => {
    const [a, b] = watch([sim("a"), live("b", 100)], on(), T0);
    expect(a.distance).toBeCloseTo(0.04, 10);
    expect(a.risky).toBe(true);
    expect(b.risky).toBe(false);
  });

  it("is covered by Guardian's own cover until its window ends, or by any open policy on it", () => {
    const p = sim("a");
    const key = positionKey(p);
    const s = withAction(on(), armed(key, T0, 5, WALLET, Math.floor(T0 / 1000) + 3600));
    expect(watch([p], s, T0 + 10_000)[0].covered).toBe(true);
    expect(watch([p], s, T0 + 3600 * 1000 + 1)[0].covered).toBe(false);
    expect(watch([p], on(), T0, new Set([key]))[0].covered).toBe(true);
  });
});

describe("what Guardian covers (idempotent by positionKey)", () => {
  it("only new or risky positions, closest to liquidation first; never one already covered", () => {
    const quiet = live("quiet", 100);
    const s = on(emptyState(), [positionKey(quiet)]);
    const near = sim("near", 100, 100.5); // 4.5% away
    const nearer = sim("nearer", 100, 100); // 4% away
    const list = candidates(watch([quiet, near, nearer], s, T0), s, T0);
    expect(list.map((x) => x.position.id)).toEqual(["nearer", "near"]);
    // Once one is armed it is never picked again in that window.
    const s2 = withAction(s, armed(positionKey(nearer), T0));
    expect(candidates(watch([quiet, near, nearer], s2, T0 + 1000), s2, T0 + 1000).map((x) => x.position.id)).toEqual(["near"]);
  });

  it("a position it could not cover is left alone for 5 minutes, then tried again", () => {
    const p = sim("a");
    const skipped: GuardianAction = { id: "x", ts: T0, kind: "skipped", wallet: WALLET, positionKey: positionKey(p), label: "x", simulated: true, reason: "pool too thin" };
    const s = withAction(on(), skipped);
    expect(candidates(watch([p], s, T0 + 1000), s, T0 + 1000)).toHaveLength(0);
    expect(candidates(watch([p], s, T0 + GUARDIAN.SKIP_RETRY_MS + 1), s, T0 + GUARDIAN.SKIP_RETRY_MS + 1)).toHaveLength(1);
  });

  it("a position with no liquidation price is never a candidate", () => {
    const p = live("noliq", 100, null);
    expect(candidates(watch([p], on(), T0), on(), T0, true)).toHaveLength(0);
  });

  it("'Cover all' takes every uncovered position, at most 3, even quiet ones", () => {
    const ps = ["a", "b", "c", "d"].map((id, i) => live(id, 100 + i));
    const s = on(emptyState(), ps.map(positionKey));
    expect(candidates(watch(ps, s, T0), s, T0)).toHaveLength(0);
    expect(candidates(watch(ps, s, T0), s, T0, true)).toHaveLength(GUARDIAN.COVER_ALL_MAX);
  });
});

describe("caps and stop conditions", () => {
  const spent = (s: GuardianState, at = T0) => spend(s, WALLET, at);
  const hold = (s: GuardianState, over: Partial<Parameters<typeof holdReason>[0]> = {}) =>
    holdReason({ wallet: WALLET, balanceUsd: 1000, risk: NORMAL, spent: spent(s), ...over });

  it("counts per wallet, over the last hour and the last 24 hours", () => {
    let s = on();
    s = withAction(s, armed("k1", T0 - 30 * 60_000, 4));
    s = withAction(s, armed("k2", T0 - 5 * HOUR, 6));
    s = withAction(s, armed("k3", T0 - 25 * HOUR, 9));
    s = withAction(s, armed("k4", T0 - 10 * 60_000, 7, "OtherWallet"));
    expect(spent(s)).toEqual({ hour: 1, day: 2, premiumDayUsd: 10 });
  });

  it("holds at 3 covers an hour", () => {
    let s = on();
    for (let i = 0; i < GUARDIAN.MAX_PER_HOUR - 1; i++) s = withAction(s, armed(`k${i}`, T0 - i * 60_000, 1));
    expect(hold(s)).toBeNull();
    s = withAction(s, armed("k9", T0 - 59 * 60_000, 1));
    expect(hold(s)).toMatch(/hourly cap/);
    expect(holdReason({ wallet: WALLET, balanceUsd: 1000, risk: NORMAL, spent: spent(s, T0 + HOUR) })).toBeNull();
  });

  it("holds at 5 covers a day", () => {
    let s = on();
    for (let i = 0; i < GUARDIAN.MAX_PER_DAY; i++) s = withAction(s, armed(`k${i}`, T0 - (2 + i) * HOUR, 1));
    expect(hold(s)).toMatch(/daily cap/);
  });

  it("holds once $25 of premium was spent in 24 hours, and refuses a quote that would pass it", () => {
    let s = on();
    s = withAction(s, armed("k1", T0 - 2 * HOUR, 20));
    expect(hold(s)).toBeNull();
    expect(premiumAllowed(4.99, { key: "new", s, spent: spent(s) })).toBeNull();
    expect(premiumAllowed(5.01, { key: "new", s, spent: spent(s) })).toMatch(/daily budget/);
    s = withAction(s, armed("k2", T0 - HOUR - 1, 5));
    expect(hold(s)).toMatch(/daily budget/);
    expect(GUARDIAN.MAX_PREMIUM_USD_DAY).toBe(GUARDIAN_MAX_PREMIUM_USD_DAY);
    expect(GUARDIAN_MAX_PREMIUM_USD_DAY).toBe(25);
  });

  it("never pays more than 1.5x a position's first premium", () => {
    const s = withAction(on(), armed("k", T0 - 2 * HOUR, 4));
    expect(s.firstPremium.k).toBe(4);
    expect(premiumAllowed(6, { key: "k", s, spent: spent(s) })).toBeNull();
    expect(premiumAllowed(6.01, { key: "k", s, spent: spent(s) })).toMatch(/1\.5× this position's first premium/);
    // The first premium is the first one: a later cover does not move it.
    expect(withAction(s, armed("k", T0, 5)).firstPremium.k).toBe(4);
  });

  it("stops under $5 mUSDC, while new cover is paused, and in any published regime but NORMAL", () => {
    const s = on();
    expect(hold(s, { balanceUsd: 4.99 })).toMatch(/under \$5/);
    expect(hold(s, { balanceUsd: 5 })).toBeNull();
    expect(hold(s, { wallet: null })).toMatch(/wallet/);
    expect(hold(s, { risk: { regime: null, salesHalted: true, haltReason: "volatility" } })).toMatch(/paused \(volatility\)/);
    expect(hold(s, { risk: { regime: "ELEVATED", salesHalted: false, haltReason: null } })).toMatch(/ELEVATED/);
    expect(hold(s, { risk: { regime: "CRISIS", salesHalted: false, haltReason: null } })).toMatch(/CRISIS/);
    expect(hold(s, { risk: { regime: "NORMAL", salesHalted: false, haltReason: null } })).toBeNull();
    // Until the keeper publishes a regime there is nothing to hold for.
    expect(hold(s, { risk: NORMAL })).toBeNull();
  });

  it("skips a position whose asset is in pull-halt's crisis pause, without holding positions on other assets", () => {
    const keeper = { risk: { SOL: { sigmaEff: 1.2, realizedSigma: 1, crisis: { movePct: 6.24, feed: "mark", calmAt: 1 } }, BTC: { sigmaEff: 0.55, realizedSigma: null, crisis: null } } };
    expect(riskHold(readRiskSignals(keeper, "SOL"))).toBe("New cover is paused (SOL moved 6.2% within 5 minutes).");
    expect(riskHold(readRiskSignals(keeper, "BTC"))).toBeNull();
    // The keeper-wide hold reads no asset: a SOL crisis does not stop Guardian covering a BTC position.
    expect(hold(on(), { risk: readRiskSignals(keeper) })).toBeNull();
  });

  it("reads a P0-3 keeper per asset: a BTC CRISIS holds BTC only, ELEVATED holds that asset, the kill switch holds all", () => {
    // The keeper-wide regime and halt reason are the worst asset and every asset's pause (what /state served on Dec 5).
    const keeper = {
      regime: "CRISIS",
      haltReason: "New BTC cover is paused (market volatility): BTC volatility is 2.2x its usual level. Covers already bought keep tracking and settle as usual.",
      killSwitch: { on: false, source: null, reason: null, sinceTs: null, pullWired: true, pulled: 0 },
      risk: {
        SOL: { sigmaEff: 1.42, realizedSigma: 1.13, crisis: null, regime: "NORMAL", regimeReason: null },
        BTC: { sigmaEff: 1.48, realizedSigma: 1.18, crisis: null, regime: "CRISIS", regimeReason: "BTC volatility is 2.2x its usual level." },
        ETH: { sigmaEff: 1.33, realizedSigma: 1.06, crisis: null, regime: "ELEVATED", regimeReason: "ETH volatility is 1.6x its usual level." },
      },
    };
    expect(hold(on(), { risk: guardianRisk(keeper) })).toBeNull();
    expect(riskHold(guardianRisk(keeper, "SOL"))).toBeNull();
    expect(riskHold(guardianRisk(keeper, "BTC"))).toBe("New cover is paused (BTC volatility is 2.2x its usual level).");
    expect(riskHold(guardianRisk(keeper, "ETH"))).toBe("The market regime is ELEVATED: Guardian buys only in NORMAL.");
    // pull-halt's crisis on the asset still holds it.
    const moved = { ...keeper, risk: { ...keeper.risk, SOL: { ...keeper.risk.SOL, crisis: { movePct: 3.14, feed: "mark", windowMins: 5 } } } };
    expect(riskHold(guardianRisk(moved, "SOL"))).toBe("New cover is paused (SOL moved 3.1% within 5 minutes).");
    // The kill switch stops every sale: every position holds.
    const killed = { ...keeper, killSwitch: { ...keeper.killSwitch, on: true }, haltReason: "Cover sales are paused on this deployment." };
    expect(hold(on(), { risk: guardianRisk(killed) })).toBe("New cover is paused (Cover sales are paused on this deployment).");
    expect(riskHold(guardianRisk(killed, "SOL"))).toBe("New cover is paused (Cover sales are paused on this deployment).");
    // A keeper with no regime per asset is read as before.
    const older = { haltReason: "volatility", risk: { SOL: { sigmaEff: 1.2, realizedSigma: 1, crisis: null } } };
    expect(guardianRisk(older)).toEqual(readRiskSignals(older));
    expect(guardianRisk(older, "SOL")).toEqual(readRiskSignals(older, "SOL"));
  });

  it("premium quotes of zero or less are refused", () => {
    expect(premiumAllowed(0, { key: "k", s: on(), spent: spend(on(), WALLET, T0) })).toMatch(/no premium/);
  });
});

describe("on and off", () => {
  it("is off by default, on for 24 hours at most once turned on, and off again on Stop", () => {
    expect(isOn(emptyState(), T0)).toBe(false);
    const s = on(emptyState(), ["a", "a", "b"]);
    expect(s.baseline).toEqual(["a", "b"]);
    expect(isOn(s, T0 + GUARDIAN.ENABLED_FOR_MS - 1)).toBe(true);
    expect(isOn(s, T0 + GUARDIAN.ENABLED_FOR_MS)).toBe(false);
    expect(isOn(turnedOff(s), T0)).toBe(false);
    expect(turnedOff(s).baseline).toEqual([]);
  });

  it("keeps the log short", () => {
    let s = on();
    for (let i = 0; i < GUARDIAN.LOG_MAX + 10; i++) s = withAction(s, armed(`k${i}`, T0 + i));
    expect(s.log).toHaveLength(GUARDIAN.LOG_MAX);
    expect(s.log[0].positionKey).toBe(`k${GUARDIAN.LOG_MAX + 9}`);
  });
});

describe("two tabs: only the lease holder buys", () => {
  it("a free or lapsed lease can be taken; a live one held by another tab cannot", () => {
    expect(mayHold(null, "A", T0)).toBe(true);
    const a = renewLease("A", T0);
    expect(mayHold(a, "A", T0 + 1000)).toBe(true);
    expect(mayHold(a, "B", T0 + 1000)).toBe(false);
    expect(mayHold(a, "B", T0 + GUARDIAN.LOCK_LEASE_MS)).toBe(true);
    // Renewed well inside the lease, it never lapses while its tab is open.
    expect(GUARDIAN.LOCK_RENEW_MS * 3).toBeLessThan(GUARDIAN.LOCK_LEASE_MS);
  });
});

describe("stored state is read defensively", () => {
  it("anything malformed reads as off with nothing done", () => {
    for (const raw of [null, 7, "x", {}, { v: 2 }, []]) expect(readState(raw)).toEqual(emptyState());
  });

  it("drops bad entries and keeps good ones", () => {
    const good = armed("k", T0);
    const s = readState({
      v: 1,
      enabledUntil: T0,
      baseline: ["a", 5],
      firstPremium: { k: 4, bad: "x" },
      sims: [{ id: "s1", entryPrice: 100, openedAt: T0 }, { id: 3 }],
      log: [good, { kind: "armed" }, { ...good, kind: "bought" }],
    });
    expect(s).toEqual({ v: 1, enabledUntil: T0, baseline: ["a"], firstPremium: { k: 4 }, sims: [{ id: "s1", entryPrice: 100, openedAt: T0 }], log: [good] });
  });
});

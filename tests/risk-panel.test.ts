/**
 * The "Risk rules" panel and the CRISIS banner (DEV_POLISH_ROUND P0-3): live values from the
 * keeper's `/state`; a failed read shows "unavailable", a signal the keeper did not measure shows
 * "not measured", and zero shows as zero.
 */
import { describe, expect, it } from "vitest";
import { crisisAssets, NOT_MEASURED, pauseLine, riskRulesView, UNAVAILABLE } from "../src/lib/risk/panel";
import type { KeeperState } from "../src/lib/types";

const state = (over: Partial<KeeperState> = {}): KeeperState => ({
  ok: true,
  configured: true,
  keeper: "Keeper1111111111111111111111111111111111111",
  now: 1000,
  lastTickTs: 999,
  demoSimEnabled: true,
  pythEnabled: false,
  markets: [],
  events: [],
  traction: { wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, pools: 0 },
  maxPayoutUsdc: 500,
  seedUsdc: 5000,
  standingSeedUsdc: 1000,
  utilization: { deployedUsdc: 0, capUsdc: 40_000, pct: 0 },
  haltReason: null,
  regime: "NORMAL",
  risk: {
    SOL: { sigmaEff: 0.85, realizedSigma: null, crisis: null, regime: "NORMAL", regimeReason: null, feedAgeSecs: 1 },
    BTC: { sigmaEff: 0.55, realizedSigma: null, crisis: null, regime: "NORMAL", regimeReason: null, feedAgeSecs: 1 },
    ETH: { sigmaEff: 0.65, realizedSigma: null, crisis: null, regime: null, regimeReason: null, feedAgeSecs: null },
  },
  ...over,
});

const row = (v: ReturnType<typeof riskRulesView>, key: string) => v.rows.find((r) => r.key === key)!;

describe("Risk rules panel", () => {
  it("shows the keeper's live numbers; zero utilization reads 0.0%", () => {
    const v = riskRulesView(state(), false);
    expect(row(v, "max-payout").value).toBe("$500 per cover");
    // MASTER_DEV_HANDOFF D5: both seeds, as the keeper reports them.
    expect(row(v, "seed").value).toBe("$5,000 per visitor pool · $1,000 per standing pool");
    expect(row(v, "utilization").value).toBe("0.0% of the seed cap ($0 of $40,000)");
    expect(row(v, "regime").value).toBe("NORMAL");
    expect(row(v, "pause").value).toBe("None: cover is on sale");
    expect(v.regimes).toEqual({ SOL: "NORMAL", BTC: "NORMAL", ETH: null });
    expect(v.rules.join(" ")).toMatch(/last minute/);
    expect(v.rules.join(" ")).toMatch(/older than 10 s/);
    expect(v.rules.join(" ")).toMatch(/verified Phoenix margin/);
  });

  it("a failed read shows unavailable everywhere, even with a last good state in hand", () => {
    for (const v of [riskRulesView(state(), true), riskRulesView(undefined, true), riskRulesView(null, false)]) {
      for (const r of v.rows) expect(r.value).toBe(UNAVAILABLE);
      expect(Object.values(v.regimes).every((x) => x === undefined)).toBe(true);
    }
  });

  it("an older keeper without the fields: unavailable, not a made-up zero", () => {
    const old = state();
    delete old.utilization;
    delete old.haltReason;
    delete old.seedUsdc;
    delete old.standingSeedUsdc;
    old.risk = { SOL: { sigmaEff: 0.85, realizedSigma: null, crisis: null } };
    const v = riskRulesView(old, false);
    expect(row(v, "utilization").value).toBe(UNAVAILABLE);
    expect(row(v, "pause").value).toBe(UNAVAILABLE);
    expect(row(v, "seed").value).toBe(UNAVAILABLE);
    expect(row(v, "regime").value).toBe(UNAVAILABLE);
  });

  it("a keeper that reports one seed but not the other says which one it does not know; zero is $0", () => {
    const old = state();
    delete old.standingSeedUsdc;
    expect(row(riskRulesView(old, false), "seed").value).toBe("$5,000 per visitor pool · standing pool unavailable");
    expect(row(riskRulesView(old, false), "seed").tone).toBe("ok");
    const noVisitor = state();
    delete noVisitor.seedUsdc;
    expect(row(riskRulesView(noVisitor, false), "seed").value).toBe(UNAVAILABLE);
    expect(row(riskRulesView(state({ standingSeedUsdc: 0 }), false), "seed").value).toBe("$5,000 per visitor pool · $0 per standing pool");
  });

  it("not measured: utilization null and no regime measured", () => {
    const v = riskRulesView(
      state({
        utilization: null,
        risk: {
          SOL: { sigmaEff: 0.85, realizedSigma: null, crisis: null, regime: null },
          BTC: { sigmaEff: 0.55, realizedSigma: null, crisis: null, regime: null },
          ETH: { sigmaEff: 0.65, realizedSigma: null, crisis: null, regime: null },
        },
      }),
      false,
    );
    expect(row(v, "utilization").value).toBe(NOT_MEASURED);
    expect(row(v, "regime").value).toBe(NOT_MEASURED);
  });

  it("a pause and a high utilization are flagged", () => {
    const v = riskRulesView(state({ haltReason: "New SOL cover is paused (market volatility): x", utilization: { deployedUsdc: 30_000, capUsdc: 40_000, pct: 75 } }), false);
    expect(row(v, "pause")).toMatchObject({ value: "New SOL cover is paused (market volatility): x", tone: "warn" });
    expect(row(v, "utilization").tone).toBe("warn");
  });
});

describe("CRISIS banner", () => {
  it("lists the assets in CRISIS with the keeper's reason; nothing on a failed read", () => {
    const s = state({
      risk: {
        SOL: { sigmaEff: 0.85, realizedSigma: null, crisis: { movePct: 3.1, feed: "mark", calmAt: 2000 }, regime: "CRISIS", regimeReason: "A SOL price feed moved 3.1% within 5 minutes.", feedAgeSecs: 1 },
        BTC: { sigmaEff: 0.55, realizedSigma: null, crisis: null, regime: "NORMAL", regimeReason: null, feedAgeSecs: 1 },
      },
    });
    expect(crisisAssets(s, false)).toEqual([{ symbol: "SOL", reason: "A SOL price feed moved 3.1% within 5 minutes." }]);
    expect(crisisAssets(s, true)).toEqual([]);
    expect(crisisAssets(state(), false)).toEqual([]);
    expect(crisisAssets(undefined, false)).toEqual([]);
  });
});

describe("the Pause row in a circuit breaker (FINAL_SWEEP J2)", () => {
  const crisis = (reason: string) => ({ sigmaEff: 0.85, realizedSigma: null, crisis: null, regime: "CRISIS" as const, regimeReason: reason, feedAgeSecs: 1 });
  const btc = "A BTC price feed moved 5.4% within 60 minutes.";
  const eth = "ETH volatility went over 2.0x its usual level and is 1.5x now; new cover resumes after 20 calm minutes.";
  const raw = (sym: string, reason: string) => `New ${sym} cover is paused (market volatility): ${reason} Covers already bought keep tracking and settle as usual.`;

  it("one calm line names the paused assets instead of a raw sentence per asset", () => {
    const halt = `${raw("BTC", btc)} ${raw("ETH", eth)}`;
    const k = { haltReason: halt, risk: { BTC: crisis(btc), ETH: crisis(eth) } };
    expect(pauseLine(k)).toBe(
      "Circuit breaker on BTC and ETH: new cover there is paused while the market moves too fast. Covers already bought keep tracking and settle as usual.",
    );
    const v = riskRulesView(state(k), false);
    expect(row(v, "pause")).toMatchObject({ tone: "warn" });
    expect(row(v, "pause").value).toMatch(/^Circuit breaker on BTC and ETH:/);
  });

  it("whatever else the keeper said stays, word for word, after it", () => {
    const k = { haltReason: `${raw("BTC", btc)} Keeper SOL is under its reserve.`, risk: { BTC: crisis(btc) } };
    expect(pauseLine(k)).toMatch(/settle as usual\. Keeper SOL is under its reserve\.$/);
  });

  it("no asset in CRISIS: the keeper's own words, or none", () => {
    expect(pauseLine({ haltReason: "The kill switch is on.", risk: {} })).toBe("The kill switch is on.");
    expect(pauseLine({ haltReason: null, risk: {} })).toBeNull();
  });
});

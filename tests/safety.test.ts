/**
 * Proof of Solvency + Crash Test (F4): the ledger math, the badge (never green by
 * default), the report pipeline under failing reads, the crash-test engine, the
 * keeper SOL runway and the page in every state. Unit tests only: pool reads are
 * fixtures (tests/fixtures/safety/pools.json; one is a real devnet pool). The live
 * reads are exercised by scripts/safety-check.ts, scripts/probe-v1.ts, the smoke
 * run and e2e/safety.spec.ts.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import fx from "./fixtures/safety/pools.json";
import { BACKTEST, CRASH_LABEL, SHOCK_SECS, SHOCKS } from "@/config/safety";
import { crashTest, touchTime, type CrashPool } from "@/lib/safety/crash";
import { keeperCapital, ledgerBadge, ledgerPool, ledgerTotals, type LedgerPool, type PoolMeta, type PoolRead } from "@/lib/safety/ledger";
import { buildSafetyReport, type SafetySources } from "@/lib/safety/report";
import { addSolSample, runwayDays, SOL_BURN_MIN_SECS, solBurn, solSampleDueInMs, type SolSample } from "@/lib/safety/runway";
import type { KeeperMarket, KeeperState, Sym } from "@/lib/types";
import { capsNote, crashPools, SafetyView } from "@/app/safety/SafetyView";

type Key = (typeof fx.pools)[number]["key"];
const NOW = fx.now;
const SPOT = fx.spot as Partial<Record<Sym, number>>;
const fixture = (key: Key) => {
  const f = fx.pools.find((p) => p.key === key)!;
  return { meta: f.meta as PoolMeta, read: f.read as PoolRead };
};
const pool = (key: Key): LedgerPool => {
  const f = fixture(key);
  return ledgerPool(f.meta, f.read, NOW);
};
const BACKED: Key[] = ["funded", "exactly", "sandbox", "pulled", "otherLp"];

describe("ledger: one pool", () => {
  it("a funded pool: backing ≥ owed, premiums in, what the LPs lose if it touches", () => {
    const p = pool("funded");
    expect(p.status).toBe("backed");
    expect(p.backingUsd).toBe(5019.4);
    expect(p.owedUsd).toBe(500.29);
    expect(p.seedUsd).toBe(5000);
    expect(p.premiumsUsd).toBe(19.4);
    expect(p.lpIfTouchedUsd).toBe(-480.89);
    expect(p.maxLpLossUsd).toBe(480.89);
    expect(p.vault).toBe("FundedVau1t111111111111111111111111111111111");
  });

  it("exactly funded (vault = owed, to the raw unit) is backed, and the LPs lose their whole seed", () => {
    const p = pool("exactly");
    expect(p.status).toBe("backed");
    expect(p.backingUsd).toBe(p.owedUsd);
    expect(p.maxLpLossUsd).toBe(p.seedUsd);
  });

  it("one raw unit short is UNDERFUNDED, and the LP loss is still capped at the seed", () => {
    const p = pool("underfunded");
    expect(p.status).toBe("underfunded");
    expect(p.maxLpLossUsd).toBe(380);
  });

  it("I2: a vault that covers the YES side but not the NO side is underfunded", () => {
    const f = fixture("funded");
    if (!f.read.ok) throw new Error("fixture");
    const p = ledgerPool(f.meta, { ok: true, chain: { ...f.read.chain, noSupplyRaw: f.read.chain.vaultRaw + 1 } }, NOW);
    expect(p.owedUsd).toBe(500.29);
    expect(p.status).toBe("underfunded");
  });

  it("a failed read is unknown with every number unavailable, never zero", () => {
    const p = pool("rpcFailure");
    expect(p.status).toBe("unknown");
    for (const k of ["backingUsd", "owedUsd", "seedUsd", "premiumsUsd", "lpIfTouchedUsd", "maxLpLossUsd", "keeperSeedUsd"] as const) expect(p[k]).toBeNull();
    expect(p.error).toMatch(/429/);
  });

  it("a read with a non-number in it is unknown", () => {
    const f = fixture("funded");
    if (!f.read.ok) throw new Error("fixture");
    expect(ledgerPool(f.meta, { ok: true, chain: { ...f.read.chain, vaultRaw: Number.NaN } }, NOW).status).toBe("unknown");
    expect(ledgerPool(f.meta, { ok: true, chain: { ...f.read.chain, yesSupplyRaw: -1 } }, NOW).status).toBe("unknown");
  });

  it("the real sandbox pool (probe V1): 5000.000001 in the vault, nothing owed, backed", () => {
    const p = pool("sandbox");
    expect(p.status).toBe("backed");
    expect(p.backingUsd).toBe(5000.000001);
    expect(p.owedUsd).toBe(0);
    expect(p.lpIfTouchedUsd).toBe(0.000001);
  });

  it("a pool whose LPs all left is still checked for backing, with no LP exposure", () => {
    const p = pool("pulled");
    expect(p.status).toBe("backed");
    expect(p.pulled).toBe(true);
    expect([p.seedUsd, p.keeperSeedUsd, p.lpIfTouchedUsd, p.maxLpLossUsd]).toEqual([0, 0, 0, 0]);
    expect(p.premiumsUsd).toBeNull();
  });

  it("another LP's deposit that could not be read leaves the LP figures unknown, not the backing", () => {
    const f = fixture("otherLp");
    if (!f.read.ok) throw new Error("fixture");
    const p = ledgerPool(f.meta, { ok: true, chain: { ...f.read.chain, lpDepositRaw: null } }, NOW);
    expect(p.status).toBe("backed");
    expect([p.seedUsd, p.premiumsUsd, p.lpIfTouchedUsd]).toEqual([null, null, null]);
    expect(p.keeperSeedUsd).toBe(1000);
  });

  it("a pool past its end is marked as resolving", () => {
    const f = fixture("funded");
    expect(ledgerPool(f.meta, f.read, f.meta.endTs).ended).toBe(true);
    expect(ledgerPool(f.meta, f.read, f.meta.endTs - 1).ended).toBe(false);
  });
});

describe("ledger: badge (never green by default)", () => {
  const ok = { listOk: true, ruleConfirmed: true };
  it("FULLY BACKED only when every pool is backed", () => {
    expect(ledgerBadge(BACKED.map(pool), ok).badge).toBe("FULLY BACKED");
  });
  it("one short pool makes it UNDERFUNDED", () => {
    const r = ledgerBadge([...BACKED.map(pool), pool("underfunded")], ok);
    expect(r.badge).toBe("UNDERFUNDED");
    expect(r.reason).toMatch(/^1 of 6 pools/);
  });
  it("any failed read makes it UNKNOWN", () => {
    expect(ledgerBadge([...BACKED.map(pool), pool("rpcFailure")], ok).badge).toBe("UNKNOWN");
  });
  it("an unread pool list or an unconfirmed rule is UNKNOWN even when every pool is backed", () => {
    expect(ledgerBadge(BACKED.map(pool), { ...ok, listOk: false }).badge).toBe("UNKNOWN");
    expect(ledgerBadge(BACKED.map(pool), { ...ok, ruleConfirmed: false }).badge).toBe("UNKNOWN");
  });
  it("no open pool is its own neutral state, not FULLY BACKED", () => {
    expect(ledgerBadge([], ok).badge).toBe("NO OPEN POOLS");
  });
});

describe("ledger: totals and keeper capital", () => {
  it("adds up the pools, and an unknown pool makes a total unavailable", () => {
    const t = ledgerTotals(BACKED.map(pool));
    expect(t.pools).toBe(5);
    expect(t.backingUsd).toBeCloseTo(5019.4 + 1000 + 5000.000001 + 1260.5 + 1530, 6);
    expect(t.owedUsd).toBeCloseTo(500.29 + 1000 + 0 + 760.5 + 300, 6);
    expect(t.premiumsUsd).toBeCloseTo(19.4 + 20 + 0.000001 + 0 + 30, 6);
    expect(ledgerTotals([...BACKED.map(pool), pool("rpcFailure")]).owedUsd).toBeNull();
  });

  it("capital is free mUSDC plus the keeper's seeds; sides group one asset and direction", () => {
    const c = keeperCapital(BACKED.map(pool), fx.keeperUsdc);
    expect(c.capitalUsd).toBe(fx.expectedCrash.keeperCapitalUsd);
    expect(c.deployedUsd).toBe(11980);
    expect(c.deployedShare).toBeCloseTo(11980 / 31980, 9);
    const sol = c.sides.find((s) => s.side === "SOL long cover")!;
    expect(sol.pools).toBe(4);
    expect(sol.seedUsd).toBe(10980);
    expect(sol.share).toBeCloseTo(10980 / 31980, 9);
  });

  it("no free-mUSDC figure means no capital figure", () => {
    expect(keeperCapital(BACKED.map(pool), null).capitalUsd).toBeNull();
  });
});

const market = (key: Key, over: Partial<KeeperMarket> = {}): KeeperMarket => {
  const m = fixture(key).meta;
  return {
    pda: m.pda,
    marketId: 1,
    name: m.name,
    symbol: m.symbol,
    dir: m.dir,
    strike: m.strike,
    endTs: m.endTs,
    demo: m.demo,
    createdAt: NOW - 600,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: m.touched ? { price: m.strike, ts: NOW - 60, source: "phoenix-mark" } : null,
    resolved: null,
    ...over,
  } as KeeperMarket;
};

function sources(keys: Key[], over: Partial<SafetySources> = {}): SafetySources {
  const state = { ok: true, keeper: "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn", markets: keys.map((k) => market(k)), keeperSol: 8.19 } as unknown as KeeperState;
  return {
    state: async () => state,
    health: async () => ({ status: "green", keeperSol: 8.2, keeperUsdc: fx.keeperUsdc, regime: null }),
    readPools: async (pdas) => pdas.map((pda) => fx.pools.find((p) => p.meta.pda === pda)!.read as PoolRead),
    spot: async () => SPOT,
    now: () => NOW,
    globalCapFrac: 0.8,
    ...over,
  };
}

describe("report: the /api/safety answer", () => {
  it("backed pools from the keeper's list give FULLY BACKED with capital and caps", async () => {
    const r = await buildSafetyReport(sources(BACKED));
    expect(r.badge).toBe("FULLY BACKED");
    expect(r.pools).toHaveLength(5);
    expect(r.keeper.capitalUsd).toBe(31980);
    expect(r.keeper.globalCapFrac).toBe(0.8);
    expect(r.keeper.assetCapFrac).toBeNull();
    expect(r.keeper.sideCapFrac).toBeNull();
    expect(r.keeper.sol).toBe(8.2);
    expect(r.errors).toEqual([]);
  });

  it("the per-asset and per-side caps show as enforced only when the keeper's limits pass them in", async () => {
    const none = await buildSafetyReport(sources(BACKED));
    expect(capsNote(none.keeper.assetCapFrac, none.keeper.sideCapFrac)).toBe(
      "The keeper enforces the global seed cap above. The real-money plan's 40% per-asset cap and 50% per-side cap are not enforced yet.",
    );
    const asset = await buildSafetyReport(sources(BACKED, { assetCapFrac: 0.4 }));
    expect(asset.keeper.assetCapFrac).toBe(0.4);
    expect(capsNote(asset.keeper.assetCapFrac, asset.keeper.sideCapFrac)).toBe(
      "The keeper enforces the global seed cap above and the 40% per-asset cap. The real-money plan's 50% per-side cap is not enforced yet.",
    );
    expect(capsNote(0.4, 0.5)).toBe("The keeper enforces the global seed cap above, the 40% per-asset cap and the 50% per-side cap.");
    expect(capsNote(Number.NaN, null)).toContain("40% per-asset cap and 50% per-side cap are not enforced yet");
  });

  it("a forced underfunded pool gives UNDERFUNDED", async () => {
    expect((await buildSafetyReport(sources([...BACKED, "underfunded"]))).badge).toBe("UNDERFUNDED");
  });

  it("a chain read that throws makes every pool unknown and the badge UNKNOWN, never green", async () => {
    const r = await buildSafetyReport(
      sources(BACKED, {
        readPools: async () => {
          throw new Error("fetch failed https://devnet.helius-rpc.com/?api-key=SECRET");
        },
      }),
    );
    expect(r.badge).toBe("UNKNOWN");
    expect(r.pools.every((p) => p.status === "unknown")).toBe(true);
    expect(r.errors.join(" ")).toMatch(/Devnet: the chain read failed/);
    expect(JSON.stringify(r)).not.toMatch(/helius|SECRET/);
  });

  it("an unreadable keeper is UNKNOWN with no pools; a missing health still shows SOL from the state", async () => {
    const r = await buildSafetyReport(sources(BACKED, { state: async () => null }));
    expect(r.badge).toBe("UNKNOWN");
    expect(r.pools).toEqual([]);
    const h = await buildSafetyReport(sources(BACKED, { health: async () => null }));
    expect(h.keeper.sol).toBe(8.19);
    expect(h.keeper.usdc).toBeNull();
    expect(h.keeper.capitalUsd).toBeNull();
    expect(h.errors).toContain("The keeper's health could not be read.");
  });

  it("only open ABG: pools: resolved ones, other names and pools chain says resolved are left out", async () => {
    const s = sources(BACKED);
    const st = (await s.state())!;
    st.markets.push(market("underfunded", { resolved: { side: "yes", sig: null, ts: NOW - 5 } }));
    st.markets.push(market("rpcFailure", { name: "OTHER:ETH" }));
    const resolvedOnChain = fx.pools.find((p) => p.key === "funded")!.read as PoolRead;
    const r = await buildSafetyReport({
      ...s,
      state: async () => st,
      readPools: async (pdas) =>
        pdas.map((pda) => {
          const read = fx.pools.find((p) => p.meta.pda === pda)!.read as PoolRead;
          return pda === "FundedPoo1111111111111111111111111111111111" && resolvedOnChain.ok
            ? { ok: true as const, chain: { ...resolvedOnChain.chain, resolved: true } }
            : read;
        }),
    });
    expect(r.pools.map((p) => p.pda)).not.toContain("FundedPoo1111111111111111111111111111111111");
    expect(r.pools.map((p) => p.pda)).not.toContain("ShortPoo11111111111111111111111111111111111");
    expect(r.pools.map((p) => p.pda)).not.toContain("FailPoo111111111111111111111111111111111111");
    expect(r.badge).toBe("FULLY BACKED");
  });

  it("an unconfirmed backing rule is UNKNOWN", async () => {
    expect((await buildSafetyReport(sources(BACKED, { ruleConfirmed: false }))).badge).toBe("UNKNOWN");
  });

  it("the runway comes from the keeper's SOL burn", async () => {
    const s = sources(BACKED);
    const st = (await s.state())!;
    st.solBurn = { perDay: 0.41, hours: 30, samples: 91 };
    const r = await buildSafetyReport({ ...s, state: async () => st });
    expect(r.keeper.burnPerDay).toBe(0.41);
    expect(r.keeper.runwayDays).toBe(20);
  });
});

describe("crash test: the engine", () => {
  it("touchTime: a straight line from spot, 0 when already through the strike, null when it never gets there", () => {
    expect(touchTime("DN", 90, 100, -30, 3600)).toBeCloseTo(1200, 9);
    expect(touchTime("DN", 90, 100, -10, 3600)).toBeCloseTo(3600, 9);
    expect(touchTime("DN", 89.99, 100, -10, 3600)).toBeNull();
    expect(touchTime("DN", 101, 100, -10, 3600)).toBe(0);
    expect(touchTime("UP", 110, 100, 20, 3600)).toBeCloseTo(1800, 9);
    expect(touchTime("UP", 110, 100, -20, 3600)).toBeNull();
    expect(touchTime("DN", 90, 100, 30, 3600)).toBeNull();
    expect(touchTime("DN", 90, 0, -30, 3600)).toBeNull();
  });

  const backed = () => crashPools(BACKED.map(pool));
  const run = (shock: number, pools: CrashPool[] = backed()) =>
    crashTest({ pools, spot: SPOT, shockPct: shock, durationSecs: SHOCK_SECS, now: NOW, keeperCapitalUsd: fx.expectedCrash.keeperCapitalUsd });

  for (const shock of ["-30", "-10", "30"] as const) {
    it(`${shock}% on the fixture gives the expected (stress-sim) answer`, () => {
      const want = fx.expectedCrash[shock];
      const c = run(Number(shock));
      const touched = c.pools.filter((p) => p.touches).map((p) => fx.pools.find((f) => f.meta.pda === p.pda)!.key);
      expect(touched).toEqual(want.touched);
      expect(c.payoutsUsd).toBeCloseTo(want.payoutsUsd, 6);
      expect(c.allCovered).toBe(want.allCovered);
      expect(c.lpLossUsd).toBeCloseTo(want.lpLossUsd, 6);
      expect(c.keeperResultUsd).toBeCloseTo(want.keeperResultUsd, 6);
      expect(c.keeperCapitalLeftUsd).toBeCloseTo(want.keeperCapitalLeftUsd, 6);
    });
  }

  it("a pool that ends before the move reaches it does not touch; one already past its end cannot touch", () => {
    const pools = backed().map((p) => (p.pda.startsWith("Exact") ? { ...p, endTs: NOW + 900 } : p));
    expect(run(-30, pools).pools.find((p) => p.pda.startsWith("Exact"))!.touches).toBe(false);
    const ended = backed().map((p) => (p.pda.startsWith("Funded") ? { ...p, endTs: NOW, strike: 60 } : p));
    expect(run(-30, ended).pools.find((p) => p.pda.startsWith("Funded"))!.touches).toBe(false);
  });

  it("isolation: a short pool is not covered, the others still are, and the total says no", () => {
    const c = run(-30, crashPools([...BACKED, "underfunded"].map((k) => pool(k as Key))));
    expect(c.allCovered).toBe(false);
    expect(c.pools.filter((p) => p.touches && p.covered === false).map((p) => p.pda)).toEqual(["ShortPoo11111111111111111111111111111111111"]);
    expect(c.pools.filter((p) => p.touches && p.covered).length).toBe(5);
  });

  it("a touched pool that could not be read makes 'every payout covered' unknown", () => {
    const c = run(30, crashPools([...BACKED, "rpcFailure"].map((k) => pool(k as Key))));
    expect(c.pools.find((p) => p.pda.startsWith("Fail"))!.touches).toBe(true);
    expect(c.allCovered).toBeNull();
    expect(c.payoutsUsd).toBeNull();
  });

  it("an asset with no price is left out and named", () => {
    const c = crashTest({ pools: backed(), spot: { SOL: 56.48 }, shockPct: -30, durationSecs: SHOCK_SECS, now: NOW, keeperCapitalUsd: null });
    expect(c.missingSpot).toEqual(["ETH"]);
    expect(c.pools.find((p) => p.pda.startsWith("OtherLp"))!.touches).toBe(false);
    expect(c.keeperCapitalLeftUsd).toBeNull();
  });

  it("only the moving assets move", () => {
    const c = crashTest({ pools: backed(), spot: SPOT, shockPct: -30, durationSecs: SHOCK_SECS, now: NOW, keeperCapitalUsd: null, symbols: ["ETH"] });
    expect(c.pools.filter((p) => p.touches).map((p) => p.symbol)).toEqual(["SOL", "ETH"]); // the SOL one was already touched
  });

  it("LPs never lose more than their seed and a covered pool always pays its owed in full (random pools)", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let i = 0; i < 500; i++) {
      const vault = Math.round(rnd() * 10_000 * 1e6) / 1e6;
      const owed = Math.round(rnd() * 12_000 * 1e6) / 1e6;
      const seedUsd = Math.round(rnd() * 8_000 * 1e6) / 1e6;
      const p: CrashPool = { pda: `p${i}`, symbol: "SOL", dir: rnd() < 0.5 ? "DN" : "UP", strike: 40 + rnd() * 30, endTs: NOW + 3600, touched: false, vaultUsd: vault, owedUsd: owed, seedUsd, keeperShare: rnd() };
      for (const s of SHOCKS) {
        const r = crashTest({ pools: [p], spot: SPOT, shockPct: s, durationSecs: SHOCK_SECS, now: NOW, keeperCapitalUsd: 0 }).pools[0];
        if (!r.touches) continue;
        expect(r.lpResultUsd!).toBeGreaterThanOrEqual(-seedUsd - 1e-9);
        expect(r.payoutUsd).toBe(owed);
        expect(r.covered).toBe(vault >= owed);
        expect(Math.abs(r.keeperResultUsd!)).toBeLessThanOrEqual(Math.abs(r.lpResultUsd!) + 1e-9);
      }
    }
  });

  it("−30% on 40 live-sized pools finishes in well under a second", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...backed()[i % 5], pda: `pool${i}` }));
    const t = performance.now();
    for (const s of SHOCKS) run(s, many);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("keeper SOL runway", () => {
  const H = 3600;
  it("keeps 7 days of samples and skips nonsense", () => {
    let log: SolSample[] = [];
    log = addSolSample(log, { ts: NOW - 8 * 86_400, sol: 10 });
    log = addSolSample(log, { ts: NOW - H, sol: 9 });
    log = addSolSample(log, { ts: NOW, sol: 8.5 });
    expect(log.map((s) => s.ts)).toEqual([NOW - H, NOW]);
    expect(addSolSample(log, { ts: NOW + 60, sol: Number.NaN })).toEqual(log);
  });

  it("burn counts the drops only (a refill is not burn) and needs 6 h of history", () => {
    const log: SolSample[] = [
      { ts: NOW - 12 * H, sol: 9 },
      { ts: NOW - 8 * H, sol: 8.8 },
      { ts: NOW - 6 * H, sol: 9.8 }, // refill
      { ts: NOW, sol: 9.5 },
    ];
    const b = solBurn(log, NOW);
    expect(b.hours).toBe(12);
    expect(b.perDay).toBeCloseTo((0.2 + 0.3) / 0.5, 9);
    expect(runwayDays(9.5, b)).toBeCloseTo(9.5 / 1, 9);
    expect(solBurn(log.slice(2), NOW).perDay).not.toBeNull(); // exactly 6 h
    expect(solBurn([{ ts: NOW - 5 * H, sol: 9 }, { ts: NOW, sol: 8 }], NOW).perDay).toBeNull();
    expect(SOL_BURN_MIN_SECS).toBe(6 * H);
  });

  it("no spend is an infinite runway, which the report shows as 'no SOL spent', not a number", () => {
    expect(runwayDays(5, { perDay: 0 })).toBe(Number.POSITIVE_INFINITY);
    expect(runwayDays(null, { perDay: 1 })).toBeNull();
    expect(runwayDays(5, { perDay: null })).toBeNull();
  });

  it("the keeper samples every 20 minutes", () => {
    expect(solSampleDueInMs(undefined, 0)).toBe(0);
    expect(solSampleDueInMs(1000, 1000_000 + 5 * 60_000)).toBe(15 * 60_000);
    expect(solSampleDueInMs(1000, 1000_000 + 25 * 60_000)).toBe(0);
  });
});

describe("the /safety page", () => {
  const html = (props: Parameters<typeof SafetyView>[0]) => renderToStaticMarkup(createElement(SafetyView, props));

  it("FULLY BACKED in emerald, every pool with devnet Solscan links for pool, vault and YES mint", async () => {
    const r = await buildSafetyReport(sources(BACKED));
    const h = html({ report: r, now: NOW });
    expect(h).toMatch(/data-badge="FULLY BACKED"/);
    expect(h).toMatch(/class="badge badge-green[^"]*" data-part="safety-badge">FULLY BACKED/);
    const links = [...h.matchAll(/href="(https:\/\/solscan\.io\/account\/[^"]+)"/g)].map((m) => m[1]);
    expect(links.every((l) => l.endsWith("?cluster=devnet"))).toBe(true);
    for (const a of ["FundedPoo1111111111111111111111111111111111", "FundedVau1t111111111111111111111111111111111", "FundedYes11111111111111111111111111111111111"]) {
      expect(links).toContain(`https://solscan.io/account/${a}?cluster=devnet`);
    }
    expect(h.match(/data-part="safety-row"/g)).toHaveLength(5);
    expect(h.match(/data-part="safety-card"/g)).toHaveLength(5);
  });

  it("UNDERFUNDED in crimson, UNKNOWN and NO OPEN POOLS muted; an unknown pool reads 'unavailable', never $0.00", async () => {
    expect(html({ report: await buildSafetyReport(sources([...BACKED, "underfunded"])), now: NOW })).toMatch(/badge badge-red[^"]*" data-part="safety-badge">UNDERFUNDED/);
    const unk = html({ report: await buildSafetyReport(sources(["rpcFailure"])), now: NOW });
    expect(unk).toMatch(/badge badge-muted[^"]*" data-part="safety-badge">UNKNOWN/);
    expect(unk).toContain("unavailable");
    expect(unk).not.toMatch(/\$0\.00/);
    expect(html({ report: await buildSafetyReport(sources([])), now: NOW })).toMatch(/badge-muted[^"]*" data-part="safety-badge">NO OPEN POOLS/);
  });

  it("before the first answer it says reading, and if it never comes it says UNKNOWN", () => {
    expect(html({ report: null, loading: true, now: NOW })).toMatch(/data-state="loading"[\s\S]*READING…/);
    const failed = html({ report: null, failed: true, now: NOW });
    expect(failed).toMatch(/data-state="unavailable"/);
    expect(failed).toMatch(/data-part="safety-badge">UNKNOWN/);
    expect(failed).not.toMatch(/FULLY BACKED/);
  });

  it("the crash test: six shocks, the simulation label, and the −30% result", async () => {
    const r = await buildSafetyReport(sources(BACKED));
    const idle = html({ report: r, now: NOW });
    expect(idle.match(/data-part="safety-shock"/g)).toHaveLength(6);
    expect(idle).toContain(CRASH_LABEL);
    const hit = html({ report: r, shock: -30, now: NOW });
    expect(hit).toMatch(/data-part="safety-crash-touched">5 of 5/);
    expect(hit).toMatch(/data-part="safety-crash-covered"[^>]*>YES/);
    expect(hit).toContain("$2,560.79");
    const none = html({ report: await buildSafetyReport(sources([])), shock: -30, now: NOW });
    expect(none).toMatch(/data-part="safety-crash-covered"[^>]*>nothing to pay/);
  });

  it("the backtest box carries only REGIME_BACKTEST §6 numbers and the caveat", () => {
    const h = html({ report: null, failed: true, now: NOW });
    const box = h.slice(h.indexOf("Backtested on real SOL data"));
    expect(box).toContain("42,048");
    expect(box).toContain("-6.3%");
    expect(box).toContain("11%");
    expect(box).toContain("76%");
    expect(box).toContain(BACKTEST.note);
    expect(BACKTEST.note).toBe("Backtest, not a promise. Demand was assumed.");
  });
});

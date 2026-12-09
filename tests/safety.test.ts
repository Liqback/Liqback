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
import { BACKTEST, CRASH_LABEL, DUST_CAUSE, DUST_MAX_RAW, REGIME_RULES_SHIPPED, SHOCK_SECS, SHOCKS } from "@/config/safety";
import { crashTest, touchTime, type CrashPool } from "@/lib/safety/crash";
import { backedLine, backingStatus, fmtGap, keeperCapital, ledgerBadge, ledgerPool, ledgerTotals, type LedgerPool, type PoolMeta, type PoolRead } from "@/lib/safety/ledger";
import { buildSafetyReport, type SafetySources } from "@/lib/safety/report";
import {
  addSolSample,
  runwayDays,
  SOL_BURN_EARLY_SAMPLES,
  SOL_BURN_EARLY_SECS,
  SOL_BURN_MIN_SECS,
  solBurn,
  solSampleDueInMs,
  type SolSample,
} from "@/lib/safety/runway";
import type { AssetMode, KeeperMarket, KeeperState, Sym } from "@/lib/types";
import { capsNote, crashPools, fmtEnds, haltLine, lateBuys, modeNowLine, modeShareLine, runwayLine, SafetyView, solOutLine } from "@/app/safety/SafetyView";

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

/** The funded pool with its YES supply `gapRaw` raw units above its vault (119 = 0.000119 mUSDC). */
const shortBy = (gapRaw: number, side: "yes" | "no" = "yes"): LedgerPool => {
  const f = fixture("funded");
  if (!f.read.ok) throw new Error("fixture");
  const c = f.read.chain;
  return ledgerPool(f.meta, { ok: true, chain: side === "yes" ? { ...c, yesSupplyRaw: c.vaultRaw + gapRaw } : { ...c, noSupplyRaw: c.vaultRaw + gapRaw } }, NOW);
};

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

  it("exactly 0.01 mUSDC short is UNDERFUNDED, and the LP loss is still capped at the seed", () => {
    const p = pool("underfunded");
    expect(p.status).toBe("underfunded");
    expect(p.gapUsd).toBe(0.01);
    expect(p.maxLpLossUsd).toBe(380);
  });

  it("I2: a vault that covers the YES side but not the NO side is underfunded (0.01 short) or dust (under 0.01)", () => {
    const p = shortBy(DUST_MAX_RAW, "no");
    expect(p.owedUsd).toBe(500.29);
    expect(p.status).toBe("underfunded");
    expect(p.gapUsd).toBe(0.01);
    expect(shortBy(1, "no").status).toBe("dust");
    expect(shortBy(1, "no").gapUsd).toBe(0.000001);
  });

  it("rounding dust: 0.000119 short (the real pool 2kH6QH…) is dust, not underfunded, with its exact gap kept", () => {
    const p = pool("dust");
    expect(p.status).toBe("dust");
    expect(p.backingUsd).toBe(500.285176);
    expect(p.owedUsd).toBe(500.285295);
    expect(p.gapUsd).toBe(0.000119);
    expect(fmtGap(p.gapUsd as number)).toBe("0.000119");
    expect(p.pulled).toBe(true);
  });

  it("the dust line is 0.01 mUSDC: 0.000119 and 0.0099 short are dust, 0.01 short is underfunded, 0 short is backed", () => {
    expect(DUST_MAX_RAW).toBe(10_000);
    for (const [gap, status, usd, shown] of [
      [119, "dust", 0.000119, "0.000119"],
      [9_900, "dust", 0.0099, "0.0099"],
      [9_999, "dust", 0.009999, "0.009999"],
      [10_000, "underfunded", 0.01, "0.01"],
      [0, "backed", 0, "0.00"],
    ] as const) {
      const p = shortBy(gap);
      expect(p.status).toBe(status);
      expect(p.gapUsd).toBe(usd);
      expect(fmtGap(p.gapUsd as number)).toBe(shown);
    }
    expect(backingStatus(100, 100)).toBe("backed");
    expect(backingStatus(101, 100)).toBe("backed");
    expect(backingStatus(100, 100 + 9_999)).toBe("dust");
    expect(backingStatus(100, 100 + 10_000)).toBe("underfunded");
  });

  it("a failed read is unknown with every number unavailable, never zero", () => {
    const p = pool("rpcFailure");
    expect(p.status).toBe("unknown");
    for (const k of ["backingUsd", "owedUsd", "gapUsd", "seedUsd", "premiumsUsd", "lpIfTouchedUsd", "maxLpLossUsd", "keeperSeedUsd"] as const) expect(p[k]).toBeNull();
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
  it("rounding dust (0.000119) reads BACKED · ROUNDING DUST with the exact gap and the cause, not UNDERFUNDED and not FULLY BACKED", () => {
    const r = ledgerBadge([...BACKED.map(pool), pool("dust")], ok);
    expect(r.badge).toBe("BACKED · ROUNDING DUST");
    expect(r.reason).toBe(`All 6 open pools hold the mUSDC their YES and NO holders would be paid, except 0.000119 mUSDC of rounding dust in 1 pool: ${DUST_CAUSE}`);
    expect(DUST_CAUSE).toBe("pm-AMM's withdraw rounding left an LP a few micro-tokens the vault never held.");
    // One pool is "the one open pool", never "All 1 open pool".
    expect(ledgerBadge([pool("dust")], ok).reason).toMatch(/^The one open pool holds the mUSDC its YES and NO holders would be paid, except /);
  });
  it("the FULLY BACKED reason is worded for 0, 1 and N pools", () => {
    expect(backedLine(0)).toBe("No cover pool is open right now, so nothing is owed.");
    expect(backedLine(1)).toBe("The one open pool holds at least the mUSDC its YES and NO holders would be paid, whichever way it settles.");
    expect(backedLine(6)).toBe("All 6 open pools hold at least the mUSDC their YES and NO holders would be paid, whichever way they settle.");
    expect(ledgerBadge([], ok)).toEqual({ badge: "NO OPEN POOLS", reason: backedLine(0) });
    expect(ledgerBadge([pool(BACKED[0])], ok)).toEqual({ badge: "FULLY BACKED", reason: backedLine(1) });
    expect(ledgerBadge(BACKED.map(pool), ok).reason).toBe(backedLine(BACKED.length));
    for (const n of [0, 1, 2, 6]) expect(backedLine(n)).not.toMatch(/All 1 |\btoken/);
  });
  it("at the dust line: 0.0099 short is BACKED · ROUNDING DUST, 0.01 short is UNDERFUNDED", () => {
    const dust = ledgerBadge([...BACKED.map(pool), shortBy(9_900)], ok);
    expect(dust.badge).toBe("BACKED · ROUNDING DUST");
    expect(dust.reason).toContain("except 0.0099 mUSDC of rounding dust in 1 pool");
    expect(ledgerBadge([...BACKED.map(pool), shortBy(10_000)], ok).badge).toBe("UNDERFUNDED");
    // Dust in several pools is added up, to the micro-unit.
    expect(ledgerBadge([pool("dust"), shortBy(9_900)], ok).reason).toContain("except 0.010019 mUSDC of rounding dust in 2 pools");
  });
  it("dust never hides a real gap or a failed read: UNDERFUNDED and UNKNOWN still win", () => {
    expect(ledgerBadge([...BACKED.map(pool), pool("dust"), pool("underfunded")], ok).badge).toBe("UNDERFUNDED");
    expect(ledgerBadge([...BACKED.map(pool), pool("dust"), pool("rpcFailure")], ok).badge).toBe("UNKNOWN");
    expect(ledgerBadge([pool("dust")], { ...ok, ruleConfirmed: false }).badge).toBe("UNKNOWN");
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
    expect(capsNote(0.4, 0.5)).toBe("The keeper enforces the global seed cap above, the 40% per-asset cap and the 50% per-side cap on live pools.");
    // What /api/safety passes today (keeper/limits.ts liveSeedCaps): REGIME_BACKTEST §5 item 6's 40% per side.
    expect(capsNote(0.4, 0.4)).toBe("The keeper enforces the global seed cap above, the 40% per-asset cap and the 40% per-side cap on live pools.");
    expect(capsNote(Number.NaN, null)).toContain("40% per-asset cap and 50% per-side cap are not enforced yet");
  });

  it("a forced underfunded pool gives UNDERFUNDED", async () => {
    expect((await buildSafetyReport(sources([...BACKED, "underfunded"]))).badge).toBe("UNDERFUNDED");
  });

  it("a rounding-dust pool gives BACKED · ROUNDING DUST and keeps its exact gap in the answer", async () => {
    const r = await buildSafetyReport(sources([...BACKED, "dust"]));
    expect(r.badge).toBe("BACKED · ROUNDING DUST");
    const d = r.pools.find((p) => p.pda.startsWith("Dust"))!;
    expect([d.status, d.gapUsd]).toEqual(["dust", 0.000119]);
    expect(r.pools.filter((p) => p.status === "backed")).toHaveLength(5);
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

  it("counts every venue's open pools: ABG-HL and ABG-JP as well as ABG (security review M3)", async () => {
    const before = (await buildSafetyReport(sources(BACKED))).pools.map((p) => p.pda);
    expect(before.length).toBeGreaterThan(1);
    const s = sources(BACKED);
    const st = (await s.state())!;
    const [a, b] = st.markets.filter((m) => before.includes(m.pda));
    a.name = a.name.replace(/^ABG:/, "ABG-HL:");
    b.name = b.name.replace(/^ABG:/, "ABG-JP:");
    expect(a.name.startsWith("ABG-HL:") && b.name.startsWith("ABG-JP:")).toBe(true);
    expect((await buildSafetyReport(s)).pools.map((p) => p.pda).sort()).toEqual([...before].sort());
    // Not every name that starts with ABG: only a venue's prefix.
    a.name = a.name.replace(/^ABG-HL:/, "ABG-XX:");
    expect((await buildSafetyReport(s)).pools.map((p) => p.pda)).not.toContain(a.pda);
  });

  it("an unconfirmed backing rule is UNKNOWN", async () => {
    expect((await buildSafetyReport(sources(BACKED, { ruleConfirmed: false }))).badge).toBe("UNKNOWN");
  });

  it("the runway comes from the keeper's SOL burn, counted down to its 1 SOL reserve", async () => {
    const s = sources(BACKED);
    const st = (await s.state())!;
    st.solBurn = { perDay: 0.41, hours: 30, samples: 91 };
    const r = await buildSafetyReport({ ...s, state: async () => st });
    expect(r.keeper.burnPerDay).toBe(0.41);
    // (8.2 SOL − the 1 SOL reserve) / 0.41 SOL a day = 17.56: the SOL under the reserve opens no pool.
    expect(r.keeper.runwayDays).toBe(17.6);
    expect(r.keeper.burnEarlyPerDay).toBeNull();
    expect(r.keeper.runwayEarlyDays).toBeNull();
  });

  it("before 6 h of samples, an early burn estimate and its runway, apart from the firm figures", async () => {
    const s = sources(BACKED);
    const st = (await s.state())!;
    st.solBurn = { perDay: null, hours: 5, samples: 16, earlyPerDay: 2.05 };
    const r = await buildSafetyReport({ ...s, state: async () => st });
    expect(r.keeper).toMatchObject({ burnPerDay: null, runwayDays: null, burnHours: 5, burnEarlyPerDay: 2.05, runwayEarlyDays: 3.5 });
    // A keeper from before the field: no early estimate, never a made-up one.
    st.solBurn = { perDay: null, hours: 5, samples: 16 };
    const old = await buildSafetyReport({ ...s, state: async () => st });
    expect(old.keeper).toMatchObject({ burnEarlyPerDay: null, runwayEarlyDays: null });
  });

  it("carries where the keeper's SOL went, largest kind first; nothing until its ledger has read", async () => {
    const s = sources(BACKED);
    const st = (await s.state())!;
    expect((await buildSafetyReport({ ...s, state: async () => st })).keeper.solOut).toBeNull();
    st.solSpend = {
      hours: 24,
      outSol: 0.61,
      inSol: 0,
      byKind: { "fee-grant": { count: 4, sol: 0.048 }, "pool-open": { count: 20, sol: 0.556 }, resolve: { count: 20, sol: 0.006 } },
      recent: [],
      since: 1796500000,
    };
    const r = await buildSafetyReport({ ...s, state: async () => st });
    expect(r.keeper.solOut).toEqual({
      hours: 24,
      sol: 0.61,
      kinds: [
        { kind: "pool-open", count: 20, sol: 0.556 },
        { kind: "fee-grant", count: 4, sol: 0.048 },
        { kind: "resolve", count: 20, sol: 0.006 },
      ],
      gapAt: null,
    });
    // Read but nothing went out: a zero, not "not read".
    st.solSpend = { hours: 2, outSol: 0, inSol: 0, byKind: {}, recent: [], since: 1796500000 };
    expect((await buildSafetyReport({ ...s, state: async () => st })).keeper.solOut).toEqual({ hours: 2, sol: 0, kinds: [], gapAt: null });
    st.solSpend = { hours: 0, outSol: 0, inSol: 0, byKind: {}, recent: [], since: null };
    expect((await buildSafetyReport({ ...s, state: async () => st })).keeper.solOut).toBeNull();
    // Still catching up: how far it has read goes with the sums; caught up (no `behind`), nothing is added.
    st.solSpend = { hours: 24, outSol: 0.0278, inSol: 0, byKind: { "pool-open": { count: 1, sol: 0.0278 } }, recent: [], since: 1796500000, behind: { readTo: 1796500000, waiting: 380 } };
    expect((await buildSafetyReport({ ...s, state: async () => st })).keeper.solOut).toEqual({
      hours: 24,
      sol: 0.0278,
      kinds: [{ kind: "pool-open", count: 1, sol: 0.0278 }],
      gapAt: null,
      behind: { readTo: 1796500000, waiting: 380 },
    });
  });

  it("carries the keeper's split of buys after a touch; a keeper from before the split shows neither figure", async () => {
    const health = (h: object) => async () => ({ status: "green", keeperSol: 8.2, keeperUsdc: fx.keeperUsdc, regime: null, ...h });
    const split = await buildSafetyReport(sources(BACKED, { health: health({ swapsAfterTouch: 0, swapsAfterTouchDemoOrTest: 1 }) }));
    expect(split.keeper.buysAfterTouch).toEqual({ live: 0, demoOrTest: 1 });
    const before = await buildSafetyReport(sources(BACKED, { health: health({ swapsAfterTouch: 1 }) }));
    expect(before.keeper.buysAfterTouch).toEqual({ live: null, demoOrTest: null });
    const none = await buildSafetyReport(sources(BACKED, { health: async () => null }));
    expect(none.keeper.buysAfterTouch).toEqual({ live: null, demoOrTest: null });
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

  it("rounding dust: a vault 0.000119 or 0.0099 short of its payout counts as covered, with the shortfall kept; 0.01 short is not covered", () => {
    const c = run(-30, crashPools([...BACKED, "dust"].map((k) => pool(k as Key))));
    const d = c.pools.find((p) => p.pda.startsWith("Dust"))!;
    expect([d.touches, d.covered, d.dust, d.shortUsd, d.payoutUsd]).toEqual([true, true, true, 0.000119, 500.285295]);
    expect(c.allCovered).toBe(true);
    expect(c.dustUsd).toBe(0.000119);
    const at = (gap: number) => run(-30, crashPools([shortBy(gap)])).pools[0];
    expect([at(9_900).covered, at(9_900).dust, at(9_900).shortUsd]).toEqual([true, true, 0.0099]);
    expect([at(10_000).covered, at(10_000).dust, at(10_000).shortUsd]).toEqual([false, false, 0.01]);
    expect(run(-30, crashPools([shortBy(10_000)])).allCovered).toBe(false);
    expect(run(-30, crashPools([shortBy(10_000)])).dustUsd).toBe(0);
    // The fixture's backed pools carry no dust.
    expect(run(-30).dustUsd).toBe(0);
    expect(run(-30).pools.every((p) => p.shortUsd === 0 && !p.dust)).toBe(true);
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
        const gapRaw = Math.round(owed * 1e6) - Math.round(vault * 1e6);
        expect(r.covered).toBe(gapRaw < DUST_MAX_RAW);
        expect(r.dust).toBe(gapRaw > 0 && gapRaw < DUST_MAX_RAW);
        expect(r.shortUsd).toBe(Math.max(0, gapRaw) / 1e6);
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
    expect(runwayDays(9.5, b, 1)).toBeCloseTo((9.5 - 1) / 1, 9);
    expect(solBurn(log.slice(2), NOW).perDay).not.toBeNull(); // exactly 6 h
    expect(solBurn([{ ts: NOW - 5 * H, sol: 9 }, { ts: NOW, sol: 8 }], NOW).perDay).toBeNull();
    expect(SOL_BURN_MIN_SECS).toBe(6 * H);
  });

  it("from 1 h and 3 samples to 6 h, the same rate as an early estimate; the firm rate stays null", () => {
    // The live keeper at 00:09 CST Dec 6: its log started with the 19:03 deploy, 16 samples over 5.0 h.
    const live: SolSample[] = Array.from({ length: 16 }, (_, i) => ({ ts: NOW - 5 * H + i * 1200, sol: 10 - i * 0.02 }));
    const b = solBurn(live, NOW);
    expect(b.perDay).toBeNull();
    expect(b.hours).toBe(5);
    expect(b.earlyPerDay).toBeCloseTo((15 * 0.02) / (5 / 24), 5);
    // Under an hour, or only two samples: nothing yet.
    expect(solBurn(live.slice(-3), NOW).earlyPerDay).toBeNull(); // 40 minutes
    expect(solBurn([{ ts: NOW - 2 * H, sol: 9 }, { ts: NOW, sol: 8 }], NOW).earlyPerDay).toBeNull();
    expect(SOL_BURN_EARLY_SECS).toBe(H);
    expect(SOL_BURN_EARLY_SAMPLES).toBe(3);
    // Refills are not burn here either.
    const refilled = solBurn([{ ts: NOW - 2 * H, sol: 5 }, { ts: NOW - H, sol: 10 }, { ts: NOW, sol: 9.9 }], NOW);
    expect(refilled.earlyPerDay).toBeCloseTo(0.1 * 12, 5);
    // Once the firm rate is there, the early one goes.
    const firm = solBurn([{ ts: NOW - 7 * H, sol: 9 }, { ts: NOW - 3 * H, sol: 8.9 }, { ts: NOW, sol: 8.8 }], NOW);
    expect(firm.perDay).not.toBeNull();
    expect(firm.earlyPerDay).toBeNull();
    expect(solBurn([], NOW)).toEqual({ perDay: null, hours: 0, samples: 0, earlyPerDay: null });
  });

  it("no spend is an infinite runway, which the report shows as 'no SOL spent', not a number", () => {
    expect(runwayDays(5, { perDay: 0 }, 1)).toBe(Number.POSITIVE_INFINITY);
    expect(runwayDays(null, { perDay: 1 }, 1)).toBeNull();
    expect(runwayDays(5, { perDay: null }, 1)).toBeNull();
  });

  it("the runway counts down to the floor, never below it, and never past a floor it cannot read", () => {
    // FINAL_SWEEP B2: 13.79 SOL at 5.33 SOL/day is 2.4 days to the 1 SOL reserve, not 2.6 to zero.
    expect(runwayDays(13.79, { perDay: 5.33 }, 1)).toBeCloseTo(12.79 / 5.33, 9);
    expect(runwayDays(1, { perDay: 0.5 }, 1)).toBe(0);
    expect(runwayDays(0.4, { perDay: 0.5 }, 1)).toBe(0);
    expect(runwayDays(5, { perDay: 1 }, Number.NaN)).toBeNull();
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

  it("rounding dust: a green BACKED · ROUNDING DUST badge, the pool tagged BACKED · DUST with its exact gap and cause; 0.01 short still reads SHORT", async () => {
    const r = await buildSafetyReport(sources([...BACKED, "dust"]));
    const h = html({ report: r, now: NOW });
    expect(h).toMatch(/data-badge="BACKED · ROUNDING DUST"/);
    expect(h).toMatch(/class="badge badge-green[^"]*" data-part="safety-badge">BACKED · ROUNDING DUST/);
    expect(h).toContain("except 0.000119 mUSDC of rounding dust in 1 pool");
    expect(h.match(/>BACKED · DUST</g)).toHaveLength(2); // the phone card and the table row
    const notes = [...h.matchAll(/data-part="safety-dust">([^<]*)</g)].map((m) => m[1]);
    expect(notes).toHaveLength(2);
    for (const n of notes) expect(n).toBe("Rounding dust: vault 0.000119 mUSDC short. pm-AMM&#x27;s withdraw rounding left an LP a few micro-tokens the vault never held.");
    expect(h).not.toMatch(/UNDERFUNDED|>SHORT</);

    const crash = html({ report: r, shock: -30, now: NOW });
    expect(crash).toMatch(/data-part="safety-crash-covered"[^>]*>YES · rounding dust</);
    expect(crash).toMatch(/data-part="safety-crash-dust">Rounding dust: these vaults are 0.000119 mUSDC short of their payouts in all/);
    expect(crash).toContain("vault 0.000119 short (rounding dust)");

    const short = html({ report: await buildSafetyReport(sources([...BACKED, "underfunded"])), shock: -30, now: NOW });
    expect(short.match(/>SHORT</g)).toHaveLength(2);
    expect(short).toMatch(/data-part="safety-crash-covered"[^>]*>NO</);
    expect(short).not.toMatch(/rounding dust|data-part="safety-dust"/);
  });

  it("a pulled pool's premiums read 'pulled' with why, not 'unavailable'; an LP deposit not read still reads 'unavailable'", async () => {
    const premiums = (h: string) => [...h.matchAll(/data-part="safety-premiums">([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const cells = premiums(html({ report: await buildSafetyReport(sources(BACKED)), now: NOW }));
    expect(cells).toHaveLength(5);
    const pulled = cells.filter((c) => />pulled</.test(c));
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toContain('title="The keeper withdrew this pool&#x27;s liquidity; the premiums left the vault with it."');
    expect(cells.some((c) => c.includes("unavailable"))).toBe(false);
    // The ledger still holds no figure for it: nothing is invented.
    expect(pool("pulled").premiumsUsd).toBeNull();

    const f = fixture("otherLp");
    if (!f.read.ok) throw new Error("fixture");
    const unread: PoolRead = { ok: true, chain: { ...f.read.chain, lpDepositRaw: null } };
    const r = await buildSafetyReport(sources(["otherLp"], { readPools: async (pdas) => pdas.map(() => unread) }));
    expect(premiums(html({ report: r, now: NOW }))).toEqual(["unavailable"]);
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

  const backtestItems = (h: string) => {
    const box = h.slice(h.indexOf("Backtested on real SOL data"));
    const list = box.slice(box.indexOf('data-part="safety-backtest"'), box.indexOf("</ul>"));
    return { box, items: [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]) };
  };
  const VAULT_FACT = "9 market regimes from real Binance SOL 1-minute prices, 42,048 simulated runs: no pool ever owed more than the collateral in its own vault.";

  it("the backtest box carries only REGIME_BACKTEST §6 numbers and the caveat (§5's rules shipped: all three lines)", () => {
    const { box, items } = backtestItems(html({ report: null, failed: true, now: NOW, regimeRulesShipped: true }));
    expect(items).toEqual([
      VAULT_FACT,
      // Which figure it is (the whole book under honest buyers, REGIME_BACKTEST §1.2), so Boost's far lower
      // windows on /earn don't read as a contradiction: it links to them.
      'With the hardened risk rules, the underwriting pool&#x27;s worst result in any regime was -6.3% (whole book, honest buyers), with a worst drawdown of 11%. Boost, which loses first, can lose far more: <a href="/earn#window-returns" class="underline decoration-orange underline-offset-2" data-part="safety-tranche-link">window returns by tranche</a>.',
      "Cover sales paused automatically for 76% of the FTX collapse window.",
    ]);
    expect(box).toContain(BACKTEST.note);
    expect(BACKTEST.note).toBe("Backtest, not a promise. Demand was assumed.");
  });

  it("until REGIME_BACKTEST §5's rules ship, the box keeps only the vault fact and the caveat: no rules-dependent result", () => {
    const { box, items } = backtestItems(html({ report: null, failed: true, now: NOW, regimeRulesShipped: false }));
    expect(items).toEqual([VAULT_FACT]);
    expect(box).toContain(BACKTEST.note);
    for (const claim of ["hardened risk rules", "-6.3%", "drawdown", "11%", "FTX", "76%"]) expect(box).not.toContain(claim);
  });

  it("the page follows the REGIME_RULES_SHIPPED switch, which is on now that §5's rules are live", async () => {
    const r = await buildSafetyReport(sources(BACKED));
    const shown = backtestItems(html({ report: r, now: NOW })).items;
    expect(shown).toEqual(backtestItems(html({ report: r, now: NOW, regimeRulesShipped: REGIME_RULES_SHIPPED })).items);
    expect(shown).toHaveLength(REGIME_RULES_SHIPPED ? 3 : 1);
    // Flipped with the keeper change that ships REGIME_BACKTEST §5 items 1-6 (was false).
    expect(REGIME_RULES_SHIPPED).toBe(true);
  });
});

describe("/safety: a pool's end time", () => {
  // 2026-12-05 17:19 CST (Saturday).
  const now = 1796512740;
  it("is the CST time alone when the pool ends today", () => {
    expect(fmtEnds(now + 300, now)).toBe("5:24 PM CST");
    // 05:30 UTC on the 6th is still the 5th in Chicago: no weekday.
    expect(fmtEnds(1796535000, now)).toBe("11:30 PM CST");
  });
  it("names the weekday when a 24 h pool ends tomorrow, so it never reads as already ended", () => {
    expect(fmtEnds(1796596620, now)).toBe("Sun 4:37 PM CST");
  });
});

describe("/safety: the keeper's runway and its late buys", () => {
  const none = { runwayDays: null, burnPerDay: null, burnHours: null, burnEarlyPerDay: null, runwayEarlyDays: null };

  it("the runway always names the span it is measured over, and never a figure it has not measured", () => {
    expect(runwayLine({ ...none, runwayDays: 20, burnPerDay: 0.41, burnHours: 30 })).toBe("20 days to the 1 SOL reserve · 0.410 SOL/day over 30 h");
    expect(runwayLine({ ...none, burnPerDay: 0, burnHours: 30 })).toBe("no SOL spent in the window");
    expect(runwayLine({ ...none, burnPerDay: 0.41, burnHours: 30 })).toBe("unavailable (keeper SOL not read) · 0.410 SOL/day over 30 h");
    // Under 6 h: an early estimate, said to be one.
    expect(runwayLine({ ...none, burnHours: 5, burnEarlyPerDay: 2.05, runwayEarlyDays: 4.9 })).toBe("about 4.9 days to the 1 SOL reserve · early estimate, 2.050 SOL/day over 5 h");
    expect(runwayLine({ ...none, burnHours: 5, burnEarlyPerDay: 0 })).toBe("no SOL spent yet (early: 5 h of samples)");
    // Under 1 h, or a keeper that sends no early figure: measuring, with the span.
    expect(runwayLine({ ...none, burnHours: 0.7 })).toBe("measuring (0.7 h of samples)");
    expect(runwayLine({ ...none, burnHours: 0 })).toBe("unavailable");
    expect(runwayLine(none)).toBe("unavailable");
  });

  it("SOL spent: the day's total, then the largest kinds with their counts; not read yet before the ledger has read", () => {
    expect(solOutLine(null)).toBe("not read yet");
    expect(solOutLine({ hours: 2, sol: 0, kinds: [], gapAt: null })).toBe("0.000 SOL over 2 h");
    const kinds = [
      { kind: "pool-open" as const, count: 20, sol: 0.556 },
      { kind: "fee-grant" as const, count: 4, sol: 0.048 },
      { kind: "claim" as const, count: 9, sol: 0.0136 },
      { kind: "resolve" as const, count: 20, sol: 0.0001 },
      { kind: "memo" as const, count: 3, sol: 0.00002 },
      { kind: "liquidity" as const, count: 2, sol: 0.00001 },
    ];
    expect(solOutLine({ hours: 24, sol: 0.61773, kinds, gapAt: null })).toBe(
      "0.618 SOL over 24 h · pools opened 0.556 (20) · fee grants 0.048 (4) · claims 0.014 (9) · resolutions 0.000 (20) · 2 more kinds 0.000",
    );
    expect(solOutLine({ hours: 24, sol: 0.048, kinds: kinds.slice(1, 2), gapAt: 1796560000 })).toBe("0.048 SOL over 24 h · fee grants 0.048 (4) · some transactions not read");
  });

  it("SOL spent while the ledger catches up: a total so far and how far it has read, never a day it has not", () => {
    const kinds = [{ kind: "pool-open" as const, count: 40, sol: 1.112 }];
    // Dec 5, 6:20 PM CST, read so far; 380 transactions still to read.
    const readTo = Date.UTC(2026, 11, 6, 0, 20) / 1000;
    expect(solOutLine({ hours: 24, sol: 1.112, kinds, gapAt: null, behind: { readTo, waiting: 380 } })).toBe(
      "1.112 SOL so far · pools opened 1.112 (40) · catching up: read to Dec 5, 6:20 PM CST, 380 more to read",
    );
    // A pass refused on its first read, with no earlier mark of how far: only what waits is said, no span.
    expect(solOutLine({ hours: 0, sol: 0, kinds: [], gapAt: null, behind: { readTo: null, waiting: 500 } })).toBe("0.000 SOL so far · catching up: 500 more to read");
  });

  it("late buys: live ones and the rest each named; unavailable, not zero, when the keeper does not split them", () => {
    expect(lateBuys({ live: 0, demoOrTest: 1 })).toBe("0 by outside wallets on live pools · 1 on sandbox pools or by our test wallets (information)");
    expect(lateBuys({ live: null, demoOrTest: null })).toBe("unavailable");
    expect(lateBuys({ live: 2, demoOrTest: null })).toBe("unavailable");
  });

  it("the keeper panel prints both, from the report", async () => {
    const s = sources(BACKED, { health: async () => ({ status: "green", keeperSol: 8.2, keeperUsdc: fx.keeperUsdc, regime: null, swapsAfterTouch: 0, swapsAfterTouchDemoOrTest: 1 }) });
    const st = (await s.state())!;
    st.solBurn = { perDay: null, hours: 5, samples: 16, earlyPerDay: 2.05 };
    const r = await buildSafetyReport({ ...s, state: async () => st });
    const h = renderToStaticMarkup(createElement(SafetyView, { report: r, now: NOW }));
    expect(h).toContain('data-part="safety-runway">about 3.5 days to the 1 SOL reserve · early estimate, 2.050 SOL/day over 5 h<');
    expect(h).toContain('data-part="safety-late-buys">0 by outside wallets on live pools · 1 on sandbox pools or by our test wallets (information)<');
    expect(h).toContain('data-part="safety-halt">None<');
    expect(h).not.toContain("none (keeper health green)");
    // The page's headline asks the reader to check each pool, not to crash one.
    expect(h).toContain("Every cover is its own funded pool. Check each one on chain.");
    expect(h).not.toContain("crash it");
  });

  it("the halt reason answers whether new cover is halted: None, a pause's words, or the kill switch", () => {
    const k = (health: string | null, haltReason: string | null, killSwitch: boolean | null = false) => ({ health, haltReason, killSwitch });
    expect(haltLine(k("green", null))).toBe("None");
    // A red alert is not a halt: "None", with the alert after it so it is not hidden.
    expect(haltLine(k("red", "No pool is open."))).toBe("None (keeper alert: No pool is open.)");
    expect(haltLine(k("red", null))).toBe("None");
    // A pause is a halt of new cover: its own words.
    const pause = "Safety pause: new cover is paused on SOL because the market moved too fast.";
    expect(haltLine(k("amber", pause))).toBe(pause);
    expect(haltLine(k("red", "No pool is open."), "safety-pause")).toBe("Safety pause (keeper alert: No pool is open.)");
    // The kill switch halts: said as the keeper says it, also from an older keeper that sends no killSwitch.
    const kill = "The kill switch is on: no new pools and no sales. Resolution and claims still run.";
    expect(haltLine(k("red", kill, true))).toBe(kill);
    expect(haltLine(k("red", kill, null))).toBe(kill);
    expect(haltLine(k(null, null))).toBe("unavailable");
  });
});

describe("/safety: the Risk modes row (PAUSE_REDUCTION_SPEC §4.5 item 5)", () => {
  const summary = {
    today: { SOL: { minutes: 720, hardPct: 5, surgePct: 1.25, elevatedPct: 3.75, normalPct: 90 } },
    last30: { SOL: { minutes: 3600, hardPct: 2.1, surgePct: 1.4, elevatedPct: 3, normalPct: 93.5, days: 3, since: "2026-12-04" } },
    targetHardPct: 3,
    targetSurgePct: 3,
  };
  const withModes = async (riskModes: KeeperState["riskModes"], risk?: KeeperState["risk"]) => {
    const s = sources(BACKED);
    const st = (await s.state())!;
    st.riskModes = riskModes;
    if (risk) st.risk = risk;
    return buildSafetyReport({ ...s, state: async () => st });
  };
  const mode: AssetMode = { mode: "SURGE", trigger: "move5", since: NOW - 120, calmAt: 1796535000, crashGuard: false, dayRangePct: 4.2, reason: "SOL moved 1.7% in 5 minutes." };

  it("on: the keeper's minutes per mode and each asset's mode now; an asset without one is not measured yet", async () => {
    const r = await withModes(summary, { SOL: { sigmaEff: 0.9, realizedSigma: 0.7, crisis: null, mode } });
    expect(r.riskModes).toEqual({ state: "on", summary, now: { SOL: mode } });
    const h = renderToStaticMarkup(createElement(SafetyView, { report: r, now: NOW }));
    expect(h).toContain('data-part="safety-risk-modes" data-state="on"');
    expect(h).toContain('data-asset="SOL" data-mode="SURGE"');
    expect(h).toContain("now surge pricing · ends ~11:30 PM CST if calm");
    expect(h).toContain('data-part="safety-risk-today">paused 5.0% · surge 1.25% · elevated 3.75% · normal 90.0% of 720 min<');
    expect(h).toContain("Last 3 days (since 2026-12-04)");
    expect(h).toContain('data-part="safety-risk-last30">paused 2.1% · target ≤ 3% · surge 1.4%<');
    // BTC and ETH: no mode and no minutes, said so, never a 0%.
    expect(h).toContain('data-asset="BTC" data-mode="unmeasured"');
    expect(h).toContain("now not measured yet");
    expect(h).toContain('data-part="safety-risk-today">no minutes counted yet<');
  });

  it("off (null, or a keeper from before the field) and unavailable (no state) each say so", async () => {
    expect((await withModes(null)).riskModes).toEqual({ state: "off" });
    expect((await withModes(undefined)).riskModes).toEqual({ state: "off" });
    const none = await buildSafetyReport(sources(BACKED, { state: async () => null }));
    expect(none.riskModes).toEqual({ state: "unavailable" });
    const off = renderToStaticMarkup(createElement(SafetyView, { report: await withModes(null), now: NOW }));
    expect(off).toContain('data-part="safety-risk-modes" data-state="off"');
    expect(off).toContain("Off on this keeper");
    const un = renderToStaticMarkup(createElement(SafetyView, { report: none, now: NOW }));
    expect(un).toContain("unavailable (the keeper&#x27;s state could not be read)");
  });

  it("the mode now in words: a stale feed, a HARD end time, the crash guard", () => {
    expect(modeNowLine(undefined)).toBe("not measured yet");
    expect(modeNowLine({ ...mode, mode: "HARD", trigger: "stale", calmAt: null })).toBe("paused · price feed stale, resumes when it is fresh");
    expect(modeNowLine({ ...mode, mode: "HARD", trigger: "move5" })).toBe("paused · ends ~11:30 PM CST if calm");
    expect(modeNowLine({ ...mode, mode: "NORMAL", trigger: null, calmAt: null, crashGuard: true })).toBe("normal · crash guard on");
    expect(modeNowLine({ ...mode, mode: "ELEVATED", trigger: null, calmAt: null })).toBe("elevated");
    expect(modeShareLine(undefined)).toBe("no minutes counted yet");
    expect(modeShareLine({ minutes: 0, hardPct: 0, surgePct: 0, elevatedPct: 0, normalPct: 0 })).toBe("no minutes counted yet");
  });
});

describe("report in a safety pause (FINAL_SWEEP J5)", () => {
  const pause = { status: "amber", mode: "safety-pause", keeperSol: 8.2, keeperUsdc: fx.keeperUsdc, regime: "CRISIS" };

  it("every pool backed while the keeper reports a safety pause reads FULLY BACKED · SAFETY PAUSE", async () => {
    const r = await buildSafetyReport(sources(BACKED, { health: async () => pause }));
    expect(r.badge).toBe("FULLY BACKED · SAFETY PAUSE");
    expect(r.mode).toBe("safety-pause");
  });

  it("a safety pause never lifts a pool that is not backed", async () => {
    const r = await buildSafetyReport(sources(BACKED, { health: async () => pause, readPools: async () => { throw new Error("rpc down"); } }));
    expect(r.badge).toBe("UNKNOWN");
  });

  it("plain health reads mode normal; a failed health read reads null", async () => {
    expect((await buildSafetyReport(sources(BACKED, { health: async () => ({ status: "green", mode: "normal" }) }))).mode).toBe("normal");
    expect((await buildSafetyReport(sources(BACKED, { health: async () => null }))).mode).toBeNull();
  });

  it("the crisis log is the keeper's own, and unavailable (null) when it did not report one", async () => {
    const log = [{ at: NOW - 3600, endedAt: null, ongoing: true, assets: [], pools: [], firstWithdrawSecs: null, allWithdrawnSecs: null, withdrawnUsdc: null, buysAfterPull: 0 }];
    const base = sources(BACKED);
    const withLog = await buildSafetyReport({ ...base, state: async () => ({ ...(await base.state())!, crisisLog: log }) as KeeperState });
    expect(withLog.crisisLog).toEqual(log);
    expect((await buildSafetyReport(sources(BACKED))).crisisLog).toBeNull();
    expect((await buildSafetyReport(sources(BACKED, { state: async () => null }))).crisisLog).toBeNull();
  });
});


// /proof (DEV_PROMPT_TONIGHT session 4, item 3): every derived figure as a pure function (zero, failed-read and
// partial cases), the simulated numbers pinned to the data file they come from, and the page's states.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeStats, type PublicStats, type StatsInput } from "../keeper/stats";
import { ProofView, type ProofProps } from "../src/app/proof/ProofView";
import { Footer } from "../src/components/Footer";
import { fmtBases, SIM_DATA, SIM_DOC, SIM_GRID, SIM_LABEL, SIM_RULE_SETS, SIM_RUNS_PER_RULE_SET, simHeadline, simLiveToday, simScopeNote, type SimRuleSet } from "../src/config/proof";
import { DEFAULT_VOL } from "../src/lib/engine/barrier";
import { keeperFigures, marketFigures, payoutFigures, pickLivePool, solvencyNow, underfundedText } from "../src/lib/proof/figures";
import type { PoolRead } from "../src/lib/safety/ledger";
import { buildSafetyReport, type SafetyReport } from "../src/lib/safety/report";
import type { KeeperMarket, KeeperState, PolicyEvent } from "../src/lib/types";

// Made-up addresses and signatures: no real wallet or transaction is named in a test.
const KEEPER = "KeeperTestAddr11111111111111111111111111111";
const TEAM = "TeamTestAddr1111111111111111111111111111111";
const VISITOR = "VisitorTestAddr1111111111111111111111111111";
const T0 = 1_796_600_000;
const root = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

const market = (pda: string, over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda,
  marketId: 1,
  name: `ABG:SOL:DN:50.0000:${T0 + 300}`,
  symbol: "SOL",
  dir: "DN",
  strike: 50,
  endTs: T0 + 300,
  demo: false,
  createdAt: T0,
  minPx: 51,
  maxPx: 52,
  samples: 10,
  touch: null,
  resolved: null,
  ...over,
});

const touch = (memoSig: string, simulated: boolean): NonNullable<KeeperMarket["touch"]> =>
  ({ price: 50, source: "phoenix-mark", ts: T0 + 100, mark: 50, oracle: 50, min: 50, max: 52, simulated, memoSig }) as NonNullable<KeeperMarket["touch"]>;

let n = 0;
const ev = (kind: PolicyEvent["kind"], wallet: string, pool: string, yes: number, usdc: number, over: Partial<PolicyEvent> = {}): PolicyEvent => ({
  sig: `sig${++n}`,
  market: pool,
  wallet,
  ts: T0 + 10 + n,
  kind,
  yes,
  usdc,
  ...over,
});

const stats = (markets: KeeperMarket[], events: PolicyEvent[], over: Partial<StatsInput> = {}): PublicStats =>
  computeStats({
    markets: Object.fromEntries(markets.map((m) => [m.pda, m])),
    events,
    now: T0 + 1000,
    keeper: KEEPER,
    keeperSol: 28.74,
    exclude: [KEEPER, TEAM],
    maxPayoutUsdc: 500,
    ...over,
  });

const chain = (vaultRaw: number, yesSupplyRaw: number, noSupplyRaw = 0): PoolRead => ({
  ok: true,
  chain: { vault: "VaultTestAddr", yesMint: "YesMintTestAddr", noMint: "NoMintTestAddr", vaultRaw, yesSupplyRaw, noSupplyRaw, resolved: false, lpDepositRaw: 0, lpPulled: true, keeperDepositRaw: 0, keeperShareFrac: 0 },
});

/** A ledger built by the real report code from injected reads: its pool statuses are the ledger's, not this test's. */
async function report(reads: PoolRead[], over: { state?: KeeperState | null; health?: Record<string, unknown> | null; readFails?: boolean } = {}): Promise<SafetyReport> {
  const markets = reads.map((_, i) => market(`OpenPool${i}`, { endTs: T0 + 5000 + i }));
  const state = over.state === undefined ? ({ keeper: KEEPER, markets, events: [], now: T0 + 2000, solBurn: { perDay: 3.2, hours: 26.8, samples: 81, earlyPerDay: null } } as unknown as KeeperState) : over.state;
  return buildSafetyReport({
    state: async () => state,
    health: async () => (over.health === undefined ? { status: "green", mode: "normal", keeperSol: 28.74, keeperUsdc: 49_735.58 } : over.health),
    readPools: async () => {
      if (over.readFails) throw new Error("rpc down");
      return reads;
    },
    spot: async () => ({}),
    now: () => T0 + 2000,
    globalCapFrac: 0.6,
  });
}

// ---------------------------------------------------------------------------------------------------

describe("the simulated solvency result matches the data it comes from", () => {
  const LINE = (id: string) => new RegExp(`^${id} runs (\\d+) breaches (\\d+) lossBeyondSeed (\\d+) worstAny (-?[\\d.]+).*?worstHonest (-?[\\d.]+).*?worstPoolLoss\\/seed ([\\d.]+)`, "m");
  const fromFile = (text: string, id: string) => {
    const m = LINE(id).exec(text);
    expect(m, `${id} totals line`).not.toBeNull();
    return { runs: Number(m![1]), underfunded: Number(m![2]), lossBeyondSeed: Number(m![3]), worstAnyPct: Number(m![4]), worstHonestPct: Number(m![5]), worstPoolLossOverSeed: Number(m![6]) };
  };
  const pick = ({ runs, underfunded, lossBeyondSeed, worstAnyPct, worstHonestPct, worstPoolLossOverSeed }: SimRuleSet) => ({ runs, underfunded, lossBeyondSeed, worstAnyPct, worstHonestPct, worstPoolLossOverSeed });

  it("every number of both rule sets is the one in docs/pause-study/results-final-lp.txt", () => {
    expect(SIM_DATA).toBe("docs/pause-study/results-final-lp.txt");
    const text = read(SIM_DATA);
    expect(SIM_RULE_SETS.map((r) => r.id)).toEqual(["current", "P3e"]);
    for (const r of SIM_RULE_SETS) expect(pick(r), r.id).toEqual(fromFile(text, r.id));
  });

  it("and the one in the rerun kept with Why Liqback works, wherever that file is in the repo", () => {
    // The rerun's summary carries the same totals with each worst case named. It lands in docs/ with the
    // "Why Liqback works" document; the totals file above is always checked.
    const files = [SIM_DATA, "docs/why-liqback-verify/lp-grid-summary.txt"].filter((f) => fs.existsSync(path.join(root, f)));
    expect(files).toContain(SIM_DATA);
    for (const f of files) for (const r of SIM_RULE_SETS) expect(pick(r), `${f} ${r.id}`).toEqual(fromFile(read(f), r.id));
  });

  it("840 is the grid the study ran: 5 periods × 3 assets × 2 book sizes × 7 flows × 4 seeds", () => {
    const grid = read("docs/pause-study/lpgrid.cjs");
    const periods = /process\.env\.PERIODS\|\|'([^']+)'/.exec(grid)![1].split(",");
    const assets = /for\(const sym of \[([^\]]+)\]\)/.exec(grid)![1].split(",");
    const tiers = /for\(const tier of \[([^\]]+)\]\)/.exec(grid)![1].split(",").map((t) => t.replace(/'/g, ""));
    const flows = /const flows=\[([^\]]+)\]/.exec(grid)![1].split(",").map((f) => f.replace(/'/g, ""));
    const seeds = Number(/for\(let s=1;s<=(\d+);s\+\+\)/.exec(grid)![1]);
    expect(periods).toEqual(["last12", "last30", "dec1to6", "ftx", "aug24"]);
    expect([periods.length, assets.length, tiers.length, flows.length, seeds]).toEqual([5, 3, 2, 7, 4]);
    expect(SIM_GRID.periods.length).toBe(periods.length);
    expect(SIM_GRID.assets.map((a) => `'${a}'`)).toEqual(assets);
    expect(SIM_GRID.tiers.map((t) => t.id)).toEqual(tiers);
    expect([...SIM_GRID.flows]).toEqual(flows);
    expect(SIM_GRID.seeds).toBe(seeds);
    expect(SIM_RUNS_PER_RULE_SET).toBe(840);
    for (const r of SIM_RULE_SETS) expect(r.runs).toBe(SIM_RUNS_PER_RULE_SET);
    // The book sizes are the simulator's tiers.
    const sim = read("docs/pause-study/sim_pause.cjs");
    for (const t of SIM_GRID.tiers) expect(sim).toMatch(new RegExp(`${t.id}: \\{ capital: ${t.capitalUsd},`));
    // The period labels are the study's date ranges.
    const rules = read("docs/pause-study/rules.cjs");
    for (const range of ["last12:['2025-12-06','2026-12-06T13:25Z']", "last30:['2026-11-06','2026-12-06T13:25Z']", "dec1to6:['2026-12-01','2026-12-06T13:25Z']", "ftx:['2022-11-06','2022-11-15']", "aug24:['2024-08-01','2024-08-11']"]) {
      expect(rules).toContain(range);
    }
    expect([...SIM_GRID.periods]).toEqual(["Dec 6 2025 – Dec 6 2026", "Nov 6 – Dec 6 2026", "Dec 1–6 2026", "Nov 6–15 2022 (the FTX collapse)", "Aug 1–11 2024 (the August 2024 crash)"]);
  });

  it("the headline is built from those numbers, and says each rule set apart if they ever differ", () => {
    expect(simHeadline()).toBe("0 underfunded pools, 0 losses beyond seed in 840 runs per rule set");
    const worse = [SIM_RULE_SETS[0], { ...SIM_RULE_SETS[1], underfunded: 2 }];
    expect(simHeadline(worse)).toBe(
      "Earlier rules (morning of Dec 6 2026): 0 underfunded pools, 0 losses beyond seed in 840 runs · Planned rules (not shipped): 2 underfunded pools, 0 losses beyond seed in 840 runs",
    );
    expect(simHeadline([SIM_RULE_SETS[0]])).toBe("0 underfunded pools, 0 losses beyond seed in 840 runs per rule set");
  });

  it("each rule set carries the base volatility the study ran it at, and its name in the study", () => {
    const rules = read("docs/pause-study/rules.cjs");
    expect(rules).toContain("const CUR_BASE={SOL:0.85,BTC:0.55,ETH:0.65};");
    expect(rules).toContain("const CAL_BASE={SOL:0.85,BTC:0.75,ETH:0.80};");
    // `current` is the keeper's rule set as of build e2ac717, at CUR_BASE.
    expect(rules).toMatch(/const CURRENT=\(sym\)=>\(\{name:'current e2ac717',base:CUR_BASE\[sym\],/);
    // P3e is P3, which is P1, which runs at CAL_BASE.
    expect(rules).toMatch(/P3e:\(s\)=>\(\{\.\.\.module\.exports\.RULESETS\.P3\(s\),/);
    expect(rules).toMatch(/P3:\(s\)=>\(\{\.\.\.P1\(s\),/);
    expect(rules).toMatch(/const P1=\(sym\)=>\(\{name:'[^']*',base:CAL_BASE\[sym\],/);
    const [current, planned] = SIM_RULE_SETS;
    expect(current.bases).toEqual({ SOL: 0.85, BTC: 0.55, ETH: 0.65 });
    expect(planned.bases).toEqual({ SOL: 0.85, BTC: 0.75, ETH: 0.8 });
    expect(current.label).toBe("Earlier rules (morning of Dec 6 2026)");
    expect(planned.label).toBe("Planned rules (not shipped)");
    expect(current.shipped).toBe(true);
    expect(planned.shipped).toBe(false);
    expect(fmtBases(current.bases)).toBe("SOL 0.85 · BTC 0.55 · ETH 0.65");
    expect(fmtBases(planned.bases)).toBe("SOL 0.85 · BTC 0.75 · ETH 0.80");
    // The grid holds these two rule sets and no other: no run of today's rules at today's bases.
    const totals = read(SIM_DATA).split(/\r?\n/).filter((l) => /^\S/.test(l)).map((l) => l.split(" ")[0]);
    expect(totals).toEqual(["current", "P3e"]);
  });

  it("neither rule set is called the keeper's rules today: the keeper's bases are not the first row's, and the second is a plan", () => {
    // The keeper's base volatility today (commit ecb128a): not what `current` was run at.
    expect(DEFAULT_VOL).toEqual({ SOL: 0.85, BTC: 0.75, ETH: 0.8 });
    const [current, planned] = SIM_RULE_SETS;
    expect(current.bases).not.toEqual(DEFAULT_VOL);
    expect(simLiveToday(current)).toBe("No: not the keeper's base volatility");
    expect(simLiveToday(planned)).toBe("No: a plan, not shipped");
    expect(simScopeNote()).toBe(
      "Not a test of the rules live today. The grid covers 2 rule sets, named in the table, and neither is the keeper's current rule set (base volatility SOL 0.85 · BTC 0.75 · ETH 0.80, since Dec 6 2026): “Planned rules (not shipped)” has the same base volatility, but other rules differ.",
    );
    // Matching bases alone never turns a row into "yes": the other rules are not compared here.
    const oldBases = { SOL: 0.85, BTC: 0.55, ETH: 0.65 };
    expect(simLiveToday(current, oldBases)).toBe("Not confirmed");
    expect(simLiveToday(planned, oldBases)).toBe("No: a plan, not shipped");
    expect(simScopeNote(SIM_RULE_SETS, oldBases)).toMatch(/^Not confirmed as a test of the rules live today\./);
    expect(simLiveToday({ ...planned, shipped: true })).toBe("Not confirmed");
  });
});

describe("marketFigures and payoutFigures (from /api/stats)", () => {
  it("are null when the answer was not read", () => {
    expect(marketFigures(null)).toBeNull();
    expect(marketFigures(undefined)).toBeNull();
    expect(payoutFigures(null)).toBeNull();
    expect(marketFigures({ ok: true } as unknown as PublicStats)).toBeNull();
  });

  it("a keeper with no pools gives zeros and no lag, never a lag of 0", () => {
    const s = stats([], []);
    expect(marketFigures(s)).toEqual({ asOf: T0 + 1000, scope: "all-time", counted: 0, created: 0, settled: 0, settledYes: 0, settledNo: 0, open: 0, lagSecs: null, lagSamples: 0 });
    expect(payoutFigures(s)).toEqual({ poolsPaid: 0, outsideClaims: 0, outsideClaimedUsd: 0, outsideLockedUsd: 0 });
  });

  it("count created, settled by side and open, and average the lag over pools with a resolve transaction", () => {
    const markets = [
      market("P1", { resolved: { side: "yes", sig: "r1", ts: T0 + 310 }, touch: touch("m1", false) }),
      market("P2", { resolved: { side: "no", sig: "r2", ts: T0 + 330 } }),
      market("P3", { resolved: { side: "no", sig: null, ts: T0 + 900 } }), // no resolve transaction on record: not a lag sample
      market("P4"),
      market("P5", { demo: true, resolved: { side: "yes", sig: "r5", ts: T0 + 305 } }),
    ];
    const m = marketFigures(stats(markets, []))!;
    expect(m).toMatchObject({ created: 5, settled: 4, settledYes: 2, settledNo: 2, open: 1, lagSamples: 3 });
    expect(m.lagSecs).toBe(15); // (10 + 30 + 5) / 3
    expect(payoutFigures(stats(markets, []))!.poolsPaid).toBe(2);
  });

  it("payouts claimed are the outside wallets' on live pools: ours and demo pools are not in the figure", () => {
    const markets = [market("Live", { resolved: { side: "yes", sig: "r", ts: T0 + 301 }, touch: touch("m", false) }), market("Demo", { demo: true, resolved: { side: "yes", sig: "r", ts: T0 + 301 } })];
    const events = [
      ev("buy", VISITOR, "Live", 100, 4),
      ev("claim", VISITOR, "Live", 0, 100),
      ev("buy", TEAM, "Live", 200, 8),
      ev("claim", TEAM, "Live", 0, 200),
      ev("buy", VISITOR, "Demo", 50, 2),
      ev("claim", VISITOR, "Demo", 0, 50),
    ];
    expect(payoutFigures(stats(markets, events))).toEqual({ poolsPaid: 2, outsideClaims: 1, outsideClaimedUsd: 100, outsideLockedUsd: 100 });
    // Only ours claimed: the outside figure is a true 0.
    expect(payoutFigures(stats(markets, events.slice(2, 4)))).toMatchObject({ outsideClaims: 0, outsideClaimedUsd: 0 });
  });

  it("a field that is missing or not a number is null, not 0", () => {
    const s = stats([market("P1")], []);
    const broken = { ...s, now: Number.NaN, pools: { ...s.pools, created: undefined as unknown as number, settled: -1 }, traction: { ...s.traction, payoutsClaimedUsd: Number.NaN } };
    expect(marketFigures(broken)).toMatchObject({ asOf: null, created: null, settled: null, open: 1 });
    expect(payoutFigures(broken)!.outsideClaimedUsd).toBeNull();
    expect(payoutFigures({ ...s, lists: undefined as unknown as PublicStats["lists"] })!.outsideClaims).toBeNull();
  });

  it("keeps an older keeper's recent scope, so the page can say the window", () => {
    expect(marketFigures(stats([market("P1")], [], { scope: "recent", poolsCreated: 40 }))).toMatchObject({ scope: "recent", created: 40, counted: 1 });
  });
});

describe("solvencyNow: the live count of underfunded pools (from /api/safety)", () => {
  it("is null when the ledger was not read", () => {
    expect(solvencyNow(null)).toBeNull();
    expect(solvencyNow(undefined)).toBeNull();
    expect(solvencyNow({ ok: true } as unknown as SafetyReport)).toBeNull();
    expect(underfundedText(null)).toBe("unavailable");
  });

  it("no open pool: every count is 0", async () => {
    const s = solvencyNow(await report([]))!;
    expect(s).toMatchObject({ counted: true, open: 0, backed: 0, dust: 0, underfunded: 0, unread: 0, shortUsd: 0, dustUsd: 0, asOf: T0 + 2000 });
    expect(underfundedText(s)).toBe("0");
  });

  it("every pool backed: 0 underfunded", async () => {
    const s = solvencyNow(await report([chain(1_000_000_000, 0), chain(1_000_000_000, 400_000_000, 100_000_000), chain(1, 0)]))!;
    expect(s).toMatchObject({ counted: true, open: 3, backed: 3, dust: 0, underfunded: 0, unread: 0, shortUsd: 0 });
    expect(underfundedText(s)).toBe("0");
  });

  it("counts a pool 0.01 mUSDC or more short as underfunded and a smaller gap as dust, with the gaps summed", async () => {
    // 3 raw in the vault against 17,435 raw owed: 0.017432 short. 121 raw owed against 2 raw: 0.000119 short (dust).
    const s = solvencyNow(await report([chain(3, 17_435, 1), chain(2, 121), chain(1_000_000_000, 0), chain(0, 2_000_000)]))!;
    expect(s).toMatchObject({ counted: true, open: 4, backed: 1, dust: 1, underfunded: 2, unread: 0 });
    expect(s.shortUsd).toBe(2.017432);
    expect(s.dustUsd).toBe(0.000119);
    expect(underfundedText(s)).toBe("2");
  });

  it("a pool the chain read missed is in no count, and the figure says how many were read", async () => {
    const s = solvencyNow(await report([chain(3, 17_435), { ok: false, error: "rpc" }, chain(5, 0)]))!;
    expect(s).toMatchObject({ counted: true, open: 3, backed: 1, underfunded: 1, unread: 1 });
    expect(underfundedText(s)).toBe("1 of the 2 pools read");
    // The whole chain read failing: every pool unread, so 0 of 0 read, never a bare 0.
    const none = solvencyNow(await report([chain(1, 0), chain(1, 0)], { readFails: true }))!;
    expect(none).toMatchObject({ counted: true, open: 2, underfunded: 0, unread: 2 });
    expect(underfundedText(none)).toBe("0 of the 0 pools read");
  });

  it("when the keeper's pool list was not read there is no count at all", async () => {
    const s = solvencyNow(await report([], { state: null }))!;
    expect(s.counted).toBe(false);
    expect(s).toMatchObject({ open: null, underfunded: null, dust: null, unread: null, shortUsd: null });
    expect(s.reason).toBe("The keeper's list of open pools could not be read.");
    expect(underfundedText(s)).toBe("unavailable");
  });

  it("keeperFigures: the balances the ledger read, null where it had none", async () => {
    expect(keeperFigures(null)).toBeNull();
    expect(keeperFigures(await report([]))).toEqual({ asOf: T0 + 2000, address: KEEPER, sol: 28.74, usdc: 49_735.58 });
    expect(keeperFigures(await report([], { health: null }))).toMatchObject({ sol: null, usdc: null });
    expect(keeperFigures(await report([], { health: { status: "green", keeperSol: 0, keeperUsdc: 0 } }))).toMatchObject({ sol: 0, usdc: 0 });
  });
});

describe("pickLivePool: explorer links for real events only", () => {
  const live = market("Live", { createSig: "c-live", touch: touch("m-live", false), resolved: { side: "yes", sig: "r-live", ts: T0 + 301 } });
  const demo = market("Demo", { demo: true, endTs: T0 + 9000, createSig: "c-demo", touch: touch("m-demo", true), resolved: { side: "yes", sig: "r-demo", ts: T0 + 9001 } });
  const wicked = market("Wicked", { endTs: T0 + 9500, createSig: "c-w", touch: touch("m-w", true), resolved: { side: "yes", sig: "r-w", ts: T0 + 9501 } });
  const fresh = market("Fresh", { endTs: T0 + 8000, createSig: "c-fresh" });

  it("is null without a state, with no pool, or with only demo pools and simulated touches", () => {
    expect(pickLivePool(null, null)).toBeNull();
    expect(pickLivePool(undefined, [])).toBeNull();
    expect(pickLivePool([], [])).toBeNull();
    expect(pickLivePool([demo, wicked], [ev("claim", VISITOR, "Demo", 0, 50)])).toBeNull();
    expect(pickLivePool([market("Bare")], [])).toBeNull(); // a pool with no transaction on record
  });

  it("never picks a demo pool or a simulated touch, however many links they have", () => {
    const p = pickLivePool([demo, wicked, live, fresh], [ev("claim", VISITOR, "Demo", 0, 50)])!;
    expect(p.pda).toBe("Live");
    expect(p).toMatchObject({ open: "c-live", touch: "m-live", settle: "r-live", payout: null, payoutByOurs: null });
  });

  it("prefers the pool with more of the four links, then the newest", () => {
    expect(pickLivePool([fresh, live], [])!.pda).toBe("Live");
    const newer = market("Newer", { endTs: T0 + 7000, createSig: "c-n", touch: touch("m-n", false), resolved: { side: "yes", sig: "r-n", ts: T0 + 7001 } });
    expect(pickLivePool([live, newer], [])!.pda).toBe("Newer");
    expect(pickLivePool([fresh], [])).toMatchObject({ pda: "Fresh", open: "c-fresh", touch: null, settle: null, payout: null });
  });

  it("links a claim on that pool, an outside wallet's before one of ours, and says whose it is", () => {
    const ours = ev("claim", TEAM, "Live", 0, 200, { test: true, ts: T0 + 900 });
    const theirs = ev("claim", VISITOR, "Live", 0, 100, { ts: T0 + 800 });
    expect(pickLivePool([live], [ours])).toMatchObject({ payout: ours.sig, payoutByOurs: true });
    expect(pickLivePool([live], [ours, theirs])).toMatchObject({ payout: theirs.sig, payoutByOurs: false });
    // Other kinds and other pools are not payouts of this pool.
    expect(pickLivePool([live], [ev("buy", VISITOR, "Live", 10, 1), ev("claim", VISITOR, "Elsewhere", 0, 5)])).toMatchObject({ payout: null });
  });
});

// ---------------------------------------------------------------------------------------------------

describe("the /proof page", () => {
  const render = (p: Partial<ProofProps>) =>
    renderToStaticMarkup(createElement(ProofView, { stats: null, statsFailed: false, report: null, reportFailed: false, state: null, stateFailed: false, now: T0 + 2010, sourceUrl: null, ...p }));
  const fig = (html: string, id: string) => new RegExp(`data-fig="${id}"[^]*?data-part="proof-value">([^<]*)<`).exec(html)?.[1];
  const LIVE_FIGS = ["created", "settled", "lag", "swaps-all", "swaps-outside", "pools-paid", "claimed-outside", "keeper-sol", "keeper-usdc", "runway", "open-pools", "underfunded-live", "dust-live", "unread-live"];
  /** The page's two blocks, without the intro above them (which names both kinds of figure). */
  const halves = (html: string) => {
    const from = html.indexOf('data-part="proof-live"');
    const at = html.indexOf('data-part="proof-simulated"');
    expect(from).toBeGreaterThan(0);
    expect(at).toBeGreaterThan(from);
    return { live: html.slice(from, at), sim: html.slice(at) };
  };

  const liveMarket = market("LivePoolAddr", { createSig: "c-live", touch: touch("m-live", false), resolved: { side: "yes", sig: "r-live", ts: T0 + 310 } });
  const demoMarket = market("DemoPoolAddr", { demo: true, createSig: "c-demo", touch: touch("m-demo", true), resolved: { side: "yes", sig: "r-demo", ts: T0 + 320 } });
  const events = [ev("buy", TEAM, "DemoPoolAddr", 100, 40), ev("claim", TEAM, "DemoPoolAddr", 0, 100, { sig: "k-demo" }), ev("buy", VISITOR, "DemoPoolAddr", 10, 4)];

  it("prints every live figure from the three answers, each with its field and its time", async () => {
    const s = stats([liveMarket, demoMarket, market("OpenPoolAddr")], events);
    const r = await report([chain(1_000_000_000, 0), chain(3, 17_435, 1)]);
    const html = render({ stats: s, report: r, state: { markets: [liveMarket, demoMarket], events: [], now: T0 + 2000 } });
    const { live } = halves(html);
    expect(fig(live, "created")).toBe("3");
    expect(fig(live, "settled")).toBe("2");
    expect(live).toContain("YES 2 · NO 0 · 1 still open");
    expect(fig(live, "lag")).toBe("15 s");
    expect(fig(live, "swaps-all")).toBe("2");
    expect(fig(live, "swaps-outside")).toBe("1");
    expect(live).toContain("0 on live pools · 1 in demo pools · 0 over the cover cap · 0 in pools the keeper no longer lists");
    expect(fig(live, "pools-paid")).toBe("2");
    expect(fig(live, "claimed-outside")).toBe("$0.00");
    expect(live).toContain("0 claims on live pools");
    expect(fig(live, "keeper-sol")).toBe("28.74");
    expect(fig(live, "keeper-usdc")).toBe("$49,735.58");
    expect(fig(live, "runway")).toBe("8.7 days to the 1 SOL reserve · 3.200 SOL/day over 26.8 h");
    expect(fig(live, "open-pools")).toBe("2");
    expect(fig(live, "underfunded-live")).toBe("1");
    expect(live).toContain("short by 0.017432 mUSDC in total");
    expect(fig(live, "dust-live")).toBe("0");
    expect(fig(live, "unread-live")).toBe("0");
    expect(live).toContain("1 of 2 pools hold less mUSDC than the tokens they could owe.");
    expect(live).not.toContain("unavailable");
    expect(live).not.toContain('data-part="skeleton"');
    // Every figure names its field, and every live block its source and time.
    expect((live.match(/data-part="proof-fig"/g) ?? []).length).toBe(LIVE_FIGS.length);
    expect((live.match(/data-part="proof-field"/g) ?? []).length).toBe(LIVE_FIGS.length + 2); // + the two link rows
    for (const id of ["stats", "activity", "safety", "solvency"]) expect(live, id).toMatch(new RegExp(`data-asof="${id}"[^]*?as of <time dateTime="2026-`));
    expect(live).toContain("(10s ago)");
    expect(live).toContain("(16m ago)");
  });

  it("links real events on devnet: a live pool's open, touch receipt and settlement, and one pool end to end", async () => {
    const s = stats([liveMarket, demoMarket], events);
    const html = render({ stats: s, report: await report([]), state: { markets: [liveMarket, demoMarket], events: [], now: T0 + 2000 } });
    const steps = [...html.matchAll(/data-part="proof-event-link" data-step="(\w+)"/g)].map((m) => m[1]);
    expect(steps).toEqual(["open", "touch", "settle"]);
    expect(html).toContain("payout claim: none on this pool");
    for (const sig of ["c-live", "m-live", "r-live"]) expect(html).toContain(`href="https://solscan.io/tx/${sig}?cluster=devnet"`);
    // The end-to-end pool is the keeper's pick: here the demo pool with all four, labelled as simulated.
    expect(s.proof?.pda).toBe("DemoPoolAddr");
    const e2e = html.slice(html.indexOf('data-part="proof-end-to-end"'));
    expect(e2e).toContain("SIMULATED · DEMO");
    expect(e2e).toContain("the transactions are real, the wick is simulated");
    for (const sig of ["c-demo", "m-demo", "r-demo", "k-demo"]) expect(e2e).toContain(`href="https://solscan.io/tx/${sig}?cluster=devnet"`);
    // Every explorer link carries the devnet cluster parameter.
    for (const m of html.matchAll(/href="(https:\/\/solscan\.io\/[^"]+)"/g)) expect(m[1]).toMatch(/\?cluster=devnet$/);
    // A claim by one of ours on the live pool is linked and says whose it is.
    const claim = ev("claim", TEAM, "LivePoolAddr", 0, 10, { sig: "k-live", test: true });
    const withClaim = render({ stats: s, state: { markets: [liveMarket], events: [claim], now: T0 + 2000 } });
    expect(withClaim).toMatch(/data-step="payout">payout claim \(one of our test wallets\) ↗<\/a>/);
  });

  it("zero is 0: a keeper that has done nothing shows zeros, not unavailable", async () => {
    const html = render({ stats: stats([], []), report: await report([], { health: { status: "green", keeperSol: 0, keeperUsdc: 0 } }), state: { markets: [], events: [], now: T0 + 2000 } });
    const { live } = halves(html);
    for (const id of ["created", "settled", "swaps-all", "swaps-outside", "pools-paid", "open-pools", "underfunded-live", "dust-live", "unread-live"]) expect(fig(live, id), id).toBe("0");
    expect(fig(live, "claimed-outside")).toBe("$0.00");
    expect(fig(live, "keeper-sol")).toBe("0.00");
    expect(fig(live, "keeper-usdc")).toBe("$0.00");
    expect(fig(live, "lag")).toBe("none yet");
    expect(live).toContain("No live pool with a transaction in the keeper&#x27;s recent window.");
    expect(live).toContain("No settled pool on record yet.");
    expect(live).not.toContain("unavailable");
  });

  it("a failed read says unavailable for its figures and leaves the others alone", async () => {
    const all = render({ statsFailed: true, reportFailed: true, stateFailed: true });
    for (const id of LIVE_FIGS) expect(fig(halves(all).live, id), id).toBe("unavailable");
    expect(halves(all).live).not.toMatch(/data-part="proof-value">\$?\d/);
    expect(halves(all).live).toContain("unavailable right now; this page retries by itself");
    // Only the ledger failed: the stats figures are still numbers.
    const part = render({ stats: stats([liveMarket], []), reportFailed: true, state: { markets: [liveMarket], events: [], now: T0 + 2000 } });
    expect(fig(part, "created")).toBe("1");
    for (const id of ["keeper-sol", "keeper-usdc", "runway", "open-pools", "underfunded-live", "dust-live", "unread-live"]) expect(fig(part, id), id).toBe("unavailable");
    // The ledger answered but could not list the pools: no count, and its reason is shown.
    const noList = render({ report: await report([], { state: null }) });
    expect(fig(noList, "underfunded-live")).toBe("unavailable");
    expect(fig(noList, "open-pools")).toBe("unavailable");
    expect(noList).toContain("The keeper&#x27;s list of open pools could not be read.");
    // A pool the chain read missed: the count says how many were read.
    const unread = render({ report: await report([chain(1, 0), { ok: false, error: "rpc" }]) });
    expect(fig(unread, "underfunded-live")).toBe("0 of the 1 pools read");
    expect(fig(unread, "unread-live")).toBe("1");
  });

  it("the first read in flight is a grey bar: no number and no 'unavailable' in the live block", () => {
    const { live } = halves(render({}));
    expect((live.match(/data-part="skeleton"/g) ?? []).length).toBeGreaterThanOrEqual(LIVE_FIGS.length);
    expect(live).not.toContain("unavailable");
    expect(live).not.toMatch(/data-part="proof-value">\$?\d/);
  });

  it("keeps simulated and live apart: the 840-run result is only in the Simulated block, labelled, with its sources", async () => {
    const html = render({ stats: stats([liveMarket], []), report: await report([chain(1, 0)]), sourceUrl: "https://github.com/example/airbag" });
    const { live, sim } = halves(html);
    expect(live).toMatch(/data-part="proof-live-label">Live<\/span>/);
    expect(live).not.toContain("840");
    expect(live).not.toContain(SIM_LABEL);
    expect(sim).toMatch(new RegExp(`data-part="proof-sim-label">${SIM_LABEL}</span>`));
    expect(SIM_LABEL).toBe("Simulated");
    expect(sim).toContain("0 underfunded pools, 0 losses beyond seed in 840 runs per rule set");
    expect(sim).toContain("Simulated: solvency under stress");
    expect(sim).toContain("840 runs = 5 price periods × 3 assets (SOL, BTC, ETH) × 2 LP book sizes ($1,000 and $5,000) × 7 buyer flows × 4 random seeds.");
    expect(sim).toContain("Nothing in this block is read live.");
    expect(sim).toContain("LP books did lose money in the worst runs");
    const rows = [...sim.matchAll(/data-part="proof-sim-row" data-rules="(\w+)">([^]*?)<\/tr>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, "|").replace(/\|+/g, "|")]);
    expect(rows).toEqual([
      [
        "current",
        "|Earlier rules (morning of Dec 6 2026)|the keeper&#x27;s rules on the morning of Dec 6 2026, before its BTC and ETH base volatility was raised|SOL 0.85 · BTC 0.55 · ETH 0.65|No: not the keeper&#x27;s base volatility|840|0|0|-40.3%|-3.0%|0.94|",
      ],
      ["P3e", "|Planned rules (not shipped)|a planned rule set from the same study: the keeper&#x27;s base volatility today, but other rules differ; not shipped|SOL 0.85 · BTC 0.75 · ETH 0.80|No: a plan, not shipped|840|0|0|-38.8%|-8.4%|0.77|"],
    ]);
    // Which rules the figure is for is said right under it, and no row is presented as the live rules.
    expect(sim).toMatch(/data-part="proof-sim-headline">[^<]*<\/p>\s*<p[^>]*data-part="proof-sim-scope">Not a test of the rules live today\./);
    expect(sim).toContain("neither is the keeper&#x27;s current rule set (base volatility SOL 0.85 · BTC 0.75 · ETH 0.80, since Dec 6 2026): “Planned rules (not shipped)” has the same base volatility, but other rules differ.");
    expect(sim).not.toMatch(/Live rules|live rule set|rules the keeper runs today/i);
    expect((sim.match(/data-part="proof-sim-live-today">No: /g) ?? []).length).toBe(2);
    // The document and the data file it comes from, linked when the source repository is public.
    expect(SIM_DOC).toBe("docs/WHY_LIQBACK_WORKS.md");
    expect(sim).toContain('href="https://github.com/example/airbag/blob/main/docs/WHY_LIQBACK_WORKS.md"');
    expect(sim).toContain('href="https://github.com/example/airbag/blob/main/docs/pause-study/results-final-lp.txt"');
    // No source link set: the paths are named as text, never a dead link.
    const plain = halves(render({})).sim;
    expect(plain).toMatch(/<span[^>]*data-part="proof-sim-doc">docs\/WHY_LIQBACK_WORKS\.md<\/span>/);
    expect(plain).not.toContain("github.com");
    // The simulated block is the same whatever the live reads did.
    expect(halves(render({ statsFailed: true, reportFailed: true })).sim).toBe(plain);
  });

  it("an older keeper's recent window is said, as on /stats", () => {
    const html = render({ stats: stats([liveMarket], [], { scope: "recent", poolsCreated: 40 }) });
    expect(html).toMatch(/data-part="proof-scope"/);
    expect(html).toContain("over its last 1 pools");
    expect(fig(html, "created")).toBe("40");
  });

  it("uses no promise wording, and one accent colour", () => {
    const src = read("src/app/proof/ProofView.tsx") + read("src/config/proof.ts") + read("src/lib/proof/figures.ts");
    expect(src).not.toMatch(/airdrop|reward|guarantee|risk-free|money is safe|funds are safe/i);
    // Nothing that is not live is named as a feature: no risk-mode tiers, no Pyth settlement, no private RPC.
    expect(src).not.toMatch(/\bSURGE\b|\bHARD\b|Pyth|\bRPC\b/);
    // No small orange text: a warning line is ink with an orange underline (orange text is for the big headlines).
    const view = read("src/app/proof/ProofView.tsx");
    expect(view.match(/(?<!hover:)\btext-orange\b/g) ?? []).toEqual([]);
    for (const part of ["proof-scope", "proof-sim-scope"]) {
      expect(view, part).toMatch(new RegExp(`text-ink underline decoration-orange decoration-2 underline-offset-\\[3px\\]"\\s+data-part="${part}"`));
    }
    const colours = src.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    expect(colours.filter((c) => c.toUpperCase() !== "#FF4D00")).toEqual([]);
  });
});

describe("/proof is wired into the site", () => {
  it("the page exists, is public and read-only, and names itself", () => {
    const page = read("src/app/proof/page.tsx");
    expect(page).toMatch(/export const metadata: Metadata = pageMetadata\("\/proof"\);/);
    expect(page).toMatch(/<TopBar\s*\/>[^]*<ProofLive\s*\/>[^]*<Footer\s*\/>/);
    const live = read("src/app/proof/ProofLive.tsx");
    // The three answers the site already reads, and nothing that funds a wallet or starts a keeper pass.
    expect(live).toContain('useSWR<SafetyReport>("/api/safety"');
    expect(live).toContain("useStats()");
    expect(live).toMatch(/const\s+\{\s*keeper,\s*keeperUnreachable,\s*now\s*\}\s*=\s*useApp\(\)/);
    expect(live).not.toMatch(/funding|faucet|tick|method:\s*"POST"/);
  });

  it("the footer and /stats link to it, beside the stats and solvency links", () => {
    const footer = renderToStaticMarkup(createElement(Footer));
    expect(footer).toMatch(/<a[^>]*href="\/proof"[^>]*>PROOF<\/a>/);
    expect(footer).toMatch(/<a[^>]*href="\/stats"[^>]*>ON-CHAIN STATS<\/a>/);
    expect(footer).toMatch(/<a[^>]*href="\/safety"[^>]*>SOLVENCY LEDGER<\/a>/);
    expect(read("src/components/StatsView.tsx")).toMatch(/href="\/proof"\s+className="[^"]*"\s+data-part="proof-stats-link"/);
  });

  it("follows the site's one robots switch: no page-level robots rule, and the sitemap follows the switch too", () => {
    expect(read("src/app/proof/page.tsx")).not.toMatch(/robots/);
    expect(read("src/app/robots.ts")).toContain("SEARCH_INDEXING");
    expect(read("src/app/sitemap.ts")).toMatch(/if \(!SEARCH_INDEXING\) return \[\];/);
  });
});

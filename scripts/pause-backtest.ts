/**
 * PAUSE_REDUCTION_SPEC §5.3: the risk-modes gate (flag RISK_MODES_V2). The port of pause-study/modes.cjs
 * (pause share per mode) and mksim.cjs + lpgrid.cjs (LP solvency) onto the keeper's own code:
 *
 *   1. Pauses: every asset's mode, minute by minute, through keeper/halt.ts (scripts/lib/mode-replay.ts),
 *      under today's rules and under RISK_MODES_V2, over the spec's periods.
 *   2. LPs: the REGIME_BACKTEST replay engine (scripts/lib/regime-replay.ts, C1's port) with the same
 *      modes driving its gates, pulls and pricing, and its settled pools through the Safe/Boost
 *      waterfall (src/lib/yield/waterfall.ts), for honest and adversarial buyer flows.
 *
 * The gate (CI fails otherwise; exit 1):
 *   - 12-month hard pause ≤ 2.5% per asset under RISK_MODES_V2;
 *   - 0 underfunded pools and 0 losses beyond a pool's seed, in every run;
 *   - honest-flow worst ≥ −10%, any-flow worst ≥ −40% (the book's lowest NAV at a daily close).
 *
 *   npx tsx scripts/pause-backtest.ts --data E:/Claude/scratch/binance-klines/csv [--out DIR] [--seeds 4]
 *     [--periods last12,last30,dec1to6,ftx,aug24] [--assets SOL,BTC,ETH] [--skip-lp] [--workers N]
 *
 * Offline: it reads data.binance.vision 1-minute CSVs already on disk (their sha256 in
 * scripts/pause-backtest.data.txt and scripts/vol-calibration.data.txt); nothing is downloaded, nothing
 * touches the chain. The data is not committed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { RISK_MODES } from "../src/lib/risk/config";
import type { Sym } from "../src/lib/types";
import { readAllBars } from "./lib/binance";
import { barPrices, modeSeries, modeStats, type MinuteBar, type ModeStats, type RuleSet } from "./lib/mode-replay";
import { replayRegime, type BuyerFlow } from "./lib/regime-replay";
import { runBook } from "./lib/replay-book";

const ASSETS: Sym[] = ["SOL", "BTC", "ETH"];
/** pause-study/rules.cjs PERIODS. aug24 starts a day later than the study's so its first day has the 24 hours before it (the crash guard's backfill): the files hold no July 2024. */
export const PERIODS: Record<string, [string, string]> = {
  last12: ["2025-12-06T00:00Z", "2026-12-06T13:25Z"],
  last90: ["2026-09-07T00:00Z", "2026-12-06T13:25Z"],
  last30: ["2026-11-06T00:00Z", "2026-12-06T13:25Z"],
  dec1to6: ["2026-12-01T00:00Z", "2026-12-06T13:25Z"],
  dec6am: ["2026-12-06T11:00Z", "2026-12-06T13:25Z"],
  ftx: ["2022-11-06T00:00Z", "2022-11-15T00:00Z"],
  aug24: ["2024-08-02T00:00Z", "2024-08-11T00:00Z"],
};
/** Warm-up before a period: 2 hours stepped through (σ and the 60-minute range), and 24 more prefilled into the crash guard's ring. */
const WARMUP_MS = 2 * 3600_000;
const PREFILL_MS = 24 * 3600_000;
/** How long standing pools stay shut after a HARD pull: today 2 h, v2 45 min. */
const STANDING_HOLD_MIN: Record<RuleSet, number> = { today: 120, v2: RISK_MODES.STANDING_HARD_HOLD_SECS / 60 };

export const GATE = { hardPctMax: 2.5, honestWorstMin: -0.1, anyWorstMin: -0.4 };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Every bar of one asset in the data folder, oldest first. */
function loadAsset(dir: string, sym: Sym): MinuteBar[] {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(`${sym}USDT-1m-`) && f.endsWith(".csv"))
    .map((f) => path.join(dir, f));
  return readAllBars(files).map((b) => ({ t: b.open, o: b.o, h: b.high, l: b.low, c: b.close }));
}

/** The bars of a period with its warm-up and prefill. */
function slice(bars: MinuteBar[], from: number, to: number): { prefill: MinuteBar[]; warm: MinuteBar[]; body: MinuteBar[] } {
  const prefill = bars.filter((b) => b.t >= from - WARMUP_MS - PREFILL_MS && b.t < from - WARMUP_MS);
  const warm = bars.filter((b) => b.t >= from - WARMUP_MS && b.t < from);
  const body = bars.filter((b) => b.t >= from && b.t < to);
  return { prefill, warm, body };
}

export interface PauseRow {
  period: string;
  rules: RuleSet;
  asset: Sym | "any/all";
  stats?: ModeStats;
  anyHardPct?: number;
  allHardPct?: number;
}

function pauses(dir: string, periods: string[], assets: Sym[]): PauseRow[] {
  const rows: PauseRow[] = [];
  const data = Object.fromEntries(assets.map((s) => [s, loadAsset(dir, s)])) as Record<Sym, MinuteBar[]>;
  for (const p of periods) {
    const [fromIso, toIso] = PERIODS[p];
    const from = Date.parse(fromIso);
    const to = Date.parse(toIso);
    for (const rules of ["today", "v2"] as RuleSet[]) {
      const hardAt = new Map<number, number>();
      for (const sym of assets) {
        const { prefill, warm, body } = slice(data[sym], from, to);
        if (body.length === 0) throw new Error(`${sym} ${p}: no bars in ${fromIso} → ${toIso} in ${dir}`);
        const s = modeSeries(sym, rules, [...warm, ...body], { prefill });
        const modes = s.modes.slice(warm.length);
        rows.push({ period: p, rules, asset: sym, stats: modeStats(modes, STANDING_HOLD_MIN[rules]) });
        body.forEach((b, i) => hardAt.set(b.t, (hardAt.get(b.t) ?? 0) + (modes[i] === "HARD" ? 1 : 0) + 100));
      }
      // Minutes all assets have a bar for: any of them HARD, all of them HARD.
      let n = 0;
      let any = 0;
      let all = 0;
      for (const v of hardAt.values()) {
        if (Math.floor(v / 100) !== assets.length) continue;
        n++;
        const h = v % 100;
        if (h > 0) any++;
        if (h === assets.length) all++;
      }
      const pct = (x: number) => (n ? Math.round((10_000 * x) / n) / 100 : 0);
      rows.push({ period: p, rules, asset: "any/all", anyHardPct: pct(any), allHardPct: pct(all) });
    }
  }
  return rows;
}

function pauseTable(rows: PauseRow[]): string {
  let out = "| Period | Rules | Asset | Hard % | Surge % | Elevated % | Standing closed % | Hard spells | /week | Median / p90 / max min |\n|---|---|---|---|---|---|---|---|---|---|\n";
  for (const r of rows) {
    if (r.stats) {
      const s = r.stats;
      out += `| ${r.period} | ${r.rules} | ${r.asset} | ${s.hardPct.toFixed(2)} | ${s.surgePct.toFixed(2)} | ${s.elevatedPct.toFixed(2)} | ${s.standingClosedPct.toFixed(2)} | ${s.episodes} | ${s.perWeek.toFixed(2)} | ${s.medianMin} / ${s.p90Min} / ${s.maxMin} |\n`;
    } else {
      out += `| ${r.period} | ${r.rules} | any / all | ${r.anyHardPct!.toFixed(2)} / ${r.allHardPct!.toFixed(2)} | | | | | | |\n`;
    }
  }
  return out;
}

// ---- LP solvency: the replay engine with the same modes -------------------------------------------

/** Flows run per cell. Honest: random. Gated adversarial: nearest, informed, arb. Stress only: foresight (C1). */
const HONEST: BuyerFlow[] = ["random"];
const ADVERSARIAL: BuyerFlow[] = ["nearest", "informed", "arb"];
const STRESS: BuyerFlow[] = ["foresight"];
const FLOWS: BuyerFlow[] = [...HONEST, ...ADVERSARIAL, ...STRESS];
/** pause-study/lpgrid.cjs's periods. */
const LP_PERIODS = ["last12", "last30", "dec1to6", "ftx", "aug24"];
/** Pools settle inside the path: none opens within this long of the data's end. */
const SETTLE_SECS = 25 * 3600;

interface LpJob {
  period: string;
  asset: Sym;
  rules: RuleSet;
  flow: BuyerFlow;
  seed: number;
}

export interface LpResult extends LpJob {
  days: number;
  sales: number;
  underfunded: number;
  lossBeyondSeed: number;
  /** The worst settled pool's loss over its seed (1 = the whole seed). */
  worstPoolLoss: number;
  bookMin: number;
  bookEnd: number;
  /** Deepest fall of the book from an earlier daily high, and the worst single daily close (reported, not gated). */
  drawdown: number;
  worstDay: number;
  boostMin: number;
  safeMin: number;
  premiums: number;
  arbBuys: number;
  arbPaid: number;
  arbPayout: number;
  unsettled: number;
  pulls: number;
  ms: number;
}

const assetCache = new Map<Sym, MinuteBar[]>();
const pathCache = new Map<string, { prices: number[]; times: number[]; prefill: MinuteBar[]; from: number; openUntil: number }>();

function lpPath(dir: string, asset: Sym, period: string) {
  const key = `${asset}:${period}`;
  const hit = pathCache.get(key);
  if (hit) return hit;
  if (!assetCache.has(asset)) assetCache.set(asset, loadAsset(dir, asset));
  const bars = assetCache.get(asset)!;
  const [fromIso, toIso] = PERIODS[period];
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  const prefill = bars.filter((b) => b.t >= from - WARMUP_MS - PREFILL_MS && b.t < from - WARMUP_MS);
  const body = bars.filter((b) => b.t >= from - WARMUP_MS && b.t < to + SETTLE_SECS * 1000);
  const prices: number[] = [];
  const times: number[] = [];
  for (const b of body) {
    const p = barPrices(b);
    for (let k = 0; k < 4; k++) {
      prices.push(p[k]);
      times.push(b.t / 1000 + k * 15);
    }
  }
  const last = times[times.length - 1];
  const out = { prices, times, prefill, from: from / 1000, openUntil: Math.min(to / 1000, last - SETTLE_SECS) };
  pathCache.set(key, out);
  return out;
}

function runLp(dir: string, job: LpJob): LpResult {
  const t0 = Date.now();
  const path_ = lpPath(dir, job.asset, job.period);
  const r = replayRegime({
    symbol: job.asset,
    prices: path_.prices,
    times: path_.times,
    t0: path_.times[0],
    stepSecs: 15,
    seed: job.seed,
    pick: job.flow,
    rules: job.rules,
    prefill: path_.prefill,
    openFrom: path_.from,
    openUntil: path_.openUntil,
  });
  const book = runBook(r.settled);
  let lossBeyondSeed = 0;
  let worstPoolLoss = 0;
  let premiums = 0;
  for (const p of r.settled) {
    const loss = p.owe - p.inc;
    if (loss > p.seed + 1e-6) lossBeyondSeed++;
    worstPoolLoss = Math.max(worstPoolLoss, loss / p.seed);
    premiums += p.inc;
  }
  return {
    ...job,
    days: Math.round(((path_.openUntil - path_.from) / 86_400) * 10) / 10,
    sales: r.sales.length,
    underfunded: r.violations.length,
    lossBeyondSeed,
    worstPoolLoss,
    bookMin: book.bookMin,
    bookEnd: book.bookEnd,
    drawdown: book.drawdown,
    worstDay: book.worstDay,
    boostMin: book.boostMin,
    safeMin: book.safeMin,
    premiums,
    arbBuys: r.stats.arb.buys,
    arbPaid: r.stats.arb.paidRaw / 1e6,
    arbPayout: r.stats.arb.payoutRaw / 1e6,
    unsettled: r.unsettled,
    pulls: r.stats.pulls.crisis + r.stats.pulls["halt-zone"],
    ms: Date.now() - t0,
  };
}

/** Run the grid on `workers` threads, longest jobs first. */
function lpGrid(dir: string, jobs: LpJob[], workers: number): Promise<LpResult[]> {
  const order = [...jobs].sort((a, b) => (a.period === "last12" ? 0 : 1) - (b.period === "last12" ? 0 : 1));
  return new Promise((resolve, reject) => {
    const results: LpResult[] = [];
    let next = 0;
    let live = 0;
    const started = Date.now();
    for (let w = 0; w < Math.min(workers, order.length); w++) {
      // The script runs under tsx; each thread registers tsx's require hook and loads this file.
      const wk = new Worker(`require("tsx/cjs/api").register(); require(${JSON.stringify(__filename)});`, { eval: true, workerData: { dir } });
      live++;
      const feed = () => {
        if (next < order.length) wk.postMessage(order[next++]);
        else void wk.terminate();
      };
      wk.on("message", (m: LpResult) => {
        results.push(m);
        if (results.length % 10 === 0 || results.length === order.length) {
          console.error(`  LP ${results.length}/${order.length} (${((Date.now() - started) / 60_000).toFixed(1)} min)`);
        }
        feed();
      });
      wk.on("error", reject);
      wk.on("exit", () => {
        live--;
        if (live === 0) resolve(results);
      });
      feed();
    }
  });
}

const pct1 = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];

function lpTable(rs: LpResult[]): string {
  let out =
    "| Period | Asset | Rules | Runs | Underfunded / loss > seed | Worst pool loss / seed | Book worst: honest | adversarial (nearest · informed · arb) | foresight (stress) | Drawdown: honest · gated adversarial | Worst day: honest · gated adversarial | Boost worst: honest · gated adversarial | Book end, honest (median) | Premiums, honest (median) | Arb buys (median) |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n";
  for (const period of LP_PERIODS) {
    for (const asset of ASSETS) {
      for (const rules of ["today", "v2"] as RuleSet[]) {
        const x = rs.filter((r) => r.period === period && r.asset === asset && r.rules === rules);
        if (!x.length) continue;
        const worstOf = (flows: BuyerFlow[], key: "bookMin" | "drawdown" | "worstDay" | "boostMin") => {
          const y = x.filter((r) => flows.includes(r.flow));
          return y.length ? Math.min(...y.map((r) => r[key])) : NaN;
        };
        const worst = (flows: BuyerFlow[]) => worstOf(flows, "bookMin");
        const pair = (key: "drawdown" | "worstDay" | "boostMin") =>
          [HONEST, ADVERSARIAL].map((f) => (Number.isFinite(worstOf(f, key)) ? pct1(worstOf(f, key)) : "–")).join(" · ");
        const honest = x.filter((r) => r.flow === "random");
        const adv = ADVERSARIAL.map((f) => (Number.isFinite(worst([f])) ? pct1(worst([f])) : "–")).join(" · ");
        out += `| ${period} | ${asset} | ${rules} | ${x.length} | ${x.reduce((a, r) => a + r.underfunded, 0)} / ${x.reduce((a, r) => a + r.lossBeyondSeed, 0)} | ${Math.max(...x.map((r) => r.worstPoolLoss)).toFixed(2)} | ${pct1(worst(HONEST))} | ${adv} | ${Number.isFinite(worst(STRESS)) ? pct1(worst(STRESS)) : "–"} | ${pair("drawdown")} | ${pair("worstDay")} | ${pair("boostMin")} | ${honest.length ? pct1(median(honest.map((r) => r.bookEnd))) : "–"} | ${honest.length ? `$${Math.round(median(honest.map((r) => r.premiums))).toLocaleString("en-US")}` : "–"} | ${median(x.filter((r) => r.flow === "arb").map((r) => r.arbBuys)) ?? "–"} |\n`;
      }
    }
  }
  return out;
}

interface LpTotals {
  runs: number;
  underfunded: number;
  lossBeyondSeed: number;
  honestWorst: number;
  anyWorst: number;
  stressWorst: number;
  /** Reported, not gated: the deepest fall from a daily high, the worst single day, and Boost's lowest, over the gated flows. */
  anyDrawdown: number;
  anyWorstDay: number;
  anyBoostWorst: number;
}

/** The gate's LP half over the v2 runs: failures, and the totals line. */
function lpGate(rs: LpResult[]): { failures: string[]; totals: Partial<Record<RuleSet, LpTotals>> } {
  const failures: string[] = [];
  const totals: Partial<Record<RuleSet, LpTotals>> = {};
  for (const rules of ["today", "v2"] as RuleSet[]) {
    const x = rs.filter((r) => r.rules === rules);
    if (!x.length) continue;
    const min = (flows: BuyerFlow[], key: "bookMin" | "drawdown" | "worstDay" | "boostMin" = "bookMin") =>
      Math.min(...x.filter((r) => flows.includes(r.flow)).map((r) => r[key]));
    const gated = [...HONEST, ...ADVERSARIAL];
    totals[rules] = {
      runs: x.length,
      underfunded: x.reduce((a, r) => a + r.underfunded, 0),
      lossBeyondSeed: x.reduce((a, r) => a + r.lossBeyondSeed, 0),
      honestWorst: min(HONEST),
      anyWorst: min(gated),
      stressWorst: min(STRESS),
      anyDrawdown: min(gated, "drawdown"),
      anyWorstDay: min(gated, "worstDay"),
      anyBoostWorst: min(gated, "boostMin"),
    };
  }
  const v = totals.v2;
  if (v) {
    if (v.underfunded > 0) failures.push(`${v.underfunded} underfunded pool-steps`);
    if (v.lossBeyondSeed > 0) failures.push(`${v.lossBeyondSeed} pools lost more than their seed`);
    if (v.honestWorst < GATE.honestWorstMin) failures.push(`honest-flow worst ${pct1(v.honestWorst)} < ${pct1(GATE.honestWorstMin)}`);
    if (v.anyWorst < GATE.anyWorstMin) failures.push(`any-flow worst ${pct1(v.anyWorst)} < ${pct1(GATE.anyWorstMin)}`);
  }
  return { failures, totals };
}

async function main(): Promise<void> {
  const dir = arg("data");
  if (!dir || !fs.existsSync(dir)) {
    console.error("usage: npx tsx scripts/pause-backtest.ts --data DIR_OF_BINANCE_1M_CSVS [--out DIR] [--seeds 4] [--periods ...] [--assets ...] [--skip-lp] [--workers N]");
    process.exit(2);
  }
  const out = arg("out");
  const periods = (arg("periods") ?? "last12,last90,last30,dec1to6,dec6am,ftx,aug24").split(",").filter((p) => p in PERIODS);
  const assets = (arg("assets") ?? ASSETS.join(",")).split(",").filter((s): s is Sym => (ASSETS as string[]).includes(s));
  const t0 = Date.now();
  const rows = pauses(dir, periods, assets);
  const table = pauseTable(rows);
  console.log(`## Pause share by mode (keeper/halt.ts on Binance 1-minute bars; ${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
  console.log(table);
  const failures: string[] = [];
  if (periods.includes("last12")) {
    for (const r of rows) {
      if (r.period === "last12" && r.rules === "v2" && r.stats && r.stats.hardPct > GATE.hardPctMax) {
        failures.push(`last12 ${r.asset}: hard pause ${r.stats.hardPct}% > ${GATE.hardPctMax}%`);
      }
    }
  }
  if (out) {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "pauses.json"), JSON.stringify(rows, null, 1));
    fs.writeFileSync(path.join(out, "pauses.md"), table);
  }
  console.log(failures.length ? `\nGATE (pauses): FAIL` : "\nGATE (pauses): PASS");

  if (!process.argv.includes("--skip-lp")) {
    const seeds = Number(arg("seeds") ?? 4);
    const lpPeriods = (arg("lp-periods") ?? LP_PERIODS.join(",")).split(",").filter((p) => LP_PERIODS.includes(p));
    const flows = (arg("flows") ?? FLOWS.join(",")).split(",").filter((f): f is BuyerFlow => (FLOWS as string[]).includes(f));
    const jobs: LpJob[] = [];
    for (const period of lpPeriods) for (const asset of assets) for (const rules of ["today", "v2"] as RuleSet[]) for (const flow of flows) for (let seed = 1; seed <= seeds; seed++) jobs.push({ period, asset, rules, flow, seed });
    // Half the cores by default: the machine is shared (other builds and browser runs).
    const workers = Number(arg("workers") ?? Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2))));
    const t1 = Date.now();
    console.error(`LP grid: ${jobs.length} runs on ${workers} threads`);
    const rs = await lpGrid(dir, jobs, workers);
    const lt = lpTable(rs);
    const gate = lpGate(rs);
    console.log(`\n## LP solvency (REGIME_BACKTEST replay engine + Safe/Boost waterfall; ${seeds} seeds; ${((Date.now() - t1) / 60_000).toFixed(1)} min)\n`);
    console.log(lt);
    let tt =
      "| Rules | Runs | Underfunded | Loss beyond seed | Worst honest | Worst any gated flow | Worst foresight (stress) | Drawdown, gated flows | Worst day, gated flows | Boost worst, gated flows |\n|---|---|---|---|---|---|---|---|---|---|\n";
    for (const [rules, t] of Object.entries(gate.totals)) {
      tt += `| ${rules} | ${t.runs} | ${t.underfunded} | ${t.lossBeyondSeed} | ${pct1(t.honestWorst)} | ${pct1(t.anyWorst)} | ${pct1(t.stressWorst)} | ${pct1(t.anyDrawdown)} | ${pct1(t.anyWorstDay)} | ${pct1(t.anyBoostWorst)} |\n`;
    }
    console.log(tt);
    failures.push(...gate.failures);
    if (out) {
      fs.writeFileSync(path.join(out, "lp.json"), JSON.stringify(rs));
      fs.writeFileSync(path.join(out, "lp.md"), `${lt}\n${tt}`);
    }
  }
  console.log(failures.length ? `\nGATE FAILED:\n  ${failures.join("\n  ")}` : "\nGATE: PASS");
  if (failures.length) process.exitCode = 1;
}

if (isMainThread) {
  void main();
} else {
  const { dir } = workerData as { dir: string };
  parentPort!.on("message", (job: LpJob) => parentPort!.postMessage(runLp(dir, job)));
}

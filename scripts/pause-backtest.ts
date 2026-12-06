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
import { fileURLToPath } from "node:url";
import { RISK_MODES } from "../src/lib/risk/config";
import type { Sym } from "../src/lib/types";
import { readAllBars } from "./lib/binance";
import { modeSeries, modeStats, type MinuteBar, type ModeStats, type RuleSet } from "./lib/mode-replay";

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

// ---- LP solvency (filled in below) ----------------------------------------------------------------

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
  console.log(failures.length ? `\nGATE FAILED:\n  ${failures.join("\n  ")}` : "\nGATE (pauses): PASS");
  if (failures.length) process.exitCode = 1;
}

if (isMainThread) {
  void main();
} else {
  void workerData;
  void parentPort;
  void Worker;
  void os;
  void fileURLToPath;
}

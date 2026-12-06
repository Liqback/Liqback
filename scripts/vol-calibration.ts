/**
 * Per-asset base σ from data (BUILD_REVIEW_02671a5 decision f, step 2). Offline: reads Binance spot
 * 1-minute kline CSVs already on disk (data.binance.vision's monthly files, unzipped) and replays them,
 * a minute at a time, through the keeper's own volatility code, so the figures are the ones the keeper
 * would act on:
 *
 *   - keeper/halt.ts `realizedSigma` (15 minutes of 1-minute returns) on the closes;
 *   - keeper/halt.ts `largestMove` / `updateCrisis` (1.5% in 5 minutes, 4% in 60, any price inside the
 *     minute: the bar's high and low go into the log ahead of its close);
 *   - src/lib/risk/regime.ts `volLevel` / `nextVolMark` / `regimeOf` (the 1.5x / 2.0x lines and the 20
 *     calm minutes), with the price always fresh.
 *
 *   npx tsx scripts/vol-calibration.ts --asset BTC --base 0.55,0.75 [--from 2022-11-06 --to 2022-11-15]
 *     [--target-p90 1.494] BTCUSDT-1m-2022-11.csv ...
 *
 * For each base it prints how often the asset would be paused (regime CRISIS, from any cause), paused
 * by volatility alone, and ELEVATED (no live 24h cover); and the share of minutes whose σ ratio is over
 * each line. It also prints σ's p50 / p90 and the base whose p90 ratio equals --target-p90 (REGIME_BACKTEST
 * SOL: p90 1.27 over its 0.85 base = 1.494, the review's matching rule). Nothing is downloaded, nothing
 * touches the chain or the network.
 */
import fs from "node:fs";
import path from "node:path";
import { largestMove, realizedSigma, recordSample, updateCrisis, inCrisis, CRISIS_LONG_WINDOW_SECS, type CrisisMark, type PriceSample } from "../keeper/halt";
import { RISK } from "../src/lib/risk/config";
import { nextVolMark, regimeOf, volLevel, type VolMark } from "../src/lib/risk/regime";

interface Bar {
  /** Unix ms of the bar's close (open time + 60 s). */
  t: number;
  high: number;
  low: number;
  close: number;
}

/** Binance kline rows: open_time, open, high, low, close, ...; open_time in ms (µs from 2025 on). A header row is skipped. */
function readBars(file: string): Bar[] {
  const out: Bar[] = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const f = line.split(",");
    if (f.length < 5) continue;
    let open = Number(f[0]);
    if (!Number.isFinite(open)) continue;
    if (open > 1e14) open = Math.floor(open / 1000);
    const [high, low, close] = [Number(f[2]), Number(f[3]), Number(f[4])];
    if (!(high > 0 && low > 0 && close > 0)) continue;
    out.push({ t: open + 60_000, high, low, close });
  }
  return out;
}

interface Replay {
  minutes: number;
  /** Measured σ, one per minute that had one. */
  sigmas: number[];
  /** Minutes in each state, per base. */
  byBase: Map<number, { paused: number; pausedVol: number; elevated: number; over15: number; over20: number }>;
}

/** Replay bars (sorted, one symbol) through the keeper's estimator and regime at each base. */
function replay(symbol: string, bars: Bar[], bases: number[], fromMs = -Infinity, toMs = Infinity): Replay {
  const log: PriceSample[] = [];
  let crisis: CrisisMark | null = null;
  const vol = new Map<number, VolMark | null>(bases.map((b) => [b, null]));
  const byBase = new Map(bases.map((b) => [b, { paused: 0, pausedVol: 0, elevated: 0, over15: 0, over20: 0 }]));
  const sigmas: number[] = [];
  let minutes = 0;
  for (const bar of bars) {
    // The minute's range before its close, so the 5- and 60-minute moves see the wicks.
    recordSample(log, { t: bar.t - 40_000, mark: bar.low, oracle: bar.low });
    recordSample(log, { t: bar.t - 20_000, mark: bar.high, oracle: bar.high });
    recordSample(log, { t: bar.t, mark: bar.close, oracle: bar.close });
    const nowMs = bar.t;
    const now = Math.floor(nowMs / 1000);
    crisis = updateCrisis(crisis, largestMove(log, nowMs), now, largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS));
    const realized = realizedSigma(log, nowMs);
    const counted = nowMs >= fromMs && nowMs < toMs;
    if (counted) {
      minutes++;
      if (realized != null) sigmas.push(realized);
    }
    for (const base of bases) {
      const mark = nextVolMark(vol.get(base), volLevel(realized, base), now);
      vol.set(base, mark);
      if (!counted) continue;
      const c = crisis && inCrisis(crisis, now) ? crisis : null;
      const view = regimeOf({ symbol, crisis: c, vol: mark, realized, base, feedAgeSecs: 0 });
      const s = byBase.get(base)!;
      if (view.regime === "CRISIS") s.paused++;
      if (mark?.level === "CRISIS") s.pausedVol++;
      if (view.regime === "ELEVATED") s.elevated++;
      if (realized != null && realized / base > RISK.ELEVATED_X) s.over15++;
      if (realized != null && realized / base > RISK.CRISIS_X) s.over20++;
    }
  }
  return { minutes, sigmas, byBase };
}

function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main(): void {
  const asset = arg("asset") ?? "BTC";
  const bases = (arg("base") ?? "").split(",").map(Number).filter((x) => x > 0);
  const target = Number(arg("target-p90") ?? 1.27 / 0.85);
  const from = arg("from") ? Date.parse(`${arg("from")}T00:00:00Z`) : -Infinity;
  const to = arg("to") ? Date.parse(`${arg("to")}T00:00:00Z`) : Infinity;
  const flags = new Set(["--asset", "--base", "--target-p90", "--from", "--to"]);
  const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !flags.has(all[i - 1] ?? ""));
  if (bases.length === 0 || files.length === 0) {
    console.error("usage: npx tsx scripts/vol-calibration.ts --asset BTC --base 0.55,0.75 [--from YYYY-MM-DD --to YYYY-MM-DD] [--target-p90 1.494] FILE.csv ...");
    process.exit(2);
  }
  const bars = files.flatMap(readBars).sort((a, b) => a.t - b.t);
  const r = replay(asset, bars, bases, from, to);
  const pct = (n: number) => `${((n / Math.max(1, r.minutes)) * 100).toFixed(1)}%`;
  const p50 = quantile(r.sigmas, 0.5);
  const p90 = quantile(r.sigmas, 0.9);
  console.log(`${asset}: ${files.map((f) => path.basename(f)).join(", ")}; ${r.minutes} minutes, σ measured in ${r.sigmas.length}`);
  console.log(`  1-minute 15-minute σ: p50 ${p50.toFixed(3)}, p90 ${p90.toFixed(3)}; p90-matched base (p90 / ${target.toFixed(3)}): ${(p90 / target).toFixed(3)}`);
  console.log("  base   paused  paused-by-vol  elevated  σ>1.5x  σ>2.0x");
  for (const base of bases) {
    const s = r.byBase.get(base)!;
    console.log(
      `  ${base.toFixed(2)}   ${pct(s.paused).padStart(6)}  ${pct(s.pausedVol).padStart(13)}  ${pct(s.elevated).padStart(8)}  ${pct(s.over15).padStart(6)}  ${pct(s.over20).padStart(6)}`,
    );
  }
}

main();

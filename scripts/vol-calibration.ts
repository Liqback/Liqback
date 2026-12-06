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
 * by the volatility line (with or without a move), paused by volatility only (no move-rule crisis at
 * the same minute: FINAL_SWEEP_e2ac717 §6 check a), and ELEVATED (no live 24h cover); and the share of minutes whose σ ratio is over
 * each line. It also prints σ's p50 / p90 and the base whose p90 ratio equals --target-p90 (REGIME_BACKTEST
 * SOL: p90 1.27 over its 0.85 base = 1.494, the review's matching rule). Nothing is downloaded, nothing
 * touches the chain or the network.
 */
import path from "node:path";
import { largestMove, realizedSigma, recordSample, updateCrisis, inCrisis, CRISIS_LONG_WINDOW_SECS, type CrisisMark, type PriceSample } from "../keeper/halt";
import { RISK } from "../src/lib/risk/config";
import { nextVolMark, regimeOf, volLevel, type VolMark } from "../src/lib/risk/regime";
import { readAllBars } from "./lib/binance";

interface Bar {
  /** Unix ms of the bar's close (open time + 60 s). */
  t: number;
  high: number;
  low: number;
  close: number;
}

interface Replay {
  minutes: number;
  /** Measured σ, one per minute that had one. */
  sigmas: number[];
  /** Minutes in each state, per base; topW / topF: paused minutes among the window's / the files' top-1% 60-minute moves. */
  byBase: Map<number, { paused: number; pausedVol: number; volOnly: number; elevated: number; over15: number; over20: number; topW: number; topF: number }>;
  /** Counted minutes the move rule (not the base) held in CRISIS. */
  moveCrisis: number;
  /** Counted minutes in the window's and in the files' top 1% of absolute 60-minute moves, and the two thresholds. */
  top: { window: number; files: number; windowPct: number; filesPct: number };
}

/** Absolute 60-minute close-to-close move at each bar (null in a bar's first hour of data or across a gap). */
function hourMoves(bars: Bar[]): (number | null)[] {
  const closeAt = new Map(bars.map((b) => [b.t, b.close]));
  return bars.map((b) => {
    const then = closeAt.get(b.t - 3_600_000);
    return then ? Math.abs(b.close / then - 1) : null;
  });
}

/** Replay bars (sorted, one symbol) through the keeper's estimator and regime at each base. */
function replay(symbol: string, bars: Bar[], bases: number[], fromMs = -Infinity, toMs = Infinity): Replay {
  const log: PriceSample[] = [];
  let crisis: CrisisMark | null = null;
  const vol = new Map<number, VolMark | null>(bases.map((b) => [b, null]));
  const byBase = new Map(bases.map((b) => [b, { paused: 0, pausedVol: 0, volOnly: 0, elevated: 0, over15: 0, over20: 0, topW: 0, topF: 0 }]));
  const sigmas: number[] = [];
  let minutes = 0;
  let moveCrisis = 0;
  const moves = hourMoves(bars);
  const inWindow = (t: number) => t >= fromMs && t < toMs;
  const top99 = (xs: (number | null)[]) => quantile(xs.filter((x): x is number => x != null), 0.99);
  const filesPct = top99(moves);
  const windowPct = top99(moves.filter((_, i) => inWindow(bars[i].t)));
  const top = { window: 0, files: 0, windowPct, filesPct };
  for (const [i, bar] of bars.entries()) {
    // The minute's range before its close, so the 5- and 60-minute moves see the wicks.
    recordSample(log, { t: bar.t - 40_000, mark: bar.low, oracle: bar.low });
    recordSample(log, { t: bar.t - 20_000, mark: bar.high, oracle: bar.high });
    recordSample(log, { t: bar.t, mark: bar.close, oracle: bar.close });
    const nowMs = bar.t;
    const now = Math.floor(nowMs / 1000);
    crisis = updateCrisis(crisis, largestMove(log, nowMs), now, largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS));
    const realized = realizedSigma(log, nowMs);
    const counted = inWindow(nowMs);
    const move = moves[i];
    const topW = counted && move != null && move >= windowPct;
    const topF = counted && move != null && move >= filesPct;
    if (counted) {
      minutes++;
      if (realized != null) sigmas.push(realized);
      if (crisis && inCrisis(crisis, now)) moveCrisis++;
      if (topW) top.window++;
      if (topF) top.files++;
    }
    for (const base of bases) {
      const mark = nextVolMark(vol.get(base), volLevel(realized, base), now);
      vol.set(base, mark);
      if (!counted) continue;
      const c = crisis && inCrisis(crisis, now) ? crisis : null;
      const view = regimeOf({ symbol, crisis: c, vol: mark, realized, base, feedAgeSecs: 0 });
      const s = byBase.get(base)!;
      if (view.regime === "CRISIS") {
        s.paused++;
        if (topW) s.topW++;
        if (topF) s.topF++;
      }
      if (mark?.level === "CRISIS") s.pausedVol++;
      if (mark?.level === "CRISIS" && !c) s.volOnly++;
      if (view.regime === "ELEVATED") s.elevated++;
      if (realized != null && realized / base > RISK.ELEVATED_X) s.over15++;
      if (realized != null && realized / base > RISK.CRISIS_X) s.over20++;
    }
  }
  return { minutes, sigmas, byBase, moveCrisis, top };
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
  const when = (x: string | undefined, none: number) => (x ? Date.parse(x.includes("T") ? (x.endsWith("Z") ? x : `${x}Z`) : `${x}T00:00:00Z`) : none);
  const from = when(arg("from"), -Infinity);
  const to = when(arg("to"), Infinity);
  if (Number.isNaN(from) || Number.isNaN(to)) {
    console.error("--from / --to: YYYY-MM-DD or YYYY-MM-DDTHH:MM (UTC)");
    process.exit(2);
  }
  const flags = new Set(["--asset", "--base", "--target-p90", "--from", "--to"]);
  const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !flags.has(all[i - 1] ?? ""));
  if (bases.length === 0 || files.length === 0) {
    console.error("usage: npx tsx scripts/vol-calibration.ts --asset BTC --base 0.55,0.75 [--from YYYY-MM-DD --to YYYY-MM-DD] [--target-p90 1.494] FILE.csv ...");
    process.exit(2);
  }
  const bars: Bar[] = readAllBars(files).map((b) => ({ t: b.open + 60_000, high: b.high, low: b.low, close: b.close }));
  const r = replay(asset, bars, bases, from, to);
  const pct = (n: number) => `${((n / Math.max(1, r.minutes)) * 100).toFixed(1)}%`;
  const p50 = quantile(r.sigmas, 0.5);
  const p90 = quantile(r.sigmas, 0.9);
  console.log(`${asset}: ${files.map((f) => path.basename(f)).join(", ")}; ${r.minutes} minutes, σ measured in ${r.sigmas.length}`);
  console.log(`  1-minute 15-minute σ: p50 ${p50.toFixed(3)}, p90 ${p90.toFixed(3)}; p90-matched base (p90 / ${target.toFixed(3)}): ${(p90 / target).toFixed(3)}`);
  console.log(`  move rule (any base): ${pct(r.moveCrisis)} of minutes in CRISIS from a 1.5%/5-min or 4%/60-min move`);
  const share = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(0)}%` : "n/a");
  console.log(
    `  top-1% 60-min moves: window ≥ ${(r.top.windowPct * 100).toFixed(2)}% (${r.top.window} min), files ≥ ${(r.top.filesPct * 100).toFixed(2)}% (${r.top.files} min in the window)`,
  );
  console.log("  base   paused  paused-by-vol  vol-only  elevated  σ>1.5x  σ>2.0x  top-1% cover (window · files)");
  for (const base of bases) {
    const s = r.byBase.get(base)!;
    console.log(
      `  ${base.toFixed(2)}   ${pct(s.paused).padStart(6)}  ${pct(s.pausedVol).padStart(13)}  ${pct(s.volOnly).padStart(8)}  ${pct(s.elevated).padStart(8)}  ${pct(s.over15).padStart(6)}  ${pct(s.over20).padStart(6)}  ${`${share(s.topW, r.top.window)} · ${share(s.topF, r.top.files)}`.padStart(29)}`,
    );
  }
}

main();

/**
 * BUILD_REVIEW_02671a5 decision (f), the gate for per-asset bases: replay real Binance 1-minute history
 * through the keeper's gates (scripts/lib/regime-replay.ts, the engine tests/regime-replay.test.ts runs
 * on a synthetic path) and the settled pools through the Safe/Boost waterfall (src/lib/yield/waterfall.ts
 * `epochClose`, the house book's own code). The gate: no pool underfunded at any step, no Boost wipe
 * under honest buyers, and the whole book's lowest NAV at any daily close ("book worst", the worst buyer
 * stream) no lower than −10% (FINAL_SWEEP_e2ac717 §6 check d).
 *
 *   npx tsx scripts/regime-replay-real.ts --asset BTC --base 0.55,0.75 --from 2022-11-06 --to 2022-11-15
 *     [--seeds 12] [--buyers random,nearest,foresight,informed] [--floor fixed,tail] FILE.csv ...
 *
 * `--floor` runs each base under each seed floor (src/lib/risk/seed-floor.ts): "fixed", today's 3% (the
 * default), "tail", the keeper with MODEL_SEED_FLOOR on (the tail floor while the regime is NORMAL), and
 * "tail-any", the tail floor in every regime. Each row then also gives the worst loss of any
 * one pool (claims paid less its premiums, as a share of its seed) per window, over every buyer stream.
 *
 * Offline: reads data.binance.vision CSVs already on disk; nothing is downloaded, nothing touches the
 * chain. Assumptions, all from the replay engine or the house book:
 *   - Each 1-minute bar becomes four 15-second prices: open, then the low and the high (the low first on
 *     an up bar, the high first on a down bar), then the close. Touches see the wicks.
 *   - Pools open on every slot from `--from` (two hours of warm-up before it, so σ and the 60-minute
 *     move are measured) until `--to`; the path runs 25 hours past `--to` so every pool settles.
 *   - Honest buyers: ~12 an hour at random pools, $20–$300 of payout, through every sale gate. `--seeds`
 *     runs as many buyer streams. `--buyers nearest` adds a stress buyer who always picks the open pool
 *     closest to touching, `foresight` a perfect-foresight bot that buys only pools the path will touch
 *     (both still meet every gate). The review's gate is the honest flow; the bots are the stress case.
 *   - The book: 12,000 mUSDC labelled ⅔ Safe and ⅓ Boost, like the devnet house book; an epoch closes
 *     every day at 6 PM CST (00:00 UTC). Before pool rent, and the creator fee share is left out (both
 *     only help the LPs or are paid by the project).
 *   - The base is the keeper's own `DEFAULT_VOL[asset]`: this script sets it for each run, so pricing,
 *     the model floor and the regime lines all move with it, as they would in the keeper.
 */
import { DEFAULT_VOL } from "../src/lib/engine/barrier";
import type { SeedFloorRule } from "../src/lib/risk/seed-floor";
import type { DurationPreset } from "../src/lib/types";
import type { Sym } from "../src/lib/types";
import { readAllBars, type Bar } from "./lib/binance";
import { replayRegime, type BuyerFlow, type SettledReplayPool } from "./lib/regime-replay";
import { runBook } from "./lib/replay-book";

const STEP_SECS = 15;
const WARMUP_SECS = 2 * 3600;
const SETTLE_SECS = 25 * 3600;

/** A bar as four 15-second prices. */
function expand(bars: Bar[]): { t0: number; prices: number[] } {
  const prices: number[] = [];
  for (const b of bars) {
    const up = b.close >= b.o;
    prices.push(b.o, up ? b.low : b.high, up ? b.high : b.low, b.close);
  }
  return { t0: Math.floor(bars[0].open / 1000), prices };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const pct = (x: number, d = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%`;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];
const WINDOWS: DurationPreset[] = ["5m", "15m", "1h", "24h"];

/** Worst single-pool loss per window: max over pools of (owe − inc) / seed, 0 when every pool made money. */
function worstPoolLoss(settled: SettledReplayPool[]): Record<DurationPreset, { loss: number; usd: number; touched: number; pools: number; inc: number; owe: number }> {
  const out = Object.fromEntries(WINDOWS.map((w) => [w, { loss: 0, usd: 0, touched: 0, pools: 0, inc: 0, owe: 0 }])) as Record<DurationPreset, { loss: number; usd: number; touched: number; pools: number; inc: number; owe: number }>;
  for (const p of settled) {
    const o = out[p.duration];
    o.pools++;
    o.inc += p.inc;
    o.owe += p.owe;
    if (p.owe > 0) o.touched++;
    const usd = p.owe - p.inc;
    if (usd > o.usd) {
      o.usd = usd;
      o.loss = p.seed > 0 ? usd / p.seed : 0;
    }
  }
  return out;
}

function main(): void {
  const asset = (arg("asset") ?? "BTC") as Sym;
  const bases = (arg("base") ?? "").split(",").map(Number).filter((x) => x > 0);
  const seeds = Number(arg("seeds") ?? 12);
  const buyers = (arg("buyers") ?? "random").split(",").filter((b): b is BuyerFlow => b === "random" || b === "nearest" || b === "foresight" || b === "informed");
  // "tail-any": the tail floor in every regime, the ungated rule the keeper's NORMAL-only gate was compared with.
  const floors = (arg("floor") ?? "fixed").split(",").filter((f): f is SeedFloorRule | "tail-any" => f === "fixed" || f === "tail" || f === "tail-any");
  const from = Date.parse(`${arg("from")}T00:00:00Z`) / 1000;
  const to = Date.parse(`${arg("to")}T00:00:00Z`) / 1000;
  const flags = new Set(["--asset", "--base", "--seeds", "--buyers", "--from", "--to", "--floor"]);
  const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !flags.has(all[i - 1] ?? ""));
  if (!(asset in DEFAULT_VOL) || bases.length === 0 || buyers.length === 0 || floors.length === 0 || !Number.isFinite(from) || !Number.isFinite(to) || files.length === 0) {
    console.error("usage: npx tsx scripts/regime-replay-real.ts --asset BTC --base 0.55,0.75 --from YYYY-MM-DD --to YYYY-MM-DD [--seeds 12] [--buyers random,nearest,foresight] FILE.csv ...");
    process.exit(2);
  }
  const bars = readAllBars(files).filter((b) => b.open / 1000 >= from - WARMUP_SECS && b.open / 1000 < to + SETTLE_SECS);
  if (bars.length === 0) throw new Error("no bars in the window");
  const { t0, prices } = expand(bars);
  console.log(`${asset} ${arg("from")} → ${arg("to")}: ${bars.length} minutes (with warm-up and settling), ${seeds} buyer streams, pools open from ${arg("from")} to ${arg("to")}`);
  console.log("  base  floor     buyers    sales  $/1 payout  pulls  touched  underfunded  unsettled  book worst  book end  Boost worst (median · worst seed)  Boost end (median)  Safe worst  Boost wipes");
  const original = DEFAULT_VOL[asset];
  try {
    for (const base of bases) {
      DEFAULT_VOL[asset] = base;
      for (const floor of floors)
      for (const pick of buyers) {
      const rows = [];
      for (let seed = 1; seed <= seeds; seed++) {
        const r = replayRegime({ symbol: asset, prices, t0, stepSecs: STEP_SECS, seed, openUntil: to, pick, seedFloor: floor === "tail-any" ? "tail" : floor, seedFloorAnyRegime: floor === "tail-any" });
        // Count only what happened from --from on: the warm-up is there to measure σ.
        const sales = r.sales.filter((s) => s.t >= from);
        const book = runBook(r.settled);
        rows.push({ r, sales, book });
      }
      const underfunded = rows.reduce((n, x) => n + x.r.violations.length, 0);
      const unsettled = rows.reduce((n, x) => n + x.r.unsettled, 0);
      const salesPer = median(rows.map((x) => x.sales.length));
      const price = median(rows.map((x) => (x.sales.length ? x.sales.reduce((s, y) => s + y.pricePerDollar, 0) / x.sales.length : 0)));
      const pulls = median(rows.map((x) => x.r.stats.pulls.crisis + x.r.stats.pulls["halt-zone"]));
      const touched = median(rows.map((x) => x.r.stats.touched));
      const boostWorst = rows.map((x) => x.book.boostMin);
      const wipes = rows.filter((x) => x.book.boostMin <= -0.999).length;
      console.log(
        `  ${base.toFixed(2)}  ${floor.padEnd(8)}  ${pick.padEnd(8)}  ${String(salesPer).padStart(5)}  ${price.toFixed(4).padStart(10)}  ${String(pulls).padStart(5)}  ${String(touched).padStart(7)}  ${String(underfunded).padStart(11)}  ${String(unsettled).padStart(9)}  ${pct(Math.min(...rows.map((x) => x.book.bookMin))).padStart(10)}  ${pct(median(rows.map((x) => x.book.bookEnd))).padStart(8)}  ${`${pct(median(boostWorst))} · ${pct(Math.min(...boostWorst))}`.padStart(33)}  ${pct(median(rows.map((x) => x.book.boostEnd))).padStart(18)}  ${pct(Math.min(...rows.map((x) => x.book.safeMin))).padStart(10)}  ${String(wipes).padStart(11)}`,
      );
      if (underfunded > 0) console.log(`    UNDERFUNDED: ${rows.flatMap((x) => x.r.violations).slice(0, 3).join("; ")}`);
      // Per window, over every stream: the worst one-pool loss, the touched pools, and premiums less claims.
      const per = rows.map((x) => worstPoolLoss(x.r.settled));
      const sales = rows.flatMap((x) => x.sales);
      console.log(
        `    worst pool loss (% of seed, $) · touched/pools · LP net $ (all streams) · mean $/1 sold: ${WINDOWS.map((w) => {
          const worst = per.reduce((a, b) => (b[w].usd > a[w].usd ? b : a));
          const touched = per.reduce((n, b) => n + b[w].touched, 0);
          const pools = per.reduce((n, b) => n + b[w].pools, 0);
          const net = per.reduce((n, b) => n + b[w].inc - b[w].owe, 0);
          const ws = sales.filter((x) => x.duration === w);
          const price = ws.length ? ws.reduce((n, x) => n + x.pricePerDollar, 0) / ws.length : 0;
          return `${w} ${(worst[w].loss * 100).toFixed(1)}% $${worst[w].usd.toFixed(0)} · ${touched}/${pools} · ${net >= 0 ? "+" : ""}${net.toFixed(0)} · ${price.toFixed(4)}`;
        }).join("  |  ")}`,
      );
      }
    }
  } finally {
    DEFAULT_VOL[asset] = original;
  }
}

main();

/**
 * BUILD_REVIEW_02671a5 decision (f), the gate for per-asset bases: replay real Binance 1-minute history
 * through the keeper's gates (scripts/lib/regime-replay.ts, the engine tests/regime-replay.test.ts runs
 * on a synthetic path) and the settled pools through the Safe/Boost waterfall (src/lib/yield/waterfall.ts
 * `epochClose`, the house book's own code). The gate: no pool underfunded at any step, no Boost wipe
 * under honest buyers, and the whole book's lowest NAV at any daily close ("book worst", the worst buyer
 * stream) no lower than −10% (FINAL_SWEEP_e2ac717 §6 check d).
 *
 *   npx tsx scripts/regime-replay-real.ts --asset BTC --base 0.55,0.75 --from 2022-11-06 --to 2022-11-15
 *     [--seeds 12] [--buyers random,nearest,foresight] FILE.csv ...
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
import { EPOCH_SECS } from "../src/lib/yield/params";
import { DEFAULT_PARAMS, epochClose, initialBook, type BookState, type SettledPool } from "../src/lib/yield/waterfall";
import type { Sym } from "../src/lib/types";
import { readAllBars, type Bar } from "./lib/binance";
import { REPLAY_CAPITAL_USDC, replayRegime, type SettledReplayPool } from "./lib/regime-replay";

const STEP_SECS = 15;
const WARMUP_SECS = 2 * 3600;
const SETTLE_SECS = 25 * 3600;
const HOUSE_PARAMS = { ...DEFAULT_PARAMS, minDepositUsdc: 0 };

/** A bar as four 15-second prices. */
function expand(bars: Bar[]): { t0: number; prices: number[] } {
  const prices: number[] = [];
  for (const b of bars) {
    const up = b.close >= b.o;
    prices.push(b.o, up ? b.low : b.high, up ? b.high : b.low, b.close);
  }
  return { t0: Math.floor(bars[0].open / 1000), prices };
}

/** Settle each day's pools through the waterfall; the Boost and Safe NAV after every close. */
function runBook(settled: SettledReplayPool[]): { boostMin: number; boostEnd: number; safeMin: number; bookMin: number; bookEnd: number; closes: number } {
  const safe0 = (REPLAY_CAPITAL_USDC * 2) / 3;
  const boost0 = REPLAY_CAPITAL_USDC - safe0;
  let state: BookState = initialBook({ safeUsdc: safe0, boostUsdc: boost0, owner: "house" });
  const byClose = new Map<number, SettledPool[]>();
  for (const p of settled) {
    const close = Math.ceil(p.endTs / EPOCH_SECS) * EPOCH_SECS;
    const list = byClose.get(close) ?? [];
    list.push({ pool: p.pda, inc: p.inc, pnl: p.inc - p.owe, proj: 0, sigs: [] });
    byClose.set(close, list);
  }
  const book = (s: BookState) => s.safe.nav + s.boost.nav + s.reserve;
  let boostMin = boost0;
  let safeMin = safe0;
  let bookMin = REPLAY_CAPITAL_USDC;
  for (const close of [...byClose.keys()].sort((a, b) => a - b)) {
    state = epochClose(state, byClose.get(close)!, [], HOUSE_PARAMS, close).state;
    boostMin = Math.min(boostMin, state.boost.nav);
    safeMin = Math.min(safeMin, state.safe.nav);
    bookMin = Math.min(bookMin, book(state));
  }
  return {
    boostMin: boostMin / boost0 - 1,
    boostEnd: state.boost.nav / boost0 - 1,
    safeMin: safeMin / safe0 - 1,
    bookMin: bookMin / REPLAY_CAPITAL_USDC - 1,
    bookEnd: book(state) / REPLAY_CAPITAL_USDC - 1,
    closes: byClose.size,
  };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const pct = (x: number, d = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%`;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];

function main(): void {
  const asset = (arg("asset") ?? "BTC") as Sym;
  const bases = (arg("base") ?? "").split(",").map(Number).filter((x) => x > 0);
  const seeds = Number(arg("seeds") ?? 12);
  const buyers = (arg("buyers") ?? "random").split(",").filter((b): b is "random" | "nearest" | "foresight" => b === "random" || b === "nearest" || b === "foresight");
  const from = Date.parse(`${arg("from")}T00:00:00Z`) / 1000;
  const to = Date.parse(`${arg("to")}T00:00:00Z`) / 1000;
  const flags = new Set(["--asset", "--base", "--seeds", "--buyers", "--from", "--to"]);
  const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !flags.has(all[i - 1] ?? ""));
  if (!(asset in DEFAULT_VOL) || bases.length === 0 || buyers.length === 0 || !Number.isFinite(from) || !Number.isFinite(to) || files.length === 0) {
    console.error("usage: npx tsx scripts/regime-replay-real.ts --asset BTC --base 0.55,0.75 --from YYYY-MM-DD --to YYYY-MM-DD [--seeds 12] [--buyers random,nearest,foresight] FILE.csv ...");
    process.exit(2);
  }
  const bars = readAllBars(files).filter((b) => b.open / 1000 >= from - WARMUP_SECS && b.open / 1000 < to + SETTLE_SECS);
  if (bars.length === 0) throw new Error("no bars in the window");
  const { t0, prices } = expand(bars);
  console.log(`${asset} ${arg("from")} → ${arg("to")}: ${bars.length} minutes (with warm-up and settling), ${seeds} buyer streams, pools open from ${arg("from")} to ${arg("to")}`);
  console.log("  base  buyers   sales  $/1 payout  pulls  touched  underfunded  unsettled  book worst  book end  Boost worst (median · worst seed)  Boost end (median)  Safe worst  Boost wipes");
  const original = DEFAULT_VOL[asset];
  try {
    for (const base of bases) {
      DEFAULT_VOL[asset] = base;
      for (const pick of buyers) {
      const rows = [];
      for (let seed = 1; seed <= seeds; seed++) {
        const r = replayRegime({ symbol: asset, prices, t0, stepSecs: STEP_SECS, seed, openUntil: to, pick });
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
        `  ${base.toFixed(2)}  ${pick.padEnd(7)}  ${String(salesPer).padStart(5)}  ${price.toFixed(4).padStart(10)}  ${String(pulls).padStart(5)}  ${String(touched).padStart(7)}  ${String(underfunded).padStart(11)}  ${String(unsettled).padStart(9)}  ${pct(Math.min(...rows.map((x) => x.book.bookMin))).padStart(10)}  ${pct(median(rows.map((x) => x.book.bookEnd))).padStart(8)}  ${`${pct(median(boostWorst))} · ${pct(Math.min(...boostWorst))}`.padStart(33)}  ${pct(median(rows.map((x) => x.book.boostEnd))).padStart(18)}  ${pct(Math.min(...rows.map((x) => x.book.safeMin))).padStart(10)}  ${String(wipes).padStart(11)}`,
      );
      if (underfunded > 0) console.log(`    UNDERFUNDED: ${rows.flatMap((x) => x.r.violations).slice(0, 3).join("; ")}`);
      }
    }
  } finally {
    DEFAULT_VOL[asset] = original;
  }
}

main();

/**
 * How often a live cover's trigger is really touched, against what its pool opens at: the evidence behind
 * the seed floor (FLOOR_FIX, Dec 8 2026). Offline: reads 1-minute CSVs already on disk (Binance spot klines,
 * or Phoenix mark candles written in the same layout: open_time_ms, markOpen, markHigh, markLow, markClose,
 * which is what the keeper's touch rule reads; FLOOR_FIX Dec 9) and replays them through the keeper's own
 * code, so every σ and every pause is the keeper's:
 *
 *   - each bar becomes four 15-second prices (open, low and high in the bar's order, close), as
 *     scripts/regime-replay-real.ts does, so touches see the wicks;
 *   - scripts/lib/mode-replay.ts `ModeTracker` ("today" rules: the crisis marks and the volatility
 *     regime, keeper/halt.ts and src/lib/risk/regime.ts) gives σ_eff and whether a sale may happen;
 *   - at each minute's close where a live sale may happen (no CRISIS; no 24h cover while ELEVATED), a
 *     pool for every window and every move preset a live pool may open at (`newStrikeDistanceOk`) is
 *     priced as the keeper would price it (keeper/core.ts: σ_eff over the window plus CREATE_PAD_SECS),
 *     once with today's 3% floor and once with the tail floor (src/lib/risk/seed-floor.ts, MODEL_SEED_FLOOR
 *     on), and the path is read forward for a touch before the pool ends. A window across a gap in the
 *     data is not read.
 *
 *   npx tsx scripts/short-window-calibration.ts --asset SOL [--from 2022-11-02 --to 2022-11-29] FILE.csv ...
 *
 * Prints, per window and move: the samples (minutes × both sides), the share priced at the 3% floor today,
 * the real touch rate (and the number of separate touch episodes behind it), the mean model odds p_model,
 * and the mean opening price under each rule, as a share of $1 of payout, each over the touch rate. Then
 * the same by p_model bucket, and by distance in σ_eff units d: the buckets
 * src/lib/risk/seed-floor.ts `TAIL_TOUCH_RATES` is read from (the highest rate any run saw per bucket).
 * Samples a minute apart overlap, so touches cluster: the episodes are the independent count. The busy-side multiplier and
 * any mode premium are left at 1 (they only raise a price), as is the 2% swap fee (paid on top).
 * Nothing is downloaded, nothing touches the chain or the network.
 */
import { seedPriceBps, touchProbability } from "../src/lib/engine/barrier";
import { CREATE_PAD_SECS, DURATION_SECS, newStrikeDistanceOk, roundStrike } from "../src/lib/engine/strikes";
import { sigmaEffective } from "../keeper/halt";
import { RISK } from "../src/lib/risk/config";
import { dayCoverBlocker, regimeRefusal } from "../src/lib/risk/regime";
import { seedPriceBpsWith } from "../src/lib/risk/seed-floor";
import type { DurationPreset, Side, Sym } from "../src/lib/types";
import { readAllBars } from "./lib/binance";
import { barPrices, ModeTracker } from "./lib/mode-replay";

const STEP_SECS = 15;
const WARMUP_SECS = 2 * 3600;

/** The move presets checked per window: the UI's (1, 2, 3, 5, 8%) and the liquidation-line range up to 15%. */
const MOVES: Record<DurationPreset, number[]> = {
  "5m": [1.5, 2, 3, 5],
  "15m": [1.5, 2, 3, 5, 8],
  "1h": [1.5, 2, 3, 5, 8],
  "24h": [3, 5, 8, 12, 15],
};
const WINDOWS: DurationPreset[] = ["5m", "15m", "1h", "24h"];
/** p_model buckets (upper bounds). */
const BUCKETS = [1e-6, 1e-4, 1e-3, 3e-3, 1e-2, 2.3e-2, 1];
/** Distance buckets in σ units, d = |ln(S/K)| / (σ_eff √T) (upper bounds). */
const D_BUCKETS = [1, 2, 3, 4, 5, 6, 8, 10, 14, 20, Infinity];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** For each step i, the min and max of prices[i+1 .. i+h] (a sliding window, O(n)). */
function forwardRange(prices: number[], h: number): { lo: Float64Array; hi: Float64Array } {
  const n = prices.length;
  const lo = new Float64Array(n).fill(NaN);
  const hi = new Float64Array(n).fill(NaN);
  const qLo: number[] = [];
  const qHi: number[] = [];
  let headLo = 0;
  let headHi = 0;
  // Walk j from the end; the window for i is (i, i+h].
  for (let i = n - 2; i >= 0; i--) {
    const j = i + 1;
    while (qLo.length > headLo && prices[qLo[qLo.length - 1]] >= prices[j]) qLo.pop();
    qLo.push(j);
    while (qHi.length > headHi && prices[qHi[qHi.length - 1]] <= prices[j]) qHi.pop();
    qHi.push(j);
    // Indices are pushed in falling order, so the head holds the largest: drop those past i + h. Each deque
    // keeps its values monotone (rising from head to tail for the min, falling for the max), so its head is the extreme.
    while (headLo < qLo.length && qLo[headLo] > i + h) headLo++;
    while (headHi < qHi.length && qHi[headHi] > i + h) headHi++;
    if (i + h <= n - 1) {
      lo[i] = prices[qLo[headLo]];
      hi[i] = prices[qHi[headHi]];
    }
  }
  return { lo, hi };
}

interface Cell {
  n: number;
  touches: number;
  episodes: number;
  sumP: number;
  sumToday: number;
  sumModel: number;
  /** Minutes the floor bound today (300 bps). */
  floorBound: number;
  last: boolean;
}
/** Per window, move and side: whether the sample a minute earlier was touched (for counting episodes). */
const episodeLast = new Map<string, boolean>();
const cell = (): Cell => ({ n: 0, touches: 0, episodes: 0, sumP: 0, sumToday: 0, sumModel: 0, floorBound: 0, last: false });

function main(): void {
  const asset = (arg("asset") ?? "SOL") as Sym;
  const fromArg = arg("from");
  const toArg = arg("to");
  const flags = new Set(["--asset", "--from", "--to"]);
  const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !flags.has(all[i - 1] ?? ""));
  if (files.length === 0) {
    console.error("usage: npx tsx scripts/short-window-calibration.ts --asset SOL [--from YYYY-MM-DD --to YYYY-MM-DD] FILE.csv ...");
    process.exit(2);
  }
  const all = readAllBars(files);
  const from = fromArg ? Date.parse(`${fromArg}T00:00:00Z`) / 1000 : all[0].open / 1000 + WARMUP_SECS;
  const to = toArg ? Date.parse(`${toArg}T00:00:00Z`) / 1000 : all[all.length - 1].open / 1000 - 26 * 3600;
  const bars = all.filter((b) => b.open / 1000 >= from - WARMUP_SECS && b.open / 1000 < to + 26 * 3600);
  const prices: number[] = [];
  const times: number[] = [];
  for (const b of bars) {
    const px = barPrices({ t: b.open, o: b.o, h: b.high, l: b.low, c: b.close });
    for (let k = 0; k < 4; k++) {
      prices.push(px[k]);
      times.push(b.open / 1000 + k * STEP_SECS);
    }
  }
  const ranges = new Map<DurationPreset, { lo: Float64Array; hi: Float64Array }>();
  for (const w of WINDOWS) ranges.set(w, forwardRange(prices, Math.ceil((DURATION_SECS[w] + CREATE_PAD_SECS) / STEP_SECS)));

  const cells = new Map<string, Cell>();
  const buckets = new Map<string, Cell>();
  const dBuckets = new Map<string, Cell>();
  const tracker = new ModeTracker(asset, "today");
  let minutes = 0;
  let paused = 0;
  for (let i = 0; i < prices.length; i++) {
    const step = tracker.step(times[i] * 1000, prices[i]);
    if (i % 4 !== 3) continue;
    const now = times[i];
    if (now < from || now >= to) continue;
    minutes++;
    if (regimeRefusal(asset, step.regime)) {
      paused++;
      continue;
    }
    const px = prices[i];
    const sigma = sigmaEffective(asset, step.realized);
    for (const w of WINDOWS) {
      if (dayCoverBlocker(asset, w, false, step.regime.regime)) continue;
      const secs = DURATION_SECS[w] + CREATE_PAD_SECS;
      const r = ranges.get(w)!;
      if (!Number.isFinite(r.lo[i])) continue;
      // A forward window across a gap in the data is not read.
      const h = Math.ceil(secs / STEP_SECS);
      if (times[i + h] - times[i] !== h * STEP_SECS) continue;
      for (const m of MOVES[w]) {
        if (!newStrikeDistanceOk(w, false, m / 100)) continue;
        for (const side of ["long", "short"] as Side[]) {
          const strike = roundStrike(asset, side === "long" ? px * (1 - m / 100) : px * (1 + m / 100), side);
          const p = touchProbability(px, strike, sigma, secs);
          const today = seedPriceBps(px, strike, sigma, secs, RISK.PRICE_MULT);
          const tail = seedPriceBpsWith("tail", px, strike, sigma, secs, RISK.PRICE_MULT);
          const touched = side === "long" ? r.lo[i] <= strike : r.hi[i] >= strike;
          const key = `${w} ${m}%`;
          const c = cells.get(key) ?? cell();
          const bi = BUCKETS.findIndex((u) => p < u);
          const bkey = `${w} ${bi}`;
          const bc = buckets.get(bkey) ?? cell();
          const d = Math.abs(Math.log(px / strike)) / (sigma * Math.sqrt(secs / (365 * 24 * 3600)));
          const dkey = `${w} ${D_BUCKETS.findIndex((u) => d < u)}`;
          const dc = dBuckets.get(dkey) ?? cell();
          dBuckets.set(dkey, dc);
          for (const x of [c, bc, dc]) {
            x.n++;
            x.sumP += p;
            x.sumToday += today / 10_000;
            x.sumModel += tail / 10_000;
            if (today <= RISK.SEED_BPS_MIN) x.floorBound++;
            if (touched) x.touches++;
          }
          // An episode: a touched sample whose same-key sample a minute earlier was not.
          const lastKey = `${key} ${side}`;
          const prev = episodeLast.get(lastKey) ?? false;
          if (touched && !prev) c.episodes++;
          episodeLast.set(lastKey, touched);
          cells.set(key, c);
          buckets.set(bkey, bc);
        }
      }
    }
  }

  const pct = (x: number, d = 3) => `${(x * 100).toFixed(d)}%`;
  console.log(`${asset} ${new Date(from * 1000).toISOString().slice(0, 16)} → ${new Date(to * 1000).toISOString().slice(0, 16)}: ${minutes} minutes, ${paused} paused (CRISIS, no sample)`);
  console.log("  window move    samples  floor-bound  touch rate (episodes)   p_model mean   today's price    tail-floor price   today ÷ touch    tail ÷ touch");
  for (const w of WINDOWS) {
    for (const m of MOVES[w]) {
      const c = cells.get(`${w} ${m}%`);
      if (!c || c.n === 0) continue;
      const rate = c.touches / c.n;
      const ratio = (s: number) => (c.touches === 0 ? "no touch" : `${(s / c.touches).toFixed(1)}×`);
      console.log(
        `  ${w.padEnd(6)} ${`${m}%`.padEnd(5)} ${String(c.n).padStart(9)}  ${pct(c.floorBound / c.n, 0).padStart(11)}  ${`${pct(rate)} (${c.episodes})`.padStart(20)}  ${pct(c.sumP / c.n, 4).padStart(13)}  ${pct(c.sumToday / c.n).padStart(14)}  ${pct(c.sumModel / c.n).padStart(18)}  ${ratio(c.sumToday).padStart(13)}  ${ratio(c.sumModel).padStart(13)}`,
      );
    }
  }
  console.log("  by p_model bucket (all moves of the window): samples, touch rate (touched samples), mean p_model, mean price today / tail floor");
  for (const w of WINDOWS) {
    for (let b = 0; b < BUCKETS.length; b++) {
      const c = buckets.get(`${w} ${b}`);
      if (!c || c.n === 0) continue;
      const lo = b === 0 ? 0 : BUCKETS[b - 1];
      console.log(
        `  ${w.padEnd(6)} p in [${pct(lo, 4)}, ${pct(BUCKETS[b], 4)})  ${String(c.n).padStart(9)}  ${pct(c.touches / c.n).padStart(9)} (${c.touches})  ${pct(c.sumP / c.n, 4).padStart(10)}  ${pct(c.sumToday / c.n).padStart(8)} / ${pct(c.sumModel / c.n).padStart(8)}`,
      );
    }
  }
  console.log("  by distance in σ_eff units d (all moves of the window): samples, touched samples, touch rate, mean p_model, mean price today / tail floor");
  for (const w of WINDOWS) {
    for (let b = 0; b < D_BUCKETS.length; b++) {
      const c = dBuckets.get(`${w} ${b}`);
      if (!c || c.n === 0) continue;
      const lo = b === 0 ? 0 : D_BUCKETS[b - 1];
      console.log(
        `  D ${w.padEnd(4)} ${String(lo).padStart(2)}-${String(D_BUCKETS[b]).padEnd(8)} ${String(c.n).padStart(9)} ${String(c.touches).padStart(7)}  ${pct(c.touches / c.n, 4).padStart(9)}  ${pct(c.sumP / c.n, 5).padStart(11)}  ${pct(c.sumToday / c.n).padStart(8)} / ${pct(c.sumModel / c.n).padStart(8)}`,
      );
    }
  }
}

main();

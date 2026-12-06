/**
 * Writes the small replay fixtures tests/risk-modes.test.ts reads (PAUSE_REDUCTION_SPEC §5.2), from
 * Binance spot 1-minute CSVs on disk (data.binance.vision; sha256 in scripts/vol-calibration.data.txt
 * and scripts/pause-backtest.data.txt). Only the windows the tests need, and only time/o/h/l/c:
 *
 *   dec6     Dec 6 2026 12:00–13:45 UTC (06:00–07:45 CST, BTC's 5.4% hour)
 *   ftx      Nov 8 2022 00:00 → Nov 11 2022 00:00 UTC
 *   aug5     Aug 5 2024 00:00–12:00 UTC
 *
 * Each window carries two hours of 1-minute bars before it (σ and the 60-minute range warm up on them)
 * and the 24 hours before those as 15-minute high/low envelopes, which the test spreads over their
 * minutes to fill the crash guard's ring, as the keeper's candle backfill does.
 *
 *   npx tsx scripts/make-mode-fixtures.ts --data E:/Claude/scratch/binance-klines/csv
 *
 * Rows: `SYM,k,minute,o,h,l,c`, where k is "m" (a 1-minute bar) or "q" (a 15-minute envelope) and minute
 * is the unix minute the bar opens.
 */
import fs from "node:fs";
import path from "node:path";
import type { Sym } from "../src/lib/types";
import { readAllBars, type Bar } from "./lib/binance";

export const FIXTURE_WINDOWS: Record<string, { from: string; to: string; assets: Sym[] }> = {
  dec6: { from: "2026-12-06T12:00Z", to: "2026-12-06T13:45Z", assets: ["SOL", "BTC", "ETH"] },
  ftx: { from: "2022-11-08T00:00Z", to: "2022-11-11T00:00Z", assets: ["SOL", "BTC", "ETH"] },
  aug5: { from: "2024-08-05T00:00Z", to: "2024-08-05T12:00Z", assets: ["SOL", "BTC", "ETH"] },
};
const WARM_MIN = 120;
const DAY_MIN = 1440;

/** A price as the shortest exact decimal Binance gave (trailing zeros dropped). */
const num = (x: number) => String(Number(x.toPrecision(10)));

function main(): void {
  const i = process.argv.indexOf("--data");
  const dir = i >= 0 ? process.argv[i + 1] : undefined;
  if (!dir || !fs.existsSync(dir)) {
    console.error("usage: npx tsx scripts/make-mode-fixtures.ts --data DIR_OF_BINANCE_1M_CSVS");
    process.exit(2);
  }
  const outDir = path.join(__dirname, "..", "tests", "fixtures", "risk-modes");
  fs.mkdirSync(outDir, { recursive: true });
  for (const [name, w] of Object.entries(FIXTURE_WINDOWS)) {
    const from = Date.parse(w.from) / 60_000;
    const to = Date.parse(w.to) / 60_000;
    const lines = [
      `# Binance spot 1-minute klines (data.binance.vision), ${w.from} → ${w.to}, written by scripts/make-mode-fixtures.ts.`,
      `# SYM,k,minute,o,h,l,c — k: m = 1-minute bar, q = 15-minute high/low envelope (the 24 h before the warm-up).`,
    ];
    for (const sym of w.assets) {
      const files = fs.readdirSync(dir).filter((f) => f.startsWith(`${sym}USDT-1m-`) && f.endsWith(".csv")).map((f) => path.join(dir, f));
      const bars = readAllBars(files).filter((b) => b.open / 60_000 >= from - WARM_MIN - DAY_MIN && b.open / 60_000 < to);
      const q = new Map<number, Bar[]>();
      let minutes = 0;
      for (const b of bars) {
        const m = b.open / 60_000;
        if (m >= from - WARM_MIN) {
          lines.push(`${sym},m,${m},${num(b.o)},${num(b.high)},${num(b.low)},${num(b.close)}`);
          minutes++;
        } else {
          const k = Math.floor(m / 15) * 15;
          q.set(k, [...(q.get(k) ?? []), b]);
        }
      }
      for (const [k, list] of [...q.entries()].sort((a, b) => a[0] - b[0])) {
        const hi = Math.max(...list.map((b) => b.high));
        const lo = Math.min(...list.map((b) => b.low));
        lines.push(`${sym},q,${k},${num(list[0].o)},${num(hi)},${num(lo)},${num(list[list.length - 1].close)}`);
      }
      console.log(`${name} ${sym}: ${minutes} minutes, ${q.size} envelopes`);
    }
    fs.writeFileSync(path.join(outDir, `${name}.csv`), lines.join("\n") + "\n");
  }
}

main();

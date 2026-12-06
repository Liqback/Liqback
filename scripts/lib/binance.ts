/**
 * Binance spot 1-minute klines, as data.binance.vision publishes them (monthly or daily CSV, unzipped).
 * Read only: nothing here downloads.
 */
import fs from "node:fs";

export interface Bar {
  /** Unix ms of the bar's open. */
  open: number;
  o: number;
  high: number;
  low: number;
  close: number;
}

/** Kline rows: open_time, open, high, low, close, ...; open_time in ms (µs from 2025 on). A header row is skipped. */
export function readBars(file: string): Bar[] {
  const out: Bar[] = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const f = line.split(",");
    if (f.length < 5) continue;
    let open = Number(f[0]);
    if (!Number.isFinite(open)) continue;
    if (open > 1e14) open = Math.floor(open / 1000);
    const [o, high, low, close] = [Number(f[1]), Number(f[2]), Number(f[3]), Number(f[4])];
    if (!(o > 0 && high > 0 && low > 0 && close > 0)) continue;
    out.push({ open, o, high, low, close });
  }
  return out;
}

/** Every file's bars, sorted by time, one bar per minute (a repeated minute keeps its first row). */
export function readAllBars(files: string[]): Bar[] {
  const bars = files.flatMap(readBars).sort((a, b) => a.open - b.open);
  return bars.filter((b, i) => i === 0 || b.open !== bars[i - 1].open);
}

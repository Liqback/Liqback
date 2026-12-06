/**
 * The house book behind a replay (scripts/regime-replay-real.ts, scripts/pause-backtest.ts): each day's
 * settled pools go through the Safe/Boost waterfall (src/lib/yield/waterfall.ts `epochClose`, the house
 * book's own code), 12,000 mUSDC labelled ⅔ Safe and ⅓ Boost like the devnet house book, an epoch closing
 * every day at 6 PM CST (00:00 UTC). Before pool rent; the creator fee share is left out (both only help
 * the LPs or are paid by the project).
 */
import { EPOCH_SECS } from "../../src/lib/yield/params";
import { DEFAULT_PARAMS, epochClose, initialBook, type BookState, type SettledPool } from "../../src/lib/yield/waterfall";
import { REPLAY_CAPITAL_USDC, type SettledReplayPool } from "./regime-replay";

const HOUSE_PARAMS = { ...DEFAULT_PARAMS, minDepositUsdc: 0 };

/**
 * Settle each day's pools through the waterfall; the Boost and Safe NAV after every close. Besides the
 * lowest NAV against the start (`bookMin`), the deepest fall from an earlier high (`drawdown`) and the
 * worst single close against the one before (`worstDay`): a book that premiums have grown can still lose
 * a large share of itself in a bad day, which `bookMin` alone never shows.
 */
export function runBook(settled: SettledReplayPool[]): {
  boostMin: number;
  boostEnd: number;
  safeMin: number;
  bookMin: number;
  bookEnd: number;
  drawdown: number;
  worstDay: number;
  closes: number;
} {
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
  let peak = REPLAY_CAPITAL_USDC;
  let prev = REPLAY_CAPITAL_USDC;
  let drawdown = 0;
  let worstDay = 0;
  for (const close of [...byClose.keys()].sort((a, b) => a - b)) {
    state = epochClose(state, byClose.get(close)!, [], HOUSE_PARAMS, close).state;
    const nav = book(state);
    boostMin = Math.min(boostMin, state.boost.nav);
    safeMin = Math.min(safeMin, state.safe.nav);
    bookMin = Math.min(bookMin, nav);
    peak = Math.max(peak, nav);
    if (peak > 0) drawdown = Math.min(drawdown, nav / peak - 1);
    if (prev > 0) worstDay = Math.min(worstDay, nav / prev - 1);
    prev = nav;
  }
  return {
    boostMin: boostMin / boost0 - 1,
    boostEnd: state.boost.nav / boost0 - 1,
    safeMin: safeMin / safe0 - 1,
    bookMin: bookMin / REPLAY_CAPITAL_USDC - 1,
    bookEnd: book(state) / REPLAY_CAPITAL_USDC - 1,
    drawdown,
    worstDay,
    closes: byClose.size,
  };
}

/**
 * Watcher: folds live Phoenix (and optional Pyth) prices into each open
 * market's running min/max and stamps a proof receipt on first touch.
 *
 * A touch needs the Phoenix mark, or two feeds that agree within 0.3%, at or
 * through K in two consecutive samples at least 2 s apart (see `stepTouch`). While the keeper holds the
 * mark stuck (./stuck) it counts for neither: only the oracle and Pyth agreeing can make a touch.
 * The keeper samples every 2 s, so a touch is recorded about one sample (~2 s)
 * after the first print through K, where it used to be recorded on that print.
 *
 * If the keeper missed ticks (host slept, restart), the gap is back-filled
 * from Phoenix 1-minute MARK candles, using only candles that lie entirely
 * inside the policy window so a move before the pool existed can never count.
 */
import { stepTouch, updateExtremes } from "../src/lib/engine/barrier";
import { getTicks, type ServerTick } from "../src/lib/adapters/price";
import { fetchCandleWindow } from "../src/lib/adapters/phoenix";
import type { Sym, TouchProof } from "../src/lib/types";
import type { MarkCandle } from "./coverage";
import { keeperEnv } from "./env";
import { markDirty, type StoredMarket } from "./store";
import { markStuckNow } from "./stuck";

export type Candle = MarkCandle;

/** Every 1-minute mark candle overlapping [startSec, endSec], read from Phoenix by time, not by count. */
export const fetchCandles = (symbol: Sym, startSec: number, endSec: number): Promise<Candle[]> =>
  fetchCandleWindow(keeperEnv().phoenixUrl, symbol, startSec, endSec);

const secs = (ms: number | undefined) => (ms == null ? undefined : ms / 1000);

/**
 * Apply one live sample to a market. Returns the proof when this sample confirms the first touch.
 * `nowMs` is the clock Pyth's age is measured against. `markStuck`: the keeper holds the asset's mark stuck
 * (./stuck), so the mark does not count for this sample (src/lib/engine/barrier.ts `usableSources`).
 */
export function applySample(m: StoredMarket, tick: ServerTick, nowSecs: number, nowMs: number = Date.now(), markStuck = false): TouchProof | null {
  if (m.resolved || nowSecs >= m.endTs) return null;
  const step = stepTouch(
    m.touch ? undefined : m.cross,
    m.dir,
    m.strike,
    {
      mark: tick.mark,
      oracle: tick.oracle,
      pyth: tick.pyth,
      pythConf: tick.pythConf,
      pythMs: tick.pythMs,
      atMs: tick.sourceMs ?? tick.ts,
      phoenixMs: tick.sourceMs,
      ...(markStuck ? { markStuck: true } : {}),
    },
    nowMs,
    nowSecs,
  );
  const check = step.check;
  if (!check) return null;
  const ext = updateExtremes(m, check.sampleMin, check.sampleMax);
  const changed = ext.minPx !== m.minPx || ext.maxPx !== m.maxPx;
  m.minPx = ext.minPx;
  m.maxPx = ext.maxPx;
  m.samples = (m.samples ?? 0) + 1;
  m.lastSampleMs = Date.now();
  if (changed) markDirty();
  if (m.touch) {
    if (m.cross) {
      delete m.cross;
      markDirty();
    }
    return null;
  }
  const was = m.cross;
  m.cross = step.state;
  // The open cross is kept with the market so a restart mid-cross keeps it; write only when a cross opens or ends.
  if (Boolean(was?.mark) !== Boolean(step.state.mark) || Boolean(was?.agree) !== Boolean(step.state.agree)) markDirty();
  const fired = step.fired;
  if (!fired) return null;
  const first = fired.first;
  const proof: TouchProof = {
    price: first.price,
    source: first.source,
    ts: first.ts,
    mark: first.mark,
    oracle: first.oracle,
    pyth: first.pyth,
    min: ext.minPx,
    max: ext.maxPx,
    simulated: false,
    rule: fired.rule,
    confirmTs: nowSecs,
    confirmPx: fired.confirm.price,
    markTs: secs(first.phoenixMs),
    oracleTs: secs(first.phoenixMs),
    pythTs: secs(first.pythMs),
  };
  for (const k of Object.keys(proof) as (keyof TouchProof)[]) if (proof[k] === undefined) delete proof[k];
  m.touch = proof;
  delete m.cross;
  markDirty();
  return proof;
}

/**
 * DEMO TOOL. Stamp a simulated wick on a demo pool: a 4% move from spot, never
 * short of the strike. The simulated price is folded into the running min/max
 * so the stored path agrees with the receipt (and survives a restart with it).
 */
export function applySimWick(m: StoredMarket, tick: Pick<ServerTick, "mark" | "oracle"> | null, nowSecs: number): TouchProof {
  const spot = tick?.mark ?? m.strike;
  const wick = m.dir === "DN" ? Math.min(spot * 0.96, m.strike) : Math.max(spot * 1.04, m.strike);
  const price = Number(wick.toFixed(4));
  const ext = updateExtremes(m, Math.min(price, spot), Math.max(price, spot));
  m.minPx = ext.minPx;
  m.maxPx = ext.maxPx;
  const proof: TouchProof = {
    price,
    source: "demo-sim",
    ts: nowSecs,
    mark: tick?.mark ?? spot,
    oracle: tick?.oracle ?? spot,
    min: ext.minPx,
    max: ext.maxPx,
    simulated: true,
  };
  m.touch = proof;
  markDirty();
  return proof;
}

/**
 * Fold whole 1-minute mark candles inside [createdAt, min(now, endTs)] into the
 * market's min/max. Returns a proof if the candles reveal a touch we missed.
 */
export function applyCandles(m: StoredMarket, candles: Candle[], nowSecs: number): TouchProof | null {
  const from = m.createdAt;
  const to = Math.min(nowSecs, m.endTs);
  let proof: TouchProof | null = null;
  for (const c of candles) {
    const start = Math.floor(c.time / 1000);
    const end = start + 60;
    if (start < from || end > to) continue;
    if (m.backfilledTo != null && end <= m.backfilledTo) continue;
    const lo = Number(c.markLow);
    const hi = Number(c.markHigh);
    if (!(lo > 0) || !(hi > 0)) continue;
    const ext = updateExtremes(m, lo, hi);
    m.minPx = ext.minPx;
    m.maxPx = ext.maxPx;
    m.backfilledTo = end;
    const touched = m.dir === "DN" ? lo <= m.strike : hi >= m.strike;
    if (touched && !m.touch && !proof) {
      const px = m.dir === "DN" ? lo : hi;
      proof = {
        price: px,
        source: "phoenix-mark",
        ts: end,
        mark: px,
        oracle: px,
        min: ext.minPx,
        max: ext.maxPx,
        simulated: false,
      };
      m.touch = proof;
    }
    markDirty();
  }
  return proof;
}

/** Latest ticks for the symbols that have at least one open market. */
export async function sampleOpenMarkets(
  markets: StoredMarket[],
  nowSecs: number,
): Promise<{ market: StoredMarket; proof: TouchProof }[]> {
  // Phoenix pools only: a Hyperliquid pool (`venue`, only with VENUES.HYPERLIQUID_ENABLED on) is sampled on its own
  // venue's mark by ./hl-watch, never on Phoenix's.
  const open = markets.filter((m) => !m.resolved && nowSecs < m.endTs && (m.venue ?? "phoenix") === "phoenix");
  if (open.length === 0) return [];
  const symbols = [...new Set(open.map((m) => m.symbol))];
  const ticks = await getTicks(symbols);
  const touches: { market: StoredMarket; proof: TouchProof }[] = [];

  for (const m of open) {
    const tick = ticks[m.symbol];
    if (!tick) continue;
    // A stale tick must not be recorded as "now".
    if (Date.now() - tick.ts > 15_000) continue;
    const prevSampleMs = m.lastSampleMs;
    const gapMs = prevSampleMs ? Date.now() - prevSampleMs : 0;
    // Pyth's age is judged against the clock now, not when the tick was read.
    const proof = applySample(m, tick, nowSecs, Date.now(), markStuckNow(m.symbol) != null);
    if (proof) touches.push({ market: m, proof });
    // We were away for more than a minute and a half: rebuild the gap from candles.
    if (!m.touch && prevSampleMs && gapMs > 90_000) {
      try {
        const from = Math.max(m.createdAt, Math.floor(prevSampleMs / 1000) - 60);
        const candles = await fetchCandles(m.symbol, from, nowSecs);
        const p = applyCandles(m, candles, nowSecs);
        if (p) touches.push({ market: m, proof: p });
      } catch {
        // candles are a safety net; the live path already ran
      }
    }
  }
  return touches;
}

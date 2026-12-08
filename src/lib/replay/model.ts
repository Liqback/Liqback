/**
 * Liqback Replay model (pure, no network): for a position Phoenix liquidated,
 * what a Liqback cover struck just before the liquidation fill pays, and what
 * it is modelled to cost.
 *
 *   loss    = max(0, −netPnl)
 *   strike  = fill × (1 − buffer) for a short (below the fill), fill × (1 + buffer) for a long (above it)
 *   payout  = min(loss, maxPayoutUsdc)          (parametric: pays on a price touch of the strike)
 *   price   = clamp(priceMult × P(touch from the ENTRY price within the window), floor, cap)
 *   A, rolling 1h:  ceil(hours open) back-to-back 1h covers → cost = payout × price1h × n
 *   B, single 24h:  one 24h cover                          → cost = payout × price24h
 *
 * P(touch) is the keeper's own pricing function (lib/engine/barrier.ts), imported, not copied.
 * Costs use the distance at entry: real premiums rise as price nears the liquidation line, and the
 * premiums of positions that survived are not counted. The page says so.
 */
import { REPLAY, type ReplayConfig } from "../../config/replay";
import { touchProbability } from "../engine/barrier";
import type { Side, Sym } from "../types";

export interface ReplayInput {
  positionId: string;
  symbol: Sym;
  /** The position's side (never the liquidation order's). */
  side: Side;
  openedAtMs: number;
  closedAtMs: number;
  size: number;
  entryPrice: number;
  /** The liquidation fill (Phoenix `avgExitPrice`). */
  exitPrice: number;
  netPnl: number;
  /** Mainnet signature of the liquidation, when it was matched. */
  txSignature: string | null;
}

export interface ScenarioCost {
  /** Covers bought: ceil(hours open) for the rolling scenario, 1 for the single window. */
  covers: number;
  /** Modelled price per $1 of payout, per cover. */
  pricePerDollar: number;
  costUsdc: number;
  /** payout − cost. */
  netUsdc: number;
}

export interface ReplayRow {
  positionId: string;
  symbol: Sym;
  side: Side;
  openedAtMs: number;
  closedAtMs: number;
  heldSecs: number;
  size: number;
  entryPrice: number;
  liqPrice: number;
  strike: number;
  sigma: number;
  lossUsdc: number;
  payoutUsdc: number;
  /** The loss was larger than one cover pays. */
  payoutCapped: boolean;
  rolling: ScenarioCost;
  single: ScenarioCost;
  txSignature: string | null;
}

export interface ReplayTotals {
  count: number;
  lossUsdc: number;
  payoutUsdc: number;
  rollingCostUsdc: number;
  singleCostUsdc: number;
  /** Payout minus the rolling 1h cost, both as shown (FINAL_SWEEP B9): what cover would have netted vs none. */
  rollingNetUsdc: number;
  firstClosedAtMs: number | null;
  lastClosedAtMs: number | null;
  symbols: Sym[];
}

/** Strike on the safe side of the liquidation fill: below it for a short, above it for a long. */
export function replayStrike(side: Side, liqPrice: number, buffer: number = REPLAY.strikeBuffer): number {
  return side === "short" ? liqPrice * (1 - buffer) : liqPrice * (1 + buffer);
}

/** P(price touches `strike` within `secs`, starting from `entry`). Certain when the entry is already past it. */
export function touchFromEntry(side: Side, entry: number, strike: number, sigma: number, secs: number): number {
  const alreadyPast = side === "long" ? entry <= strike : entry >= strike;
  return alreadyPast ? 1 : touchProbability(entry, strike, sigma, secs);
}

/** Modelled price per $1 of payout for one cover window. */
export function coverPricePerDollar(
  side: Side,
  entry: number,
  strike: number,
  sigma: number,
  secs: number,
  cfg: ReplayConfig = REPLAY,
): number {
  const p = touchFromEntry(side, entry, strike, sigma, secs);
  return Math.min(cfg.priceCap, Math.max(cfg.priceFloor, cfg.priceMult * p));
}

/** Back-to-back windows needed to cover the time the position was open: ceil, at least one. */
export function windowsOpen(openedAtMs: number, closedAtMs: number, windowSecs: number): number {
  const secs = Math.max(0, (closedAtMs - openedAtMs) / 1000);
  // 7200.0000001 s of float noise is still two hours.
  return Math.max(1, Math.ceil(secs / windowSecs - 1e-9));
}

const cents = (v: number) => Math.round(v * 100) / 100;

export function replayRow(input: ReplayInput, cfg: ReplayConfig = REPLAY): ReplayRow {
  const sigma = cfg.sigma[input.symbol];
  const liqPrice = input.exitPrice;
  const strike = replayStrike(input.side, liqPrice, cfg.strikeBuffer);
  const lossUsdc = Math.max(0, -input.netPnl);
  const payoutUsdc = Math.min(lossUsdc, cfg.maxPayoutUsdc);

  const n = windowsOpen(input.openedAtMs, input.closedAtMs, cfg.rollingWindowSecs);
  const price1h = coverPricePerDollar(input.side, input.entryPrice, strike, sigma, cfg.rollingWindowSecs, cfg);
  const price24h = coverPricePerDollar(input.side, input.entryPrice, strike, sigma, cfg.singleWindowSecs, cfg);
  const rollingCost = payoutUsdc * price1h * n;
  const singleCost = payoutUsdc * price24h;

  return {
    positionId: input.positionId,
    symbol: input.symbol,
    side: input.side,
    openedAtMs: input.openedAtMs,
    closedAtMs: input.closedAtMs,
    heldSecs: Math.max(0, Math.round((input.closedAtMs - input.openedAtMs) / 1000)),
    size: input.size,
    entryPrice: input.entryPrice,
    liqPrice,
    strike,
    sigma,
    lossUsdc,
    payoutUsdc,
    payoutCapped: lossUsdc > cfg.maxPayoutUsdc,
    rolling: { covers: n, pricePerDollar: price1h, costUsdc: rollingCost, netUsdc: payoutUsdc - rollingCost },
    single: { covers: 1, pricePerDollar: price24h, costUsdc: singleCost, netUsdc: payoutUsdc - singleCost },
    txSignature: input.txSignature,
  };
}

export function replayTotals(rows: readonly ReplayRow[]): ReplayTotals {
  const sum = (f: (r: ReplayRow) => number) => cents(rows.reduce((t, r) => t + f(r), 0));
  const closes = rows.map((r) => r.closedAtMs);
  const symbols: Sym[] = [];
  for (const r of rows) if (!symbols.includes(r.symbol)) symbols.push(r.symbol);
  const payoutUsdc = sum((r) => r.payoutUsdc);
  const rollingCostUsdc = sum((r) => r.rolling.costUsdc);
  return {
    count: rows.length,
    lossUsdc: sum((r) => r.lossUsdc),
    payoutUsdc,
    rollingCostUsdc,
    singleCostUsdc: sum((r) => r.single.costUsdc),
    rollingNetUsdc: cents(payoutUsdc - rollingCostUsdc),
    firstClosedAtMs: closes.length ? Math.min(...closes) : null,
    lastClosedAtMs: closes.length ? Math.max(...closes) : null,
    symbols,
  };
}

/** "45 minutes", "7 hours", "3 days": the stretch the liquidations fall in (at least a minute). */
export function spanWords(firstMs: number, lastMs: number): string {
  const secs = Math.max(60, Math.abs(lastMs - firstMs) / 1000);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (secs < 3600) return plural(Math.round(secs / 60), "minute");
  if (secs < 2 * 86_400) return plural(Math.round(secs / 3600), "hour");
  return plural(Math.round(secs / 86_400), "day");
}

/** "2h 41m", "45m", "3d 4h": how long a position was open. */
export function heldWords(secs: number): string {
  const m = Math.max(0, Math.round(secs / 60));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

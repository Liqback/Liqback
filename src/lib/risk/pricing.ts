/**
 * Live pool pricing from the REGIME_BACKTEST §5 risk update. Pure: the keeper prices new pools with
 * it and the buy page applies the same floor, so the page says what the keeper does.
 *
 * Item 1, the quote multiplier. A live pool opens at clamp(PRICE_MULT × p_model(σ_eff), 3%..95%),
 * and the buy page refuses a live pool priced under MODEL_FLOOR_FRAC × PRICE_MULT × p_model at the
 * live price (R-PRICE-1; 0.85 × 1.3 = 1.105 × p_model, never under the 1.0 × p_model it replaces).
 *
 * Item 5, busy-side pricing. Both multiply by
 *
 *     busy = min(3, 1 + 1.0 × imbalance + 0.5 × towardMove60m / 1%)
 *
 * imbalance      max(0, (sold_side − sold_otherSide) / max(sold_side + sold_otherSide, seed)): cover
 *                (YES) already sold on this side of the asset in unresolved live pools, against the
 *                other side's, over at least one pool's seed so a thin book does not swing it
 * towardMove60m  how far (%) the price moved toward this side's trigger in the last hour: a drop for
 *                long cover, a rise for short cover; 0 the other way
 *
 * A pm-AMM pool's price only moves on trades, so on an existing pool the surcharge cannot be charged
 * on top: it lifts the floor instead, and the busy side stops selling until its pool price is back
 * over it. The quote breakdown shows it as "busy-side surcharge".
 *
 * `:D` demo pools are exempt from all of the above (PRICE_MULT, the busy-side multiplier, a mode's
 * premium). Their floor multiplier is 1, as before; their seed multiplier is SANDBOX_SEED_MULT (1.05,
 * from Dec 7, 2026; 1 before), so a sandbox pool opens 5% over its own floor and a cent of drift
 * between the seed and the buy does not have its buyer refused.
 */
import type { Dir, PolicyEvent, Side, Sym } from "../types";
import { RISK } from "./config";

export const BUSY_SURCHARGE_LABEL = "busy-side surcharge";

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** imbalance = max(0, (sold_side − sold_other) / max(sold_side + sold_other, seed)), in [0, 1]. */
export function sideImbalance(soldSide: number, soldOther: number, seedUsdc: number): number {
  const a = finite(soldSide) ? Math.max(0, soldSide) : 0;
  const b = finite(soldOther) ? Math.max(0, soldOther) : 0;
  const denom = Math.max(a + b, finite(seedUsdc) ? Math.max(0, seedUsdc) : 0);
  if (!(denom > 0)) return 0;
  return Math.min(1, Math.max(0, (a - b) / denom));
}

/**
 * How far (%) the price moved toward `side`'s trigger from `fromPx` to `nowPx`: a drop for long cover
 * (DN trigger), a rise for short cover (UP). 0 when it moved away; null when either price is missing.
 */
export function towardMovePct(side: Side, fromPx: number | null | undefined, nowPx: number | null | undefined): number | null {
  if (!finite(fromPx) || !finite(nowPx) || !(fromPx > 0) || !(nowPx > 0)) return null;
  const move = ((nowPx - fromPx) / fromPx) * 100;
  return Math.max(0, side === "long" ? -move : move);
}

/** busy = min(BUSY_MAX_MULT, 1 + w·imbalance + w'·towardMovePct). Unmeasured parts add nothing; never under 1. */
export function busyMultiplier(imbalance: number | null | undefined, towardMove: number | null | undefined): number {
  const i = finite(imbalance) ? Math.max(0, imbalance) : 0;
  const t = finite(towardMove) ? Math.max(0, towardMove) : 0;
  const raw = 1 + RISK.BUSY_IMBALANCE_WEIGHT * i + RISK.BUSY_MOVE_WEIGHT_PER_PCT * t;
  return Math.min(RISK.BUSY_MAX_MULT, Math.max(1, raw));
}

/** The pools and trades `soldPayoutBySide` reads. */
export interface SoldPool {
  pda: string;
  symbol: Sym;
  dir: Dir;
  demo: boolean;
  resolved: unknown;
}

/**
 * Cover still owed on each side of one asset, human USDC (one YES pays $1): YES bought minus YES
 * sold back, over its unresolved live pools. Long cover lives in DN pools, short cover in UP pools.
 */
export function soldPayoutBySide(pools: Iterable<SoldPool>, events: Iterable<Pick<PolicyEvent, "market" | "kind" | "yes">>, symbol: Sym): { long: number; short: number } {
  const dirOf = new Map<string, Dir>();
  for (const p of pools) if (p.symbol === symbol && !p.demo && !p.resolved) dirOf.set(p.pda, p.dir);
  const out = { long: 0, short: 0 };
  for (const e of events) {
    const dir = dirOf.get(e.market);
    if (!dir || !finite(e.yes)) continue;
    const signed = e.kind === "buy" ? e.yes : e.kind === "sell" ? -e.yes : 0;
    if (dir === "DN") out.long += signed;
    else out.short += signed;
  }
  out.long = Math.max(0, out.long);
  out.short = Math.max(0, out.short);
  return out;
}

/** One side's busy-side pricing, as `/state` publishes it. */
export interface BusySide {
  /** The multiplier, 1 to BUSY_MAX_MULT. */
  mult: number;
  imbalance: number;
  /** % moved toward this side's trigger in the last hour (or the log's span when shorter); null when unmeasured. */
  towardMovePct: number | null;
}

export function busySide(a: { side: Side; sold: { long: number; short: number }; seedUsdc: number; fromPx: number | null; nowPx: number | null }): BusySide {
  const other: Side = a.side === "long" ? "short" : "long";
  const imbalance = sideImbalance(a.sold[a.side], a.sold[other], a.seedUsdc);
  const toward = towardMovePct(a.side, a.fromPx, a.nowPx);
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { mult: round(busyMultiplier(imbalance, toward)), imbalance: round(imbalance), towardMovePct: toward == null ? null : round(toward) };
}

/**
 * A new pool's seed price multiplier: SANDBOX_SEED_MULT (1.05) for a demo pool, whatever the busy side
 * or the mode; PRICE_MULT × busy for a live one, times the risk mode's fast-market premium (`modeMult`,
 * src/lib/risk/modes.ts `modePriceMult`: 1.15 in SURGE).
 */
export function seedMult(demo: boolean, busy = 1, modeMult = 1): number {
  if (demo) return RISK.SANDBOX_SEED_MULT;
  return RISK.PRICE_MULT * Math.max(1, finite(busy) ? busy : 1) * Math.max(1, finite(modeMult) ? modeMult : 1);
}

/**
 * The model floor multiplier on p_model: 1 for a demo pool (as before; its seed is 1.05 ×), and for a live one
 * MODEL_FLOOR_FRAC × PRICE_MULT × busy × the mode's premium (`modeMult`), never under 1 (the floor this
 * rule replaces). In SURGE that is 0.85 × the seed's 1.15 × 1.3 × busy (PAUSE_REDUCTION_SPEC §5.4).
 */
export function floorMult(demo: boolean, busy = 1, modeMult = 1): number {
  if (demo) return 1;
  return Math.max(1, RISK.MODEL_FLOOR_FRAC * RISK.PRICE_MULT * Math.max(1, finite(busy) ? busy : 1) * Math.max(1, finite(modeMult) ? modeMult : 1));
}

/** "×1.24" for the quote breakdown, or null when there is no surcharge. */
export function busySurchargeText(mult: number | null | undefined): string | null {
  if (!finite(mult) || mult <= 1.0005) return null;
  return `${BUSY_SURCHARGE_LABEL} ×${mult.toFixed(2)}`;
}

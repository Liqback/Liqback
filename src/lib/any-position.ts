/**
 * "Any position" mode (src/config/any-position.ts, docs/ANY_POSITION.md): the checks on a position the
 * trader types in, the position the page builds from it, and the words said before purchase. Pure: no
 * network, no React.
 *
 * The checks are the keeper's own strike rules (./engine/strikes.ts chooseStrike), run on the page first so
 * a refusal is explained in the trader's terms (their side, their price) before anything is asked of the
 * server. The keeper runs the same rules again on its own price when the cover is sold.
 */
import { ANY_POSITION, MEASURED_GAPS, type MeasuredGap } from "@/config/any-position";
import { AGREE_RATIO, PERSIST_MS } from "./engine/barrier";
import { distanceToLiqPct } from "./engine/liq";
import { LIQ_BUFFER, LIVE_5M_TOO_CLOSE, LIVE_IN_HALT_ZONE, MAX_LIQ_DISTANCE, MAX_STRIKE_GAP, chooseStrike } from "./engine/strikes";
import { fmtPct, fmtPrice } from "./format";
import { RISK } from "./risk/config";
import type { DurationPreset, PerpPosition, Side, Sym } from "./types";

/** The assets with cover pools today: a typed-in position can be on one of these only. */
export const ANY_POSITION_ASSETS: readonly Sym[] = ["SOL", "BTC", "ETH"];

/** What the trader typed. Prices and amounts are the field text, as typed. */
export interface AnyPositionDraft {
  symbol: Sym;
  side: Side;
  /** Their venue's liquidation price. Required. */
  liq: string;
  /** Their margin on the position: what liquidation would cost them, mUSDC. Required: cover % applies to it. */
  margin: string;
  /** Optional: drawn on the card only. */
  entry: string;
  /** Optional: shown on the card only. */
  leverage: string;
}

export const EMPTY_DRAFT: AnyPositionDraft = { symbol: "SOL", side: "long", liq: "", margin: "", entry: "", leverage: "" };

/** The field a refusal is about, so the page can put the words under it. `price`: the reference price itself. */
export type AnyField = "liq" | "margin" | "entry" | "leverage" | "price";

export type AnyCheck =
  | {
      ok: true;
      liqPrice: number;
      marginUsd: number;
      entryPrice: number | null;
      leverage: number | null;
      /** How far the liquidation price is from the reference price now, % (always > 0 here). */
      distancePct: number;
      /** The strike a NEW pool would open at for this position (an open pool near it may be joined instead). */
      newPoolStrike: number;
    }
  | { ok: false; field: AnyField; reason: string };

/** Largest leverage the form takes. Above every venue we know of; it only guards against typing slips. */
export const MAX_TYPED_LEVERAGE = 1000;

/**
 * A number from what was typed: "142.5", "$142.50", "1,234.5" and " 142 " read; anything else is null.
 * Never a guess: "1.2.3", "12abc" and "" are null.
 */
export function parseTyped(text: string): number | null {
  const t = text.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

const sideWord = (side: Side) => (side === "long" ? "long" : "short");

/**
 * Is this typed-in position one Liqback can cover now? `spot` is the reference price (the Phoenix mark) for
 * the asset; null while there is none. `duration` is the window picked: a live 5-minute pool needs its trigger
 * further from the price than the others (REGIME_BACKTEST §5 item 2).
 */
export function checkAnyPosition(draft: AnyPositionDraft, spot: number | null, duration: DurationPreset): AnyCheck {
  const { symbol, side } = draft;
  if (!ANY_POSITION_ASSETS.includes(symbol)) {
    return { ok: false, field: "price", reason: `Cover is sold on ${ANY_POSITION_ASSETS.join(", ")} only.` };
  }
  if (!draft.liq.trim()) return { ok: false, field: "liq", reason: "Type your venue's liquidation price for this position." };
  const liq = parseTyped(draft.liq);
  if (liq == null || !(liq > 0)) {
    return { ok: false, field: "liq", reason: "That is not a price. Type it as a number, like 142.50." };
  }
  if (!draft.margin.trim()) {
    return { ok: false, field: "margin", reason: "Type your margin on this position: what liquidation would cost you, in USD." };
  }
  const margin = parseTyped(draft.margin);
  if (margin == null || !(margin > 0)) {
    return { ok: false, field: "margin", reason: "That is not an amount. Type your margin as a number, like 250." };
  }
  let entry: number | null = null;
  if (draft.entry.trim()) {
    entry = parseTyped(draft.entry);
    if (entry == null || !(entry > 0)) {
      return { ok: false, field: "entry", reason: "That is not a price. Type the entry as a number, or leave it empty." };
    }
    // A long is liquidated below where it was opened, a short above.
    if (side === "long" ? entry <= liq : entry >= liq) {
      return {
        ok: false,
        field: "entry",
        reason: `A ${sideWord(side)} is liquidated ${side === "long" ? "below" : "above"} its entry, so an entry of ${fmtPrice(symbol, entry)} does not fit a liquidation price of ${fmtPrice(symbol, liq)}. Check the side, or the prices you typed.`,
      };
    }
  }
  let leverage: number | null = null;
  if (draft.leverage.trim()) {
    leverage = parseTyped(draft.leverage.replace(/x$/i, ""));
    if (leverage == null || leverage < 1 || leverage > MAX_TYPED_LEVERAGE) {
      return { ok: false, field: "leverage", reason: `Leverage is a number from 1 to ${MAX_TYPED_LEVERAGE}, like 10. Or leave it empty.` };
    }
  }
  if (spot == null || !(spot > 0)) {
    return {
      ok: false,
      field: "price",
      reason: `There is no live Phoenix price for ${symbol} right now, so your liquidation price cannot be checked against it. It is checked again as soon as the price is back.`,
    };
  }
  const at = fmtPrice(symbol, spot);
  // The right side of the price: a long's line is below it, a short's above.
  if (side === "long" ? liq >= spot : liq <= spot) {
    return {
      ok: false,
      field: "liq",
      reason: `A ${sideWord(side)} is liquidated when the price ${side === "long" ? "falls" : "rises"}, so its liquidation price is ${side === "long" ? "below" : "above"} the current price. ${fmtPrice(symbol, liq)} is ${side === "long" ? "above" : "below"} the Phoenix mark of ${at}. Check the side, or the price you typed.`,
    };
  }
  // The cover's trigger sits just ahead of the line (LIQ_BUFFER): with the price already there, no pool can open.
  const ahead = side === "long" ? liq * (1 + LIQ_BUFFER) : liq * (1 - LIQ_BUFFER);
  if (side === "long" ? spot <= ahead : spot >= ahead) {
    return {
      ok: false,
      field: "liq",
      reason: `${fmtPrice(symbol, liq)} is within ${fmtPct(LIQ_BUFFER * 100, 1)} of the Phoenix mark (${at}). The cover's trigger sits just ahead of your liquidation price, and the price is already there, so no cover can be sold on it.`,
    };
  }
  const distancePct = distanceToLiqPct(side, spot, liq) ?? 0;
  if (distancePct > MAX_LIQ_DISTANCE * 100) {
    return {
      ok: false,
      field: "liq",
      reason: `${fmtPrice(symbol, liq)} is ${fmtPct(distancePct, 1)} from the Phoenix mark (${at}). Cover is sold on liquidation prices up to ${fmtPct(MAX_LIQ_DISTANCE * 100, 0)} away: further than that, a window of 24 hours or less is very unlikely to reach it.`,
    };
  }
  // The keeper's own rules for a new live pool (halt zone, the 5-minute minimum), on a market with no pools.
  const choice = chooseStrike({ symbol, side, liqPrice: liq, movePct: null, spot, duration, demo: false, now: 0, pools: [] });
  if (choice.kind === "uninsurable") {
    // The keeper's words ask for another trigger; here the trigger is the trader's own line, so say it their way.
    const reason =
      choice.reason === LIVE_5M_TOO_CLOSE
        ? `A 5-minute cover needs its trigger at least ${RISK.LIVE_5M_MIN_STRIKE_PCT}% from the Phoenix mark (${at}), and yours would be closer. Pick a 15m or longer window.`
        : choice.reason === LIVE_IN_HALT_ZONE
          ? `${fmtPrice(symbol, liq)} is too close to the Phoenix mark (${at}): a cover's trigger must sit more than ${RISK.HALT_ZONE_PCT}% from the price, where pools sell no cover.`
          : choice.reason;
    return { ok: false, field: "liq", reason };
  }
  return { ok: true, liqPrice: liq, marginUsd: margin, entryPrice: entry, leverage, distancePct, newPoolStrike: choice.strike };
}

/** The id of the typed-in position on the card: one per asset and side, as a venue's would be. */
export const declaredPositionId = (symbol: Sym, side: Side): string => `declared:${symbol}:${side}`;

/**
 * The position the page shows and quotes for a typed-in position that passed `checkAnyPosition`, at the live
 * reference price. Only the typed figures and the live price are in it: size and profit are worked out from
 * entry and leverage when both were typed, and are 0 (not shown) otherwise.
 */
export function declaredPosition(
  input: { symbol: Sym; side: Side; liqPrice: number; marginUsd: number; entryPrice: number | null; leverage: number | null },
  tick: { mark: number; oracle: number },
): PerpPosition {
  const { symbol, side, liqPrice, marginUsd, entryPrice, leverage } = input;
  // Notional only when leverage was typed; it is shown nowhere else and liquidation cover is sized on margin.
  const notionalAtEntry = leverage != null ? marginUsd * leverage : marginUsd;
  const sizeBase = entryPrice != null && leverage != null ? notionalAtEntry / entryPrice : 0;
  const pnl = sizeBase > 0 && entryPrice != null ? sizeBase * (tick.mark - entryPrice) * (side === "long" ? 1 : -1) : 0;
  return {
    id: declaredPositionId(symbol, side),
    source: "declared",
    authority: "declared",
    symbol,
    side,
    sizeBase,
    notionalUsd: sizeBase > 0 ? sizeBase * tick.mark : notionalAtEntry,
    entryPrice: entryPrice ?? 0,
    markPrice: tick.mark,
    oraclePrice: tick.oracle,
    leverage: leverage ?? 0,
    collateralUsd: marginUsd,
    liqPrice,
    distanceToLiqPct: distanceToLiqPct(side, tick.mark, liqPrice),
    unrealizedPnlUsd: pnl,
  };
}

/** The receipt fields a typed-in position is drawn again from. */
export interface DeclaredRecord {
  positionSource: string;
  symbol: Sym;
  side: Side;
  collateralUsd: number;
  leverage: number;
  entryPrice?: number;
  liqPrice?: number;
}

/** A typed-in position as its policy's receipt recorded it, at the live price. Null for any other receipt, or without a price. */
export function declaredFromReceipt(r: DeclaredRecord, tick: { mark: number; oracle: number } | null | undefined): PerpPosition | null {
  if (r.positionSource !== "declared" || !tick || r.liqPrice == null || !(r.liqPrice > 0)) return null;
  return {
    ...declaredPosition(
      {
        symbol: r.symbol,
        side: r.side,
        liqPrice: r.liqPrice,
        marginUsd: r.collateralUsd,
        entryPrice: r.entryPrice != null && r.entryPrice > 0 ? r.entryPrice : null,
        leverage: r.leverage > 0 ? r.leverage : null,
      },
      tick,
    ),
    recorded: "as-bought",
  };
}

// ---- the words said before purchase ------------------------------------------------------------

/** The basis-risk sentence, said whole and before Activate. */
export const VENUE_CAN_DIFFER =
  "Your venue's price can differ, so you could be liquidated without a payout, or get a payout without being liquidated.";

/** Said in place of a measured gap while none has been measured: no figure. */
export const NO_GAP_MEASURED = "The gap between the Phoenix mark and other venues' prices has not been measured yet, so no figure is shown.";

/** Nothing typed is checked, said once beside the form. */
export const NOTHING_CHECKED =
  "Nothing you type is checked: no venue is read and no margin is verified. Liqback never connects to your venue or touches your position.";

const moves = (side: Side) => (side === "long" ? "falls to" : "rises to");
const ahead = (side: Side) => (side === "long" ? "above" : "below");

/**
 * What the cover pays on, in the trader's terms. It names the pool's own trigger, not the price typed: the trigger
 * sits a little ahead of the liquidation price (LIQ_BUFFER to MAX_STRIKE_GAP, ./engine/strikes.ts), so the cover can
 * pay before the typed price is reached. Before a pool or a new pool's strike is known, it says where the trigger
 * will sit.
 */
export function paysIf(a: { symbol: Sym; side: Side; strike: number | null; liqPrice: number | null }): string {
  const { symbol, side, strike, liqPrice } = a;
  if (strike != null && strike > 0 && liqPrice != null && liqPrice > 0) {
    const gap = (Math.abs(strike - liqPrice) / liqPrice) * 100;
    return `Pays if the Phoenix price ${moves(side)} ${fmtPrice(symbol, strike)} before the window ends. That trigger is ${fmtPct(gap, 1)} ${ahead(side)} the ${fmtPrice(symbol, liqPrice)} you typed, so it can pay before your price is reached.`;
  }
  return `Pays if the Phoenix price ${moves(side)} the cover's trigger before the window ends. The trigger is set ${fmtPct(LIQ_BUFFER * 100, 1)} to ${fmtPct(MAX_STRIKE_GAP * 100, 1)} ${ahead(side)} the liquidation price you typed.`;
}

/**
 * The touch rule in plain words, from the constants the keeper resolves with (./engine/barrier.ts checkTouch,
 * stepTouch): the mark alone, or two of three feeds agreeing, so the mark need not reach the trigger itself.
 */
export const TOUCH_RULE = `What counts as reaching it: the Phoenix mark at or past the trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth at or past it within ${fmtPct(AGREE_RATIO * 100, 1)} of each other, so it can pay even if the mark alone does not get there. Either has to hold for two readings at least ${PERSIST_MS / 1000} s apart.`;

/** The measured gaps for one asset (src/config/any-position.ts MEASURED_GAPS); empty while none were measured. */
export const gapsFor = (symbol: Sym, gaps: readonly MeasuredGap[] = MEASURED_GAPS): MeasuredGap[] => gaps.filter((g) => g.symbol === symbol);

/** One line per measured gap, each with where it comes from; or the line that says none is shown. */
export function gapLines(symbol: Sym, gaps: readonly MeasuredGap[] = MEASURED_GAPS): string[] {
  const mine = gapsFor(symbol, gaps);
  if (mine.length === 0) return [NO_GAP_MEASURED];
  return mine.map(
    (g) =>
      `Measured gap between the Phoenix mark and ${g.venue} for ${g.symbol}: typically ${fmtPct(g.medianPct, 2)}, ${fmtPct(g.p99Pct, 2)} at the 99th percentile (${g.period}; ${g.source}).`,
  );
}

/** The cap on one typed-in cover, in words. */
export const capLine = (cap: number = ANY_POSITION.MAX_PAYOUT_USDC): string =>
  `A typed-in position's cover pays at most ${cap} mUSDC (test money on devnet), whatever margin you type.`;

/** Every sentence the basis box shows, in order. */
export function basisBox(a: { symbol: Sym; side: Side; strike: number | null; liqPrice: number | null; gaps?: readonly MeasuredGap[] }): {
  pays: string;
  differs: string;
  gaps: string[];
  rule: string;
} {
  return {
    pays: paysIf(a),
    differs: VENUE_CAN_DIFFER,
    gaps: gapLines(a.symbol, a.gaps),
    rule: TOUCH_RULE,
  };
}

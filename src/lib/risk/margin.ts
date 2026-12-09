/**
 * The server-side margin check behind a signed quote (SOLVENCY_ANTIGAMING_SPEC R-GAME-1/2/3,
 * DEV_POLISH_ROUND P0-3 item 1). Pure: the positions are the server's own read of Phoenix
 * `trader/state` (src/lib/server/phoenix-positions.ts), never the browser's numbers.
 *
 * A live position may be covered when Phoenix shows
 *   - an open position (non-zero size) on the asset, on the side the cover protects
 *   - a real liquidation price (Phoenix's -1 / missing is refused)
 *   - at least MIN_COLLATERAL_USD of collateral
 *   - a liquidation price at least MIN_POS_DIST_TO_LIQ_PCT from mark (cover is bought before the
 *     danger zone, not in it)
 * and the payout asked for is within ALPHA_MAX × that margin and MAX_PAYOUT_PER_COVER_USDC.
 *
 * Margin moves with the mark between the page's read and this one, so an ask up to DRIFT_ALLOWANCE
 * over the cap is trimmed to the cap; anything more is refused (a forged or stale margin).
 */
import { fmtPct, fmtUsd } from "../format";
import type { PerpPosition, Side, Sym } from "../types";
import { RISK } from "./config";

/**
 * The cover card's words for a live position under the margin cover needs (the "collateral" refusal),
 * with the way forward: "Margin $2.21 is under the $10 cover needs. Pick a larger position, or try cover
 * on the demo position." The server's own refusal keeps its words (verifyMargin).
 */
export const tooSmallCardText = (collateralUsd: number): string =>
  `Margin ${fmtUsd(Math.max(0, collateralUsd))} is under the ${fmtUsd(RISK.MIN_COLLATERAL_USD, 0)} cover needs. Pick a larger position, or try cover on the demo position.`;

/** How far over the cap an ask may be and still be trimmed instead of refused. */
export const DRIFT_ALLOWANCE = 0.05;

export type MarginRefusal = "no-position" | "side" | "no-liq" | "collateral" | "near-liq" | "over-margin";

export type MarginCheck =
  | {
      ok: true;
      /** The payout the quote may sign: the ask, trimmed to the cap when it was just over it. */
      payoutUsdc: number;
      capUsdc: number;
      collateralUsd: number;
      liqPrice: number;
      mark: number;
      trimmed: boolean;
    }
  | { ok: false; code: MarginRefusal; error: string };

const usable = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** The position's liquidation price as % of mark away from mark. */
export const liqDistancePct = (mark: number, liq: number): number => (Math.abs(mark - liq) / mark) * 100;

export function verifyMargin(a: {
  positions: readonly PerpPosition[];
  symbol: Sym;
  side: Side;
  /** The payout the page asks to buy, USD. */
  payoutUsdc: number;
  /** The keeper's per-cover cap when it is lower than the rule's. */
  maxPayoutUsdc?: number;
  /** The venue the positions were read from, for the refusal words (default "Phoenix"; "Hyperliquid" for its positions). */
  venueName?: string;
}): MarginCheck {
  const venue = a.venueName ?? "Phoenix";
  const onAsset = a.positions.filter((p) => p.symbol === a.symbol && usable(p.sizeBase));
  const pos = onAsset.find((p) => p.side === a.side);
  if (!pos) {
    if (onAsset.length > 0) {
      return {
        ok: false,
        code: "side",
        error: `${venue} shows a ${onAsset[0].side} ${a.symbol} position, not a ${a.side}. Cover has to protect the side the position is on.`,
      };
    }
    return { ok: false, code: "no-position", error: `${venue} shows no open ${a.symbol} ${a.side} position for this account, so there is nothing to cover.` };
  }
  if (!usable(pos.liqPrice)) {
    return {
      ok: false,
      code: "no-liq",
      error: `${venue} reports no liquidation price for this position, so Liqback cannot verify it and sells no cover for it.`,
    };
  }
  if (!(pos.collateralUsd >= RISK.MIN_COLLATERAL_USD)) {
    return {
      ok: false,
      code: "collateral",
      error: `This position's verified margin is ${fmtUsd(Math.max(0, pos.collateralUsd))}; cover needs at least ${fmtUsd(RISK.MIN_COLLATERAL_USD, 0)} of margin.`,
    };
  }
  const mark = pos.markPrice;
  if (!usable(mark)) {
    return { ok: false, code: "no-position", error: "There is no live price for this position right now. Try again in a few seconds." };
  }
  const dist = liqDistancePct(mark, pos.liqPrice);
  if (dist < RISK.MIN_POS_DIST_TO_LIQ_PCT) {
    return {
      ok: false,
      code: "near-liq",
      error: `Too close to the strike: this position's liquidation price is ${fmtPct(dist, 2)} from the mark. Cover has to be bought before the danger zone (at least ${fmtPct(RISK.MIN_POS_DIST_TO_LIQ_PCT, 0)} away).`,
    };
  }
  const cap = Math.min(RISK.ALPHA_MAX * pos.collateralUsd, RISK.MAX_PAYOUT_PER_COVER_USDC, usable(a.maxPayoutUsdc) ? a.maxPayoutUsdc : Infinity);
  const ask = a.payoutUsdc;
  if (!usable(ask)) return { ok: false, code: "over-margin", error: "The cover size could not be read. Pick a cover size and tap again." };
  if (ask > cap * (1 + DRIFT_ALLOWANCE)) {
    const marginCap = RISK.ALPHA_MAX * pos.collateralUsd <= cap;
    return {
      ok: false,
      code: "over-margin",
      error: marginCap
        ? `Cover is capped at your verified ${venue} margin: ${fmtUsd(cap)} for this position, and this asks for ${fmtUsd(ask)}. Pick a smaller cover size.`
        : `Cover is capped at ${fmtUsd(cap, 0)} per policy, and this asks for ${fmtUsd(ask)}.`,
    };
  }
  const payoutUsdc = Math.min(ask, cap);
  return { ok: true, payoutUsdc, capUsdc: cap, collateralUsd: pos.collateralUsd, liqPrice: pos.liqPrice, mark, trimmed: payoutUsdc < ask };
}

/** The simulated preset and its sandbox pools are exempt from the margin check; only the per-cover cap applies. */
export function verifyDemoPayout(payoutUsdc: number, maxPayoutUsdc?: number): MarginCheck {
  const cap = Math.min(RISK.MAX_PAYOUT_PER_COVER_USDC, usable(maxPayoutUsdc) ? maxPayoutUsdc : Infinity);
  if (!usable(payoutUsdc)) return { ok: false, code: "over-margin", error: "The cover size could not be read. Pick a cover size and tap again." };
  if (payoutUsdc > cap * (1 + DRIFT_ALLOWANCE)) return { ok: false, code: "over-margin", error: `Cover is capped at ${fmtUsd(cap, 0)} per policy, and this asks for ${fmtUsd(payoutUsdc)}.` };
  return { ok: true, payoutUsdc: Math.min(payoutUsdc, cap), capUsdc: cap, collateralUsd: 0, liqPrice: 0, mark: 0, trimmed: payoutUsdc > cap };
}

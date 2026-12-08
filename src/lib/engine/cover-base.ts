/**
 * What "cover %" is a percentage of.
 *
 *   margin     liquidation cover on a position with collateral of its own: the margin a liquidation takes.
 *   move-loss  price-move cover: the loss the chosen move causes (position value x move).
 *   liq-loss   liquidation cover on a position that shares its collateral with others (cross margin):
 *              the loss this position takes between the current price and its liquidation price.
 *
 * Why cross margin is different: the collateral is the whole account's. One $700 perp among seventy
 * positions on $394,000 of collateral does not have $394,000 of margin to replace; sizing its cover
 * on that figure asks for a payout hundreds of times the position (until the per-policy cap cuts
 * it), reads "0.0% of margin", and prints an "effective leverage" of nearly zero. What this
 * position does cost the account on the way to its liquidation price is size x the distance, and
 * that is what the cover is a share of. It is never more than the collateral there is.
 *
 * What a cross-margin liquidation then takes from the account (which positions Phoenix closes, in
 * what order, at what fee) is Phoenix's engine's business and is not modelled here.
 */
import type { PerpPosition } from "../types";

export type CoverBaseKind = "margin" | "move-loss" | "liq-loss";

export interface CoverBase {
  usd: number;
  kind: CoverBaseKind;
}

type Sized = Pick<PerpPosition, "notionalUsd" | "collateralUsd" | "sizeBase" | "markPrice" | "liqPrice" | "marginShared">;

export const sharesCollateral = (p: Pick<PerpPosition, "marginShared"> | null | undefined): boolean =>
  (p?.marginShared ?? 1) > 1;

/** The dollars a cover of 100% would pay for `p` on the chosen trigger (`movePct` null = liquidation). */
export function coverBase(p: Sized, movePct: number | null): CoverBase {
  if (movePct != null) return { usd: p.notionalUsd * (movePct / 100), kind: "move-loss" };
  if (!sharesCollateral(p)) return { usd: p.collateralUsd, kind: "margin" };
  const liq = p.liqPrice;
  const loss =
    liq != null && Number.isFinite(liq) && liq > 0 && p.markPrice > 0 && p.sizeBase > 0 ? p.sizeBase * Math.abs(p.markPrice - liq) : 0;
  // A loss that cannot be worked out is zero, and zero is not quoted: never the account's collateral.
  if (!Number.isFinite(loss) || !(loss > 0)) return { usd: 0, kind: "liq-loss" };
  return { usd: p.collateralUsd > 0 ? Math.min(loss, p.collateralUsd) : loss, kind: "liq-loss" };
}

/** The label above the cover-size pills. `sign` is the direction that hurts: "−" for a long, "+" for a short. */
export function coverSizeLabel(kind: CoverBaseKind, sign: string, movePct: number | null): string {
  if (kind === "move-loss") return `Cover — share of the loss at ${sign}${movePct}%`;
  if (kind === "liq-loss") return "Cover — share of this position's loss at liquidation";
  return "Cover — share of margin";
}

/** The sentence under the key: what Liqback pays in place of a stop-loss. */
export function coverPaysLine(kind: CoverBaseKind): string {
  if (kind === "move-loss") return "A stop-loss closes your perp on the wick. Liqback leaves it open and pays the loss instead, ";
  if (kind === "liq-loss")
    return "A stop-loss closes your perp on the wick. Liqback pays what this position loses on the way to its liquidation price instead, ";
  return "A stop-loss closes your perp on the wick. Liqback pays the margin instead, ";
}

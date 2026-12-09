/**
 * Portfolio: a wallet's open Phoenix positions (mainnet, read-only), each with whether it has Liqback
 * cover, its liquidation price and distance, its size, and an estimated premium for covering it.
 * Pure: the reads are made by the caller. Shared by the site (the Portfolio panel after connecting, which
 * also passes this browser's own policy receipts) and GET /api/portfolio (which the Liqback for Phoenix
 * extension reads; it has no receipts).
 *
 * Whether a position is covered, from the strongest evidence to the weakest:
 *
 *   covered      a policy receipt in this browser names this position (its Phoenix wallet and position
 *                id) and the policy is still in play (policyStatus: active, triggered, settling or
 *                claimable). Only the browser that bought the cover has the receipt.
 *   too-small    no receipt, and the position's margin is under RISK.MIN_COLLATERAL_USD: the cover flow
 *                refuses it (src/lib/risk/margin.ts), so it gets no estimate and no "Cover this".
 *   pool-open    no receipt, but an open Liqback pool sits at this position's liquidation line (the
 *                site's own join rule, strikeQualifies). Cover may exist there; nothing public says
 *                whose it is, because cover is bought by a devnet wallet, not by the Phoenix wallet.
 *   not-covered  neither: no cover for this liquidation line exists on Liqback.
 *   unknown      no receipt, and the pool list could not be read.
 *
 * Price-move cover bought elsewhere (no receipt here) is not matched by the pool rule: such a position
 * reads not-covered. The extension and the site use the same labels (PORTFOLIO_LABEL).
 *
 * The premium is the estimate the /embed card shows (embedQuote): what a new pool at the position's
 * liquidation strike would open at over a 1h window, for 100% cover, fee included, from the live mark.
 * It is an estimate and every surface says so; the binding price is the one the cover flow shows.
 */
import { EMBED } from "../config/embed";
import { embedQuote } from "./embed/card";
import { coverLinkHref } from "./cover-link";
import { policyStatus } from "./engine/policy";
import { LIQ_BUFFER, MAX_LIQ_DISTANCE, STRIKE_BAND_MIN, liqDistance, strikeQualifies } from "./engine/strikes";
import { RISK } from "./risk/config";
import { dirForSide, type KeeperMarket, type PerpPosition, type PolicyReceipt, type PolicyStatus, type Side, type Sym } from "./types";

export type CoverState = "covered" | "pool-open" | "not-covered" | "too-small" | "unknown";

/** The words for each state, the same on the site and in the extension. */
export const PORTFOLIO_LABEL: Record<CoverState, string> = {
  covered: "Covered",
  "pool-open": "Pool open",
  "not-covered": "Not covered",
  "too-small": "Too small to cover",
  unknown: "Cover status unknown",
};

/** What "Pool open" means, said beside it (the row's detail line, and the chip's description). */
export const POOL_OPEN_NOTE = "A cover pool is open at this line; it may not be yours.";

/** The least margin a position needs before cover is sold on it: the cover flow's own rule. */
export const MIN_MARGIN_USD = RISK.MIN_COLLATERAL_USD;

const usd2 = (n: number): string => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Whether a position's margin is under what cover needs (an unknown margin is not judged). */
export const isTooSmall = (marginUsd: number | null | undefined): boolean =>
  typeof marginUsd === "number" && Number.isFinite(marginUsd) && marginUsd < MIN_MARGIN_USD;

/** What "Too small to cover" means for one position: "Margin $2.21 · cover needs at least $10 of margin." */
export const tooSmallNote = (marginUsd: number): string =>
  `Margin ${usd2(Math.max(0, marginUsd))} · cover needs at least $${MIN_MARGIN_USD} of margin.`;

/**
 * The dollar figures beside a position: its size (Phoenix notional), labelled so it is not read as a
 * price, and its margin when known: "size $17.27 · margin $2.21".
 */
export const sizeLabel = (notionalUsd: number, marginUsd?: number | null): string =>
  `size ${usd2(notionalUsd)}${typeof marginUsd === "number" && Number.isFinite(marginUsd) && marginUsd >= 0 ? ` · margin ${usd2(marginUsd)}` : ""}`;

/** Network and data source, said wherever a portfolio is shown. */
export const PORTFOLIO_FOOT = "Public Beta · Devnet · test money. Positions read on Phoenix mainnet, read-only; cover runs on Solana devnet.";

/** Policy states in which the cover is still in play for its position. */
const IN_PLAY: readonly PolicyStatus[] = ["active", "triggered", "settling", "claimable"];

export interface PortfolioEstimate {
  /** Estimated premium, fee included, mUSDC (test money). */
  premiumUsdc: number;
  /** The payout that premium buys (100% cover, cut to the per-policy cap). */
  payoutUsdc: number;
  capped: boolean;
  /** "1h window". */
  window: string;
}

export interface PortfolioRow {
  id: string;
  symbol: Sym;
  side: Side;
  sizeBase: number;
  notionalUsd: number;
  /** Phoenix entry price: with the id, tells a reopened position from the one before it. */
  entryPrice: number;
  /** The position's margin (Phoenix collateral), USD. */
  collateralUsd: number;
  leverage: number;
  /** More than 1: the collateral is shared with other positions (cross margin). */
  marginShared: number;
  markPrice: number;
  liqPrice: number | null;
  /** Distance from the mark to the liquidation price, % of the mark. */
  liqAwayPct: number | null;
  state: CoverState;
  /** Set when the state comes from this browser's own receipt. */
  policyId: string | null;
  /** Only for a position that is not covered, has the margin cover needs, and can take liquidation cover now. */
  estimate: PortfolioEstimate | null;
  /** The cover link: this wallet, this market, the 1h window (relative; prefix an origin off-site). */
  coverHref: string;
}

export interface Portfolio {
  authority: string;
  rows: PortfolioRow[];
  /** Rows that read not-covered. */
  uncovered: number;
  /** Rows that read too-small: margin under MIN_MARGIN_USD, so cover is not offered on them. */
  tooSmall: number;
  /** The lowest estimate among the not-covered rows, or null when none can be priced. */
  cheapest: { symbol: Sym; premiumUsdc: number } | null;
}

/** An open, live pool: not a demo pool, not touched, not resolved, window not over. */
const isOpenLivePool = (m: KeeperMarket, now: number): boolean => !m.demo && !m.touch && !m.resolved && m.endTs > now;

/** This browser's receipt for this position whose cover is still in play, or null. */
export function receiptFor(
  p: Pick<PerpPosition, "id" | "authority">,
  receipts: readonly PolicyReceipt[],
  markets: readonly KeeperMarket[] | null,
  now: number,
): PolicyReceipt | null {
  for (const r of receipts) {
    if (r.demo || r.positionSource !== "phoenix-live" || r.positionAuthority !== p.authority || r.positionId !== p.id) continue;
    const market = markets?.find((m) => m.pda === r.market) ?? null;
    if (IN_PLAY.includes(policyStatus(r, market, now))) return r;
  }
  return null;
}

/** The state of one position (see the top of this file). `markets` null: the pool list was not read. */
export function coverStateFor(
  p: Pick<PerpPosition, "id" | "authority" | "symbol" | "side" | "liqPrice"> & { collateralUsd?: number | null },
  markets: readonly KeeperMarket[] | null,
  receipts: readonly PolicyReceipt[],
  now: number,
): { state: CoverState; policyId: string | null } {
  const r = receiptFor(p, receipts, markets, now);
  if (r) return { state: "covered", policyId: r.id };
  if (isTooSmall(p.collateralUsd)) return { state: "too-small", policyId: null };
  if (markets === null) return { state: "unknown", policyId: null };
  if (p.liqPrice == null || !(p.liqPrice > 0)) return { state: "not-covered", policyId: null };
  const dir = dirForSide(p.side);
  const liq = p.liqPrice;
  const hit = markets.some((m) => isOpenLivePool(m, now) && m.symbol === p.symbol && m.dir === dir && strikeQualifies(p.side, liq, m.strike));
  return { state: hit ? "pool-open" : "not-covered", policyId: null };
}

/** The /embed card's estimate, only where the card itself would show a price (same range rule). */
export function estimateFor(p: PerpPosition, sigma?: number | null): PortfolioEstimate | null {
  const d = liqDistance(p.side, p.markPrice, p.liqPrice);
  if (d == null || d > MAX_LIQ_DISTANCE || d < LIQ_BUFFER + STRIKE_BAND_MIN) return null;
  const q = embedQuote(p, undefined, sigma);
  if (!q) return null;
  return { premiumUsdc: q.premiumUsdc, payoutUsdc: q.payoutUsdc, capped: q.capped, window: EMBED.windowLabel };
}

const ORDER: Record<CoverState, number> = { "not-covered": 0, unknown: 1, "pool-open": 2, covered: 3, "too-small": 4 };

/**
 * The portfolio for one wallet. Rows: not covered first, then unknown, pool open, covered, too small;
 * within each, the one nearest its liquidation price first.
 */
export function buildPortfolio(input: {
  authority: string;
  positions: readonly PerpPosition[];
  /** The keeper's pool list, or null when it could not be read. */
  markets: readonly KeeperMarket[] | null;
  /** This browser's policy receipts (the site); [] off-site. */
  receipts?: readonly PolicyReceipt[];
  /** Unix seconds. */
  now: number;
  /** The keeper's published volatility per asset (/state risk sigmaEff, `sigmaOf`); absent: base. */
  sigma?: Partial<Record<Sym, number>>;
}): Portfolio {
  const { authority, positions, markets, receipts = [], now, sigma = {} } = input;
  const rows: PortfolioRow[] = positions
    .filter((p) => p.authority === authority && p.source === "phoenix-live")
    .map((p) => {
      const { state, policyId } = coverStateFor(p, markets, receipts, now);
      const d = liqDistance(p.side, p.markPrice, p.liqPrice);
      return {
        id: p.id,
        symbol: p.symbol,
        side: p.side,
        sizeBase: p.sizeBase,
        notionalUsd: p.notionalUsd,
        entryPrice: p.entryPrice,
        collateralUsd: p.collateralUsd,
        leverage: p.leverage,
        marginShared: p.marginShared ?? 1,
        markPrice: p.markPrice,
        liqPrice: p.liqPrice != null && p.liqPrice > 0 ? p.liqPrice : null,
        liqAwayPct: d == null ? null : d * 100,
        state,
        policyId,
        estimate: state === "covered" || state === "too-small" ? null : estimateFor(p, sigma[p.symbol]),
        coverHref: coverLinkHref({ wallet: authority, symbol: p.symbol, autostart: true, window: "1h" }),
      };
    });
  const away = (r: PortfolioRow) => r.liqAwayPct ?? Number.POSITIVE_INFINITY;
  rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || away(a) - away(b));
  const open = rows.filter((r) => r.state === "not-covered");
  let cheapest: Portfolio["cheapest"] = null;
  for (const r of open) {
    if (r.estimate && (!cheapest || r.estimate.premiumUsdc < cheapest.premiumUsdc)) cheapest = { symbol: r.symbol, premiumUsdc: r.estimate.premiumUsdc };
  }
  return { authority, rows, uncovered: open.length, tooSmall: rows.filter((r) => r.state === "too-small").length, cheapest };
}

/**
 * The notification card's line, or null when there is nothing to say: "2 open positions not covered ·
 * Cover from $3.10 (estimate)". The figure is the lowest estimate among them, never made up: without one
 * the line stops after the count. Positions under the margin cover needs are counted, never priced
 * ("… · 1 too small"); when every position is too small: "3 open positions · all under the $10 margin
 * cover needs."
 */
export function nudgeLine(p: Pick<Portfolio, "uncovered" | "cheapest"> & { tooSmall?: number; rows?: readonly unknown[] }): string | null {
  const small = p.tooSmall ?? 0;
  if (!(p.uncovered > 0)) {
    if (!(small > 0) || (p.rows != null && p.rows.length !== small)) return null;
    return small === 1
      ? `1 open position · under the $${MIN_MARGIN_USD} margin cover needs.`
      : `${small} open positions · all under the $${MIN_MARGIN_USD} margin cover needs.`;
  }
  const head = `${p.uncovered} open position${p.uncovered === 1 ? "" : "s"} not covered`;
  const line = p.cheapest ? `${head} · Cover from $${p.cheapest.premiumUsdc.toFixed(2)} (estimate)` : head;
  return small > 0 ? `${line} · ${small} too small` : line;
}

/**
 * What the notification card is about, as a count (stored when it is closed): the uncovered rows, or,
 * when every row is too small, those.
 */
export function nudgeCount(p: Pick<Portfolio, "uncovered" | "tooSmall" | "rows">): number {
  if (p.uncovered > 0) return p.uncovered;
  return p.tooSmall > 0 && p.rows.length === p.tooSmall ? p.tooSmall : 0;
}

/** Where the site remembers a closed notification card, per wallet (localStorage). */
export const nudgeDismissKey = (authority: string): string => `liqback:portfolio-nudge-closed:${authority}`;

/**
 * What is stored under nudgeDismissKey: how many positions the card was about when it was closed.
 * Anything else (nothing stored, a damaged value) reads as never closed.
 */
export function readNudgeClosed(raw: string | null): number | null {
  if (raw == null || !/^\d{1,6}$/.test(raw)) return null;
  return Number(raw);
}

/**
 * Whether the notification card shows. It must not nag: once closed for a wallet it stays closed until
 * that wallet has more uncovered positions than when it was closed (a new one opened).
 */
export const nudgeVisible = (uncovered: number, closedAt: number | null): boolean => uncovered > 0 && (closedAt == null || uncovered > closedAt);

/**
 * Finding 18: a position's distance to liquidation in %, from the live mark when there is one (as the position
 * card and the Portfolio list show it), else the figure Phoenix gave at read time.
 */
export function liveLiqPct(side: Side, liveMark: number | null | undefined, liqPrice: number | null | undefined, readPct: number | null | undefined): number | null {
  const d = liveMark != null && liveMark > 0 ? liqDistance(side, liveMark, liqPrice ?? null) : null;
  return d != null ? d * 100 : (readPct ?? null);
}

/** The panel's count (finding 1): "3 open · 2 not covered", and "· 1 too small" when some are under the margin cover needs. */
export function countLine(p: Pick<Portfolio, "rows" | "uncovered" | "tooSmall">): string {
  return `${p.rows.length} open · ${p.uncovered} not covered${p.tooSmall > 0 ? ` · ${p.tooSmall} too small` : ""}`;
}

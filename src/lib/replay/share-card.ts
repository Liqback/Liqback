/**
 * Replay share card: the same 1200×675 bone receipt as the payout card (frame,
 * lockup and footer from lib/share-card.ts), with a stranger-safe summary of a
 * replay. The card data has no wallet field on purpose: the address never
 * reaches the canvas.
 */
import {
  CARD_COLORS as C,
  CARD_H,
  CARD_L,
  CARD_R,
  CARD_W,
  cardMoney as money,
  cardPill as pill,
  drawCardFrame,
  type ShareCardData,
} from "../share-card";
import type { Side, Sym } from "../types";
import { spanWords, type ReplayRow, type ReplayTotals } from "./model";

export const REPLAY_CARD_BADGES = ["PHOENIX MAINNET DATA", "MODELLED"] as const;
const MAX_BARS = 5;

export interface ReplayCardRow {
  symbol: Sym;
  side: Side;
  lossUsdc: number;
  payoutUsdc: number;
  rollingCostUsdc: number;
}

export interface ReplayCardData {
  count: number;
  /** "7 hours": the stretch the liquidations fall in. */
  span: string;
  lossUsdc: number;
  payoutUsdc: number;
  rollingCostUsdc: number;
  rows: ReplayCardRow[];
  host: string;
  fonts: ShareCardData["fonts"];
}

/** The card's data from a replay. Takes rows and totals only, never the wallet. */
export function replayCardData(
  rows: readonly ReplayRow[],
  totals: ReplayTotals,
  host: string,
  fonts: ShareCardData["fonts"],
): ReplayCardData {
  return {
    count: totals.count,
    span: totals.firstClosedAtMs != null && totals.lastClosedAtMs != null ? spanWords(totals.firstClosedAtMs, totals.lastClosedAtMs) : "1 minute",
    lossUsdc: totals.lossUsdc,
    payoutUsdc: totals.payoutUsdc,
    rollingCostUsdc: totals.rollingCostUsdc,
    rows: rows.map((r) => ({ symbol: r.symbol, side: r.side, lossUsdc: r.lossUsdc, payoutUsdc: r.payoutUsdc, rollingCostUsdc: r.rolling.costUsdc })),
    host,
    fonts,
  };
}

/** The card's words, also used for the post text. */
export function replayCardCopy(d: Pick<ReplayCardData, "count" | "span" | "lossUsdc" | "payoutUsdc" | "rollingCostUsdc">) {
  return {
    headline: `Phoenix liquidated ${d.count}× in ${d.span}.`,
    loss: `Lost $${money(d.lossUsdc)}.`,
    lead: "Liqback at my liquidation price pays up to",
    payout: `$${money(d.payoutUsdc)}`,
    cost: `Modelled cost $${money(d.rollingCostUsdc)} (rolling 1h cover)`,
  };
}

function fitText(ctx: CanvasRenderingContext2D, text: string, weightFamily: (px: number) => string, maxPx: number, minPx: number, width: number) {
  let px = maxPx;
  ctx.font = weightFamily(px);
  while (px > minPx && ctx.measureText(text).width > width) {
    px -= 2;
    ctx.font = weightFamily(px);
  }
  return px;
}

export function drawReplayCard(canvas: HTMLCanvasElement, d: ReplayCardData): void {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { display, sans, mono } = d.fonts;
  drawCardFrame(ctx, d);
  const L = CARD_L;
  const R = CARD_R;
  const copy = replayCardCopy(d);
  const colW = 716 - 28 - L;

  // honesty badges (top right)
  pill(ctx, REPLAY_CARD_BADGES[0], R, 66, `500 16px ${mono}`, { stroke: C.ink, color: C.ink, alignRight: true });
  pill(ctx, REPLAY_CARD_BADGES[1], R, 110, `500 16px ${mono}`, { fill: C.orange, color: C.ink, alignRight: true });

  // stamp
  ctx.fillStyle = C.orange;
  ctx.font = `700 34px ${display}`;
  ctx.textAlign = "left";
  ctx.fillText("LIQBACK REPLAY", L, 214);

  // headline + loss
  ctx.fillStyle = C.ink;
  fitText(ctx, copy.headline, (px) => `700 ${px}px ${display}`, 48, 30, colW);
  ctx.fillText(copy.headline, L, 272);
  ctx.fillStyle = C.red;
  fitText(ctx, copy.loss, (px) => `700 ${px}px ${mono}`, 36, 24, colW);
  ctx.fillText(copy.loss, L, 324);

  // what cover pays
  ctx.fillStyle = C.ink2;
  fitText(ctx, copy.lead, (px) => `500 ${px}px ${sans}`, 24, 18, colW);
  ctx.fillText(copy.lead, L, 372);
  ctx.fillStyle = C.green;
  fitText(ctx, copy.payout, (px) => `700 ${px}px ${mono}`, 88, 48, colW);
  ctx.fillText(copy.payout, L - 3, 456);
  ctx.fillStyle = C.ink2;
  fitText(ctx, copy.cost, (px) => `500 ${px}px ${mono}`, 22, 16, colW);
  ctx.fillText(copy.cost, L, 506);

  // per-liquidation panel: each bar is what cover pays; the orange part is its modelled cost
  const sx = 716;
  const sw = R - sx;
  const sy = 196;
  const sh = 290;
  ctx.fillStyle = C.card;
  ctx.fillRect(sx, sy, sw, sh);
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2;
  ctx.strokeRect(sx, sy, sw, sh);
  const shown = d.rows.slice(0, MAX_BARS);
  const maxPay = Math.max(1, ...shown.map((r) => r.payoutUsdc));
  const pad = 18;
  const barW = sw - pad * 2;
  const step = (sh - pad * 2) / MAX_BARS;
  shown.forEach((r, i) => {
    const y = sy + pad + i * step;
    ctx.fillStyle = C.ink;
    ctx.font = `700 15px ${mono}`;
    ctx.textAlign = "left";
    ctx.fillText(`${r.symbol} ${r.side.toUpperCase()}`, sx + pad, y + 16);
    ctx.fillStyle = C.green;
    ctx.textAlign = "right";
    ctx.fillText(`pays up to $${money(r.payoutUsdc)}`, sx + sw - pad, y + 16);
    const w = Math.max(4, (r.payoutUsdc / maxPay) * barW);
    const by = y + 24;
    ctx.fillStyle = C.greenTint;
    ctx.fillRect(sx + pad, by, w, 14);
    ctx.strokeStyle = C.green;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx + pad, by, w, 14);
    const cw = r.payoutUsdc > 0 ? Math.min(w, (r.rollingCostUsdc / r.payoutUsdc) * w) : 0;
    if (cw > 0) {
      ctx.fillStyle = C.orange;
      ctx.fillRect(sx + pad, by, cw, 14);
    }
  });
  ctx.textAlign = "left";
  if (d.rows.length > MAX_BARS) {
    ctx.fillStyle = C.ink3;
    ctx.font = `500 14px ${mono}`;
    ctx.fillText(`+${d.rows.length - MAX_BARS} more`, sx + pad, sy + sh - 8);
  }
  ctx.font = `700 14px ${mono}`;
  ctx.fillStyle = C.green;
  ctx.fillText("PAYS UP TO", sx, sy + sh + 24);
  const legendW = ctx.measureText("PAYS UP TO").width;
  ctx.fillStyle = C.orange;
  ctx.fillText("· MODELLED COST (1H)", sx + legendW + 8, sy + sh + 24);
}

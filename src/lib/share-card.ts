/**
 * Payout share card — 1200×675 PNG drawn on an HTML canvas (Option D receipt:
 * bone paper, ink frame, corner crosshairs, rescue-orange stamp, emerald payout).
 */
import { WORDMARK } from "./brand";
import { fmtLeverage } from "./format";
import { TAGLINE } from "./config";
import { LOGO_MARK_POINTS, LOGO_ORANGE, LOGO_TILE_RX } from "./logo";
import type { Side, Sym } from "./types";

export const CARD_W = 1200;
export const CARD_H = 675;

export interface ShareCardData {
  symbol: Sym;
  side: Side;
  leverage: number;
  payoutUsdc: number;
  costUsdc: number;
  strike: number;
  liqPrice: number | null;
  /** Mandatory honesty badge. */
  mode: "SIMULATED WICK" | "ON-CHAIN · DEVNET";
  serial: string;
  host: string;
  /** Recent mark path for the sparkline (oldest → newest). */
  path: number[];
  /** Where the wick bottomed. */
  wickLow: number;
  fonts: { display: string; sans: string; mono: string };
}

const C = {
  bone: "#F4F1EA",
  card: "#FAF8F3",
  ink: "#111111",
  ink2: "#525252",
  ink3: "#6B645F",
  orange: "#FF4D00",
  green: "#059669",
  greenTint: "#ECFDF5",
  red: "#DC2626",
};

function crosshair(ctx: CanvasRenderingContext2D, x: number, y: number, s = 9) {
  ctx.beginPath();
  ctx.moveTo(x - s, y);
  ctx.lineTo(x + s, y);
  ctx.moveTo(x, y - s);
  ctx.lineTo(x, y + s);
  ctx.stroke();
}

/** The mark ("Return"), same geometry as <AirbagLogo/> (128-unit box, lib/logo.ts). */
function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const k = size / 128;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = LOGO_ORANGE;
  ctx.beginPath();
  ctx.roundRect(0, 0, 128, 128, LOGO_TILE_RX);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.beginPath();
  LOGO_MARK_POINTS.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py))); // the arrow's outline
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, opts: { fill?: string; stroke?: string; color: string; alignRight?: boolean }) {
  ctx.font = font;
  const w = ctx.measureText(text).width + 28;
  const h = 34;
  const left = opts.alignRight ? x - w : x;
  ctx.beginPath();
  ctx.roundRect(left, y, w, h, h / 2);
  if (opts.fill) {
    ctx.fillStyle = opts.fill;
    ctx.fill();
  }
  if (opts.stroke) {
    ctx.strokeStyle = opts.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.fillStyle = opts.color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, left + 14, y + h / 2 + 1);
  ctx.textBaseline = "alphabetic";
  return w;
}

function sparkline(ctx: CanvasRenderingContext2D, d: ShareCardData, x: number, y: number, w: number, h: number) {
  const long = d.side === "long";
  const edge = d.strike;
  const vals = [...d.path, d.wickLow, edge, ...(d.liqPrice != null ? [d.liqPrice] : [])];
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const span = Math.max(hi - lo, hi * 0.004);
  lo -= span * (long ? 0.16 : 0.06);
  hi += span * (long ? 0.06 : 0.16);
  const py = (v: number) => y + (1 - (v - lo) / (hi - lo)) * h;
  const n = Math.max(d.path.length, 2);
  const pathW = w * 0.8;
  const px = (i: number) => x + (i / (n - 1)) * pathW;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = C.card;
  ctx.fillRect(x, y, w, h);

  // hatched payout zone on the danger side of K
  const zy = py(edge);
  const zTop = long ? zy : y;
  const zH = long ? y + h - zy : zy - y;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, zTop, w, zH);
  ctx.clip();
  ctx.fillStyle = "rgba(255, 77, 0, 0.07)";
  ctx.fillRect(x, zTop, w, zH);
  ctx.strokeStyle = "rgba(255, 77, 0, 0.34)";
  ctx.lineWidth = 4;
  for (let i = -h; i < w + h; i += 14) {
    ctx.beginPath();
    ctx.moveTo(x + i, zTop + zH + 4);
    ctx.lineTo(x + i + zH + 8, zTop - 4);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = C.orange;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, zy);
  ctx.lineTo(x + w, zy);
  ctx.stroke();

  if (d.liqPrice != null) {
    ctx.strokeStyle = C.red;
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 7]);
    ctx.beginPath();
    ctx.moveTo(x, py(d.liqPrice));
    ctx.lineTo(x + w, py(d.liqPrice));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.beginPath();
  d.path.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
  ctx.stroke();

  // the wick
  const lastX = px(d.path.length - 1);
  const lastY = py(d.path[d.path.length - 1] ?? edge);
  const wx = lastX + w * 0.07;
  const wy = py(d.wickLow);
  ctx.strokeStyle = C.red;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(lastX, lastY);
  ctx.lineTo(wx, wy);
  ctx.stroke();
  ctx.fillStyle = C.red;
  ctx.fillRect(wx - 7, Math.min(lastY, wy), 14, Math.abs(wy - lastY));

  // cushion deployed on K
  ctx.fillStyle = C.orange;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(wx + 6, zy, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#FFFFFF";
  ctx.beginPath();
  ctx.arc(wx + 6, zy, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = C.orange;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(wx + 6, zy, 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

const money = (v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the payout is paid in, said under the hero figure: test mUSDC on devnet, never plain "USDC". */
export const PAYOUT_UNIT = "test USDC · devnet";

/** The card's hero line read as one: "+$500.42 test USDC · devnet". */
export const payoutLine = (payoutUsdc: number): string => `+$${money(payoutUsdc)} ${PAYOUT_UNIT}`;

/** "Cost $19.03 · paid 26.3x the cost"; with no cost on record, the cost alone (no multiple of zero). */
export function costLine(payoutUsdc: number, costUsdc: number): string {
  const cost = `Cost $${money(costUsdc)}`;
  return costUsdc > 0 ? `${cost} · paid ${(payoutUsdc / costUsdc).toFixed(1)}x the cost` : cost;
}

export function drawShareCard(canvas: HTMLCanvasElement, d: ShareCardData): void {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { display, mono } = d.fonts;
  drawCardFrame(ctx, d);
  const L = CARD_L;
  const R = CARD_R;

  // mode badge + serial (top right)
  pill(ctx, d.mode, R, 76, `500 17px ${mono}`, { stroke: C.ink, color: C.ink, alignRight: true });
  ctx.fillStyle = C.ink3;
  ctx.font = `500 16px ${mono}`;
  ctx.textAlign = "right";
  ctx.fillText(d.serial, R, 140);
  ctx.textAlign = "left";

  // stamp (straight, not a crooked rubber stamp)
  ctx.fillStyle = C.orange;
  ctx.font = `700 34px ${display}`;
  ctx.fillText("LIQBACK TRIGGERED", L, 214);

  // headline
  ctx.fillStyle = C.ink;
  // The leverage as the position card heads it (fmtLeverage: 7.8x stays 7.8x), so the card and the serial agree.
  const lev = fmtLeverage(d.leverage);
  const headline = `My ${lev} ${d.symbol} ${d.side} got wicked.`;
  // Fit the headline into the column left of the sparkline panel (x = 716).
  let headPx = 50;
  ctx.font = `700 ${headPx}px ${display}`;
  while (headPx > 30 && ctx.measureText(headline).width > 716 - 28 - L) {
    headPx -= 2;
    ctx.font = `700 ${headPx}px ${display}`;
  }
  ctx.fillText(headline, L, 276);

  // hero readout
  ctx.fillStyle = C.green;
  ctx.font = `700 104px ${mono}`;
  const hero = `+$${money(d.payoutUsdc)}`;
  ctx.fillText(hero, L - 4, 404);
  // What it is paid in, on its own line under the figure: "test USDC · devnet" is too wide to sit beside it
  // left of the sparkline panel (x = 716).
  ctx.font = `700 26px ${mono}`;
  ctx.fillText(PAYOUT_UNIT, L, 444);

  // subline
  ctx.fillStyle = C.ink2;
  ctx.font = `500 24px ${mono}`;
  ctx.fillText(costLine(d.payoutUsdc, d.costUsdc), L, 488);

  // sparkline panel
  const sx = 716;
  const sw = R - sx;
  sparkline(ctx, d, sx, 196, sw, 268);
  ctx.fillStyle = C.red;
  ctx.font = `700 14px ${mono}`;
  ctx.textAlign = "right";
  if (d.liqPrice != null) ctx.fillText(`LIQ $${d.liqPrice.toFixed(2)}`, R, 488);
  ctx.fillStyle = C.orange;
  ctx.textAlign = "left";
  ctx.fillText(`LIQBACK STRIKE $${d.strike.toFixed(2)}`, sx, 488);
}

/** Left and right edges of the card's content column. */
export const CARD_L = 88;
export const CARD_R = CARD_W - 88;
export { C as CARD_COLORS, money as cardMoney, pill as cardPill };

/**
 * What every Liqback card shares: flat bone paper (no grid, as on the site), the inset ink frame with corner
 * crosshairs, the logo lockup top left, and the footer (host · tagline, protocol line).
 */
export function drawCardFrame(ctx: CanvasRenderingContext2D, d: Pick<ShareCardData, "fonts" | "host">): void {
  const { display, sans, mono } = d.fonts;

  // flat paper
  ctx.fillStyle = C.bone;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // ink frame, inset 24px, with corner crosshairs
  const F = 24;
  ctx.fillStyle = C.card;
  ctx.beginPath();
  ctx.roundRect(F, F, CARD_W - F * 2, CARD_H - F * 2, 18);
  ctx.fill();
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.lineWidth = 2.5;
  const ci = F + 26;
  crosshair(ctx, ci, ci);
  crosshair(ctx, CARD_W - ci, ci);
  crosshair(ctx, ci, CARD_H - ci);
  crosshair(ctx, CARD_W - ci, CARD_H - ci);

  const L = CARD_L;
  const R = CARD_R;

  // lockup
  drawLogo(ctx, L, 76, 68);
  ctx.fillStyle = C.ink;
  ctx.font = `700 40px ${display}`;
  ctx.textAlign = "left";
  const word = WORDMARK;
  let wx = L + 68 + 20;
  for (const ch of word) {
    ctx.fillText(ch, wx, 124);
    wx += ctx.measureText(ch).width + 40 * 0.08;
  }

  // footer
  ctx.strokeStyle = C.ink;
  ctx.globalAlpha = 0.16;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(L, 548);
  ctx.lineTo(R, 548);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = C.ink3;
  ctx.font = `500 15px ${mono}`;
  const room = R - L - ctx.measureText(FOOTER_RIGHT).width - FOOTER_GAP;
  const left = fitFooterLeft(d.host, room, (text, px) => {
    ctx.font = `500 ${px}px ${sans}`;
    return ctx.measureText(text).width;
  });
  ctx.font = `500 ${left.px}px ${sans}`;
  ctx.textAlign = "left";
  ctx.fillText(left.text, L, 592);
  ctx.font = `500 15px ${mono}`;
  ctx.textAlign = "right";
  ctx.fillText(FOOTER_RIGHT, R, 592);
  ctx.textAlign = "left";
}

export const FOOTER_RIGHT = "LIQBACK PROTOCOL v0.1 · PHOENIX × PREDICT pm-AMM";
/** Clear space between the footer's two texts, in card px. */
export const FOOTER_GAP = 28;

/**
 * The footer's left text: "<host> · <tagline>" at 20 px when it fits beside the
 * protocol line. A long host (the production one is 23 characters) shrinks it to
 * 16 px at most, then drops the tagline, so the two texts never run into each other.
 */
export function fitFooterLeft(host: string, room: number, measure: (text: string, px: number) => number): { text: string; px: number } {
  for (const text of [`${host} · ${TAGLINE}`, host]) {
    for (let px = 20; px >= 16; px--) if (measure(text, px) <= room) return { text, px };
  }
  return { text: host, px: 16 };
}

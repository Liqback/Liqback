/**
 * The embeddable cover card (/embed): what it shows for a wallet, and the HTML it is drawn with.
 *
 * The card is a plain HTML document with inline CSS and no script at all. It is served by a route
 * handler outside the app's layout, so a page that frames it never loads the wallet app: no burner,
 * no signing, no browser storage. Its one action is a link that opens Liqback in a new tab.
 *
 * The price on it is an estimate, and says so: what a new live pool at the position's liquidation strike
 * would open at, priced as the keeper prices it (`openingPriceBps` at `seedMult(false)`, over the window
 * plus CREATE_PAD_SECS, from the feed nearest the trigger, at the published volatility, never under base,
 * with the seed-floor rule MODEL_SEED_FLOOR names, src/lib/risk/seed-floor.ts), plus the pool fee. The card's
 * window is one hour, which the tail floor does not reprice: the rule only matters if the window is ever 5m
 * or 15m. Before Dec 8 it used the bare model at base volatility, 1.3x or more under the pool.
 */
import { EMBED } from "../../config/embed";
import { BRAND_NAME } from "../brand";
import { DEFAULT_VOL } from "../engine/barrier";
import { openingPriceBps } from "../engine/model-floor";
import { seedMult } from "../risk/pricing";
import { seedFloorRuleFrom, type SeedFloorRule } from "../risk/seed-floor";
import { coverBase } from "../engine/cover-base";
import { CREATE_PAD_SECS, LIQ_BUFFER, MAX_LIQ_DISTANCE, STRIKE_BAND_MIN, liqDistance, roundStrike } from "../engine/strikes";
import { coverLinkHref } from "../cover-link";
import { fmtLeverage, fmtPrice, fmtUsd, shortAddr } from "../format";
import { LOGO_MARK_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "../logo";
import type { PositionsRead } from "../server/phoenix-positions";
import { dirForSide, type AssetRisk, type PerpPosition, type Side, type Sym } from "../types";

export type EmbedConfig = typeof EMBED;
export type EmbedTheme = "light" | "dark";

export interface EmbedRow {
  symbol: Sym;
  side: Side;
  /** "12x", or "cross margin" when the collateral is the whole account's. */
  leverage: string;
  markPrice: number;
  liqPrice: number | null;
  /** Distance to the liquidation price, % of the mark. */
  liqAwayPct: number | null;
}

export interface EmbedQuote {
  strike: number;
  /** The seed price of one $1 payout, 0..1. */
  pricePerDollar: number;
  payoutUsdc: number;
  /** Estimated premium, fee included. */
  premiumUsdc: number;
  /** The payout was cut to the per-policy cap. */
  capped: boolean;
}

export type EmbedState =
  | { kind: "invalid" }
  | { kind: "rate-limited"; retryAfterSecs: number }
  | { kind: "busy"; wallet: string; retryAfterSecs: number }
  | { kind: "unavailable"; wallet: string }
  | { kind: "no-account"; wallet: string }
  | { kind: "no-position"; wallet: string; symbol: Sym | null }
  /** Phoenix reports no liquidation price (`liquidationPrice.ui === "-1"`). */
  | { kind: "no-liq"; wallet: string; row: EmbedRow }
  /** Liquidation is too far for liquidation cover, or too close to place a strike before it. */
  | { kind: "out-of-range"; wallet: string; row: EmbedRow; reason: "far" | "close" }
  | { kind: "quote"; wallet: string; row: EmbedRow; quote: EmbedQuote; others: number };

const round2 = (v: number) => Math.round(v * 100) / 100;

export function embedRow(p: PerpPosition): EmbedRow {
  const d = liqDistance(p.side, p.markPrice, p.liqPrice);
  return {
    symbol: p.symbol,
    side: p.side,
    leverage: (p.marginShared ?? 1) > 1 ? "cross margin" : fmtLeverage(p.leverage),
    markPrice: p.markPrice,
    liqPrice: p.liqPrice,
    liqAwayPct: d == null ? null : d * 100,
  };
}

/** The strike liquidation cover uses: half a percent before the liquidation price, on the strike grid. */
export function embedStrike(symbol: Sym, side: Side, liqPrice: number): number {
  return roundStrike(symbol, side === "long" ? liqPrice * (1 + LIQ_BUFFER) : liqPrice * (1 - LIQ_BUFFER), side);
}

/** The volatility the keeper prices an asset at: its published `sigmaEff`, never under the base it starts from. */
export function estimateSigma(symbol: Sym, published?: number | null): number {
  const base = DEFAULT_VOL[symbol];
  return published != null && Number.isFinite(published) && published > base ? published : base;
}

/** Each asset's published `sigmaEff` from the keeper's /state `risk`, for the estimate (absent: base). */
export function sigmaOf(risk: Partial<Record<Sym, Pick<AssetRisk, "sigmaEff"> | null | undefined>> | null | undefined): Partial<Record<Sym, number>> {
  const out: Partial<Record<Sym, number>> = {};
  for (const s of ["SOL", "BTC", "ETH"] as const) {
    const v = risk?.[s]?.sigmaEff;
    if (typeof v === "number" && Number.isFinite(v)) out[s] = v;
  }
  return out;
}

/**
 * A new live pool's opening price for this position, in basis points: keeper/core.ts `priceForNewPool`'s
 * terms without the busy side or a risk mode (each only raises it; the card says "estimate"), under the seed-floor
 * rule `floor` (undefined prices as "fixed", today's 3% floor).
 */
export function estimateOpeningBps(
  p: Pick<PerpPosition, "side" | "markPrice" | "oraclePrice" | "symbol">,
  strike: number,
  secs: number,
  sigma?: number | null,
  floor?: SeedFloorRule,
): number {
  const oracle = Number.isFinite(p.oraclePrice) && p.oraclePrice > 0 ? p.oraclePrice : p.markPrice;
  return openingPriceBps({
    dir: dirForSide(p.side),
    tick: { mark: p.markPrice, oracle },
    strike,
    sigma: estimateSigma(p.symbol, sigma),
    secs: secs + CREATE_PAD_SECS,
    mult: seedMult(false),
    floor,
  });
}

/** The estimate for 100% liquidation cover over the window, or null when it cannot be priced. */
export function embedQuote(
  p: PerpPosition,
  cfg: EmbedConfig = EMBED,
  sigma?: number | null,
  floor: SeedFloorRule = seedFloorRuleFrom(process.env.MODEL_SEED_FLOOR),
): EmbedQuote | null {
  if (p.liqPrice == null || !(p.liqPrice > 0) || !(p.markPrice > 0)) return null;
  const strike = embedStrike(p.symbol, p.side, p.liqPrice);
  const base = coverBase(p, null).usd;
  if (!(base > 0)) return null;
  const pricePerDollar = estimateOpeningBps(p, strike, cfg.windowSecs, sigma, floor) / 10_000;
  const wanted = base * (cfg.coverPct / 100);
  const payoutUsdc = round2(Math.min(cfg.maxPayoutUsdc, wanted));
  if (!(payoutUsdc > 0)) return null;
  // The fee comes off the mUSDC paid in, so the premium is grossed up by it. Rounded up to the cent.
  const premiumUsdc = Math.ceil(((payoutUsdc * pricePerDollar) / (1 - cfg.feeRate)) * 100) / 100;
  return { strike, pricePerDollar, payoutUsdc, premiumUsdc, capped: wanted > cfg.maxPayoutUsdc };
}

/**
 * The position the card is about: of the linked symbol when one is given, the one nearest its
 * liquidation price first (that is the one a trader would cover).
 */
export function pickPosition(positions: readonly PerpPosition[], symbol: Sym | null): PerpPosition | null {
  const pool = symbol ? positions.filter((p) => p.symbol === symbol) : [...positions];
  if (pool.length === 0) return null;
  const away = (p: PerpPosition) => liqDistance(p.side, p.markPrice, p.liqPrice) ?? Number.POSITIVE_INFINITY;
  return [...pool].sort((a, b) => away(a) - away(b))[0];
}

/** What the card shows for this wallet's Phoenix read. */
export function embedState(wallet: string, symbol: Sym | null, read: PositionsRead, cfg: EmbedConfig = EMBED): EmbedState {
  if (!read.ok) {
    return read.busy
      ? { kind: "busy", wallet, retryAfterSecs: Math.max(5, Math.min(60, read.retryAfterSecs ?? 10)) }
      : { kind: "unavailable", wallet };
  }
  if (read.noAccount) return { kind: "no-account", wallet };
  const p = pickPosition(read.positions, symbol);
  if (!p) return { kind: "no-position", wallet, symbol };
  const row = embedRow(p);
  if (p.liqPrice == null) return { kind: "no-liq", wallet, row };
  const d = liqDistance(p.side, p.markPrice, p.liqPrice);
  if (d != null && d > MAX_LIQ_DISTANCE) return { kind: "out-of-range", wallet, row, reason: "far" };
  if (d == null || d < LIQ_BUFFER + STRIKE_BAND_MIN) return { kind: "out-of-range", wallet, row, reason: "close" };
  const quote = embedQuote(p, cfg);
  if (!quote) return { kind: "no-liq", wallet, row };
  return { kind: "quote", wallet, row, quote, others: read.positions.length - 1 };
}

/** A state another visitor may be shown from the CDN for the cache window. */
export const embedCacheable = (s: EmbedState): boolean =>
  !["rate-limited", "busy", "unavailable"].includes(s.kind);

// ---- HTML ---------------------------------------------------------------------------------------

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);

/** The quote is an estimate; every card says where its data comes from and what network cover is on. */
export const EMBED_FOOT_QUOTE = "estimate; final quote on Liqback · Public Beta · Devnet";
export const EMBED_FOOT = "Phoenix mainnet read · Public Beta · Devnet";

const logo = (size: number) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="${LOGO_TILE_RX}" fill="${LOGO_ORANGE}"/><path d="${LOGO_MARK_PATH}" fill="#FFFFFF"/></svg>`;

const sideWord = (s: Side) => (s === "long" ? "LONG" : "SHORT");

/** "liq 2.5% away"; a cross-margin line hundreds of percent away reads ">100%", not "154601.5%". */
export function liqAwayWords(pct: number | null): string {
  if (pct == null) return "no liquidation price";
  return pct >= 100 ? "liq >100% away" : `liq ${pct.toFixed(1)}% away`;
}

function rowHtml(r: EmbedRow): string {
  const away = liqAwayWords(r.liqAwayPct);
  return `<p class="row" data-part="embed-position"><b>${sideWord(r.side)} ${r.symbol}</b> · ${esc(r.leverage)} · ${esc(away)}</p>`;
}

function cta(href: string, label: string): string {
  return `<a class="cta" data-part="embed-cta" href="${esc(href)}" target="_blank" rel="noopener">${logo(18)}<span>${esc(label)}</span><span aria-hidden="true">↗</span></a>`;
}

function body(s: EmbedState): { inner: string; badge: string | null } {
  const link = (w: string, symbol: Sym | null, autostart: boolean) => coverLinkHref({ wallet: w, symbol, autostart });
  const note = (lead: string, sub: string) =>
    `<p class="lead" data-part="embed-empty">${esc(lead)}</p><p class="sub">${esc(sub)}</p>`;
  switch (s.kind) {
    case "quote": {
      const q = s.quote;
      return {
        badge: "ESTIMATE",
        inner:
          rowHtml(s.row) +
          `<p class="price" data-part="embed-quote">Cover this for <b class="mono">${fmtUsd(q.premiumUsdc)}</b> → pays up to <b class="mono pay">${fmtUsd(q.payoutUsdc)}</b> <span class="win">(${esc(EMBED.windowLabel)})</span></p>` +
          `<p class="sub">if ${s.row.symbol} touches ${fmtPrice(s.row.symbol, q.strike)}${q.capped ? " · capped at the per-policy limit" : ""}${s.others > 0 ? ` · +${s.others} more position${s.others === 1 ? "" : "s"} on Liqback` : ""}</p>` +
          cta(link(s.wallet, s.row.symbol, true), "Get cover on Liqback"),
      };
    }
    case "no-liq":
      return {
        badge: null,
        inner:
          rowHtml(s.row) +
          note("Phoenix shows no liquidation price for this position.", "There is no liquidation line to cover. Price-move cover is on Liqback.") +
          cta(link(s.wallet, s.row.symbol, false), "Open on Liqback"),
      };
    case "out-of-range":
      return {
        badge: null,
        inner:
          rowHtml(s.row) +
          (s.reason === "far"
            ? note("Liquidation is too far away for liquidation cover.", "Price-move cover for this position is on Liqback.")
            : note("Too close to liquidation to place cover before it.", "Nothing is offered this near the line.")) +
          cta(link(s.wallet, s.row.symbol, false), "Open on Liqback"),
      };
    case "no-position":
      return {
        badge: null,
        inner:
          note(
            `No open ${s.symbol ? `${s.symbol} perp` : "SOL, BTC or ETH perps"} on Phoenix for ${shortAddr(s.wallet)}.`,
            "When this wallet opens one, its cover shows here.",
          ) + cta(link(s.wallet, s.symbol, false), "Open Liqback"),
      };
    case "no-account":
      return {
        badge: null,
        inner: note(`No Phoenix account for ${shortAddr(s.wallet)}.`, "Check the wallet in the embed link.") + cta("/", "Open Liqback"),
      };
    case "invalid":
      return {
        badge: null,
        inner: note("This embed link has no valid Solana wallet.", "Set wallet= to the trader's 32–44 character public key.") + cta("/", "Open Liqback"),
      };
    case "busy":
      return {
        badge: null,
        inner: note("Phoenix is busy right now.", `This card reloads in ${s.retryAfterSecs}s.`) + cta(link(s.wallet, null, false), "Open Liqback"),
      };
    case "rate-limited":
      return {
        badge: null,
        inner: note("Too many card loads from this connection.", `This card reloads in ${s.retryAfterSecs}s.`) + cta("/", "Open Liqback"),
      };
    case "unavailable":
      return {
        badge: null,
        inner: note("Phoenix can't be read right now.", "This card reloads in 30s.") + cta(link(s.wallet, null, false), "Open Liqback"),
      };
  }
}

/** Seconds after which the card reloads itself, for the states that are a wait. */
export function embedReloadSecs(s: EmbedState): number | null {
  if (s.kind === "busy" || s.kind === "rate-limited") return s.retryAfterSecs;
  if (s.kind === "unavailable") return 30;
  return null;
}

// No color-scheme here, on purpose: a frame whose scheme differs from its host's is given an opaque backdrop
// by the browser, and the card's corners must stay see-through on any host page. Nothing in the card scrolls
// or is a form control, so the only thing the browser draws is selected text, in the card's own colours.
const CSS = `@font-face{font-family:"Space Grotesk";src:url(/embed/fonts/space-grotesk.woff2) format("woff2");font-weight:500 700;font-display:swap}
@font-face{font-family:Inter;src:url(/embed/fonts/inter.woff2) format("woff2");font-weight:400 600;font-display:swap}
@font-face{font-family:"JetBrains Mono";src:url(/embed/fonts/jetbrains-mono.woff2) format("woff2");font-weight:500 700;font-display:swap}
:root{--card:#FAF8F3;--ink:#111111;--ink-2:#525252;--ink-3:#6B645F;--orange:#FF4D00;--orange-hover:#E04300;--green:#059669;--on-orange:#111111}
:root[data-theme=dark]{--card:#252420;--ink:#F4F1EA;--ink-2:#C8C2B6;--ink-3:#A8A196;--orange-hover:#E04300;--green:#34D399}
*{box-sizing:border-box;margin:0;padding:0}
::selection{background:var(--orange);color:var(--on-orange)}
html,body{height:100%;background:transparent}
body{font:400 13px/1.35 Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);overflow:hidden;-webkit-font-smoothing:antialiased}
.card{width:100%;max-width:${EMBED.width}px;height:100%;max-height:${EMBED.height}px;display:flex;flex-direction:column;gap:7px;padding:11px 14px 10px;background:var(--card);border:2px solid var(--ink);border-radius:14px;overflow:hidden}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.brand{display:flex;align-items:center;gap:7px;color:var(--ink);text-decoration:none;font:700 15px/1 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em}
.brand small{font:500 10px/1 "JetBrains Mono",ui-monospace,monospace;color:var(--ink-3);letter-spacing:.06em;text-transform:uppercase}
.badge{font:700 10px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.08em;padding:4px 7px;border-radius:999px;background:var(--orange);color:var(--on-orange);border:1.5px solid var(--ink)}
.mono,.row,.sub,.foot{font-family:"JetBrains Mono",ui-monospace,"SFMono-Regular",monospace}
.row{font-size:12px;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row b{color:var(--ink);font-weight:700}
.price{font:600 15px/1.3 Inter,ui-sans-serif,system-ui,sans-serif}
.price b{font-weight:700;font-size:16px}
.price .pay{color:var(--green)}
.win{color:var(--ink-3);font-weight:500;font-size:12px;white-space:nowrap}
.lead{font:700 15px/1.25 "Space Grotesk",ui-sans-serif,system-ui,sans-serif}
.sub{font-size:11px;color:var(--ink-3);line-height:1.35}
.cta{margin-top:auto;display:flex;align-items:center;justify-content:center;gap:8px;height:38px;border-radius:10px;border:1.5px solid var(--ink);background:var(--orange);color:var(--on-orange);font:700 14px/1 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;text-decoration:none}
.cta:hover{background:var(--orange-hover)}
.cta:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.foot{font-size:9.5px;color:var(--ink-3);letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;

/** The whole card document. Every value from Phoenix or the query is escaped; there is no script. */
export function renderEmbedHtml(s: EmbedState, opts: { theme?: EmbedTheme } = {}): string {
  const theme: EmbedTheme = opts.theme === "dark" ? "dark" : "light";
  const { inner, badge } = body(s);
  const reload = embedReloadSecs(s);
  return [
    "<!DOCTYPE html>",
    `<html lang="en"${theme === "dark" ? ' data-theme="dark"' : ""}>`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="robots" content="noindex">',
    reload ? `<meta http-equiv="refresh" content="${reload}">` : "",
    "<title>Liqback cover</title>",
    `<style>${CSS}</style>`,
    "</head>",
    "<body>",
    `<main class="card" data-part="embed-card" data-state="${s.kind}">`,
    `<header class="top"><a class="brand" href="/" target="_blank" rel="noopener">${logo(22)}<span>${BRAND_NAME}</span><small>liquidation cover</small></a>${
      badge ? `<span class="badge">${badge}</span>` : ""
    }</header>`,
    inner,
    `<p class="foot">${esc(s.kind === "quote" ? EMBED_FOOT_QUOTE : EMBED_FOOT)}</p>`,
    "</main>",
    "</body>",
    "</html>",
  ].join("");
}

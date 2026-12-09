/**
 * Liqback for Phoenix: wallet watch, the pure part. No DOM, no chrome.*, no network.
 *
 * The service worker (background.js) reads the wallet's portfolio from the Liqback site, public and
 * read-only:
 *
 *   GET /api/portfolio?wallet=<wallet>             the site's shared portfolio (src/lib/portfolio.ts):
 *                                                  each open Phoenix mainnet position with its cover
 *                                                  state, liquidation price and distance, and the /embed
 *                                                  card's premium estimate
 *
 * Where the site does not serve that route yet (it answers 404), it reads the two answers it is built
 * from instead and judges the cover state here, by the same rule (a test checks the two agree):
 *
 *   GET /api/phoenix/position?authority=<wallet>   the site's own Phoenix mainnet read of that wallet
 *   GET /api/keeper/state                          the keeper's public pool list (keeper/public.ts)
 *
 * This file turns either into what the badge, the popup and the card on Phoenix show.
 *
 * What "Not covered" can and cannot mean. A cover is bought on Solana devnet by a test wallet, not by
 * the Phoenix wallet, and the keeper publishes pools, not who holds cover in them. Off the site (no
 * policy receipt in this browser), nothing public ties a Phoenix position to a cover. What can be read
 * is whether a cover pool exists at the position's liquidation line, by the site's own join rule
 * (strikeQualifies, src/lib/engine/strikes.ts):
 *
 *   "not-covered"   no open Liqback pool sits at this liquidation line, so no cover there exists
 *   "too-small"     the position's margin is under MIN_MARGIN_USD: Liqback sells no cover on it
 *   "pool-open"     one does; Liqback cannot tell from here whether this trader holds cover in it
 *   "unknown"       the pool list could not be read this time
 *   "covered"       only the site can say this (from the buyer's own receipt); the extension shows it
 *                   if an answer ever carries it
 *
 * Only "not-covered" counts toward the badge. A price-move cover (a trigger a set % from the price,
 * not at the liquidation line) is not matched: such a position still reads "not-covered".
 */
import { SITE_ORIGIN, SYMBOLS, cleanWallet, coverLinkUrl, isSolanaAddress } from "./airbag.js";

/** The least margin cover needs (src/lib/risk/config.ts MIN_COLLATERAL_USD; a test pins it). */
export const MIN_MARGIN_USD = 10;

/** The site's join rule for a liquidation-line pool (src/lib/engine/strikes.ts; a test pins the values to it). */
export const LIQ_BUFFER = 0.005;
export const MAX_STRIKE_GAP = 0.015;

/** Where the service worker keeps the last read, and the positions whose card the trader closed. */
export const WATCH_KEY = "liqbackWatch";
export const DISMISS_KEY = "liqbackDismissed";
export const WATCH_VERSION = 2;
/** At most this many closed cards are remembered (oldest dropped first). */
export const DISMISS_MAX = 50;

/**
 * How often the extension asks. Phoenix allows the Liqback site a few reads a second in all, and the
 * site keeps each wallet's read for 5 s, so the extension stays well under that.
 */
export const REFRESH = Object.freeze({
  /** The badge, in the background. */
  alarmMinutes: 2,
  /** While a phoenix.trade tab is in view, the card asks this often. */
  visibleMs: 20_000,
  /** Never two position reads for one wallet closer than this. */
  minGapMs: 15_000,
  /** The pool list changes slowly: read again when older than this. */
  poolsMaxAgeMs: 60_000,
  /** A read that takes longer than this is dropped. */
  timeoutMs: 8_000,
});

/** Shown on every surface that shows a position. */
export const NETWORK_LINE = "Public Beta · Devnet · test money";
export const READ_LINE = "Position read on Phoenix mainnet, read-only. Cover runs on Solana devnet with test money.";

/** The chips use the site's own labels (src/lib/portfolio.ts PORTFOLIO_LABEL; a root test pins them equal). */
export const STATUS_WORDS = Object.freeze({
  "not-covered": Object.freeze({
    chip: "Not covered",
    sub: "No Liqback cover pool sits at this liquidation line.",
  }),
  "pool-open": Object.freeze({
    chip: "Pool open",
    sub: "A cover pool is open at this line; it may not be yours.",
  }),
  "too-small": Object.freeze({
    chip: "Too small to cover",
    sub: `Cover needs at least $${MIN_MARGIN_USD} of margin.`,
  }),
  unknown: Object.freeze({
    chip: "Cover status unknown",
    sub: "Liqback's pool list did not answer this time. Trying again shortly.",
  }),
  covered: Object.freeze({
    chip: "Covered",
    sub: "Liqback cover for this position is in play.",
  }),
});
export const STATES = Object.freeze(Object.keys(STATUS_WORDS));

/** The site's portfolio for this wallet, or null when it is not an address. */
export function portfolioUrl(wallet) {
  const w = cleanWallet(wallet);
  if (!isSolanaAddress(w)) return null;
  return `${SITE_ORIGIN}/api/portfolio?${new URLSearchParams({ wallet: w }).toString()}`;
}

/** The site's position read for this wallet, or null when it is not an address. */
export function positionsUrl(wallet) {
  const w = cleanWallet(wallet);
  if (!isSolanaAddress(w)) return null;
  return `${SITE_ORIGIN}/api/phoenix/position?${new URLSearchParams({ authority: w }).toString()}`;
}

/** The keeper's public pool list, through the site. */
export function poolsUrl() {
  return `${SITE_ORIGIN}/api/keeper/state`;
}

const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/** One position from the site's answer, with only the fields the extension shows, or null when it is malformed. */
export function cleanPosition(raw, wallet) {
  if (!isObj(raw)) return null;
  const symbol = SYMBOLS.includes(raw.symbol) ? raw.symbol : null;
  const side = raw.side === "long" || raw.side === "short" ? raw.side : null;
  const id = typeof raw.id === "string" && raw.id.length > 0 && raw.id.length <= 120 ? raw.id : null;
  const sizeBase = num(raw.sizeBase);
  const markPrice = num(raw.markPrice);
  if (!symbol || !side || !id || sizeBase === null || !(sizeBase > 0) || markPrice === null || raw.authority !== wallet) return null;
  const liq = num(raw.liqPrice);
  const dist = num(raw.distanceToLiqPct);
  const lev = num(raw.leverage);
  const shared = num(raw.marginShared);
  const margin = num(raw.collateralUsd);
  return {
    id,
    symbol,
    side,
    sizeBase,
    notionalUsd: num(raw.notionalUsd),
    entryPrice: num(raw.entryPrice),
    markPrice,
    leverage: lev !== null && lev > 0 ? lev : null,
    liqPrice: liq !== null && liq > 0 ? liq : null,
    distanceToLiqPct: liq !== null && liq > 0 && dist !== null ? dist : null,
    marginShared: shared !== null && shared > 1 ? shared : null,
    collateralUsd: margin !== null && margin >= 0 ? margin : null,
  };
}

/**
 * The site's answer to the position read: `{ ok: true, positions }`, or `{ ok: false, reason }` with
 * reason "busy" (Phoenix asked to slow down), "down" (no answer) or "refused" (the site said no).
 */
export function readPositionsAnswer(status, body, wallet) {
  if (isObj(body) && body.ok === true && Array.isArray(body.positions) && body.authority === wallet) {
    return { ok: true, positions: body.positions.map((p) => cleanPosition(p, wallet)).filter(Boolean) };
  }
  if (status === 429 || status === 502 || (isObj(body) && body.retrying === true)) return { ok: false, reason: "busy" };
  if (status === 400) return { ok: false, reason: "refused" };
  return { ok: false, reason: "down" };
}

/**
 * The open pools in the keeper's answer: not a demo pool, not touched, not resolved, window not over.
 * A pool the keeper pulled its own liquidity from still counts: cover bought in it still pays.
 */
export function readPoolsAnswer(body) {
  if (!isObj(body) || !Array.isArray(body.markets)) return { ok: false, pools: [] };
  const now = num(body.now);
  if (now === null) return { ok: false, pools: [] };
  const pools = [];
  for (const m of body.markets) {
    if (!isObj(m) || m.demo !== false || m.resolved || m.touch) continue;
    const strike = num(m.strike);
    const endTs = num(m.endTs);
    if (!SYMBOLS.includes(m.symbol) || (m.dir !== "UP" && m.dir !== "DN") || strike === null || endTs === null || endTs <= now) continue;
    pools.push({ symbol: m.symbol, dir: m.dir, strike, endTs });
  }
  return { ok: true, pools };
}

/** A long is covered by a pool that pays when the price goes down, a short by one that pays when it goes up. */
export const dirForSide = (side) => (side === "long" ? "DN" : "UP");

/** The site's rule: a pool's strike serves a liquidation line when it sits 0.5% to 1.5% on the safe side of it. */
export function strikeQualifies(side, liqPrice, strike) {
  const lo = side === "long" ? liqPrice * (1 + LIQ_BUFFER) : liqPrice * (1 - MAX_STRIKE_GAP);
  const hi = side === "long" ? liqPrice * (1 + MAX_STRIKE_GAP) : liqPrice * (1 - LIQ_BUFFER);
  return strike >= lo - 1e-9 && strike <= hi + 1e-9;
}

/** Whether a position's margin is under what cover needs (an unknown margin is not judged), as on the site. */
export function isTooSmall(position) {
  return typeof position.collateralUsd === "number" && position.collateralUsd < MIN_MARGIN_USD;
}

/** "not-covered", "pool-open", "too-small" or "unknown" (see the top of this file). */
export function coverStatus(position, poolsRead) {
  if (isTooSmall(position)) return "too-small";
  if (!poolsRead || !poolsRead.ok) return "unknown";
  if (position.liqPrice === null) return "not-covered";
  const dir = dirForSide(position.side);
  const hit = poolsRead.pools.some((p) => p.symbol === position.symbol && p.dir === dir && strikeQualifies(position.side, position.liqPrice, p.strike));
  return hit ? "pool-open" : "not-covered";
}

/** The fallback's items: each position with its state judged here, and no estimate. */
export function itemsFromReads(positionsRead, poolsRead) {
  if (!positionsRead || !positionsRead.ok) return { ok: false, reason: positionsRead?.reason ?? "down" };
  return { ok: true, items: positionsRead.positions.map((position) => ({ position, status: coverStatus(position, poolsRead), estimate: null })) };
}

/** One row of the site's portfolio, cleaned like a position, or null when it is malformed. */
export function cleanPortfolioRow(raw, wallet) {
  if (!isObj(raw) || !STATES.includes(raw.state)) return null;
  const position = cleanPosition(
    {
      ...raw,
      authority: wallet,
      distanceToLiqPct: raw.liqAwayPct,
      marginShared: raw.marginShared,
    },
    wallet,
  );
  if (!position) return null;
  let estimate = null;
  const e = raw.estimate;
  if (isObj(e) && num(e.premiumUsdc) !== null && e.premiumUsdc > 0 && num(e.payoutUsdc) !== null && e.payoutUsdc > 0) {
    estimate = { premiumUsdc: e.premiumUsdc, payoutUsdc: e.payoutUsdc, window: typeof e.window === "string" ? e.window.slice(0, 20) : "1h window" };
  }
  return { position, status: raw.state, estimate };
}

/**
 * The site's GET /api/portfolio answer: `{ ok: true, items }`, or `{ ok: false, reason }`. Reason
 * "missing" (404) means the site does not serve the route yet: the service worker then reads the two
 * answers it is built from.
 */
export function readPortfolioAnswer(status, body, wallet) {
  if (status === 404) return { ok: false, reason: "missing" };
  if (isObj(body) && body.ok === true && Array.isArray(body.rows) && body.authority === wallet) {
    return { ok: true, items: body.rows.map((r) => cleanPortfolioRow(r, wallet)).filter(Boolean) };
  }
  if (status === 429 || status === 502 || (isObj(body) && body.retrying === true)) return { ok: false, reason: "busy" };
  if (status === 400) return { ok: false, reason: "refused" };
  return { ok: false, reason: "down" };
}

/** "$3.10 (estimate) · 1h window · test money", word for word as the site's Portfolio rows. */
export function estimateText(estimate) {
  return estimate ? `$${estimate.premiumUsdc.toFixed(2)} (estimate) · ${estimate.window} · test money` : null;
}

/**
 * The notification line, as on the site (src/lib/portfolio.ts nudgeLine): "2 open positions not
 * covered · Cover from $3.10 (estimate) · 1 too small", the figure only when one was quoted; when every
 * position is under the margin cover needs, "3 open positions · all under the $10 margin cover needs."
 */
export function nudgeLine(uncovered, cheapest, tooSmall = 0, total = null) {
  if (!(uncovered > 0)) {
    if (!(tooSmall > 0) || (total !== null && total !== tooSmall)) return null;
    return tooSmall === 1
      ? `1 open position · under the $${MIN_MARGIN_USD} margin cover needs.`
      : `${tooSmall} open positions · all under the $${MIN_MARGIN_USD} margin cover needs.`;
  }
  const head = `${uncovered} open position${uncovered === 1 ? "" : "s"} not covered`;
  const line = cheapest ? `${head} · Cover from $${cheapest.premiumUsdc.toFixed(2)} (estimate)` : head;
  return tooSmall > 0 ? `${line} · ${tooSmall} too small` : line;
}

const DECIMALS = { SOL: 2, ETH: 2, BTC: 0 };

/** "$56.22", "$43,591", in the market's own precision. */
export function formatUsd(symbol, n) {
  const d = DECIMALS[symbol] ?? 2;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

/** "64.88 SOL", "0.0004 BTC": a size without trailing zeros, at most 6 decimals. */
export function formatSize(symbol, n) {
  return `${Number(n.toFixed(6)).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${symbol}`;
}

const usd2 = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * "size $19.01 · margin $2.21": the position's size in dollars (Phoenix notional) and its margin when
 * known, labelled as on the site (src/lib/portfolio.ts sizeLabel); "size 0.0004 BTC" when Phoenix gave
 * no dollar figure. Shared collateral has no margin of its own, so none is shown for it.
 */
export function sizeText(position) {
  const usd = position.notionalUsd;
  const m = position.collateralUsd;
  const margin = typeof m === "number" && Number.isFinite(m) && m >= 0 && !(position.marginShared > 1) ? ` · margin ${usd2(m)}` : "";
  return usd !== null && usd > 0 ? `size ${usd2(usd)}${margin}` : `size ${formatSize(position.symbol, position.sizeBase)}${margin}`;
}

/** What "Too small to cover" means for one position, as on the site (src/lib/portfolio.ts tooSmallNote). */
export function tooSmallText(position) {
  const m = typeof position.collateralUsd === "number" ? Math.max(0, position.collateralUsd) : 0;
  return `Margin ${usd2(m)} · cover needs at least $${MIN_MARGIN_USD} of margin.`;
}

/** The words for one position, ready to put on screen (the content script draws text only). */
export function describePosition(position, wallet, status, estimate = null) {
  const lev = position.leverage !== null ? ` · ${position.leverage >= 10 ? position.leverage.toFixed(0) : position.leverage.toFixed(1)}x` : "";
  const liqText =
    position.liqPrice === null
      ? "No liquidation price from Phoenix (shared margin or far away). Price-move cover is on Liqback."
      : `Liquidation ${formatUsd(position.symbol, position.liqPrice)}${position.distanceToLiqPct !== null ? ` · ${position.distanceToLiqPct.toFixed(1)}% away` : ""}`;
  return {
    id: position.id,
    symbol: position.symbol,
    side: position.side,
    status,
    title: `${position.symbol} ${position.side}${lev}`,
    size: sizeText(position),
    liqText,
    chip: STATUS_WORDS[status].chip,
    sub: status === "too-small" ? tooSmallText(position) : STATUS_WORDS[status].sub,
    // A position cover is not sold on is never priced.
    premiumUsdc: status !== "covered" && status !== "too-small" && estimate ? estimate.premiumUsdc : null,
    estimateText: status !== "covered" && status !== "too-small" ? estimateText(estimate) : null,
    // No cover link for a position cover is not sold on: it would only lead to a refusal.
    coverUrl: status === "too-small" ? null : coverLinkUrl({ wallet, symbol: position.symbol, window: "1h" }),
    dismissKey: dismissKey(position),
  };
}

/** A closed card stays closed for this position; a new position in the same market (new entry) shows again. */
export function dismissKey(position) {
  return `${position.id}@${position.entryPrice ?? ""}`;
}

/** "", "1" … "9", "9+": the badge shows uncovered positions only. */
export function badgeText(uncovered) {
  if (!(uncovered > 0)) return "";
  return uncovered > 9 ? "9+" : String(uncovered);
}

/** The toolbar button's tooltip. */
export function badgeTitle(watch) {
  const base = `Liqback for Phoenix · ${NETWORK_LINE}`;
  if (!watch || !watch.wallet) return base;
  if (!watch.ok) return `${base} · Phoenix not read just now`;
  const n = watch.uncovered;
  if (watch.entries.length === 0) return `${base} · No open Phoenix positions`;
  return `${base} · ${n === 0 ? "No position reads Not covered" : `${n} position${n === 1 ? "" : "s"} not covered`}`;
}

/**
 * What is stored after a read: the wallet, when, whether Phoenix answered, and each position with its
 * words. `previous` is kept on a failed read (marked stale) so a busy moment does not blank the list.
 */
export function buildWatch({ wallet, at, read, previous = null }) {
  const w = cleanWallet(wallet);
  const empty = { v: WATCH_VERSION, at, reason: null, stale: false, entries: [], uncovered: 0, tooSmall: 0, cheapest: null, nudge: null };
  if (!isSolanaAddress(w)) return { ...empty, wallet: "", ok: true };
  if (!read || !read.ok) {
    const reason = read?.reason ?? "down";
    if (previous && previous.wallet === w && previous.ok) return { ...previous, at, stale: true, reason };
    return { ...empty, wallet: w, ok: false, reason };
  }
  const entries = read.items.map(({ position, status, estimate }) => describePosition(position, w, status, estimate));
  // Not covered first, then the closest to liquidation (the site's order).
  const order = { "not-covered": 0, unknown: 1, "pool-open": 2, covered: 3, "too-small": 4 };
  const dist = new Map(read.items.map(({ position }) => [position.id, position.distanceToLiqPct ?? Infinity]));
  entries.sort((a, b) => order[a.status] - order[b.status] || dist.get(a.id) - dist.get(b.id));
  const open = entries.filter((e) => e.status === "not-covered");
  let cheapest = null;
  for (const e of open) if (e.premiumUsdc !== null && (!cheapest || e.premiumUsdc < cheapest.premiumUsdc)) cheapest = { symbol: e.symbol, premiumUsdc: e.premiumUsdc };
  const small = entries.filter((e) => e.status === "too-small").length;
  return { ...empty, wallet: w, ok: true, entries, uncovered: open.length, tooSmall: small, cheapest, nudge: nudgeLine(open.length, cheapest, small, entries.length) };
}

/** A stored watch read back, or null when it is not one this version wrote. */
export function readWatch(raw) {
  if (!isObj(raw) || raw.v !== WATCH_VERSION || typeof raw.wallet !== "string" || !Array.isArray(raw.entries)) return null;
  return raw;
}

/** The remembered closed cards, newest last, as a clean list of strings. */
export function readDismissed(raw) {
  return Array.isArray(raw) ? raw.filter((k) => typeof k === "string" && k.length <= 200).slice(-DISMISS_MAX) : [];
}

export function addDismissed(list, key) {
  return [...readDismissed(list).filter((k) => k !== key), key].slice(-DISMISS_MAX);
}

/**
 * What the pill and the card on Phoenix show, worked out in the service worker (background.js) and sent to
 * the content script, so the page's script imports no file and none has to be web-accessible to Phoenix.
 */
export function cardView(watch, pathSymbol, dismissed) {
  const uncovered = watch && watch.ok && Number.isInteger(watch.uncovered) ? watch.uncovered : 0;
  return { uncovered, badge: badgeText(uncovered), entry: pickCardEntry(watch, pathSymbol, dismissed) };
}

/**
 * The position the card on Phoenix shows: on a market page, that market's position (any status);
 * elsewhere, the first one that reads Not covered. Never one whose card the trader closed.
 */
export function pickCardEntry(watch, pathSymbol, dismissed) {
  if (!watch || !watch.ok || !Array.isArray(watch.entries)) return null;
  const closed = new Set(readDismissed(dismissed));
  const open = watch.entries.filter((e) => !closed.has(e.dismissKey));
  if (pathSymbol) {
    const here = open.find((e) => e.symbol === pathSymbol);
    if (here) return here;
  }
  return open.find((e) => e.status === "not-covered") ?? null;
}

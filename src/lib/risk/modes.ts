/**
 * What each risk mode does to a sale and a pool (PAUSE_REDUCTION_SPEC §4.2, design P3e; flag
 * RISK_MODES_V2). Pure: the keeper (keeper/core.ts, keeper/pull.ts), the buy page and the replay
 * engine (scripts/lib/regime-replay.ts) all read these, so the page says what the keeper enforces.
 * The mode itself is decided in keeper/halt.ts (`nextModeMark`, `modeFor`) and published per asset on
 * `/state` (`risk[symbol].mode`).
 *
 *   NORMAL    everything; the 1% halt zone
 *   ELEVATED  no live 24h cover (as today); a 1.5% halt/pull zone
 *   SURGE     1-hour cover only, strikes at least 4% away, ×1.15 price, one-third size; a 2.5% zone
 *   HARD      nothing sells, every pool is pulled (today's CRISIS)
 *
 * Demo (`:D`) pools are exempt, as from every REGIME_BACKTEST §5 rule. With the flag off no mode is
 * published and none of this applies: every rule is exactly today's.
 */
import { DURATION_LABEL, LIQ_BUFFER, MOVE_OPTIONS, type MovePct } from "../engine/strikes";
import type { AssetRisk, DurationPreset, Regime, RiskMode, Sym } from "../types";
import { RISK, RISK_MODES } from "./config";

export type { RiskMode };

/** The order of severity. */
export const MODE_RANK: Record<RiskMode, number> = { NORMAL: 0, ELEVATED: 1, SURGE: 2, HARD: 3 };

/** The regime the older readers (Guardian, the banner, /api/health) see for a mode: SURGE still sells, like ELEVATED. */
export function regimeOfMode(mode: RiskMode | null | undefined): Regime | null {
  if (mode == null) return null;
  return mode === "HARD" ? "CRISIS" : mode === "NORMAL" ? "NORMAL" : "ELEVATED";
}

/**
 * The halt/pull zone of a live pool in this mode, % of the strike: the wider of `haltPct` (HALT_PCT,
 * never under 1%) and the mode's (1.5% ELEVATED, 2.5% SURGE). It only ever widens the zone.
 */
export function modeHaltPct(mode: RiskMode | null | undefined, haltPct: number = RISK.HALT_ZONE_PCT): number {
  const floor = Math.max(RISK.HALT_ZONE_PCT, Number.isFinite(haltPct) ? haltPct : RISK.HALT_ZONE_PCT);
  if (mode === "SURGE") return Math.max(floor, RISK_MODES.SURGE_HALT_PCT);
  if (mode === "ELEVATED") return Math.max(floor, RISK_MODES.ELEVATED_HALT_PCT);
  return floor;
}

/** The fast-market premium on a live pool's seed price and the page's model floor: ×1.15 in SURGE, else 1. */
export const modePriceMult = (mode: RiskMode | null | undefined, demo = false): number =>
  !demo && mode === "SURGE" ? RISK_MODES.SURGE_PRICE_MULT : 1;

/** The share of the usual max payout one cover may have: one-third in SURGE, else all of it. */
export const modeSizeFrac = (mode: RiskMode | null | undefined, demo = false): number =>
  !demo && mode === "SURGE" ? RISK_MODES.SURGE_SIZE_FRAC : 1;

/** The most one cover pays in this mode: `capUsdc` × modeSizeFrac, down to the cent. */
export const modePayoutCap = (capUsdc: number, mode: RiskMode | null | undefined, demo = false): number =>
  Math.floor(capUsdc * modeSizeFrac(mode, demo) * 100) / 100;

/** The windows SURGE sells (the 1-hour one). */
export const surgeProducts = (): readonly DurationPreset[] => RISK_MODES.SURGE_PRODUCTS;

/** A strike's distance from the live price, as a fraction of the price (the spec's "strike ≥ 4% from spot"). */
export function spotDistance(spot: number, strike: number): number | null {
  if (!(spot > 0) || !(strike > 0)) return null;
  return Math.abs(spot - strike) / spot;
}

/** SURGE's nearest strike, fraction of the price: 4%, and at least twice the window's normal minimum. */
export function surgeMinStrike(normalMin: number): number {
  return Math.max(RISK_MODES.SURGE_MIN_STRIKE_PCT / 100, 2 * (Number.isFinite(normalMin) ? normalMin : 0));
}

/** The price-move presets SURGE still sells (5% and 8%: the presets at least SURGE_MIN_STRIKE_PCT away). */
export const SURGE_MOVE_OPTIONS: readonly MovePct[] = MOVE_OPTIONS.filter((m) => m >= RISK_MODES.SURGE_MIN_STRIKE_PCT);

/** The words that open every SURGE refusal and the SURGE card (spec §4.5 item 2). */
export const SURGE_CARD_COPY =
  "Markets are fast, so cover is on surge terms: 1-hour windows, strikes at least 4% away, smaller size, price includes a fast-market premium.";

/** The short form for a chip: "Surge pricing: 60-min cover only, strikes ≥4%". */
export const SURGE_CHIP = `Surge pricing: 60-min cover only, strikes ≥${RISK_MODES.SURGE_MIN_STRIKE_PCT}%`;

/**
 * Why SURGE refuses this cover, or null when it may sell (or the mode is not SURGE, or the pool is demo):
 * a window other than 1 hour, or a strike nearer than SURGE's minimum to the live price.
 */
export function surgeSaleBlocker(
  symbol: string,
  mode: RiskMode | null | undefined,
  a: { duration: DurationPreset; demo: boolean; spot: number | null; strike: number | null; normalMinStrike?: number },
): string | null {
  if (mode !== "SURGE" || a.demo) return null;
  const window = surgeWindowBlocker(symbol, mode, a.duration, a.demo);
  if (window) return window;
  const dist = a.spot != null && a.strike != null ? spotDistance(a.spot, a.strike) : null;
  const min = surgeMinStrike(a.normalMinStrike ?? RISK.HALT_ZONE_PCT / 100);
  if (dist == null || dist < min - 1e-9) {
    return `${symbol} is on surge terms, so a trigger must sit at least ${Math.round(min * 1000) / 10}% from the live price${dist != null ? ` (this one is ${(dist * 100).toFixed(1)}%)` : ""}. ${SURGE_CARD_COPY}`;
  }
  return null;
}

/** SURGE's window rule alone (checked before anything costly): the refusal for a window other than 1 hour, or null. */
export function surgeWindowBlocker(symbol: string, mode: RiskMode | null | undefined, duration: DurationPreset, demo: boolean): string | null {
  if (mode !== "SURGE" || demo) return null;
  if (RISK_MODES.SURGE_PRODUCTS.includes(duration as (typeof RISK_MODES.SURGE_PRODUCTS)[number])) return null;
  return `${symbol} is on surge terms, so only 1-hour cover sells right now, not ${DURATION_LABEL[duration]}. ${SURGE_CARD_COPY}`;
}

/** The refusal for a quote over SURGE's one-third size. */
export const surgeSizeRefusal = (symbol: string, capUsdc: number): string =>
  `${symbol} is on surge terms, so one cover pays at most ${capUsdc} USDC right now. ${SURGE_CARD_COPY}`;

/**
 * The buy page under SURGE (spec §4.5 item 1): the window a live position is sold in. SURGE sells the
 * 1-hour window only, so another pick reads as 1 hour while SURGE lasts and comes back after it.
 */
export function modeDuration(picked: DurationPreset, mode: RiskMode | null | undefined, demo = false): DurationPreset {
  if (mode !== "SURGE" || demo) return picked;
  const ok = RISK_MODES.SURGE_PRODUCTS as readonly DurationPreset[];
  return ok.includes(picked) ? picked : ok[0];
}

/** The trigger presets a live position keeps in this mode: SURGE keeps those at least 4% from the price. */
export function modeMoveChoices(choices: readonly MovePct[], mode: RiskMode | null | undefined, demo = false): MovePct[] {
  if (mode !== "SURGE" || demo) return [...choices];
  return choices.filter((m) => m >= RISK_MODES.SURGE_MIN_STRIKE_PCT);
}

/**
 * Whether the liquidation line can be a live position's trigger in this mode: in SURGE only when the
 * pool's strike (up to LIQ_BUFFER inside the line) would still sit 4% from the price.
 */
export function modeLiqOk(liqDist: number | null, mode: RiskMode | null | undefined, demo = false): boolean {
  if (mode !== "SURGE" || demo) return true;
  return liqDist != null && liqDist - LIQ_BUFFER >= RISK_MODES.SURGE_MIN_STRIKE_PCT / 100 - 1e-9;
}

const ASSETS: readonly Sym[] = ["SOL", "BTC", "ETH"];

/** An asset sells no new cover: HARD with RISK_MODES_V2, a CRISIS regime without it. */
export const assetPaused = (r: AssetRisk | undefined): boolean => r?.mode?.mode === "HARD" || r?.regime === "CRISIS";

/**
 * Spec §4.5 item 4: while a live position's asset is paused, the card names the assets that still sell
 * cover (no auto-switch). Only an asset the keeper has measured (a regime on /state) and whose price is
 * fresh (`fresh`) is named; null when the asset is not paused or nothing else is open.
 */
export function openAssetsLine(symbol: Sym, risk: Partial<Record<Sym, AssetRisk>> | undefined, fresh: (s: Sym) => boolean): string | null {
  if (!assetPaused(risk?.[symbol])) return null;
  const open = ASSETS.filter((s) => s !== symbol && risk?.[s]?.regime != null && !assetPaused(risk[s]) && fresh(s));
  if (open.length === 0) return null;
  return `${open.join(" and ")} cover is open right now: load a position on ${open.length > 1 ? "either" : "it"} to get covered.`;
}

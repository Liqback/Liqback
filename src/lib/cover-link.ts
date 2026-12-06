/**
 * The cover link: `/?wallet=<Phoenix wallet>&symbol=SOL&autostart=1`, optionally `&window=1h`.
 *
 * It opens the existing paste flow on that wallet (read-only), picks the position of `symbol`, and
 * brings the quote on screen. `autostart=1` only puts keyboard focus on the Activate key: the trader
 * still taps it. `window` picks the cover window (Replay's link opens on 1h, the window its costs are
 * modelled on). Nothing here ever buys.
 */
import { DURATIONS } from "./engine/strikes";
import { SYMBOLS, type DurationPreset, type Sym } from "./types";

export interface CoverLink {
  /** As given (trimmed, at most 64 characters). The paste flow refuses one that is not an address. */
  wallet: string;
  symbol: Sym | null;
  autostart: boolean;
  /** The cover window to open on, or null for the page's own default. */
  window: DurationPreset | null;
}

/** SOL / BTC / ETH in any case, else null. */
export function linkSymbol(raw: string | null | undefined): Sym | null {
  const s = (raw ?? "").trim().toUpperCase();
  return (SYMBOLS as string[]).includes(s) ? (s as Sym) : null;
}

/** 5m / 15m / 1h / 24h in any case, else null. */
export function linkWindow(raw: string | null | undefined): DurationPreset | null {
  const w = (raw ?? "").trim().toLowerCase();
  return (DURATIONS as string[]).includes(w) ? (w as DurationPreset) : null;
}

/** The link in a query string, or null when it names no wallet. */
export function parseCoverLink(search: string | URLSearchParams): CoverLink | null {
  const q = typeof search === "string" ? new URLSearchParams(search) : search;
  const wallet = (q.get("wallet") ?? "").trim().slice(0, 64);
  if (!wallet) return null;
  return { wallet, symbol: linkSymbol(q.get("symbol")), autostart: q.get("autostart") === "1", window: linkWindow(q.get("window")) };
}

/** `/?wallet=…&symbol=…&autostart=1&window=…`, relative unless an origin is given. */
export function coverLinkHref(
  link: { wallet: string; symbol?: Sym | null; autostart?: boolean; window?: DurationPreset | null },
  origin = "",
): string {
  const q = new URLSearchParams({ wallet: link.wallet });
  if (link.symbol) q.set("symbol", link.symbol);
  if (link.autostart) q.set("autostart", "1");
  if (link.window) q.set("window", link.window);
  return `${origin}/?${q.toString()}`;
}

/** The position a link points at: the first one of its symbol, or null when there is none. */
export function linkedPositionId<T extends { id: string; symbol: Sym }>(positions: readonly T[], symbol: Sym | null): string | null {
  if (!symbol) return null;
  return positions.find((p) => p.symbol === symbol)?.id ?? null;
}

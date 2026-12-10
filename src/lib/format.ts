import type { Side, Sym } from "./types";

const PRICE_DECIMALS: Record<Sym, number> = { SOL: 2, BTC: 0, ETH: 1 };

export function fmtPrice(symbol: Sym, px: number | null | undefined, extra = 0): string {
  if (px == null || !Number.isFinite(px)) return "—";
  const d = PRICE_DECIMALS[symbol] + extra;
  return `$${px.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

/** A chart gridline's price: the asset's usual decimals, or more when the gridline step needs them (a $0.025 step on SOL). */
export function fmtTick(symbol: Sym, px: number, stepDecimals: number): string {
  return fmtPrice(symbol, px, Math.max(0, stepDecimals - PRICE_DECIMALS[symbol]));
}

export function fmtUsd(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "−" : "";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function fmtNum(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtPct(v: number | null | undefined, decimals = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(decimals)}%`;
}

export const fmtLeverage = (lev: number): string =>
  !Number.isFinite(lev)
    ? "—"
    : lev > 0 && lev < 0.05
      ? "<0.1x" // a small perp on a large cross-margin account
      : `${lev >= 10 ? Math.round(lev) : Math.round(lev * 10) / 10}x`;

export const rawToUsdc = (raw: number): number => raw / 1_000_000;
export const usdcToRaw = (usdc: number): number => Math.round(usdc * 1_000_000);

export function shortAddr(addr: string | null | undefined, n = 4): string {
  if (!addr) return "—";
  return addr.length <= n * 2 + 1 ? addr : `${addr.slice(0, n)}…${addr.slice(-n)}`;
}

/** mm:ss (or h:mm:ss) countdown. */
export function fmtCountdown(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
}

export function fmtClock(tsSecs: number): string {
  return new Date(tsSecs * 1000).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/** "7:52 AM CST": a wall-clock time in Chicago, the zone the site and the keeper's copy use. */
export function fmtCstClock(tsSecs: number): string {
  return new Date(tsSecs * 1000).toLocaleTimeString("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/** "4:37 PM CST, Dec 6": a time with its zone and date, for a reader who may be elsewhere or later. */
export function fmtCstDateTime(tsSecs: number): string {
  const day = new Date(tsSecs * 1000).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" });
  return `${fmtCstClock(tsSecs)}, ${day}`;
}

export function fmtAgo(tsSecs: number, nowSecs = Date.now() / 1000): string {
  const d = Math.max(0, Math.floor(nowSecs - tsSecs));
  if (d < 10) return "Just now";
  if (d < 60) return `${d}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86_400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86_400)}d ago`;
}

/**
 * Serial pill, e.g. S/N: LQ-SOL-25X. Display only. The leverage is written as the position card heads it
 * (fmtLeverage: 7.8x stays 7.8X, 25x is 25X), so the pill never disagrees with the heading beside it.
 * No leverage on record (cross margin's NaN): the symbol alone.
 */
export function serial(symbol: Sym, leverage: number): string {
  return Number.isFinite(leverage) ? `S/N: LQ-${symbol}-${fmtLeverage(leverage).toUpperCase()}` : `S/N: LQ-${symbol}`;
}

export const sideLabel = (side: Side): string => (side === "long" ? "Long" : "Short");

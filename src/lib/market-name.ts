/**
 * Cover-pool market names. pm-AMM names are 1..64 bytes, so the whole policy
 * definition is packed into the name and is recoverable from chain alone:
 *
 *   ABG:{SYM}:{DN|UP}:{K}:{endTs}[:D]
 *   ABG:SOL:DN:67.5900:1765238400
 *
 * `:D` marks a demo pool: the badged wick simulator may record a touch on it.
 * Real pools (no suffix) are resolved from recorded Phoenix/Pyth prices only.
 */
import type { Dir, Sym } from "./types";

export const NAME_PREFIX = "ABG";
export const MAX_NAME_BYTES = 64;
const STRIKE_DECIMALS = 4;

export interface CoverMarketName {
  symbol: Sym;
  dir: Dir;
  strike: number;
  /** Unix seconds. The on-chain account's endTs is authoritative; this is the label. */
  endTs: number;
  demo: boolean;
}

const SYMS = new Set<string>(["SOL", "BTC", "ETH"]);

export function formatStrike(strike: number): string {
  return strike.toFixed(STRIKE_DECIMALS);
}

export function encodeMarketName(m: CoverMarketName): string {
  if (!SYMS.has(m.symbol)) throw new Error(`unsupported symbol ${m.symbol}`);
  if (m.dir !== "DN" && m.dir !== "UP") throw new Error(`bad direction ${m.dir}`);
  if (!Number.isFinite(m.strike) || m.strike <= 0) throw new Error(`bad strike ${m.strike}`);
  if (!Number.isInteger(m.endTs) || m.endTs <= 0) throw new Error(`bad endTs ${m.endTs}`);
  const name = [NAME_PREFIX, m.symbol, m.dir, formatStrike(m.strike), String(m.endTs)]
    .concat(m.demo ? ["D"] : [])
    .join(":");
  const bytes = new TextEncoder().encode(name).length;
  if (bytes < 1 || bytes > MAX_NAME_BYTES) throw new Error(`name is ${bytes} bytes (max 64)`);
  return name;
}

export function decodeMarketName(name: string): CoverMarketName | null {
  const parts = name.split(":");
  if (parts.length !== 5 && parts.length !== 6) return null;
  const [prefix, symbol, dir, k, end, flag] = parts;
  if (prefix !== NAME_PREFIX) return null;
  if (!SYMS.has(symbol)) return null;
  if (dir !== "DN" && dir !== "UP") return null;
  if (!/^\d+\.\d{4}$/.test(k)) return null;
  if (!/^\d+$/.test(end)) return null;
  if (parts.length === 6 && flag !== "D") return null;
  const strike = Number(k);
  const endTs = Number(end);
  if (!(strike > 0) || !(endTs > 0)) return null;
  return { symbol: symbol as Sym, dir, strike, endTs, demo: flag === "D" };
}

/** MarketAccount.name is a zero-padded byte array. */
export function nameFromBytes(bytes: number[] | Uint8Array | string): string {
  if (typeof bytes === "string") return bytes;
  const arr = Array.from(bytes);
  const end = arr.indexOf(0);
  return new TextDecoder().decode(Uint8Array.from(end === -1 ? arr : arr.slice(0, end)));
}

/** Human question for a pool, e.g. "Will SOL touch $67.59 before 14:05:00?" */
export function describeMarket(m: CoverMarketName): string {
  return `Will ${m.symbol} touch $${m.strike} before ${new Date(m.endTs * 1000).toISOString()}?`;
}

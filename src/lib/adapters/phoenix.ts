/**
 * Thin fetch adapter for Phoenix's public perp REST API (mainnet, read-only,
 * no auth, works from US IPs). We deliberately do NOT use @ellipsis-labs/rise.
 *
 * Live responses use `{ value, decimals, ui }` objects for margin/price
 * fields, `liquidationPrice.ui === "-1"` means "no boundary", and leverage is
 * not a field: leverage = notional / collateral.
 */
import type { PerpPosition, Side, Sym } from "../types";
import { SYMBOLS } from "../types";
import { distanceToLiqPct } from "../engine/liq";

export type UiNum = { ui?: string; value?: number | string; decimals?: number } | string | number;

export const ui = (x: UiNum | null | undefined): number => {
  if (x == null) return NaN;
  if (typeof x === "number") return x;
  if (typeof x === "string") return Number(x);
  if (x.ui != null) return Number(x.ui);
  return Number(x.value) / 10 ** (x.decimals ?? 0);
};

export interface PhoenixStats {
  symbol: string;
  timestamp_ms: string | number;
  mark_price: number;
  oracle_price: number;
}

export interface PhoenixTraderPosition {
  symbol: string;
  basePositionLots: string;
  entryPriceUsd?: string;
  [k: string]: unknown;
}

export interface PhoenixSubaccount {
  collateral?: string | number;
  positions?: PhoenixTraderPosition[];
  margin?: {
    effectiveCollateral?: UiNum;
    portfolioValue?: UiNum;
    unrealizedPnl?: UiNum;
    positions?: Record<
      string,
      { liquidationPrice?: UiNum; unrealizedPnl?: UiNum; positionValue?: UiNum; [k: string]: unknown }
    >;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

export interface PhoenixTraderState {
  snapshot?: { subaccounts?: PhoenixSubaccount[] };
  subaccounts?: PhoenixSubaccount[];
  [k: string]: unknown;
}

export interface PhoenixMarketMeta {
  symbol: string;
  baseLotsDecimals?: number;
  tickSize?: number;
}

const isSym = (s: string): s is Sym => (SYMBOLS as string[]).includes(s);

/**
 * Map a raw trader-state response to insurable positions (SOL/BTC/ETH only).
 * `prices` supplies the live mark/oracle used for notional and leverage.
 */
export function parseTraderState(
  authority: string,
  state: PhoenixTraderState,
  markets: PhoenixMarketMeta[],
  prices: Partial<Record<Sym, { mark: number; oracle: number }>>,
): PerpPosition[] {
  const subs = state.snapshot?.subaccounts ?? state.subaccounts ?? [];
  const meta = new Map(markets.map((m) => [m.symbol, m]));
  const out: PerpPosition[] = [];

  subs.forEach((sa, saIndex) => {
    // Everything open on this subaccount, in any market: they all draw on one collateral.
    const open = (sa.positions ?? []).filter((p) => {
      const n = Number(p.basePositionLots);
      return Number.isFinite(n) && n !== 0;
    });
    const shared = open.length;
    // The account's notional, only when Phoenix values every one of them. A partial sum would
    // understate the leverage, so it is not used.
    const values = open.map((p) => Math.abs(ui(sa.margin?.positions?.[p.symbol]?.positionValue as UiNum | undefined)));
    const accountNotional = shared > 1 && values.every((v) => Number.isFinite(v)) ? values.reduce((t, v) => t + v, 0) : null;

    for (const p of sa.positions ?? []) {
      if (!isSym(p.symbol)) continue;
      const lots = Number(p.basePositionLots);
      if (!Number.isFinite(lots) || lots === 0) continue;
      const px = prices[p.symbol];
      if (!px) continue;

      const side: Side = lots > 0 ? "long" : "short";
      const sizeBase = Math.abs(lots) / 10 ** (meta.get(p.symbol)?.baseLotsDecimals ?? 0);
      const notionalUsd = sizeBase * px.mark;
      const collateral =
        ui(sa.margin?.effectiveCollateral) || Number(sa.collateral ?? 0) / 1e6 || 0;
      const accountLeverage = accountNotional != null && collateral > 0 ? accountNotional / collateral : null;
      const liq = ui(sa.margin?.positions?.[p.symbol]?.liquidationPrice);
      const liqPrice = !Number.isFinite(liq) || liq < 0 ? null : liq;
      const entryPrice = Number(p.entryPriceUsd ?? NaN);
      const pnlField = ui(sa.margin?.positions?.[p.symbol]?.unrealizedPnl);
      const pnl = Number.isFinite(pnlField)
        ? pnlField
        : Number.isFinite(entryPrice)
          ? sizeBase * (px.mark - entryPrice) * (side === "long" ? 1 : -1)
          : 0;

      out.push({
        id: `${authority}:${saIndex}:${p.symbol}`,
        source: "phoenix-live",
        authority,
        symbol: p.symbol,
        side,
        sizeBase,
        notionalUsd,
        entryPrice,
        markPrice: px.mark,
        oraclePrice: px.oracle,
        leverage: collateral > 0 ? (accountLeverage ?? notionalUsd / collateral) : 0,
        collateralUsd: collateral,
        liqPrice,
        distanceToLiqPct: distanceToLiqPct(side, px.mark, liqPrice),
        unrealizedPnlUsd: pnl,
        // One small perp on a 70-position account used to read "<0.1x" beside "$392,615 margin":
        // its notional over collateral it shares with everything else.
        ...(shared > 1 ? { marginShared: shared } : {}),
        ...(accountLeverage != null ? { accountLeverage } : {}),
      });
    }
  });
  return out;
}

// ---- HTTP (server-side; honours 429 + Retry-After) -------------------------

export class PhoenixHttpError extends Error {
  constructor(
    public status: number,
    public retryAfterSecs?: number,
    msg?: string,
  ) {
    super(msg ?? `Phoenix API ${status}`);
  }
}

export async function phoenixGet<T>(baseUrl: string, path: string, timeoutMs = 8000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: { accept: "application/json" },
      signal: ctl.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const retry = Number(res.headers.get("retry-after")) || undefined;
      throw new PhoenixHttpError(res.status, retry);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const fetchStats = (baseUrl: string, symbol: Sym) =>
  phoenixGet<PhoenixStats>(baseUrl, `/v1/market/${symbol}/stats/latest`);

/** Every market's latest stats in one request (about 44 KB, 10 KB on the wire): same fields as `stats/latest`. */
export const fetchAllStats = (baseUrl: string) =>
  phoenixGet<{ markets?: PhoenixStats[] }>(baseUrl, `/v1/markets/stats/latest`);

export const fetchTraderState = (baseUrl: string, authority: string) =>
  phoenixGet<PhoenixTraderState>(
    baseUrl,
    `/v1/trader/state/${encodeURIComponent(authority)}?traderPdaIndex=0`,
  );

/** 1-minute candle. `mark*` fields are the mark-price path Phoenix liquidates on. */
export interface PhoenixCandle {
  time: number; // ms, start of the minute
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen: number;
  markHigh: number;
  markLow: number;
  markClose: number;
}

export const fetchCandles = (baseUrl: string, symbol: Sym, limit: number) =>
  phoenixGet<PhoenixCandle[]>(
    baseUrl,
    `/v1/candles/${symbol}?timeframe=1m&limit=${Math.max(1, Math.min(1500, Math.ceil(limit)))}`,
  );

export const fetchMarketsMeta = (baseUrl: string) =>
  phoenixGet<PhoenixMarketMeta[]>(baseUrl, `/v1/view/exchange/markets`);

/**
 * Phoenix as a Venue: the readers the site and keeper already use, behind the venue interface, unchanged.
 * Server-side. Nothing here changes what Phoenix is asked or how its answers are read: positions are
 * `readTraderPositions` (cached, 429-aware), prices `getTick`, candles `fetchCandleWindow` (MARK candles, what
 * Phoenix liquidates on), liquidations the fills feed the Wick Tape reads.
 */
import { fetchCandleWindow, phoenixGet } from "../adapters/phoenix";
import { getTick } from "../adapters/price";
import { isSolanaAddress } from "../engine/guards";
import { readTraderPositions } from "../server/phoenix-positions";
import { fillsPath } from "../tape/collect";
import { parseLiquidation, type FillsPage } from "../tape/tape";
import type { PerpPosition, Sym } from "../types";
import { liqRead, type Venue, type VenueCandle, type VenueLiquidation } from "./types";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";
/** One page of the fills feed is enough for a recent list; the Wick Tape's own paging stays where it is. */
const FILLS_LIMIT = 100;

export const phoenixVenue: Venue<Pick<PerpPosition, "liqPrice">> = {
  id: "phoenix",
  name: "Phoenix",
  chain: "Solana mainnet",
  isAccount: isSolanaAddress,
  positions: (account) => readTraderPositions(account),
  async markPrice(symbol: Sym) {
    const t = await getTick(symbol);
    return t ? { symbol, mark: t.mark, oracle: t.oracle, ts: t.ts, ...(t.sourceMs != null ? { sourceMs: t.sourceMs } : {}) } : null;
  },
  candleBasis: "mark",
  async candles(symbol, startSec, endSec): Promise<VenueCandle[]> {
    const rows = await fetchCandleWindow(PHOENIX_URL, symbol, startSec, endSec);
    return rows.map((c) => ({
      time: Number(c.time),
      open: Number(c.markOpen),
      high: Number(c.markHigh),
      low: Number(c.markLow),
      close: Number(c.markClose),
      basis: "mark",
    }));
  },
  async liquidationFills(symbol, sinceSec): Promise<VenueLiquidation[]> {
    const nowMs = Date.now();
    const page = await phoenixGet<FillsPage>(PHOENIX_URL, fillsPath(symbol, { limit: FILLS_LIMIT, startMs: sinceSec * 1000, endMs: nowMs, cursor: null }));
    const out: VenueLiquidation[] = [];
    for (const f of page.data ?? []) {
      const l = parseLiquidation(f, symbol);
      if (l && l.ts >= sinceSec) out.push({ symbol, liquidated: l.liquidated, ts: l.ts, baseQty: l.baseQty, notionalUsd: l.notionalUsd, ref: l.sig });
    }
    return out.sort((a, b) => b.ts - a.ts);
  },
  // Phoenix reports each position's liquidation price ("-1" = none, read as null by parseTraderState) and publishes
  // no formula we follow, so its figure is used as it is.
  liqPrice: (p) => liqRead(p.liqPrice),
};

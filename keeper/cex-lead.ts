/**
 * LP lever 2 (src/config/lp-levers.ts CEX_LEAD, off): Binance spot as a lead price for the pull rule in
 * src/lib/risk/cex-lead.ts. Nothing here runs while the lever is off: no request is sent and every check says
 * "no pull".
 *
 * The price is Binance's public market-data mirror (data-api.binance.vision, the host scripts/vol-calibration
 * and docs/pause-study fetched klines from), one request for the three assets every POLL_MS. No key, nothing
 * signed, nothing sent about the keeper. A failed or slow read leaves the ring as it was; the rule then sees a
 * stale price and pulls nothing, so an outage of Binance changes nothing.
 */
import { LP_LEVERS } from "../src/config/lp-levers";
import { cexLeadCheck, type CexLeadCheck, type LeadPoint } from "../src/lib/risk/cex-lead";
import { SYMBOLS, type Dir, type Sym } from "../src/lib/types";

export const BINANCE_SYMBOL: Record<Sym, string> = { SOL: "SOLUSDT", BTC: "BTCUSDT", ETH: "ETHUSDT" };
/** Binance's public market-data host (no key). */
export const BINANCE_TICKER_URL = "https://data-api.binance.vision/api/v3/ticker/price";
/** Lead readings kept per asset (seconds): the rule's window plus room. */
const KEEP_SECS = 300;
const TIMEOUT_MS = 1_500;

const rings: Partial<Record<Sym, LeadPoint[]>> = {};
let lastPollMs = 0;
let inFlight: Promise<void> | null = null;

export const leadRing = (s: Sym): LeadPoint[] => (rings[s] ??= []);

/** Test hook: forget every reading and the poll clock. */
export function resetLead(): void {
  for (const s of SYMBOLS) delete rings[s];
  lastPollMs = 0;
  inFlight = null;
}

/** Fold one reading into an asset's ring (in time order; older than KEEP_SECS dropped). */
export function noteLead(s: Sym, p: LeadPoint): void {
  if (!(p.px > 0) || !Number.isFinite(p.px) || !Number.isFinite(p.t)) return;
  const ring = leadRing(s);
  const last = ring[ring.length - 1];
  if (last && p.t <= last.t) return;
  ring.push(p);
  const cutoff = p.t - KEEP_SECS * 1000;
  while (ring.length && ring[0].t < cutoff) ring.shift();
}

/** Binance's answer, `[{ symbol, price }]`, as prices per asset. Anything else gives nothing. */
export function parseTicker(body: unknown): Partial<Record<Sym, number>> {
  const out: Partial<Record<Sym, number>> = {};
  if (!Array.isArray(body)) return out;
  for (const row of body) {
    const r = row as { symbol?: unknown; price?: unknown };
    const sym = SYMBOLS.find((s) => BINANCE_SYMBOL[s] === r.symbol);
    const px = typeof r.price === "string" ? Number(r.price) : typeof r.price === "number" ? r.price : NaN;
    if (sym && Number.isFinite(px) && px > 0) out[sym] = px;
  }
  return out;
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/** One read of the three prices, stamped `nowMs`. Never throws. */
export async function readLead(fetchImpl: Fetch = fetch as unknown as Fetch, nowMs: () => number = Date.now): Promise<void> {
  const url = `${BINANCE_TICKER_URL}?symbols=${encodeURIComponent(JSON.stringify(SYMBOLS.map((s) => BINANCE_SYMBOL[s])))}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal });
    if (!res.ok) return;
    const prices = parseTicker(await res.json());
    const t = nowMs();
    for (const s of SYMBOLS) if (prices[s] != null) noteLead(s, { t, px: prices[s]! });
  } catch {
    // A failed read decides nothing: the next check sees a stale price and pulls nothing.
  } finally {
    clearTimeout(timer);
  }
}

/** Every keeper pass, while the lever is on: read Binance at most once per POLL_MS. Off: nothing. */
export async function pollLead(nowMs: number = Date.now(), fetchImpl?: Fetch): Promise<void> {
  if (!LP_LEVERS.CEX_LEAD.ENABLED) return;
  if (inFlight) return inFlight;
  if (nowMs - lastPollMs < LP_LEVERS.CEX_LEAD.POLL_MS) return;
  lastPollMs = nowMs;
  inFlight = readLead(fetchImpl).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * The rule for one pool, from the Binance ring and the keeper's own Phoenix log (`feed`: the oracle where there
 * is one, else the mark). Always "no pull" while the lever is off.
 */
export function leadCheckFor(
  m: { symbol: Sym; dir: Dir; strike: number },
  zonePct: number,
  feed: readonly { t: number; mark: number; oracle?: number }[],
  nowMs: number = Date.now(),
): CexLeadCheck {
  if (!LP_LEVERS.CEX_LEAD.ENABLED) return { pull: false, why: null, leadDistPct: null, leadMovePct: null, feedMovePct: null };
  const pts: LeadPoint[] = [];
  for (const x of feed) {
    const px = x.oracle != null && x.oracle > 0 ? x.oracle : x.mark;
    if (px > 0 && Number.isFinite(px)) pts.push({ t: x.t, px });
  }
  return cexLeadCheck({ dir: m.dir, strike: m.strike, zonePct, lead: leadRing(m.symbol), feed: pts, nowMs });
}

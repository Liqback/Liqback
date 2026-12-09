/**
 * Jupiter Perps (the JLP pool's SOL, ETH and BTC markets), read-only, straight from its accounts over Solana RPC.
 * Behind VENUES.JUPITER_ENABLED. Byte layouts are pinned by recorded accounts in tests/fixtures/jupiter.
 *
 *   positions   One account per (wallet, market, collateral, side), at a PDA derived from
 *               ["position", wallet, pool, custody, collateral custody, [1] long | [2] short] under the Perps program.
 *               A wallet has nine possible ones (SOL, ETH, BTC long with the asset as collateral; short with USDC or
 *               USDT), all read in one getMultipleAccounts. A closed position stays on chain with size 0.
 *   custodies   Per asset: the close fee (`decreasePositionBps`), the price-impact scalar, the max leverage, the
 *               borrow-rate accumulator, and the oracle account (`dovesAgOracle`).
 *   oracle      Jupiter liquidates when its ORACLE price reaches the liquidation price. The dovesAg price feed holds
 *               that price and the on-chain time it was written.
 *
 * Liquidation price: Jupiter publishes none on chain, so ours is worked out the way Jupiter's reference code does
 * (getLiquidationPrice in its IDL examples):
 *
 *   close fee   = size · (decreasePositionBps + ⌈size · 10⁴ / tradeImpactFeeScalar⌉) / 10⁴
 *   borrow fee  = (collateral custody's cumulativeInterestRate − position's snapshot) · size / 10⁹
 *   max loss    = size · 10⁴ / maxLeverage + close fee + borrow fee
 *   liq         = entry ∓ |max loss − collateral| · entry / size     (long: −, short: +, flipped past max loss)
 *
 * Checked against the figure Jupiter's own app shows (its positions API, to the cent) on all twelve positions in the
 * recorded wallets, on SOL, ETH and BTC: every one within 0.01% (LIQ_AGREE_REL), at most 1.2 cents. Ours runs a
 * fraction of a cent low on BTC and ETH, consistent with the app accruing borrow fees to a later time than the
 * custody's last on-chain update. The figure moves as borrow fees accrue.
 *
 * History: none. Jupiter publishes no oracle-price history, so a touch can only be judged from samples a keeper takes
 * of this oracle itself: value, on-chain time, account, slot. The keeper does so with VENUES.JUPITER_ENABLED on
 * (keeper/jup-watch.ts), and settles `ABG-JP:` pools on those reads (docs/MULTI_VENUE.md §9b).
 */
import { PublicKey } from "@solana/web3.js";
import { VENUES } from "../../config/venues";
import { isSolanaAddress } from "../engine/guards";
import { distanceToLiqPct } from "../engine/liq";
import type { PerpPosition, Side, Sym } from "../types";
import type { LiqRead, PositionsRead, Venue, VenueTick } from "./types";

// ---- accounts -------------------------------------------------------------------------------------------------

export const JUP_PERPS_PROGRAM = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu";
export const JUP_JLP_POOL = "5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq";

/** The JLP pool's custodies: the three markets and the two stablecoins shorts are collateralised in. */
export const JUP_CUSTODIES = {
  SOL: "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz",
  ETH: "AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn",
  BTC: "5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm",
  USDC: "G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa",
  USDT: "4vkNeXiYEUizLdrpdPS1eC2mccyM4NUPRtERrk6ZETkk",
} as const;
export type JupCustodyName = keyof typeof JUP_CUSTODIES;
const MARKETS: Sym[] = ["SOL", "ETH", "BTC"];

/** One possible position of a wallet: which market, which side, which collateral, and where it lives. */
export interface JupPositionSlot {
  symbol: Sym;
  side: Side;
  collateral: JupCustodyName;
  key: string;
}

/** The nine position accounts a wallet can hold in the JLP pool. */
export function jupPositionSlots(wallet: string): JupPositionSlot[] {
  const program = new PublicKey(JUP_PERPS_PROGRAM);
  const seeds = (custody: string, collateral: string, side: Side) => [
    Buffer.from("position"),
    new PublicKey(wallet).toBuffer(),
    new PublicKey(JUP_JLP_POOL).toBuffer(),
    new PublicKey(custody).toBuffer(),
    new PublicKey(collateral).toBuffer(),
    Buffer.from([side === "long" ? 1 : 2]),
  ];
  const out: JupPositionSlot[] = [];
  for (const s of MARKETS) {
    const slot = (side: Side, collateral: JupCustodyName) =>
      out.push({ symbol: s, side, collateral, key: PublicKey.findProgramAddressSync(seeds(JUP_CUSTODIES[s], JUP_CUSTODIES[collateral], side), program)[0].toBase58() });
    slot("long", s);
    slot("short", "USDC");
    slot("short", "USDT");
  }
  return out;
}

// ---- decoding (Anchor accounts; offsets after the 8-byte discriminator) ---------------------------------------

const DISC = {
  position: [170, 188, 143, 228, 122, 64, 247, 208],
  custody: [1, 184, 48, 81, 93, 131, 63, 145],
  agPriceFeed: [112, 249, 139, 217, 215, 208, 249, 54],
};
const hasDisc = (b: Uint8Array, d: number[]) => d.every((x, i) => b[i] === x);
const key = (b: Uint8Array, o: number) => new PublicKey(b.subarray(o, o + 32)).toBase58();
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (b: Uint8Array, o: number) => view(b).getBigUint64(o, true);
const i64 = (b: Uint8Array, o: number) => view(b).getBigInt64(o, true);
const u128 = (b: Uint8Array, o: number) => u64(b, o) + (u64(b, o + 8) << 64n);

export interface JupPosition {
  owner: string;
  custody: string;
  collateralCustody: string;
  openTime: number;
  updateTime: number;
  side: Side | null;
  /** Entry price, 6 decimals (USD). */
  price: bigint;
  sizeUsd: bigint;
  collateralUsd: bigint;
  cumulativeInterestSnapshot: bigint;
}

/** A Position account, or null when it is not one (wrong discriminator, too short). The account on chain is 216 bytes; the fields read end at 210. */
export function decodeJupPosition(b: Uint8Array): JupPosition | null {
  if (b.length < 210 || !hasDisc(b, DISC.position)) return null;
  return {
    owner: key(b, 8),
    custody: key(b, 72),
    collateralCustody: key(b, 104),
    openTime: Number(i64(b, 136)),
    updateTime: Number(i64(b, 144)),
    side: b[152] === 1 ? "long" : b[152] === 2 ? "short" : null,
    price: u64(b, 153),
    sizeUsd: u64(b, 161),
    collateralUsd: u64(b, 169),
    cumulativeInterestSnapshot: u128(b, 185),
  };
}

export interface JupCustody {
  mint: string;
  decimals: number;
  tradeImpactFeeScalar: bigint;
  /** In basis points: 5,000,000 is 500x. */
  maxLeverage: bigint;
  cumulativeInterestRate: bigint;
  /** On-chain time the borrow rate was last brought up to date, unix seconds. */
  rateUpdatedAt: number;
  decreasePositionBps: bigint;
  dovesAgOracle: string;
}

export function decodeJupCustody(b: Uint8Array): JupCustody | null {
  if (b.length < 416 || !hasDisc(b, DISC.custody)) return null;
  return {
    mint: key(b, 40),
    decimals: b[104],
    tradeImpactFeeScalar: u64(b, 151),
    maxLeverage: u64(b, 175),
    cumulativeInterestRate: u128(b, 262),
    rateUpdatedAt: Number(i64(b, 278)),
    decreasePositionBps: u64(b, 304),
    dovesAgOracle: key(b, 384),
  };
}

export interface JupOracle {
  mint: string;
  price: number;
  /** The on-chain time the price was written, unix seconds. */
  publishTs: number;
}

export function decodeJupOracle(b: Uint8Array): JupOracle | null {
  if (b.length < 185 || !hasDisc(b, DISC.agPriceFeed)) return null;
  const raw = u64(b, 168);
  const expo = view(b).getInt8(176);
  return { mint: key(b, 8), price: Number(raw) * 10 ** expo, publishTs: Number(i64(b, 177)) };
}

// ---- liquidation price ----------------------------------------------------------------------------------------

const BPS = 10_000n;
const RATE = 1_000_000_000n;
const USD = 1e6;
const divCeil = (a: bigint, b: bigint) => (a % b === 0n ? a / b : a / b + 1n);

/** What `liqPrice` reads: one position and the two custodies it names. */
export interface JupRawPosition {
  position: JupPosition;
  custody: JupCustody;
  collateralCustody: JupCustody;
}

/** Our liquidation price (USD), by Jupiter's reference method (see the header), or null for a closed position. */
export function computeJupLiq(raw: JupRawPosition): number | null {
  const { position: p, custody: c, collateralCustody: cc } = raw;
  if (p.sizeUsd === 0n || p.side == null || c.maxLeverage === 0n) return null;
  const impactBps = c.tradeImpactFeeScalar > 0n ? divCeil(p.sizeUsd * BPS, c.tradeImpactFeeScalar) : 0n;
  const closeFee = (p.sizeUsd * (c.decreasePositionBps + impactBps)) / BPS;
  const borrowFee = ((cc.cumulativeInterestRate - p.cumulativeInterestSnapshot) * p.sizeUsd) / RATE;
  const maxLoss = (p.sizeUsd * BPS) / c.maxLeverage + closeFee + borrowFee;
  const margin = p.collateralUsd;
  const diff = (((maxLoss > margin ? maxLoss - margin : margin - maxLoss) * p.price) / p.sizeUsd);
  const below = (p.side === "long") === !(maxLoss > margin);
  const liq = below ? p.price - diff : p.price + diff;
  return liq > 0n ? Number(liq) / USD : null;
}

/**
 * Jupiter publishes no liquidation price on chain: ours is the one used (`price`), and `reported` is null. The tests
 * check ours against the figure Jupiter's app shows, recorded beside the accounts.
 */
export function jupLiqRead(raw: JupRawPosition): LiqRead {
  const computed = computeJupLiq(raw);
  return { price: computed, reported: null, computed, agrees: null };
}

// ---- positions ------------------------------------------------------------------------------------------------

/** Each market's oracle price and time, by symbol. */
export type JupPrices = Partial<Record<Sym, JupOracle>>;

/**
 * A wallet's open SOL, ETH and BTC positions from its position accounts (null: never opened), priced at the oracle
 * Jupiter liquidates on. Positions are isolated: each has its own collateral. Leverage is Jupiter's own measure,
 * size over collateral (both in USD, as the app shows it).
 */
export function parseJupPositions(
  wallet: string,
  slots: JupPositionSlot[],
  accounts: (Uint8Array | null)[],
  custodies: Partial<Record<JupCustodyName, JupCustody>>,
  prices: JupPrices,
): PerpPosition[] {
  const out: PerpPosition[] = [];
  slots.forEach((slot, i) => {
    const b = accounts[i];
    const p = b ? decodeJupPosition(b) : null;
    if (!p || p.sizeUsd === 0n || p.side !== slot.side || p.owner !== wallet) return;
    const custody = custodies[slot.symbol as JupCustodyName];
    const collateral = custodies[slot.collateral];
    const oracle = prices[slot.symbol];
    if (!custody || !collateral || !oracle || !(oracle.price > 0)) return;
    const entry = Number(p.price) / USD;
    const sizeUsd = Number(p.sizeUsd) / USD;
    const collateralUsd = Number(p.collateralUsd) / USD;
    const sizeBase = entry > 0 ? sizeUsd / entry : 0;
    const liq = jupLiqRead({ position: p, custody, collateralCustody: collateral }).price;
    const sign = slot.side === "long" ? 1 : -1;
    out.push({
      id: `${wallet}:jup:${slot.symbol}:${slot.side}:${slot.collateral}`,
      source: "jupiter-live",
      venue: "jupiter",
      authority: wallet,
      symbol: slot.symbol,
      side: slot.side,
      sizeBase,
      notionalUsd: sizeBase * oracle.price,
      entryPrice: entry,
      markPrice: oracle.price,
      oraclePrice: oracle.price,
      leverage: collateralUsd > 0 ? sizeUsd / collateralUsd : 0,
      collateralUsd,
      liqPrice: liq,
      distanceToLiqPct: distanceToLiqPct(slot.side, oracle.price, liq),
      unrealizedPnlUsd: entry > 0 ? (sign * sizeUsd * (oracle.price - entry)) / entry : 0,
    });
  });
  return out;
}

// ---- RPC (server-side) ----------------------------------------------------------------------------------------

export class JupiterRpcError extends Error {
  constructor(
    public status: number,
    public retryAfterSecs?: number,
  ) {
    super(`Solana RPC ${status}`);
  }
}

/** getMultipleAccounts: each account's data (null when there is none) and the slot read at. */
export async function getAccounts(keys: string[], rpcUrl: string = VENUES.JUPITER_RPC_URL, timeoutMs = 8000): Promise<{ slot: number; data: (Uint8Array | null)[] }> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [keys, { encoding: "base64", commitment: "confirmed" }] }),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new JupiterRpcError(res.status, Number(res.headers.get("retry-after")) || undefined);
  const body = (await res.json()) as { result?: { context: { slot: number }; value: ({ data: [string, string] } | null)[] }; error?: { code: number } };
  if (!body.result) throw new JupiterRpcError(body.error?.code === 429 ? 429 : 502);
  return { slot: body.result.context.slot, data: body.result.value.map((a) => (a ? Uint8Array.from(Buffer.from(a.data[0], "base64")) : null)) };
}

/** What a keeper sample of Jupiter's oracle records: the value, Jupiter's on-chain time for it, the account, the slot. */
export interface JupOracleTick {
  symbol: Sym;
  price: number;
  publishTs: number;
  account: string;
  slot: number;
  /** Our clock when the answer arrived, unix ms. */
  readMs: number;
}

const CUSTODY_NAMES = Object.keys(JUP_CUSTODIES) as JupCustodyName[];

/** The five custodies, then the three markets' oracles they name: two requests. */
export async function readJupiterMarkets(rpcUrl?: string): Promise<{ custodies: Partial<Record<JupCustodyName, JupCustody>>; oracles: Partial<Record<Sym, JupOracleTick>> }> {
  const c = await getAccounts(CUSTODY_NAMES.map((n) => JUP_CUSTODIES[n]), rpcUrl);
  const custodies: Partial<Record<JupCustodyName, JupCustody>> = {};
  CUSTODY_NAMES.forEach((n, i) => {
    const d = c.data[i] ? decodeJupCustody(c.data[i]!) : null;
    if (d) custodies[n] = d;
  });
  const markets = MARKETS.filter((s) => custodies[s]);
  const o = await getAccounts(markets.map((s) => custodies[s]!.dovesAgOracle), rpcUrl);
  const readMs = Date.now();
  const oracles: Partial<Record<Sym, JupOracleTick>> = {};
  markets.forEach((s, i) => {
    const d = o.data[i] ? decodeJupOracle(o.data[i]!) : null;
    // The feed must be the market's own: its mint is the custody's.
    if (d && d.mint === custodies[s]!.mint && d.price > 0) oracles[s] = { symbol: s, price: d.price, publishTs: d.publishTs, account: custodies[s]!.dovesAgOracle, slot: o.slot, readMs };
  });
  return { custodies, oracles };
}

/** Jupiter's oracle for SOL, ETH and BTC, as a keeper sample records it (the keeper's own read, keeper/jup-watch.ts, keeps the custodies a minute). */
export async function readJupiterOracles(rpcUrl?: string): Promise<Partial<Record<Sym, JupOracleTick>>> {
  return (await readJupiterMarkets(rpcUrl)).oracles;
}

// ---- cached reads (the route) ---------------------------------------------------------------------------------

const FRESH_MS = 5000;
const STALE_OK_MS = 120_000;
const MARKETS_MS = 2000;

type Markets = Awaited<ReturnType<typeof readJupiterMarkets>>;
const g = globalThis as unknown as {
  __liqbackJup?: { markets: { at: number; data: Markets } | null; state: Map<string, { at: number; positions: PerpPosition[] }> };
};
const cache = (g.__liqbackJup ??= { markets: null, state: new Map() });

async function markets(): Promise<Markets> {
  const hit = cache.markets;
  if (hit && Date.now() - hit.at < MARKETS_MS) return hit.data;
  const data = await readJupiterMarkets();
  cache.markets = { at: Date.now(), data };
  return data;
}

const pricesOf = (m: Markets): JupPrices => {
  const out: JupPrices = {};
  for (const [s, t] of Object.entries(m.oracles) as [Sym, JupOracleTick][]) out[s] = { mint: "", price: t.price, publishTs: t.publishTs };
  return out;
};

/** One wallet's Jupiter Perps positions (`wallet`: a validated Solana address). Never throws. */
export async function readJupiterPositions(wallet: string): Promise<PositionsRead> {
  const hit = cache.state.get(wallet);
  if (hit && Date.now() - hit.at < FRESH_MS) return { ok: true, positions: hit.positions, cached: true };
  const usable = hit && Date.now() - hit.at < STALE_OK_MS ? hit : null;
  try {
    const slots = jupPositionSlots(wallet);
    const [acc, mk] = await Promise.all([getAccounts(slots.map((s) => s.key)), markets()]);
    const positions = parseJupPositions(wallet, slots, acc.data, mk.custodies, pricesOf(mk));
    cache.state.set(wallet, { at: Date.now(), positions });
    if (cache.state.size > 200) cache.state.delete(cache.state.keys().next().value as string);
    // A wallet that never opened a JLP position has none of the nine accounts.
    return { ok: true, positions, ...(acc.data.every((d) => d == null) ? { noAccount: true as const } : {}) };
  } catch (e) {
    if (usable) return { ok: true, positions: usable.positions, cached: true, stale: true };
    if (e instanceof JupiterRpcError && e.status === 429) return { ok: false, busy: true, ...(e.retryAfterSecs ? { retryAfterSecs: e.retryAfterSecs } : {}) };
    return { ok: false, busy: false };
  }
}

export const jupiterVenue: Venue<JupRawPosition> = {
  id: "jupiter",
  name: "Jupiter",
  chain: "Solana mainnet",
  isAccount: isSolanaAddress,
  positions: (account) => readJupiterPositions(account.trim()),
  async markPrice(symbol): Promise<VenueTick | null> {
    const t = (await markets()).oracles[symbol];
    return t ? { symbol, mark: t.price, oracle: t.price, ts: t.readMs, sourceMs: t.publishTs * 1000 } : null;
  },
  candleBasis: "none",
  // Jupiter publishes no oracle-price history: there is nothing to check a touch against after the fact.
  candles: async () => [],
  // Liquidations are on-chain events (LiquidateFullPositionEvent, read through the event authority's signatures);
  // a tape would need to read them. Not built.
  liquidationFills: async () => null,
  liqPrice: jupLiqRead,
};

/**
 * Abuse limits for the keeper's spending endpoints (pure, no I/O).
 *
 * Every pool the keeper opens costs it 0.0278 devnet SOL of account rent that
 * never comes back, and seeds it with mUSDC. Every fee grant costs 0.012 SOL.
 * So the endpoints that spend are capped per caller and globally, and the caps
 * live in the keeper's store on its volume: a restart or a second process does
 * not reset them.
 *
 * A caller is one IP address, kept only as a salted hash. The keeper takes the
 * IP that the site forwards only when the request carries the shared proxy
 * secret; anything else is identified by the address that reached the keeper.
 * The operator's own local server (loopback, with the secret) runs the browser
 * test suite, which opens about a dozen pools an hour: it is held only to the
 * global per-minute cap and the SOL reserve, not to the hourly caps, and its
 * pools are not counted against visitors' hourly budget.
 */
import { createHash, timingSafeEqual } from "node:crypto";

/** Stored shape: limit key → unix seconds of each counted event. */
export type RateLog = Record<string, number[]>;

export interface Limit {
  key: string;
  max: number;
  windowSecs: number;
}

export const MINUTE = 60;
export const HOUR = 3600;
export const DAY = 86_400;

/** POST /market that would open a new pool (a lookup or a join never counts). */
export const POOL_LIMITS = {
  perIpPerMinute: 5,
  perIpPerHour: 6,
  globalPerMinute: 5,
  globalPerHour: 12,
} as const;
/** Pools that may be open (not yet resolved) at once. The spec allows 40; the keeper keeps its own lower cap. */
export const MAX_OPEN_POOLS_CEILING = 40;
/** The keeper refuses to open a pool or send a fee grant below this much devnet SOL. */
export const KEEPER_MIN_SOL = 1.0;
/** Seed already in open pools plus a new seed may be at most this share of the keeper's mUSDC (free + seeded). */
export const GLOBAL_SEED_CAP_FRAC = 0.8;
/** POST /sim/wick. */
export const SIM_PER_IP_PER_MINUTE = 10;
/** POST /tick: a pass that ended this recently is shared instead of starting another. */
export const TICK_COALESCE_SECS = 2;
export const TICK_PER_IP_PER_MINUTE = 30;

const IP_SALT = "airbag-rate-v1";

/** One caller, as the limits see it. `ipKey` is a hash, never the address itself. */
export interface Caller {
  ipKey: string;
  /** The operator's local server: per-IP caps do not apply. */
  operator: boolean;
}

/** The operator's own scripts (seed, smoke), running the keeper in-process on this machine. */
export const OPERATOR: Caller = { ipKey: "operator", operator: true };

export const hashIp = (ip: string): string => createHash("sha256").update(`${IP_SALT}:${ip.trim().toLowerCase()}`).digest("hex").slice(0, 20);

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/i;
export const isLoopback = (ip: string): boolean => LOOPBACK.test(ip.trim());

/** An IPv4 or IPv6 literal, nothing else (a forwarded header can carry anything). */
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6 = /^[0-9a-f:]*:[0-9a-f:.]*$/i;
export const isIpLiteral = (s: string): boolean => {
  const t = s.trim();
  return t.length > 0 && t.length <= 45 && (IPV4.test(t) || IPV6.test(t));
};

/** Constant-time comparison of a presented secret with the configured one. False when none is configured. */
export function secretMatches(presented: string | null | undefined, configured: string): boolean {
  if (!configured || !presented) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(configured);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Who is calling. `forwardedIp` is the site's `x-airbag-client-ip`, believed only with the proxy
 * secret; `directIp` is the address that reached the keeper (Fly's `fly-client-ip`, else the socket).
 */
export function identifyCaller(a: {
  proxySecret: string;
  presentedSecret: string | null | undefined;
  forwardedIp: string | null | undefined;
  directIp: string | null | undefined;
}): Caller {
  const trusted = secretMatches(a.presentedSecret, a.proxySecret) && Boolean(a.forwardedIp) && isIpLiteral(a.forwardedIp!);
  if (trusted) {
    const ip = a.forwardedIp!.trim();
    return { ipKey: hashIp(ip), operator: isLoopback(ip) };
  }
  const ip = (a.directIp ?? "").trim() || "unknown";
  return { ipKey: hashIp(ip), operator: false };
}

/** Drop events older than the longest window; garbage is dropped, never counted. */
export function pruneRateLog(log: RateLog | undefined, now: number, keepSecs = DAY): RateLog {
  const out: RateLog = {};
  for (const [k, v] of Object.entries(log ?? {})) {
    if (!Array.isArray(v)) continue;
    const recent = v.filter((ts) => Number.isFinite(ts) && ts <= now + 5 && now - ts < keepSecs);
    if (recent.length) out[k] = recent;
  }
  return out;
}

const countIn = (log: RateLog, l: Limit, now: number): number[] => (log[l.key] ?? []).filter((ts) => now - ts < l.windowSecs);

/**
 * The first limit an event right now would break, with the seconds until it frees up (at least 1),
 * or null when the event may go ahead.
 */
export function firstBreach(log: RateLog, limits: Limit[], now: number): { limit: Limit; retryAfter: number } | null {
  for (const l of limits) {
    const inWindow = countIn(log, l, now);
    if (inWindow.length >= l.max) {
      const oldest = Math.min(...inWindow);
      return { limit: l, retryAfter: Math.max(1, oldest + l.windowSecs - now) };
    }
  }
  return null;
}

/** Count one event against each limit. */
export function recordEvent(log: RateLog, limits: Limit[], now: number): void {
  for (const l of limits) (log[l.key] ??= []).push(now);
}

/** Take back an event that did not happen after all (a pool that failed to open). */
export function forgetEvent(log: RateLog, limits: Limit[], now: number): void {
  for (const l of limits) {
    const list = log[l.key];
    if (!list) continue;
    const i = list.lastIndexOf(now);
    if (i >= 0) list.splice(i, 1);
    if (list.length === 0) delete log[l.key];
  }
}

/** The limits a new pool counts against. The operator's local server is held to the global per-minute cap only. */
export function poolLimits(caller: Caller): Limit[] {
  const perMinute: Limit = { key: "pool:all:m", max: POOL_LIMITS.globalPerMinute, windowSecs: MINUTE };
  if (caller.operator) return [perMinute];
  return [
    { key: `pool:ip:${caller.ipKey}:m`, max: POOL_LIMITS.perIpPerMinute, windowSecs: MINUTE },
    { key: `pool:ip:${caller.ipKey}:h`, max: POOL_LIMITS.perIpPerHour, windowSecs: HOUR },
    perMinute,
    { key: "pool:all:h", max: POOL_LIMITS.globalPerHour, windowSecs: HOUR },
  ];
}

export const simLimits = (caller: Caller): Limit[] =>
  caller.operator ? [] : [{ key: `sim:ip:${caller.ipKey}`, max: SIM_PER_IP_PER_MINUTE, windowSecs: MINUTE }];

export const tickLimits = (caller: Caller): Limit[] =>
  caller.operator ? [] : [{ key: `tick:ip:${caller.ipKey}`, max: TICK_PER_IP_PER_MINUTE, windowSecs: MINUTE }];

/** "about 3 minutes" / "about 40 seconds": for refusal messages. */
export function waitWords(secs: number): string {
  if (secs < 90) return `about ${Math.max(1, Math.round(secs))} second${Math.round(secs) === 1 ? "" : "s"}`;
  if (secs < 90 * 60) {
    const m = Math.ceil(secs / 60);
    return `about ${m} minute${m === 1 ? "" : "s"}`;
  }
  const h = Math.round(secs / 3600);
  return `about ${h} hour${h === 1 ? "" : "s"}`;
}

/**
 * May a new pool's seed go in? Seed already in open pools plus this one stays within
 * GLOBAL_SEED_CAP_FRAC of the keeper's capital: its mUSDC (what it holds plus what it has seeded) or,
 * once the house book runs, the book's tranche capacity (YIELD_SPEC §2.4: min(Safe + Boost,
 * Boost / BOOST_FLOOR), from keeper/yield). Capacity never raises the base above what the wallet
 * holds; at Boost ⅓ of the book it equals it, and at Boost 0 it is 0, so no new pool opens.
 * `capacityUsdc` null (no house book yet) keeps the wallet base.
 */
export function seedCapAllows(a: { freeUsdc: number; seededOpenUsdc: number; newSeedUsdc: number; capacityUsdc?: number | null }): boolean {
  const wallet = a.freeUsdc + a.seededOpenUsdc;
  const total = a.capacityUsdc == null ? wallet : Math.min(wallet, Math.max(0, a.capacityUsdc));
  return a.newSeedUsdc > 0 && a.seededOpenUsdc + a.newSeedUsdc <= GLOBAL_SEED_CAP_FRAC * total + 1e-6;
}

/**
 * Seed in open pools on any one asset (SOL, BTC or ETH), plus a new pool's seed there, may be at
 * most this share of the keeper's mUSDC (free + seeded): a correlated crash on one asset can only
 * reach that much of the book (REAL_MONEY_TEST_PLAN §1.2, invariant I7).
 */
export const PER_ASSET_SEED_CAP_FRAC = 0.4;

/** Seed the keeper still has in one open pool. A pool it has pulled its liquidity from does not count. */
export interface DeployedSeed {
  symbol: string;
  seedUsdc: number;
}

export type SeedCapBreach = "global" | "asset" | "empty";

const toMicros = (usdc: number): bigint => BigInt(Math.round((Number.isFinite(usdc) ? Math.max(0, usdc) : 0) * 1_000_000));
/** floor(capital × frac), in micro-mUSDC, with the fraction taken to whole basis points. */
const capMicros = (capital: bigint, frac: number): bigint => (capital * BigInt(Math.round(frac * 10_000))) / 10_000n;

/**
 * The first seed cap a new pool would break, or null when it fits. Exact to the micro-mUSDC: a pool
 * that brings a total to its cap goes in, one micro-mUSDC more is refused.
 *   global  all open pools' seed ≤ globalFrac (80%) of capital
 *   asset   one asset's open pools' seed ≤ perAssetFrac (40%) of capital
 * Capital is the keeper's free mUSDC plus every seed counted in `deployed`, or the house book's
 * tranche capacity when that is lower (YIELD_SPEC §2.4, `capacityUsdc` from keeper/yield): equal at
 * Boost ⅓ of the book, 0 at Boost 0 (no new pool opens). Null (no house book yet) keeps the wallet.
 * The fractions are parameters so a profile (mainnet-beta) can pass its own.
 */
export function seedCapBreach(a: {
  freeUsdc: number;
  deployed: DeployedSeed[];
  next: DeployedSeed;
  globalFrac?: number;
  perAssetFrac?: number;
  capacityUsdc?: number | null;
}): SeedCapBreach | null {
  const next = toMicros(a.next.seedUsdc);
  if (next <= 0n) return "empty";
  let deployed = 0n;
  let onAsset = 0n;
  for (const d of a.deployed) {
    const m = toMicros(d.seedUsdc);
    deployed += m;
    if (d.symbol === a.next.symbol) onAsset += m;
  }
  const wallet = toMicros(a.freeUsdc) + deployed;
  const book = a.capacityUsdc == null ? null : toMicros(a.capacityUsdc);
  const capital = book != null && book < wallet ? book : wallet;
  if (deployed + next > capMicros(capital, a.globalFrac ?? GLOBAL_SEED_CAP_FRAC)) return "global";
  if (onAsset + next > capMicros(capital, a.perAssetFrac ?? PER_ASSET_SEED_CAP_FRAC)) return "asset";
  return null;
}

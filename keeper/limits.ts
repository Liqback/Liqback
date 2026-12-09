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
import { RISK } from "../src/lib/risk/config";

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
/**
 * POST /market that would open a new sandbox (`demo`) pool: its own buckets, apart from POOL_LIMITS.
 * A sandbox request needs no signed quote (./quote-check), so on the shared buckets anyone could use
 * up the 12 an hour from rotating IPs and lock visitors out of live pools for up to an hour. Live
 * pools keep POOL_LIMITS exactly. The sandbox's global hour is below the live one: every pool's rent
 * is gone for good (about 0.028 devnet SOL), so this caps what a griefer can burn on sandboxes at
 * about 0.28 SOL an hour.
 */
export const DEMO_POOL_LIMITS = {
  perIpPerMinute: 3,
  perIpPerHour: 6,
  globalPerMinute: 3,
  globalPerHour: 10,
} as const;
/**
 * Sandbox pools a visitor may find open (unresolved) when asking for a new one. A sandbox pool can run
 * 24 h, and every open pool counts against the keeper's open-pool cap (16 by default): without this,
 * a day of sandbox requests could fill that cap and leave no room for live or standing pools.
 */
export const DEMO_MAX_OPEN_POOLS = 6;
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
/**
 * POST /gas and POST /faucet, each on its own (SECURITY_REVIEW M3). Per network: requests, counted before the
 * route's first RPC read, so a flood of addresses from one connection cannot spend the keeper's RPC quota. In
 * all: grants, counted only when one is reserved, so a few networks sending requests that are refused anyway
 * cannot fill the global bucket and lock every visitor out. The operator's own server and scripts are exempt.
 */
export const FUNDING_LIMITS = { perNetPerMinute: 6, perNetPerHour: 20, globalPerMinute: 30, globalPerHour: 300 } as const;

const IP_SALT = "airbag-rate-v1";

/** One caller, as the limits see it. `ipKey` is a hash, never the address itself. */
export interface Caller {
  ipKey: string;
  /** The operator's local server: per-IP caps do not apply. */
  operator: boolean;
  /**
   * The caller's network, hashed like `ipKey`: the IPv4 address itself, or an IPv6 address's /64 (one
   * home or phone connection is handed a whole /64 and can rotate through it). Absent: use `ipKey`.
   */
  netKey?: string;
}

/** The part of an IP that names one connection: an IPv4 address as it is, an IPv6 address's first 64 bits. */
export function ipNetwork(ip: string): string {
  const t = ip.trim().toLowerCase();
  if (!t.includes(":")) return t;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(t);
  if (mapped) return mapped[1];
  const [head, tail] = t.split("::", 2) as [string, string | undefined];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  const net = groups.slice(0, 4).map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16).toString(16) : g));
  while (net.length < 4) net.push("0");
  return `${net.join(":")}::/64`;
}

/** `Caller.netKey` for an IP. */
export const netKeyOf = (ip: string): string => hashIp(ipNetwork(ip));

/**
 * The key a caller's per-caller limits are counted under: its network (an IPv6 /64, which one connection can
 * rotate through), else its address. For IPv4 the two are the same hash, so IPv4 keys are unchanged.
 */
export const callerNet = (caller: Caller): string => caller.netKey ?? caller.ipKey;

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
    return { ipKey: hashIp(ip), operator: isLoopback(ip), netKey: netKeyOf(ip) };
  }
  const ip = (a.directIp ?? "").trim() || "unknown";
  return { ipKey: hashIp(ip), operator: false, netKey: netKeyOf(ip) };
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

/**
 * The limits a new pool counts against. The operator's local server is held to the global per-minute
 * cap only, as before, sandbox or live. A visitor's sandbox pool counts against DEMO_POOL_LIMITS only
 * and a visitor's live pool against POOL_LIMITS only, so neither can use up the other's.
 */
export function poolLimits(caller: Caller, demo = false): Limit[] {
  const perMinute: Limit = { key: "pool:all:m", max: POOL_LIMITS.globalPerMinute, windowSecs: MINUTE };
  if (caller.operator) return [perMinute];
  if (demo) {
    return [
      { key: `pool:demo:ip:${callerNet(caller)}:m`, max: DEMO_POOL_LIMITS.perIpPerMinute, windowSecs: MINUTE },
      { key: `pool:demo:ip:${callerNet(caller)}:h`, max: DEMO_POOL_LIMITS.perIpPerHour, windowSecs: HOUR },
      { key: "pool:demo:all:m", max: DEMO_POOL_LIMITS.globalPerMinute, windowSecs: MINUTE },
      { key: "pool:demo:all:h", max: DEMO_POOL_LIMITS.globalPerHour, windowSecs: HOUR },
    ];
  }
  return [
    { key: `pool:ip:${callerNet(caller)}:m`, max: POOL_LIMITS.perIpPerMinute, windowSecs: MINUTE },
    { key: `pool:ip:${callerNet(caller)}:h`, max: POOL_LIMITS.perIpPerHour, windowSecs: HOUR },
    perMinute,
    { key: "pool:all:h", max: POOL_LIMITS.globalPerHour, windowSecs: HOUR },
  ];
}

/**
 * Why a visitor may not open another sandbox pool right now, or null: DEMO_MAX_OPEN_POOLS sandbox
 * pools are already open. Joining one of them is still free. The operator's test server is exempt, as
 * it is from the hourly caps.
 */
export function demoOpenRefusal(caller: Caller, openDemoPools: number): string | null {
  if (caller.operator || openDemoPools < DEMO_MAX_OPEN_POOLS) return null;
  return "Too many sandbox pools are open right now. Try again in a minute.";
}

export const simLimits = (caller: Caller): Limit[] =>
  caller.operator ? [] : [{ key: `sim:ip:${callerNet(caller)}`, max: SIM_PER_IP_PER_MINUTE, windowSecs: MINUTE }];

export const tickLimits = (caller: Caller): Limit[] =>
  caller.operator ? [] : [{ key: `tick:ip:${callerNet(caller)}`, max: TICK_PER_IP_PER_MINUTE, windowSecs: MINUTE }];

/** POST /gas or POST /faucet: a caller's requests per network, taken before any RPC read. The operator is exempt. */
export const fundingLimits = (route: "gas" | "faucet", caller: Caller): Limit[] =>
  caller.operator
    ? []
    : [
        { key: `${route}:net:${callerNet(caller)}:m`, max: FUNDING_LIMITS.perNetPerMinute, windowSecs: MINUTE },
        { key: `${route}:net:${callerNet(caller)}:h`, max: FUNDING_LIMITS.perNetPerHour, windowSecs: HOUR },
      ];

/** POST /gas or POST /faucet: grants in all, taken only when a grant is reserved. The operator is exempt. */
export const fundingGlobalLimits = (route: "gas" | "faucet", caller: Caller): Limit[] =>
  caller.operator
    ? []
    : [
        { key: `${route}:all:m`, max: FUNDING_LIMITS.globalPerMinute, windowSecs: MINUTE },
        { key: `${route}:all:h`, max: FUNDING_LIMITS.globalPerHour, windowSecs: HOUR },
      ];

/** POST /admin/kill: per allow-listed caller, counted before the token is checked. */
export const ADMIN_PER_IP_PER_MINUTE = 10;
export const adminLimits = (caller: Caller): Limit[] => [{ key: `admin:ip:${callerNet(caller)}`, max: ADMIN_PER_IP_PER_MINUTE, windowSecs: MINUTE }];

// ---- deployment and sale caps (the PROFILE caps, ./profile) -----------------
//
// Money is compared in micro-units (1 USDC = 1,000,000), so every cap holds exactly at its boundary
// and refuses one micro-unit past it. The per-asset cap is Block C's, beside these.

export const MICRO = 1_000_000;
export const toMicro = (usdc: number): number => (Number.isFinite(usdc) ? Math.round(usdc * MICRO) : usdc);

/** The largest whole number of micro-units within `frac` of `capitalMicro` (exact, no float drift). */
export function fracOf(capitalMicro: number, frac: number): number {
  if (!(frac < 1)) return capitalMicro;
  const bps = BigInt(Math.round(frac * 10_000));
  return Number((BigInt(Math.max(0, Math.floor(capitalMicro))) * bps) / 10_000n);
}

/** One pool's seed, as the deployment caps see it. */
export interface PoolSeed {
  symbol: string;
  dir: "UP" | "DN";
  seedUsdc: number;
}

export interface DeployCaps {
  seedPerPoolUsdc: number;
  globalDeployedFrac: number;
  perSideFrac: number;
  maxOpenPools: number;
}

/**
 * Why a new pool's seed may not go in, or null when it may. Capital is the keeper's free mUSDC plus
 * the seed already in open pools (the same base as seedCapAllows), or the house book's tranche
 * capacity when that is lower (`capacityUsdc`, as in seedCapBreach). Pass the fractions from
 * `seedCapFracs`, so a live pool meets REGIME_BACKTEST §5 item 6's caps.
 */
export function deployRefusal(a: { freeUsdc: number; open: PoolSeed[]; next: PoolSeed; caps: DeployCaps; capacityUsdc?: number | null }): string | null {
  const { caps, next } = a;
  const seed = toMicro(next.seedUsdc);
  if (!(seed > 0)) return "no seed to deploy";
  if (seed > toMicro(caps.seedPerPoolUsdc)) return "the seed is above the per-pool cap";
  if (a.open.length + 1 > caps.maxOpenPools) return "the open-pool cap is reached";
  const deployed = a.open.reduce((s, p) => s + toMicro(p.seedUsdc), 0);
  const wallet = toMicro(Math.max(0, a.freeUsdc)) + deployed;
  const book = a.capacityUsdc == null || !Number.isFinite(a.capacityUsdc) ? null : toMicro(Math.max(0, a.capacityUsdc));
  const capital = book != null && book < wallet ? book : wallet;
  if (deployed + seed > fracOf(capital, caps.globalDeployedFrac)) return "keeper mUSDC is at its deployed cap";
  const side = a.open.filter((p) => p.dir === next.dir).reduce((s, p) => s + toMicro(p.seedUsdc), 0);
  if (side + seed > fracOf(capital, caps.perSideFrac)) return `keeper mUSDC is at its cap for ${next.dir} pools`;
  return null;
}

export interface SaleCaps {
  maxPayoutPerPolicyUsdc: number;
  maxOpenPayoutPerWalletUsdc: number;
  maxPayoutPerWallet24hUsdc: number;
}

/** A wallet's payout exposure, in micro-units (see walletExposure). */
export interface WalletExposure {
  openMicro: number;
  window24hMicro: number;
}

/** Why a policy of `payoutUsdc` may not be sold to a wallet already holding `exposure`, or null. */
export function saleRefusal(a: { payoutUsdc: number; exposure: WalletExposure; caps: SaleCaps }): string | null {
  const payout = toMicro(a.payoutUsdc);
  if (!(payout > 0)) return "Cover needs a payout above zero.";
  if (payout > toMicro(a.caps.maxPayoutPerPolicyUsdc)) {
    return `One policy pays at most $${a.caps.maxPayoutPerPolicyUsdc} here. Pick a smaller cover size.`;
  }
  if (a.exposure.openMicro + payout > toMicro(a.caps.maxOpenPayoutPerWalletUsdc)) {
    return `This wallet already holds as much open cover as one wallet may ($${a.caps.maxOpenPayoutPerWalletUsdc}). Try again once a policy ends.`;
  }
  if (a.exposure.window24hMicro + payout > toMicro(a.caps.maxPayoutPerWallet24hUsdc)) {
    return `This wallet has reached the cover one wallet may hold in 24 hours ($${a.caps.maxPayoutPerWallet24hUsdc}). Try again tomorrow.`;
  }
  return null;
}

/** A sale the keeper let through (POST /market for a named buyer), kept until it can no longer pay. */
export interface SaleRecord {
  wallet: string;
  pda: string;
  payoutUsdc: number;
  ts: number;
}

/**
 * A wallet's payout exposure from what the keeper knows: the sales it let through and the buys and
 * sells it indexed from chain (a direct SDK buy shows up there). Per pool the larger of the two counts.
 *   open:  pools not resolved yet (and pools the keeper does not know, to be safe).
 *   24 h:  the open pools plus pools resolved YES in the last 24 h. Holding this under the cap at
 *          every sale keeps what the wallet is paid in any 24 h window under it too (I13).
 */
export function walletExposure(a: {
  wallet: string;
  now: number;
  markets: Record<string, { resolved: { side: "yes" | "no"; ts: number } | null } | undefined>;
  events: readonly { wallet: string; market: string; kind: string; yes: number }[];
  sales: readonly SaleRecord[];
}): WalletExposure {
  const indexed = new Map<string, number>();
  for (const e of a.events) {
    if (e.wallet !== a.wallet) continue;
    const sign = e.kind === "buy" ? 1 : e.kind === "sell" ? -1 : 0;
    if (sign) indexed.set(e.market, (indexed.get(e.market) ?? 0) + sign * toMicro(e.yes));
  }
  const reserved = new Map<string, number>();
  for (const s of a.sales) if (s.wallet === a.wallet) reserved.set(s.pda, (reserved.get(s.pda) ?? 0) + toMicro(s.payoutUsdc));

  let openMicro = 0;
  let window24hMicro = 0;
  for (const pda of new Set([...indexed.keys(), ...reserved.keys()])) {
    const held = Math.max(0, indexed.get(pda) ?? 0, reserved.get(pda) ?? 0);
    const r = a.markets[pda]?.resolved ?? null;
    if (!r) {
      openMicro += held;
      window24hMicro += held;
    } else if (r.side === "yes" && a.now - r.ts < DAY) {
      window24hMicro += held;
    }
  }
  return { openMicro, window24hMicro };
}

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

/** The seed-cap fractions a new pool is held to (of capital). */
export interface SeedCapFracs {
  globalFrac: number;
  perAssetFrac: number;
  perSideFrac: number;
}

/**
 * The seed caps a new pool meets: always the tighter of the fixed caps here (Block C), the
 * profile's (./profile: GLOBAL_DEPLOYED_PCT, PER_ASSET_PCT, PER_SIDE_PCT) and, for a live pool,
 * REGIME_BACKTEST §5 item 6's (RISK.GLOBAL_SEED_CAP_FRAC 0.60 overall, RISK.SIDE_SEED_CAP_FRAC 0.40
 * per side). A demo pool keeps the fixed and profile caps (§5 exempts demo pools). The one place the
 * keeper's seed caps are combined: createPool and the utilization figure both read it.
 */
export function seedCapFracs(caps: { globalDeployedFrac: number; perAssetFrac: number; perSideFrac: number }, demo: boolean): SeedCapFracs {
  const tightest = (...fracs: number[]): number => Math.min(...fracs.filter((f) => Number.isFinite(f) && f >= 0));
  return {
    globalFrac: tightest(GLOBAL_SEED_CAP_FRAC, caps.globalDeployedFrac, demo ? 1 : RISK.GLOBAL_SEED_CAP_FRAC),
    perAssetFrac: tightest(PER_ASSET_SEED_CAP_FRAC, caps.perAssetFrac),
    perSideFrac: tightest(1, caps.perSideFrac, demo ? 1 : RISK.SIDE_SEED_CAP_FRAC),
  };
}

/** The seed caps a new live pool meets, as `/safety` reports them (a side cap of 1 is no side cap: null). */
export function liveSeedCaps(caps: { globalDeployedFrac: number; perAssetFrac: number; perSideFrac: number }): {
  globalCapFrac: number;
  assetCapFrac: number;
  sideCapFrac: number | null;
} {
  const f = seedCapFracs(caps, false);
  return { globalCapFrac: f.globalFrac, assetCapFrac: f.perAssetFrac, sideCapFrac: f.perSideFrac < 1 ? f.perSideFrac : null };
}

/**
 * REGIME_BACKTEST §5 item 6: when the configured seed is over the side cap's share of capital, a
 * live pool's seed and the max payout per cover shrink by the same factor,
 *     k = min(1, perSideFrac × capital / seedPerPoolUsdc)
 * 1 when the seed fits (or no side cap is set); 0 with no capital.
 */
export function capShrink(a: { seedPerPoolUsdc: number; capitalUsdc: number; perSideFrac: number }): number {
  if (!(a.seedPerPoolUsdc > 0) || !(a.perSideFrac < 1)) return 1;
  const capital = Number.isFinite(a.capitalUsdc) ? Math.max(0, a.capitalUsdc) : 0;
  return Math.max(0, Math.min(1, (Math.max(0, a.perSideFrac) * capital) / a.seedPerPoolUsdc));
}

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

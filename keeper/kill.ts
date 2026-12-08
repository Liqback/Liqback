/**
 * Kill switch (REAL_MONEY_TEST_PLAN.md §5, invariant I14).
 *
 * On ⇒ the keeper opens no pool and sells no cover (POST /market refuses both the lookup and the
 * sale, and the simulated wick is refused), and it pulls its own liquidity out of every open pool.
 * Resolves, the touch receipts, claims (recycle) and fee grants for claims keep running.
 *
 * Three ways on:
 *   ADMIN_KILL=1                 held on from the environment; only unsetting it turns it off.
 *   POST /admin/kill {on:true}   KEEPER_ADMIN_TOKEN from an ADMIN_IP_ALLOWLIST address; kept in the
 *                                store, so it survives a restart. {on:false} turns it off and re-arms
 *                                the daily loss stop from a fresh baseline.
 *   The daily loss stop          DAILY_LOSS_STOP_PCT (required under mainnet-beta, off on devnet
 *                                unless set). See lossStopTripped for what "down X% in 24 h" means.
 */
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { adoptedEmpty } from "./adopt";
import { keeperPubkey, withRpc } from "./chain";
import { keeperEnv } from "./env";
import {
  adminLimits,
  DAY,
  firstBreach,
  hashIp,
  isIpLiteral,
  pruneRateLog,
  recordEvent,
  secretMatches,
  toMicro,
  type Caller,
} from "./limits";
import { pullKeeperLiquidity } from "./pull";
import { flushStore, loadStore, markDirty, type StoredMarket } from "./store";

export interface KillRecord {
  source: "admin" | "auto";
  reason: string;
  sinceTs: number;
}

export interface BookSample {
  ts: number;
  /** Book value in micro-units (see bookMicro). */
  micro: number;
}

/** Persisted in the store (StoreData.kill). */
export interface KillStore {
  /** The switch as the admin endpoint or the loss stop left it; null = off (ADMIN_KILL aside). */
  switch: KillRecord | null;
  /** Book samples for the daily loss stop, newest last, at most 24 h old. */
  book: BookSample[];
  /** Open pools whose keeper LP was pulled while the switch was on. Cleared when it goes off. */
  pulled: string[];
}

export interface KillState {
  on: boolean;
  source: "env" | "admin" | "auto" | null;
  reason: string | null;
  sinceTs: number | null;
  /** Pulling keeper LP on kill is wired to ./pull (see pullOnKill). */
  pullWired: boolean;
  pulled: number;
}

export const KILL_MESSAGE = "Cover sales are paused on this deployment. Policies already sold still resolve and pay out.";

/** What the switch stops. Everything else (resolve, claim, recycle, pull, fee grants) keeps running. */
export type KeeperAction = "create" | "sell" | "sim-wick" | "resolve" | "claim" | "recycle" | "pull" | "gas";
const STOPPED: ReadonlySet<KeeperAction> = new Set<KeeperAction>(["create", "sell", "sim-wick"]);
export const killAllows = (action: KeeperAction, on: boolean): boolean => !(on && STOPPED.has(action));

/** Book samples are taken at most this often. */
export const BOOK_SAMPLE_SECS = 300;

const killStore = (): KillStore => {
  const d = loadStore();
  d.kill ??= { switch: null, book: [], pulled: [] };
  d.kill.book ??= [];
  d.kill.pulled ??= [];
  return d.kill;
};

export function killState(): KillState {
  const env = keeperEnv();
  const k = loadStore().kill;
  const sw = k?.switch ?? null;
  const base = { pullWired: PULL_WIRED, pulled: k?.pulled?.length ?? 0 };
  if (env.adminKill) return { on: true, source: "env", reason: "ADMIN_KILL is set", sinceTs: sw?.sinceTs ?? null, ...base };
  if (sw) return { on: true, source: sw.source, reason: sw.reason, sinceTs: sw.sinceTs, ...base };
  return { on: false, source: null, reason: null, sinceTs: null, ...base };
}

export const killActive = (): boolean => killState().on;

// ---- admin endpoint ----------------------------------------------------------

export type AdminKillResult =
  | { ok: true; kill: KillState }
  | { ok: false; status: number; error: string; retryAfter?: number };

/** True when the caller's (hashed) IP is one of the allow-listed addresses. */
export function ipAllowed(caller: Caller, allowList: readonly string[]): boolean {
  return allowList.some((ip) => isIpLiteral(ip) && hashIp(ip) === caller.ipKey);
}

/**
 * POST /admin/kill. Order: the configuration, the IP allow-list, the per-caller limit (so a token
 * cannot be guessed at speed), then the token. A missing allow-list or token refuses everything.
 * Only an allow-listed caller is counted, so strangers cannot grow the stored rate log
 * (SECURITY_REVIEW M4).
 */
export function adminKill(a: { caller: Caller; token: string | null | undefined; on: boolean; reason?: string; now: number }): AdminKillResult {
  const env = keeperEnv();
  if (env.adminIps.length === 0 || !env.adminToken) {
    return { ok: false, status: 403, error: "The admin endpoint is not configured on this keeper." };
  }
  if (!ipAllowed(a.caller, env.adminIps)) return { ok: false, status: 403, error: "Not allowed from this address." };

  const d = loadStore();
  d.rate = pruneRateLog(d.rate, a.now);
  const limits = adminLimits(a.caller);
  const breach = firstBreach(d.rate, limits, a.now);
  if (breach) return { ok: false, status: 429, error: "Too many admin requests.", retryAfter: breach.retryAfter };
  recordEvent(d.rate, limits, a.now);
  markDirty();

  if (!secretMatches(a.token, env.adminToken)) return { ok: false, status: 401, error: "Admin token required." };

  const k = killStore();
  if (a.on) {
    const reason = (a.reason ?? "").trim().slice(0, 200) || "turned on by an operator";
    k.switch = k.switch?.source === "admin" ? { ...k.switch, reason } : { source: "admin", reason, sinceTs: a.now };
    console.error(`[keeper] KILL SWITCH ON (admin): ${reason}`);
  } else {
    if (env.adminKill) return { ok: false, status: 409, error: "ADMIN_KILL is set in the keeper's environment; unset it to turn the switch off." };
    k.switch = null;
    k.pulled = [];
    // Re-arm the loss stop from now: the drop that tripped it must not trip it again on the next tick.
    k.book = [];
    console.error("[keeper] kill switch off (admin)");
  }
  markDirty();
  flushStore(true);
  return { ok: true, kill: killState() };
}

// ---- daily loss stop ---------------------------------------------------------

/**
 * The keeper's book, as far as it can measure it without pricing anything: its free mUSDC plus the
 * seed it put into every pool it has not recycled yet (open pools, and resolved pools whose
 * residuals it has not claimed back). A pool's result therefore lands in the book when its seed
 * comes back (recycle), as the difference between what came back and the seed. A pool the keeper
 * pulled its liquidity from (./pull) counts its seed less the mUSDC the pull redeemed, which is in
 * the free balance already: the pull itself moves the book by nothing. Fee grants are SOL, not mUSDC,
 * and do not count.
 *
 * A pool adopted from chain counts the seed its LP position records (./adopt), or the fallback while
 * unread. An adopted pool the keeper holds no shares in counts nothing: the keeper that opened it
 * pulled it, and what came back is in the free balance. Counted at the fallback, each such pool would
 * take a whole seed out of the book at its recycle, and trip the loss stop on money that never left.
 */
export function bookMicro(
  freeUsdc: number,
  markets: readonly Pick<StoredMarket, "seedUsdc" | "residualsClaimed" | "pull" | "keeperLp">[],
  fallbackSeedUsdc: number,
): number {
  let seeded = 0;
  for (const m of markets) {
    if (m.residualsClaimed || adoptedEmpty(m)) continue;
    seeded += toMicro(m.seedUsdc ?? fallbackSeedUsdc);
    const back = m.pull && m.pull.state !== "pending" ? m.pull.redeemedUsdc : null;
    if (back != null) seeded -= toMicro(back);
  }
  return toMicro(freeUsdc) + seeded;
}

/**
 * "Book down X% in 24 h": the newest sample is at least `frac` below the highest sample of the last
 * 24 hours (a drawdown from the 24 h peak, so a slow bleed after a high is caught too).
 */
export function lossStopTripped(samples: readonly BookSample[], now: number, frac: number | null): { peak: number; current: number } | null {
  if (frac == null || !(frac > 0) || samples.length < 2) return null;
  const recent = samples.filter((s) => now - s.ts < DAY && s.ts <= now);
  if (recent.length < 2) return null;
  const current = recent[recent.length - 1].micro;
  const peak = Math.max(...recent.map((s) => s.micro));
  if (!(peak > 0)) return null;
  const bps = BigInt(Math.round(frac * 10_000));
  const drop = BigInt(Math.max(0, peak - current));
  return drop * 10_000n >= BigInt(peak) * bps ? { peak, current } : null;
}

/** Add a sample (at most one per BOOK_SAMPLE_SECS) and drop those older than 24 h. */
export function addBookSample(book: BookSample[], sample: BookSample): BookSample[] {
  const last = book[book.length - 1];
  const next = last && sample.ts - last.ts < BOOK_SAMPLE_SECS ? book : [...book, sample];
  return next.filter((s) => sample.ts - s.ts < DAY);
}

/** The keeper's free mUSDC, read strictly: a failed read throws and is never taken as 0. */
async function readFreeUsdc(): Promise<number> {
  const pk = keeperPubkey();
  if (!pk) throw new Error("no keeper key");
  const ata = getAssociatedTokenAddressSync(new PublicKey(keeperEnv().usdcMint), pk);
  const b = await withRpc(({ connection }) => connection.getTokenAccountBalance(ata));
  const raw = Number(b.value.amount);
  if (!Number.isFinite(raw)) throw new Error("unreadable balance");
  return raw / 1e6;
}

async function sampleBook(markets: readonly StoredMarket[], now: number): Promise<void> {
  const env = keeperEnv();
  const frac = env.caps.dailyLossStopFrac;
  if (frac == null) return;
  const k = killStore();
  const last = k.book[k.book.length - 1];
  if (last && now - last.ts < BOOK_SAMPLE_SECS) return;
  let free: number;
  try {
    free = await readFreeUsdc();
  } catch (e) {
    // Unavailable is not zero: no sample, and nothing trips on it.
    console.error(`[keeper] book read unavailable: ${(e as Error).message}`);
    return;
  }
  k.book = addBookSample(k.book, { ts: now, micro: bookMicro(free, markets, env.seedUsdc) });
  markDirty();
  if (k.switch || env.adminKill) return;
  const hit = lossStopTripped(k.book, now, frac);
  if (hit) {
    const pct = (((hit.peak - hit.current) / hit.peak) * 100).toFixed(1);
    const reason = `book down ${pct}% in 24 h ($${(hit.peak / 1e6).toFixed(2)} → $${(hit.current / 1e6).toFixed(2)}); DAILY_LOSS_STOP_PCT is ${(frac * 100).toFixed(1)}`;
    k.switch = { source: "auto", reason, sinceTs: now };
    console.error(`[keeper] PAGE: KILL SWITCH ON (daily loss stop): ${reason}`);
    flushStore(true);
  }
}

// ---- pulling keeper LP on kill -------------------------------------------------

/**
 * ─── THE ONE CALL SITE THAT PULLS KEEPER LIQUIDITY ON KILL ───
 * Block C's pullKeeperLiquidity (./pull) withdraws every keeper LP share and redeems the pairs that
 * come back. It is idempotent and shares a pull already in flight; one that has not landed is tried
 * again next tick. Returns true once the keeper holds no LP in `m`.
 */
export const PULL_WIRED: boolean = true;
async function pullOnKill(m: StoredMarket): Promise<boolean> {
  // An adopted pool the keeper holds no shares in (./adopt): nothing of the keeper's to take out.
  if (adoptedEmpty(m)) return true;
  const p = await pullKeeperLiquidity(m, "kill-switch");
  return p != null && (p.state === "landed" || p.state === "none");
}

/**
 * One keeper-tick step, run after the touch and halt pulls: sample the book (and trip the loss
 * stop), then, while the switch is on, pull keeper LP from every open pool not pulled yet.
 */
export async function killTick(markets: readonly StoredMarket[], now: number): Promise<void> {
  await sampleBook(markets, now);
  if (!killActive() || !PULL_WIRED) return;
  const k = killStore();
  for (const m of markets) {
    if (m.resolved || now >= m.endTs || k.pulled.includes(m.pda)) continue;
    try {
      if (await pullOnKill(m)) {
        k.pulled.push(m.pda);
        markDirty();
        flushStore(true);
      }
    } catch (e) {
      console.error(`[keeper] kill pull failed for ${m.name}: ${(e as Error).message}`);
    }
  }
}

/**
 * Keeper persistence: a small JSON file, written atomically on every change
 * that matters (a new market, a new extreme, a touch, a resolution). A restart
 * therefore cannot lose a touch. Touch proofs are additionally published
 * on-chain as memo transactions (see resolver.ts), and the price path can be
 * rebuilt from Phoenix 1-minute candles (see watcher.ts), so even a wiped disk
 * on a serverless host still resolves correctly.
 */
import fs from "node:fs";
import path from "node:path";
import type { CrossState } from "../src/lib/engine/barrier";
import type { KeeperMarket, PolicyEvent, PoolPull, PullReason, Sym } from "../src/lib/types";
import { repairEvents } from "./classify";
import type { CoverageProof } from "./coverage";
import { keeperEnv } from "./env";
import type { TapeSnapshot } from "../src/lib/tape/tape";
import type { GasLog } from "./gas";
import type { CrisisMark } from "./halt";
import type { KillStore } from "./kill";
import type { RateLog, SaleRecord } from "./limits";
import type { RecycleBook } from "./recycle";
import type { TapeJobState } from "./tape";
import type { SolSample } from "../src/lib/safety/runway";

export interface StoredMarket extends KeeperMarket {
  /** Last time a live price sample was folded into min/max (ms). */
  lastSampleMs?: number;
  /** Newest signature already indexed for the policy feed. */
  indexedSig?: string;
  lastIndexMs?: number;
  /** Candle back-fill covers the window up to this unix-second. */
  backfilledTo?: number;
  resolveAttempts?: number;
  /** Bookkeeping for filling in a missing resolution signature from chain. */
  resolveSigAttempts?: number;
  lastResolveSigAttemptMs?: number;
  /** mUSDC the keeper seeded this pool with (the global seed cap counts it while the pool is open). */
  seedUsdc?: number;
  /** Proof-memo publication bookkeeping (retried until it lands). */
  memoAttempts?: number;
  lastMemoAttemptMs?: number;
  /** The candle coverage a NO was decided on (invariant I9; see ./coverage). */
  coverage?: CoverageProof;
  /** Resolution held for want of evidence: why, since when, last check (unix seconds; see ./resolver). */
  resolveHold?: { reason: string; since: number; lastCheck: number };
  /** The strike's distance from spot when the keeper opened the pool, % of the strike (sets its halt distance, see ./halt). */
  openDistPct?: number;
  /** The keeper's liquidity pull, with its retry bookkeeping (see ./pull). */
  pull?: StoredPull;
  /**
   * A pool whose seed this store never recorded (adopted from chain by ./core `discover`): whether the
   * keeper held LP shares in it when ./adopt read them (unix seconds). `held: false`: the keeper that
   * opened it had already pulled its liquidity, so none of the keeper's seed is in it (./pull
   * `keeperLiquidityIn`). Store-only: `/state` never shows it, and it is not a pull. Absent while
   * unread: the pool then counts at the configured seed.
   */
  keeperLp?: { held: boolean; readAt: number };
  /** A cross through K that has not yet held long enough to be a touch (see `stepTouch`). */
  cross?: CrossState;
  /** Seed recycling and the daily sweeper (./recycle). */
  recycle?: RecycleBook;
}

export interface StoredPull extends PoolPull {
  /** Always known in the store; `/state` withholds it while a touch pull is in flight. */
  reason: PullReason;
  requestedAt: number;
  attempts: number;
  lastAttemptMs?: number;
  lastError?: string;
  /** Set once the "not landed 10 s after the touch" alert has been logged. */
  alertedAt?: number;
}

export interface StoreData {
  version: 1;
  markets: Record<string, StoredMarket>;
  events: PolicyEvent[];
  lastTickTs: number | null;
  lastDiscoverMs: number;
  lastFaucetMs: number;
  /** Fee sponsorship: burner address → unix seconds of its SOL grants in the last day (see ./gas). */
  gas: GasLog;
  /** Fee sponsorship: burner address → grants it has ever had (the lifetime cap, see ./gas). */
  gasLifetime: Record<string, number>;
  /** Abuse limits: limit key (hashed IP, never the address) → unix seconds of counted events (see ./limits). */
  rate: RateLog;
  /** Assets in a crisis pause (see ./halt): kept on disk so a restart does not cut the 15 calm minutes short. */
  crisis?: Partial<Record<Sym, CrisisMark>>;
  /** Wick Tape: the last good 24h Phoenix liquidation snapshot (see ./tape). Absent until the job has run. */
  tape?: TapeSnapshot;
  tapeJob?: TapeJobState;
  /** /safety: the keeper's SOL balance every 20 min over 7 days (see ./sol-log), for its burn and runway. */
  solLog?: SolSample[];
  /** Kill switch and the daily loss stop's book samples (./kill). */
  kill?: KillStore;
  /** Sales let through for a named buyer, for the per-wallet caps (./sales). */
  sales?: SaleRecord[];
}

const empty = (): StoreData => ({
  version: 1,
  markets: {},
  events: [],
  lastTickTs: null,
  lastDiscoverMs: 0,
  lastFaucetMs: 0,
  gas: {},
  gasLifetime: {},
  rate: {},
});

const MAX_EVENTS = 2000;
const MAX_MARKETS = 400;

const g = globalThis as unknown as { __airbagStore?: { data: StoreData; dirty: boolean } };

function file(): string {
  return path.resolve(keeperEnv().storePath);
}

export function loadStore(): StoreData {
  if (g.__airbagStore) return g.__airbagStore.data;
  let data = empty();
  try {
    const raw = fs.readFileSync(file(), "utf8");
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    data = { ...empty(), ...parsed, version: 1 };
  } catch {
    // first run, or an ephemeral disk: start clean and rebuild from chain
  }
  // Underwriter withdrawals an older keeper stored as cover sales (see ./classify).
  const repaired = Array.isArray(data.events) ? repairEvents(data.events) : 0;
  g.__airbagStore = { data, dirty: repaired > 0 };
  return data;
}

export function markDirty(): void {
  loadStore();
  g.__airbagStore!.dirty = true;
}

/** Write if anything changed. Atomic: temp file + rename. */
export function flushStore(force = false): void {
  const s = g.__airbagStore;
  if (!s || (!s.dirty && !force)) return;
  const d = s.data;
  if (d.events.length > MAX_EVENTS) d.events = d.events.slice(-MAX_EVENTS);
  const keys = Object.keys(d.markets);
  if (keys.length > MAX_MARKETS) {
    const drop = keys
      .map((k) => d.markets[k])
      .filter((m) => m.resolved)
      .sort((a, b) => a.endTs - b.endTs)
      .slice(0, keys.length - MAX_MARKETS);
    for (const m of drop) delete d.markets[m.pda];
  }
  try {
    const f = file();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d));
    fs.renameSync(tmp, f);
    s.dirty = false;
  } catch (e) {
    console.error("[keeper] store write failed:", (e as Error).message);
  }
}

export function upsertMarket(m: StoredMarket): StoredMarket {
  const d = loadStore();
  d.markets[m.pda] = { ...d.markets[m.pda], ...m };
  markDirty();
  return d.markets[m.pda];
}

export function addEvents(events: PolicyEvent[]): void {
  if (events.length === 0) return;
  const d = loadStore();
  const seen = new Set(d.events.map((e) => `${e.sig}:${e.kind}`));
  for (const e of events) {
    if (!seen.has(`${e.sig}:${e.kind}`)) d.events.push(e);
  }
  d.events.sort((a, b) => a.ts - b.ts);
  markDirty();
}

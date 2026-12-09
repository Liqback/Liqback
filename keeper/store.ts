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
import type { KeeperMarket, MarkStuck, PolicyEvent, PoolPull, PullReason, Sym } from "../src/lib/types";
import { repairEvents } from "./classify";
import type { CoverageProof } from "./coverage";
import type { CrisisRecord } from "./crisis";
import { keeperEnv } from "./env";
import type { TapeSnapshot } from "../src/lib/tape/tape";
import type { GasLog } from "./gas";
import type { TestFundsLog } from "./test-funds";
import type { CrisisMark, ModeMark } from "./halt";
import type { VolMark } from "../src/lib/risk/regime";
import type { ModeDay } from "./modes";
import type { KillStore } from "./kill";
import type { StoredProfile } from "./profiles";
import type { RateLog, SaleRecord } from "./limits";
import type { RecycleBook } from "./recycle";
import type { TapeJobState } from "./tape";
import type { SolSample } from "../src/lib/safety/runway";
import type { SolLedgerBehind, SolMove } from "./sol-ledger";
import type { HlCrossState } from "../src/lib/venues/hl-touch";
import type { HlCover } from "./hl-watch";
import type { HlRiskStore } from "./hl-risk";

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
   * keeper held LP shares in it when ./adopt read them (unix seconds). Held: `seedUsdc` is set from the
   * position's own deposit when it records one. `held: false`: the keeper that opened it had already
   * pulled its liquidity, so none of the keeper's seed is in it (./adopt `adoptedEmpty`). Store-only:
   * `/state` never shows it, and it is not a pull. Absent while unread: the pool then counts at the
   * configured seed.
   */
  keeperLp?: { held: boolean; readAt: number };
  /** When ./core `discover` adopted this pool from chain (unix seconds). Absent for a pool this store opened. */
  adoptedAt?: number;
  /**
   * An adopted pool: when ./adopt read its history for the keeper's touch receipt (unix seconds). A receipt
   * found there is the pool's `touch`. Absent while unread: an open adopted pool sells no cover.
   */
  touchReadAt?: number;
  /** A cross through K that has not yet held long enough to be a touch (see `stepTouch`). */
  cross?: CrossState;
  /** Seed recycling and the daily sweeper (./recycle). */
  recycle?: RecycleBook;
  /** Hyperliquid pools only (./hl-watch): an open cross through K on Hyperliquid's mark (src/lib/venues/hl-touch.ts). */
  hlCross?: HlCrossState;
  /** Hyperliquid pools only (./hl-watch): which part of the window the keeper sampled, and the gaps in it. */
  hlCover?: HlCover;
  /**
   * Opened for a typed-in position's sale (Any position mode, src/config/any-position.ts): such pools have their
   * own small open-pool cap (ANY_POSITION.MAX_OPEN_POOLS, ./core), so they never take the room Phoenix covers
   * need. Store-only: `/state` never shows it. Lost with the keeper's disk; the total open-pool cap still holds.
   */
  declaredOpen?: true;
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
  /**
   * Airbag's test funds (see ./test-funds): the internal claim log (wallet, time, amount, signature) and
   * 24 hours of per-network counts under a keyed hash. Absent until the first claim.
   */
  testFunds?: TestFundsLog;
  /** Abuse limits: limit key (hashed IP, never the address) → unix seconds of counted events (see ./limits). */
  rate: RateLog;
  /** Assets in a crisis pause (see ./halt): kept on disk so a restart does not cut the 15 calm minutes short. */
  crisis?: Partial<Record<Sym, CrisisMark>>;
  /** Each crisis start and end the keeper saw, from Dec 6 (./crisis): /safety's crisis log. */
  crisisHistory?: CrisisRecord[];
  /**
   * Each asset's volatility mark (src/lib/risk/regime.ts `nextVolMark`), on disk like `crisis`: a restart
   * keeps a volatility CRISIS, its 20-minute calm clock and its open crisis-log record (./pull).
   */
  volMarks?: Partial<Record<Sym, VolMark>>;
  /** Wick Tape: the last good 24h Phoenix liquidation snapshot (see ./tape). Absent until the job has run. */
  tape?: TapeSnapshot;
  tapeJob?: TapeJobState;
  /** /safety: the keeper's SOL balance every 20 min over 7 days (see ./sol-log), for its burn and runway. */
  solLog?: SolSample[];
  /** Every change to the keeper's SOL over 7 days, one per transaction, read from chain (./sol-ledger). */
  solMoves?: SolMove[];
  /** The newest keeper signature ./sol-ledger has read; the next pass reads from there. */
  solMovesCursor?: string | null;
  /** The last pass that found more new keeper transactions than it reads (unix seconds), so some are missing. */
  solMovesGapAt?: number;
  /** Set while the last pass left transactions to read (its cap, or a refused read): how far it got. */
  solMovesBehind?: SolLedgerBehind | null;
  /**
   * Risk state kept per venue (docs/MULTI_VENUE.md §4 step 7). Phoenix's stays where it always was (`crisis`,
   * `volMarks`, `modes`); only other venues' go here. Absent until VENUES.HYPERLIQUID_ENABLED has run (./hl-risk).
   */
  venueRisk?: { hyperliquid?: HlRiskStore; jupiter?: HlRiskStore };
  /** Opt-in wallet profiles: a signed display name and colour per wallet (./profiles). Absent until the first. */
  profiles?: Record<string, StoredProfile>;
  /** Kill switch and the daily loss stop's book samples (./kill). */
  kill?: KillStore;
  /** Sales let through for a named buyer, for the per-wallet caps (./sales). */
  sales?: SaleRecord[];
  /** RISK_MODES_V2: each asset's mode mark (./modes, ./halt `nextModeMark`), on disk so a restart keeps its calm spell. */
  modes?: Partial<Record<Sym, ModeMark>>;
  /** RISK_MODES_V2: minutes per mode per asset per CST day, the last 31 days (./modes `countModeMinutes`). */
  modeDays?: ModeDay[];
  /**
   * Each spell of a stuck Phoenix mark the keeper saw (./stuck), the last STUCK_KEEP_SECS: an open one is still
   * on (a restart starts stuck), and the resolver holds any pool whose window overlaps one.
   */
  stuckMarks?: StuckMarkRecord[];
}

/** One stuck-mark spell (./stuck): from when the mark stopped being trustworthy to when it was fresh again (null: still stuck). */
export interface StuckMarkRecord {
  symbol: Sym;
  rule: MarkStuck["rule"];
  since: number;
  detectedAt: number;
  endedAt: number | null;
  maxGapPct: number;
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

export const MAX_EVENTS = 2000;
/** Pools the store keeps before it moves settled ones to the archive (see `archiveOverflow`). */
export const MAX_MARKETS = 400;

/** Settled pools moved out of the store, whole (see `archiveOverflow`). */
export interface ArchiveData {
  version: 1;
  markets: Record<string, StoredMarket>;
}

const g = globalThis as unknown as { __airbagStore?: { data: StoreData; dirty: boolean }; __airbagArchive?: { file: string; data: ArchiveData } };

function file(): string {
  return path.resolve(keeperEnv().storePath);
}

/** The archive file, next to the store: `keeper-store.json` → `keeper-store.archive.json`. */
export function archiveFile(): string {
  return file().replace(/\.json$/i, "") + ".archive.json";
}

/** Write `data` to `f` atomically (temp file + rename). Throws on failure. */
function writeAtomic(f: string, data: unknown): void {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, f);
}

/** The archive, read from disk once per process and store path (empty when there is none yet). */
export function loadArchive(): ArchiveData {
  const f = archiveFile();
  if (g.__airbagArchive?.file === f) return g.__airbagArchive.data;
  let data: ArchiveData = { version: 1, markets: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(f, "utf8")) as Partial<ArchiveData>;
    if (parsed && parsed.markets && typeof parsed.markets === "object") data = { version: 1, markets: parsed.markets };
  } catch {
    // no archive yet
  }
  g.__airbagArchive = { file: f, data };
  return data;
}

/** A pool the store has moved to the archive. */
export const isArchived = (pda: string): boolean => Object.prototype.hasOwnProperty.call(loadArchive().markets, pda);

/** Resolved, with the keeper's seed recycled out of it: nothing left in it for the recycler or the sweeper. */
const settled = (m: StoredMarket): boolean => Boolean(m.resolved) && m.residualsClaimed === true;

/**
 * Fix-list item 6 (BUILD_REVIEW_02671a5). Past MAX_MARKETS pools, move settled pools to the archive file,
 * oldest first, until the store is back at the cap. Each pool moves whole: its touch receipt, resolution,
 * coverage, pull and recycle book.
 *
 * Before 6 Dec 2026 the store deleted its oldest resolved pools here, and discover() adopted them again
 * from chain the next minute, with no touch on record and no recycle book. So the store churned at the
 * cap, an old policy page lost its touch receipt, and the sweeper went over the same re-adopted pools
 * again and again. Now discover() leaves an archived pool alone, and a policy page reads it from the
 * archive (./core `getMarket`).
 *
 * A pool not settled yet stays in the store even past the cap: the recycler and the sweeper still need
 * it. The archive is written before the pools leave the store. A crash in between can leave a pool in
 * both, never in neither, and the next flush moves it again.
 */
function archiveOverflow(d: StoreData): void {
  const keys = Object.keys(d.markets);
  if (keys.length <= MAX_MARKETS) return;
  const move = keys
    .map((k) => d.markets[k])
    .filter(settled)
    .sort((a, b) => a.endTs - b.endTs)
    .slice(0, keys.length - MAX_MARKETS);
  if (move.length === 0) return;
  const a = loadArchive();
  const next: ArchiveData = { version: 1, markets: { ...a.markets } };
  for (const m of move) next.markets[m.pda] = m;
  writeAtomic(archiveFile(), next);
  g.__airbagArchive = { file: archiveFile(), data: next };
  for (const m of move) delete d.markets[m.pda];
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
  try {
    archiveOverflow(d);
  } catch (e) {
    // Nothing left the store: the pools are archived at a later flush.
    console.error("[keeper] archive write failed:", (e as Error).message);
  }
  try {
    writeAtomic(file(), d);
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

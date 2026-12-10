import type { TapeSnapshot } from "./tape/tape";
import type { SolBurn } from "./safety/runway";
import type { SolSpend } from "@keeper/sol-ledger";
import type { BusySide } from "./risk/pricing";
import type { RpcSponsor } from "./rpc-sponsor";

export type Sym = "SOL" | "BTC" | "ETH";
export const SYMBOLS: Sym[] = ["SOL", "BTC", "ETH"];

export type Side = "long" | "short";
/** Barrier direction of a cover pool: DN = pays if price falls to K (protects longs). */
export type Dir = "DN" | "UP";
export type DurationPreset = "5m" | "15m" | "1h" | "24h";
export type CoverPct = 50 | 80 | 100;

export const dirForSide = (side: Side): Dir => (side === "long" ? "DN" : "UP");
export const sideForDir = (dir: Dir): Side => (dir === "DN" ? "long" : "short");

/** A perp venue Liqback can read. Phoenix is the original one; a position or pool that names no venue is Phoenix's. */
export type VenueId = "phoenix" | "hyperliquid" | "pacifica" | "jupiter";

/**
 * A venue a cover pool can settle on: one whose price the keeper samples. Pacifica is read-only (positions shown, no
 * cover sold), so no pool name, store entry or memo can name it. Hyperliquid and Jupiter pools exist only with their
 * switches on (src/config/venues.ts).
 */
export type PoolVenueId = "phoenix" | "hyperliquid" | "jupiter";

export interface PerpPosition {
  id: string;
  /** "declared": typed in by the trader in Any position mode (src/config/any-position.ts); nothing about it was read. */
  source: "phoenix-live" | "hyperliquid-live" | "pacifica-live" | "jupiter-live" | "simulated" | "declared";
  /** Where the position lives. Absent on everything read before venues existed, and on a typed-in one: Phoenix (its cover pays on Phoenix's price). */
  venue?: VenueId;
  /** Mainnet pubkey (Phoenix, Pacifica, Jupiter), lower-case 0x address (Hyperliquid), "demo" for the simulated preset, or "declared" for a typed-in position. */
  authority: string;
  symbol: Sym;
  side: Side;
  sizeBase: number;
  notionalUsd: number;
  entryPrice: number;
  markPrice: number;
  oraclePrice: number;
  /**
   * Phoenix has no leverage field. For a position with collateral of its own: notional / collateral.
   * For one that shares its collateral (cross margin): the account's leverage, every position's
   * value over that collateral, when Phoenix reports those values; this position's notional over
   * the collateral (a floor, not a figure to show) when it does not.
   */
  leverage: number;
  /** M — the margin that cover % applies to. Shared with other positions when `marginShared` > 1. */
  collateralUsd: number;
  /**
   * Open positions on the same Phoenix subaccount, this one included, in every market. More than
   * one means the collateral is shared: it is not this position's margin.
   */
  marginShared?: number;
  /** Set when `leverage` is the whole account's (see above). */
  accountLeverage?: number;
  /** null when Phoenix reports -1 / missing: no boundary, cannot insure. */
  liqPrice: number | null;
  distanceToLiqPct: number | null;
  unrealizedPnlUsd: number;
  /**
   * Set when this is a policy receipt's record of a Phoenix position, not a live read of it:
   *   "gone"       Phoenix was read and no longer lists the position (closed or liquidated)
   *   "as-bought"  Phoenix has not been read for it (still loading, or the receipt names no wallet)
   * Size, entry, margin and liquidation line are then as they stood at purchase; prices are live.
   */
  recorded?: "gone" | "as-bought";
}

export interface PriceTick {
  symbol: Sym;
  mark: number;
  oracle: number;
  /** Only present when PYTH_HERMES_API_KEY is configured server-side. */
  pyth?: number;
  ts: number;
}

export type PriceSource =
  | "phoenix-mark"
  | "phoenix-oracle"
  | "pyth"
  | "demo-sim"
  | "hyperliquid-mark"
  | "hyperliquid-oracle"
  /** A Hyperliquid 1-minute TRADE candle, read only to fill a gap in the keeper's mark samples (docs/MULTI_VENUE.md). */
  | "hyperliquid-trade"
  /** Jupiter's dovesAg oracle account, the price Jupiter liquidates on, as the keeper samples it over Solana RPC. */
  | "jupiter-oracle"
  /** A Pyth 1-minute candle (Pyth Benchmarks), read only to fill a gap in the keeper's Jupiter oracle samples. */
  | "jupiter-pyth";

/**
 * Which live touch rule fired: "mark" when the Phoenix mark (what Phoenix liquidates on) held at or through K,
 * "2of3" when two of mark, oracle and Pyth held there within 0.3% of each other. Either way over two samples
 * at least 2 s apart.
 */
export type TouchRule = "mark" | "2of3";

/** Proof receipt stamped by the keeper the first time a path touches K. */
export interface TouchProof {
  price: number;
  source: PriceSource;
  /** Keeper clock (unix s) at the first sample of the touch. */
  ts: number;
  mark: number;
  oracle: number;
  pyth?: number;
  min: number;
  max: number;
  /** True when produced by the badged demo simulator, never by a real tick. */
  simulated: boolean;
  /** Devnet memo transaction that publishes this receipt on-chain. */
  memoSig?: string;
  // The fields below are optional: receipts from before the two-sample rule, demo wicks and touches read
  // from 1-minute mark candles do not have them, and every reader must accept a receipt without them.
  /** The live rule that fired. */
  rule?: TouchRule;
  /** Keeper clock (unix s) at the sample that confirmed the touch. */
  confirmTs?: number;
  /** The deciding feed's price at that confirming sample. */
  confirmPx?: number;
  /** Phoenix's own time (unix s) for the mark at the first sample. */
  markTs?: number;
  /** Phoenix's own time (unix s) for the oracle at the first sample. */
  oracleTs?: number;
  /** Pyth's publish_time (unix s) at the first sample, when Pyth counted. */
  pythTs?: number;
  /**
   * The venue's time (unix s) for the mark at the CONFIRMING sample. Hyperliquid: its info API gives no time with the
   * mark, so this and `markTs` are the RESPONSE time of the answer the mark came in (its HTTP Date header): they show the
   * answer was fresh, not when Hyperliquid computed the mark, and cannot be read back from Hyperliquid later. Jupiter:
   * the oracle account's on-chain publish time.
   */
  confirmMarkTs?: number;
  /**
   * Where the deciding prices were read: "hl/info:metaAndAssetCtxs" on Hyperliquid, "solana:<oracle account>" on
   * Jupiter. Phoenix receipts omit it.
   */
  endpoint?: string;
  /** Jupiter only: the Solana slot each deciding oracle read was answered at (first and confirming sample). */
  slot?: number;
  confirmSlot?: number;
}

export interface KeeperMarket {
  pda: string;
  marketId: number;
  name: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  /** On-chain endTs (unix seconds). */
  endTs: number;
  /** Simulator-eligible demo pool (":D" suffix). */
  demo: boolean;
  createdAt: number;
  createSig?: string;
  minPx: number | null;
  maxPx: number | null;
  samples: number;
  touch: TouchProof | null;
  resolved: { side: "yes" | "no"; sig: string | null; ts: number } | null;
  residualsClaimed?: boolean;
  /** Opened by the keeper's standing job (keeper/standing.ts), not for a visitor. Lost with the keeper's disk; nothing depends on it. */
  standing?: boolean;
  /**
   * The keeper took its own liquidity out of this pool (keeper/pull.ts): the pool sells no more
   * cover from the keeper's seed. Cover already bought still pays if the pool is touched.
   */
  pull?: PoolPull;
  /** The venue whose price settles the pool (absent: Phoenix). Set only for an `ABG-HL:` pool, which exists only with VENUES.HYPERLIQUID_ENABLED on. */
  venue?: PoolVenueId;
  /** Hyperliquid pools: the independent re-derivation from public trade candles once resolved (keeper/hl-watch.ts). Shown on /proof. */
  crossCheck?: CrossCheck;
}

/** A resolved Hyperliquid pool checked against public trade candles (src/lib/venues/hyperliquid-check.ts `crossCheckResolution`). */
export interface CrossCheck {
  /** agrees / disagrees with the side the pool resolved to; unknown: the trades cannot settle it either way. */
  verdict: "agrees" | "disagrees" | "unknown";
  reason: string;
  /** Unix seconds. */
  checkedAt: number;
}

/**
 * Why the keeper pulled its liquidity from a pool. "unsold": a sandbox pool nobody bought into in its
 * first minutes gave its seed back (keeper/unsold.ts); no price or risk rule set it off.
 */
/** "lead-floor" and "cex-lead": LP levers 1 and 2 (src/config/lp-levers.ts), never set while they are off. */
export type PullReason = "touch" | "halt-zone" | "crisis" | "kill-switch" | "standing" | "manual" | "unsold" | "lead-floor" | "cex-lead";

/** A keeper liquidity pull, as `/state` shows it. */
export interface PoolPull {
  /**
   * pending: the withdraw has not landed yet (sales are stopped meanwhile).
   * landed: the keeper's LP shares in the pool are 0.
   * none: the keeper had no shares in the pool to pull.
   * expired: the window closed before the withdraw landed (no swap can land after endTs).
   */
  state: "pending" | "landed" | "none" | "expired";
  /** Withheld (null) while a pull after a touch is still in flight, so the state does not announce the touch first. */
  reason: PullReason | null;
  requestedAt: number | null;
  landedAt: number | null;
  withdrawSig: string | null;
  redeemSig: string | null;
  /** mUSDC the keeper got back by redeeming YES+NO pairs; null until that step has run. */
  redeemedUsdc: number | null;
  /** Halt zone: spot's distance from the strike when the pool halted, and the halt distance in force (% of the strike). */
  distPct?: number;
  haltPct?: number;
  /** Crisis: the move on the asset that set it off (%), and over how many minutes (5 or 60; absent = 5). */
  movePct?: number;
  windowMins?: number;
  /** Crisis from volatility (REGIME_BACKTEST §5 item 3): realized σ over base σ when the pool was pulled. */
  sigmaRatio?: number;
}

/** The keeper's risk view of one asset (keeper/halt.ts). */
export interface AssetRisk {
  /** Volatility for the model floor: max(base σ, 1.25 × 15-minute realized σ), annualised. */
  sigmaEff: number;
  /** 15-minute realized σ, annualised; null until there are enough samples. */
  realizedSigma: number | null;
  /** Set while the asset is in a crisis pause: no new pools until `calmAt`. `windowMins`: the move's window (5 or 60). */
  crisis: { movePct: number; feed: string; calmAt: number; windowMins?: number } | null;
  /** Volatility regime (src/lib/risk/regime.ts); null when not measured. Absent on older keepers. */
  regime?: Regime | null;
  /** Why the regime is not NORMAL, one sentence. */
  regimeReason?: string | null;
  /** Seconds since the keeper last had a fresh price for the asset; null when it never had one. */
  feedAgeSecs?: number | null;
  /** Set while Phoenix's mark for the asset is stuck (src/lib/risk/stuck-mark.ts); null when it is not. Absent on older keepers. */
  markStuck?: MarkStuck | null;
  /**
   * Set while the asset's volatility is still being measured after a keeper restart (`regime` null): when
   * it should be (unix seconds). No live cover is sold until then; the sandbox runs. Absent on older keepers.
   */
  measuringUntil?: number | null;
  /**
   * How many minutes back the keeper's 60-minute move rule (RISK.CRISIS_MOVE_60M_PCT) can see, up to 60. Under
   * 60 after a keeper restart whose candle backfill failed or came back short, until it has logged the hour.
   * Absent on older keepers.
   */
  move60SeenMins?: number;
  /** Busy-side pricing per side (REGIME_BACKTEST §5 item 5, src/lib/risk/pricing.ts). Absent on older keepers. */
  busy?: { long: BusySide; short: BusySide };
  /**
   * The asset's risk mode (PAUSE_REDUCTION_SPEC §4.2, keeper/halt.ts `modeFor`). Present only while the
   * keeper runs with RISK_MODES_V2 on; absent with it off and on older keepers, where `regime` and
   * `crisis` alone describe the asset.
   */
  mode?: AssetMode | null;
  /**
   * LP lever 1 (src/config/lp-levers.ts LEAD_FLOOR): each side's post-move surcharge on the model floor, 1 when none
   * (src/lib/risk/lead-floor.ts). Present only while the lever is on; absent with it off and on older keepers.
   */
  leadFloor?: { long: number; short: number };
}

/**
 * One asset as Hyperliquid cover sees it (keeper/hl-risk.ts): the volatility its pools are seeded and floored with,
 * the keeper's own refusal while it holds (a move crisis, a volatility crisis, volatility not yet measured), and the
 * last Hyperliquid mark and oracle the keeper read, with their age.
 */
export interface HlAssetRisk {
  /** max(base σ, 1.25 × 15-minute realized σ on Hyperliquid's mark), annualised. */
  sigmaEff: number;
  realizedSigma: number | null;
  /** The keeper's refusal for new Hyperliquid cover on this asset, word for word; null while it sells. */
  block: string | null;
  /** The last read (null before the first): Hyperliquid's mark and oracle, and its server time (unix s, or null). */
  mark: number | null;
  oracle: number | null;
  hlTs: number | null;
  /** Seconds since the keeper read that price; null before the first read. */
  feedAgeSecs: number | null;
}

/** NORMAL / ELEVATED / CRISIS (SOLVENCY_ANTIGAMING_SPEC R-VOL-1). */
export type Regime = "NORMAL" | "ELEVATED" | "CRISIS";

/** What put an asset in its crisis pause (FINAL_SWEEP J2): a price move, volatility, a stale price or a stuck Phoenix mark. */
export type CrisisTrigger =
  | { kind: "move"; movePct: number; windowMins: number; feed?: string }
  | { kind: "volatility"; sigmaRatio: number | null }
  | { kind: "stale-feed"; feedAgeSecs: number | null }
  | { kind: "stuck-mark"; rule: MarkStuckRule; gapPct: number };

/** Which rule called the Phoenix mark stuck (src/lib/risk/stuck-mark.ts): unchanged while the market moved, or far from it. */
export type MarkStuckRule = "flat" | "gap";
/** The price a stuck mark is judged against. */
export type MarkStuckRef = "oracle" | "pyth";

/**
 * A stuck Phoenix mark (src/lib/risk/stuck-mark.ts): while it lasts the mark is treated as stale. No new pool
 * or sale on the asset, the mark is not one of the prices a touch reads, and no pool whose window overlaps
 * the spell resolves NO without review.
 */
export interface MarkStuck {
  rule: MarkStuckRule;
  /** Unix seconds the mark stopped being trustworthy: when it last changed (flat), or first went over the gap (gap). */
  since: number;
  /** Unix seconds the keeper called it stuck. */
  detectedAt: number;
  /** The newest reading: the mark, the nearer reference and how far apart (%). */
  mark: number;
  ref: MarkStuckRef;
  refPrice: number;
  gapPct: number;
  /** The widest gap seen in the spell (%). */
  maxGapPct: number;
  /** Seconds since the mark last changed. */
  unchangedSecs: number;
  /** In-step readings in a row so far, and how many make the mark fresh again. */
  inStep: number;
  inStepNeeded: number;
}

/** One asset's crisis pause now, as the keeper's `/state` publishes it (FINAL_SWEEP J2). */
export interface AssetCrisis {
  /** Unix seconds the pause began (the earliest of its live triggers). */
  since: number;
  /** The headline trigger: a stale price first (it has no end time), then a move, then volatility. */
  trigger: CrisisTrigger;
  /** Pools on this asset whose keeper liquidity the crisis rule pulled since `since`. */
  poolsPulled: number;
  /** Seconds from `since` until the last of those pulls landed; null when none has landed. */
  pullLatencySecs: number | null;
  /** When new cover resumes if the market stays calm (unix seconds); null while a trigger is still live. */
  earliestResumeTs: number | null;
}

/** A pool in one crisis-log entry: its pull, from the keeper's own record. */
export interface CrisisLogPool {
  pda: string;
  name: string;
  symbol: Sym;
  demo: boolean;
  standing: boolean;
  reason: "crisis" | "halt-zone";
  state: PoolPull["state"];
  requestedAt: number;
  landedAt: number | null;
  withdrawSig: string | null;
  /** mUSDC the keeper got back from the pool (redeemed YES+NO pairs); null until known. */
  withdrawnUsdc: number | null;
}

/**
 * One entry of /safety's crisis log (FINAL_SWEEP J5), built by the keeper from its own pull records
 * and, from Dec 6, its recorded crisis starts and ends (keeper/crisis.ts). Nothing here is estimated.
 */
export interface CrisisLogEntry {
  /** Unix seconds the crisis was detected: the first pull request or recorded start in the entry. */
  at: number;
  /** Each asset in it, with its triggers; an empty list when the trigger was not recorded (pulls before Dec 6). */
  assets: { symbol: Sym; triggers: CrisisTrigger[] }[];
  /** Pools pulled in it: by the crisis rule, and by their halt zone in the same minute. */
  pools: CrisisLogPool[];
  /** Seconds from `at` to the first and to the last withdraw landing; null when none landed. */
  firstWithdrawSecs: number | null;
  allWithdrawnSecs: number | null;
  /** mUSDC the keeper took back, summed over the pools where it is known; null when none is. */
  withdrawnUsdc: number | null;
  /** Buys by outside wallets that landed on these pools (live ones) after their pull. */
  buysAfterPull: number;
  /** When new cover resumed (unix seconds); null while `ongoing` or when the end was not recorded. */
  endedAt: number | null;
  ongoing: boolean;
}

/** PAUSE_REDUCTION_SPEC §4.2: the four modes of one asset (src/lib/risk/config.ts RISK_MODES). */
export type RiskMode = "NORMAL" | "ELEVATED" | "SURGE" | "HARD";

/** What put an asset in SURGE or HARD: a 5- or 60-minute range, volatility, or (HARD only) a stale feed. */
export type ModeTrigger = "move5" | "move60" | "vol" | "stale";

/** One asset's risk mode as `/state` publishes it (keeper/halt.ts `modeFor`). */
export interface AssetMode {
  mode: RiskMode;
  /** Why it is SURGE or HARD; null in NORMAL and ELEVATED. */
  trigger: ModeTrigger | null;
  /** Unix seconds the mode began. */
  since: number;
  /**
   * Unix seconds the mode ends if nothing sets it off again: HARD → SURGE (or calmer), SURGE → NORMAL or
   * ELEVATED. Null in NORMAL and ELEVATED, and for a stale feed (it ends when the price is fresh again).
   */
  calmAt: number | null;
  /** The 24-hour crash guard: today's strict HARD triggers apply (a 24 h range ≥ 10%, or 24 h of history not read yet). */
  crashGuard: boolean;
  /** The asset's 24-hour high-to-low range, %; null until measured. */
  dayRangePct: number | null;
  /** The trigger's detail: the move and its window, or realized σ over base σ. */
  movePct?: number;
  windowMins?: number;
  sigmaRatio?: number;
  /** One sentence for the chip and a refused buyer; null in NORMAL. */
  reason: string | null;
}

/** Share of the measured minutes an asset spent in each mode (keeper/modes.ts `modeShares`). */
export interface ModeShare {
  /** Minutes the keeper measured (it had a price, or knew it was stale). */
  minutes: number;
  hardPct: number;
  surgePct: number;
  elevatedPct: number;
  normalPct: number;
}

/**
 * /safety's "Risk modes" row (PAUSE_REDUCTION_SPEC §4.5 item 5), as `/state` publishes it with
 * RISK_MODES_V2: today's share per mode per asset (a CST day), and over up to the last 30 days with how
 * many days that covers. Only minutes the keeper measured count: a day before the flag, or before this
 * keeper ran, is absent, never filled in.
 */
export interface RiskModeSummary {
  today: Partial<Record<Sym, ModeShare>>;
  last30: Partial<Record<Sym, ModeShare & { days: number; since: string }>>;
  targetHardPct: number;
  targetSurgePct: number;
}

/** Keeper seed in open pools against the global seed cap (80% of keeper capital). */
export interface Utilization {
  deployedUsdc: number;
  capUsdc: number;
  /** deployed / cap, %, one decimal. */
  pct: number;
}

export interface PolicyEvent {
  sig: string;
  market: string;
  wallet: string;
  ts: number;
  kind: "buy" | "sell" | "lp-deposit" | "lp-withdraw" | "claim";
  /** YES tokens moved, human units. */
  yes: number;
  /** mUSDC moved, human units. */
  usdc: number;
  /**
   * Set by the keeper in `/state` when the wallet is one of our own test
   * wallets, which the traction counts leave out. Never stored.
   */
  test?: boolean;
  /**
   * Set by the keeper in `/state` when traction leaves this trade out for a reason other than
   * the wallet (keeper/stats.ts, R-TRACT-1): a demo pool, a pool it no longer knows, or a
   * wallet holding more cover in the pool than the per-policy cap. Never stored.
   */
  excluded?: "demo" | "unknown-pool" | "over-insured";
}

export interface Traction {
  wallets: number;
  policies: number;
  coverUsd: number;
  /** mUSDC through buys and sell-backs together. */
  volumeUsd: number;
  /** mUSDC paid for cover (buys only): /stats' "Premiums paid". Absent from a keeper older than it. */
  premiumsUsd?: number;
  pools: number;
}

export interface KeeperState {
  ok: boolean;
  configured: boolean;
  keeper: string | null;
  now: number;
  lastTickTs: number | null;
  demoSimEnabled: boolean;
  /**
   * FINAL_SWEEP J3: the sandbox (simulated positions, test mUSDC, a simulated wick) keeps selling while
   * an asset is in a circuit breaker. Devnet only (keeper/profile.ts refuses it on mainnet-beta). Absent
   * on older keepers: read as off.
   */
  demoInCrisis?: boolean;
  /**
   * The seed floor new pools open with (src/lib/risk/seed-floor.ts): "tail" while the keeper runs with
   * MODEL_SEED_FLOOR on (applied only in a measured NORMAL regime). Absent with it off and on older keepers:
   * read as "fixed", today's 3%.
   */
  seedFloor?: "tail";
  pythEnabled: boolean;
  /**
   * The sponsor whose RPC the keeper reads through now ("Helius", "OrbitFlare"), null on any other RPC
   * (the public devnet one). A name only, from the host of the keeper's RPC URL: never the URL, which
   * carries the API key. Absent on keepers older than Dec 7: read as not known.
   */
  chainProvider?: RpcSponsor | null;
  markets: KeeperMarket[];
  events: PolicyEvent[];
  traction: Traction;
  /** Server cap on a single policy's payout (COVER_MAX_PAYOUT_USDC). */
  maxPayoutUsdc: number;
  keeperSol?: number;
  /** Wick Tape (F3): 24h Phoenix liquidation fills. null until the keeper's job has run; absent from an older keeper. */
  tape?: TapeSnapshot | null;
  /** /safety (F4): the keeper's SOL burn over its last 7 days of samples; absent from an older keeper. */
  solBurn?: SolBurn;
  /** Where the keeper's SOL went over the last day, read from its own transactions (keeper/sol-ledger.ts); absent until read. */
  solSpend?: SolSpend;
  error?: string;
  /** Per asset: the volatility the model floor uses, and any crisis pause. Absent on older keepers. */
  risk?: Partial<Record<Sym, AssetRisk>>;
  /**
   * Hyperliquid's own risk view per asset (keeper/hl-risk.ts `hlRiskView`): what a Hyperliquid cover is priced and
   * held on, never Phoenix's. Present only while the keeper runs with VENUES.HYPERLIQUID_ENABLED on.
   */
  hlRisk?: Partial<Record<Sym, HlAssetRisk>>;
  /**
   * Jupiter's risk view per asset (VENUES.JUPITER_ENABLED on only): the same shape as `hlRisk`, on Jupiter's dovesAg
   * oracle (`mark` and `oracle` both hold it; `hlTs` is its on-chain publish time). Absent with the switch off.
   */
  jupRisk?: Partial<Record<Sym, HlAssetRisk>>;
  /** The worst regime over the three assets; null when none is measured. Absent on older keepers. */
  regime?: Regime | null;
  /** Seed deployed against the global seed cap; null when the keeper's balance is not known. */
  utilization?: Utilization | null;
  /** Why new cover is paused anywhere right now (null: selling). */
  haltReason?: string | null;
  /** FINAL_SWEEP J2: each asset's crisis pause now (null: none). Absent on keepers older than Dec 6. */
  crisis?: Partial<Record<Sym, AssetCrisis | null>>;
  /** FINAL_SWEEP J5: the latest crisis events, newest first. Absent on keepers older than Dec 6. */
  crisisLog?: CrisisLogEntry[];
  /** The seed a new pool gets (COVER_SEED_USDC). */
  seedUsdc?: number;
  /** The seed a standing 24h pool gets (keeper/standing.ts STANDING_SEED_USDC). */
  standingSeedUsdc?: number;
  /** PROFILE the keeper runs under ("devnet" or "mainnet-beta"). */
  profile?: string;
  /** Kill switch (keeper/kill.ts): on ⇒ no new pool and no sale; resolves and claims keep running. */
  killSwitch?: {
    on: boolean;
    source: "env" | "admin" | "auto" | null;
    reason: string | null;
    sinceTs: number | null;
    pullWired: boolean;
    pulled: number;
  };
  /** RISK_MODES_V2 minutes per mode (/safety's "Risk modes" row). Null: the flag is off. Absent on older keepers. */
  riskModes?: RiskModeSummary | null;
}

/** POST /api/cover/quote: a quote signed after the server's own Phoenix read (SOLVENCY_ANTIGAMING_SPEC R-API-3). */
export type SignedQuoteResponse =
  | {
      ok: true;
      /** Opaque: sent back with the sale to POST /api/cover/market. */
      quote: string;
      /** The most cover the quote allows (the ask, or the cap when the ask was just over it). */
      payoutUsdc: number;
      capUsdc: number;
      /** The verified margin it was checked against; null for the simulated preset. */
      collateralUsd: number | null;
      exempt: "demo" | "declared" | null;
      exp: number;
    }
  | { ok: false; code: "refused" | "busy" | "unconfigured" | "rate-limited" | "error"; error: string; retryAfter?: number };

export type CoverMarketResponse =
  | { ok: true; created: boolean; market: KeeperMarket; spot: number }
  | {
      ok: false;
      /** `quote`: the sale's signed quote is missing, forged, expired, or for another wallet or pool. */
      code: "uninsurable" | "not-found" | "unconfigured" | "busy" | "underfunded" | "quote" | "paused" | "capped" | "error";
      error: string;
      /** The strike a new pool would use (set when the position is insurable). */
      strike?: number;
      spot?: number;
      /** Seed price / depth a new pool would open with: drives the indicative quote. */
      seedBps?: number;
      seedUsdc?: number;
      /** Seconds until asking again can succeed (rate limits, a keeper short of funds). */
      retryAfter?: number;
    };

export type PolicyStatus =
  | "active"
  | "triggered"
  | "settling"
  | "claimable"
  | "claimed"
  | "expired"
  | "exited";

/** Local receipt for a policy this browser bought (identity is the on-chain YES balance). */
export interface PolicyReceipt {
  id: string;
  market: string;
  marketId: number;
  wallet: string;
  symbol: Sym;
  side: Side;
  strike: number;
  endTs: number;
  demo: boolean;
  /**
   * "hyperliquid-live" and "jupiter-live" only for cover bought with that venue's switch on (src/lib/venues/hl-sale.ts).
   * "declared": a position typed in by the trader (Any position mode); nothing about it was read or checked.
   */
  positionSource: "phoenix-live" | "hyperliquid-live" | "jupiter-live" | "simulated" | "declared";
  /**
   * For a Phoenix position (or a Hyperliquid one: its 0x account in lower case): the mainnet wallet it was read from, its id in that wallet, and its size.
   * Public addresses only; kept in this browser so the policy can be shown beside its own position
   * again after a reload. Absent on receipts written before 2026-12-04 and on simulated positions, except
   * `positionId` on a Guardian simulation's receipt (from 2026-12-06): its own id, so its cover is its alone.
   */
  positionAuthority?: string;
  positionId?: string;
  sizeBase?: number;
  /** Positions that shared the collateral at purchase, when more than one (cross margin). */
  marginShared?: number;
  leverage: number;
  collateralUsd: number;
  /** The position's entry price when the cover was bought (absent on receipts written before 2026-12-04). */
  entryPrice?: number;
  /** Its liquidation price at that moment; absent when the position had none. */
  liqPrice?: number;
  coverPct: CoverPct;
  /** Set for price-move cover: the trigger sat this many % from the price at purchase. */
  movePct?: number;
  /** What cover % applied to (margin, or the loss at the price-move trigger), mUSDC. */
  coverBaseUsd?: number;
  /** YES received, raw 6dp. */
  yesRaw: number;
  /** mUSDC paid, raw 6dp. */
  premiumRaw: number;
  buySig: string;
  createdAt: number;
  claimSig?: string;
  exitSig?: string;
  /** mUSDC received on claim / early exit, raw 6dp. */
  proceedsRaw?: number;
  /** Set when this browser played the demo wick animation. */
  demoWickAt?: number;
}

/**
 * Keeper core. The same `tick()` runs in the standalone worker (keeper/index.ts)
 * and in the Next.js fallback route (/api/keeper/tick), so resolution still
 * completes if the worker host sleeps.
 */
import {
  type Connection,
  type Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  sendAndConfirmTransaction,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ANY_POSITION } from "../src/config/any-position";
import { openingPriceBps } from "../src/lib/engine/model-floor";
import { seedFloorNow, seedFloorRuleFrom, type SeedFloorRule } from "../src/lib/risk/seed-floor";
import { chooseStrike, CREATE_PAD_SECS, DURATION_SECS, sandboxReusable, strikeInBand, type PoolCandidate } from "../src/lib/engine/strikes";
import { decodeMarketName, encodeMarketName, nameFromBytes } from "../src/lib/market-name";
import { getTick, pythEnabled } from "../src/lib/adapters/price";
import { feedBlocker, feedHealth } from "../src/lib/engine/guards";
import type {
  CoverMarketResponse,
  CrisisLogEntry,
  DurationPreset,
  KeeperMarket,
  KeeperState,
  RiskMode,
  Side,
  Sym,
  TouchProof,
} from "../src/lib/types";
import { dirForSide, SYMBOLS } from "../src/lib/types";
import {
  chain,
  cuIx,
  fetchKeeperMarkets,
  keeperBalances,
  keeperPubkey,
  withRpc,
  sleep,
} from "./chain";
import { keeperEnv } from "./env";
import { sandboxRunsInCrisis } from "./profile";
import { adoptedEmpty, noteAdoptedTouch, noteKeeperLp, touchUnread } from "./adopt";
import { GAS_GRANT_SOL, gasRefusal, pruneGasLog } from "./gas";
import { claimsToday, cleanTestFundsLog, forgetClaim, netHash, reserveClaim, settleClaim, testFundsRefusal, type TestFundsLog } from "./test-funds";
import { testFundsIpSalt, testFundsWallet } from "./test-funds-wallet";
import { sendOutcome } from "./send-outcome";
import { claimSolCost, TX_FEE_SOL, TEST_FUNDS_COPY, TEST_FUNDS_FUNDED_USDC, TEST_FUNDS_RESERVE_SOL, TEST_FUNDS_SOL, TEST_FUNDS_USDC } from "../src/lib/test-funds";
import { haltCheck, haltPctFromEnv, openDistancePct, riskModesOn } from "./halt";
import {
  capShrink,
  demoOpenRefusal,
  deployRefusal,
  firstBreach,
  forgetEvent,
  fundingGlobalLimits,
  fundingLimits,
  KEEPER_MIN_SOL,
  poolLimits,
  pruneRateLog,
  recordEvent,
  seedCapBreach,
  seedCapFracs,
  secretMatches,
  simLimits,
  TICK_COALESCE_SECS,
  tickLimits,
  waitWords,
  type Caller,
  type Limit,
} from "./limits";
import { readTraderPositions } from "../src/lib/server/phoenix-positions";
import { indexMarket, notUsers, traction, tractionRules } from "./indexer";
import {
  classifySwapsAfterTouch,
  healthOf,
  overdueResolves,
  pauseReason,
  unpulledTouchedPools,
  utilizationOf,
  type HealthInput,
  type KeeperHealth,
} from "./health";
import { dayCoverBlocker, lastMinuteBlocker, saleFeedBlocker, worstRegime } from "../src/lib/risk/regime";
import { capitalUsdc, dayExposureAllows, dayExposureRefusal, daySeedOpen } from "../src/lib/risk/exposure";
import { modeHaltPct, modePayoutCap, modePriceMult, surgeSaleBlocker, surgeSizeRefusal, surgeWindowBlocker } from "../src/lib/risk/modes";
import { seedMult, soldPayoutBySide } from "../src/lib/risk/pricing";
import { holdLease, readLease, tickBlocker } from "./lease";
import { judgeProgram, PM_AMM_PIN, PROGRAM_CHECK_EVERY_MS, readProgram, type ProgramCheck } from "./program-watch";
import { lookupMarket, redactError, stateMarkets, toPublic } from "./public";
import { computeStats, markExcluded, type PublicStats } from "./stats";
import { slimMarket, type Activity, type ActivityMarket } from "../src/lib/stats/activity";
import { profilesVersion, publicProfiles } from "./profiles";
import {
  assetModeNow,
  busyFor,
  cexLeadNow,
  crisesNow,
  crisisBlock,
  crisisNow,
  guardOpenPools,
  keeperLiquidityIn,
  measuredRegimeFor,
  measuringBlock,
  observePrices,
  pullKeeperLiquidity,
  pullThenPublish,
  notePrice,
  regimeBlock,
  regimeFor,
  regimesNow,
  riskView,
  sigmaEffFor,
  touchReleased,
} from "./pull";
import { modeSummary } from "./modes";
import { checkSaleQuote, quoteFitsPool } from "./quote-check";
import { LP_LEVERS } from "../src/config/lp-levers";
import { cexLeadRefusal } from "../src/lib/risk/cex-lead";
import { correlatedCapCheck, correlatedCapRefusal, type Outstanding } from "../src/lib/risk/correlated-caps";
import { resolveSigDue } from "./resolve-log";
import { ensureResolveSig, ensureTouchProof, publishTouchProof, resolveIfDue } from "./resolver";
import { mayWrite, ownPoolsOnly, refuseForeign } from "./scope";
import { flushStore, isArchived, loadArchive, loadStore, markDirty, upsertMarket, type StoredMarket } from "./store";
import { applySimWick, fetchCandles, sampleOpenMarkets } from "./watcher";
import { poolsToVerify, VERIFY_EVERY_MS, verifyPools } from "./verifier";
import { houseCapacityUsdc, loadLedger, yieldStep } from "./yield/epoch";
import { solBurn } from "../src/lib/safety/runway";
import { solSpend } from "./sol-ledger";
import { tapeHealth } from "../src/lib/tape/tape";
import {
  crisisHoldUntil,
  heldEndedAtOf,
  STANDING_EVERY_MS,
  STANDING_SEED_USDC,
  standingHasRoom,
  standingRoomFreesAt,
  standingStatus,
  standingStrike,
  type HoldReason,
  type StandingStatus,
} from "./standing";
import { statusReadHold } from "./confirm";
import { rpcSponsorOf, type RpcSponsor } from "../src/lib/rpc-sponsor";
import { crisisLog } from "./crisis";
import { KILL_MESSAGE, killActive, killAllows, killState, killTick } from "./kill";
import { recycleTick } from "./recycle";
import { recordSale, saleGate } from "./sales";
import { noteSandboxSale, sandboxPoolTaken } from "./reuse";
import { pullUnsoldSandbox } from "./unsold";
import { readYesHeldByOthers, WICK_HOLDERS_UNAVAILABLE, WICK_SHARED_POOL } from "./wick-guard";
import { VENUES } from "../src/config/venues";
import { decodeVenueMarketName, encodeVenueMarketName } from "../src/lib/venues/pool-name";
import { isEvmAddress } from "../src/lib/venues/meta";
import { readHyperliquidPositions } from "../src/lib/venues/hyperliquid";
import { crossCheckHlPools, guardHlPools, hlMarksCached, hlMarksNow, isVenuePool, sampleHlMarkets } from "./hl-watch";
import { crossCheckJupPools, JUP_RISK, JUP_WATCH, jupOracleUsable, jupTicksCached, jupTicksNow } from "./jup-watch";
import { readJupiterPositions } from "../src/lib/venues/jupiter";
import { isSolanaAddress } from "../src/lib/engine/guards";
import { hlFeedBlock, hlRiskBlock, hlRiskView, hlSigmaEff, noteHlPrices } from "./hl-risk";

const DISCOVER_EVERY_MS = 60_000;
const FAUCET_EVERY_MS = 61 * 60_000;
const BALANCE_TTL_MS = 30_000;
const MIN_SEED_USDC = 5;
/** Seconds a refused caller is told to wait when the keeper itself is short of funds. */
const UNDERFUNDED_RETRY_SECS = 600;
/** A pool with more than an hour left is indexed at most this often (see runTick, step 4). */
const LONG_POOL_INDEX_MS = 30_000;
/** How often the standing set is looked at (each look reads three prices). */
const STANDING_CHECK_MS = 5_000;
/** ...and when one asset's pools are at their seed cap (a 5-minute pool settles in about that long). */
const AT_CAP_RETRY_SECS = 300;
/** The demo wick answers once the keeper's liquidity is out, or after this long (the tick keeps retrying). */
const SIM_PULL_WAIT_MS = 12_000;

interface Runtime {
  ticking: Promise<TickResult> | null;
  creating: Map<string, Promise<StoredMarket>>;
  balances: { at: number; sol: number; usdc: number } | null;
  lastError: string | null;
  /** The last finished pass, shared with POST /tick callers that arrive within TICK_COALESCE_SECS. */
  lastTick: { endMs: number; result: TickResult } | null;
  /** When the standing job last opened (or tried to open) a pool, and last looked at the set. */
  lastStandingMs: number;
  lastStandingCheckMs: number;
  /** A standing pool is being opened right now. */
  standingBusy: boolean;
  /** The standing set as the last pass saw it (for /health). */
  standing: StandingStatus | null;
  /** The health alerts last logged, so each change is logged once. */
  lastHealth: string | null;
  /** pm-AMM against the pinned build (./program-watch). */
  program: ProgramCheck | null;
  programBusy: boolean;
  /** The resolution verifier's last run (./verifier), when the last one started, and one running now. */
  verifier: KeeperHealth["verifier"];
  lastVerifyMs: number;
  verifierBusy: boolean;
  /** The crisis log as last worked out, and the store state it was worked out from (see crisisLogNow). */
  crisisLog: { key: string; entries: CrisisLogEntry[] } | null;
}
const g = globalThis as unknown as { __airbagKeeper?: Runtime };
const rt: Runtime = (g.__airbagKeeper ??= {
  ticking: null,
  creating: new Map(),
  balances: null,
  lastError: null,
  lastTick: null,
  lastStandingMs: 0,
  lastStandingCheckMs: 0,
  standingBusy: false,
  standing: null,
  lastHealth: null,
  program: null,
  programBusy: false,
  verifier: null,
  lastVerifyMs: 0,
  verifierBusy: false,
  crisisLog: null,
});
// A runtime from before this build (Next dev reloads keep globalThis) lacks the newer fields.
rt.lastStandingMs ??= 0;
rt.lastStandingCheckMs ??= 0;
rt.standingBusy ??= false;
rt.standing ??= null;
rt.lastHealth ??= null;
rt.program ??= null;
rt.programBusy ??= false;
rt.verifier ??= null;
rt.lastVerifyMs ??= 0;
rt.verifierBusy ??= false;
rt.crisisLog ??= null;

export interface TickResult {
  ok: boolean;
  now: number;
  open: number;
  touched: string[];
  resolved: string[];
  error?: string;
  /** Answered with the pass that had just finished, instead of starting another. */
  coalesced?: boolean;
  /** Another keeper holds the tick lease (./lease): this pass did nothing. */
  standby?: { holder: string; untilMs: number };
}

const nowSecs = () => Math.floor(Date.now() / 1000);

async function balances(force = false) {
  if (!force && rt.balances && Date.now() - rt.balances.at < BALANCE_TTL_MS) return rt.balances;
  try {
    const b = await keeperBalances();
    rt.balances = { at: Date.now(), ...b };
  } catch {
    // keep the last known value
  }
  return rt.balances ?? { at: 0, sol: 0, usdc: 0 };
}

/**
 * Adopt keeper-owned ABG: markets that exist on chain but not in the store (./adopt). Each pool's
 * keeper LP and its history are read before it is added, so `/state` and sales never see it unread.
 * If a read fails, the pool is added anyway: it then counts at the configured seed and sells nothing
 * until a later pass reads it. A pool the store has moved to its archive stays there. A process kept to
 * its own pools (./scope) adopts nothing: its pools are in its store from the moment it opens them.
 */
async function discover(): Promise<void> {
  const d = loadStore();
  if (Date.now() - d.lastDiscoverMs < DISCOVER_EVERY_MS) return;
  d.lastDiscoverMs = Date.now();
  markDirty();
  if (ownPoolsOnly()) return;
  const all = await fetchKeeperMarkets();
  const now = nowSecs();
  const fresh: StoredMarket[] = [];
  for (const { publicKey, account } of all) {
    const name = nameFromBytes(account.name as unknown as number[]);
    // An `ABG-HL:` or `ABG-JP:` pool of this keeper's is adopted whether or not its venue's switch is on: it exists, so
    // it is guarded and resolved on its own venue's prices (the switch stops NEW pools only, security review L3). It is
    // never resolved on Phoenix prices.
    const phoenix = decodeMarketName(name);
    const venued = phoenix ? null : decodeVenueMarketName(name);
    const decoded = phoenix ?? venued;
    if (!decoded) continue;
    const pda = publicKey.toBase58();
    const known = d.markets[pda];
    const endTs = account.endTs.toNumber();
    if (!known) {
      if (isArchived(pda)) continue;
      fresh.push({
        pda,
        marketId: Number(account.marketId.toString()),
        name,
        symbol: decoded.symbol,
        dir: decoded.dir,
        strike: decoded.strike,
        endTs,
        demo: decoded.demo,
        createdAt: account.startTs.toNumber(),
        minPx: null,
        maxPx: null,
        samples: 0,
        touch: null,
        resolved: account.resolved
          ? { side: account.winningSide === 1 ? "yes" : "no", sig: null, ts: endTs }
          : null,
        adoptedAt: now,
        ...(venued ? { venue: venued.venue } : {}),
      });
    } else if (account.resolved && !known.resolved) {
      known.resolved = { side: account.winningSide === 1 ? "yes" : "no", sig: null, ts: endTs };
      markDirty();
    }
  }
  // Adopted pools (new ones, and any a failed read left unread): the keeper's LP in each, which sets
  // its seed, and its history, which may hold a touch receipt (./adopt). Then the new ones go in.
  const pending = [...fresh, ...Object.values(d.markets)];
  let noted = 0;
  try {
    noted += await noteKeeperLp(pending, now);
  } catch (e) {
    console.warn(`[keeper] LP read of adopted pools failed (they count at the configured seed): ${redactError((e as Error).message ?? String(e))}`);
  }
  noted += await noteAdoptedTouch(pending, now);
  for (const m of fresh) upsertMarket(m);
  if (noted > 0) markDirty();
}

/** Top the keeper up from Predict's devnet faucet (1 claim / wallet / hour). */
async function autoFaucet(): Promise<void> {
  const env = keeperEnv();
  const pk = keeperPubkey();
  if (!env.autoFaucet || !pk) return;
  const d = loadStore();
  if (Date.now() - d.lastFaucetMs < FAUCET_EVERY_MS) return;
  const b = await balances();
  if (b.usdc >= env.seedUsdc * 20 && b.sol >= 1) return;
  d.lastFaucetMs = Date.now();
  markDirty();
  try {
    const res = await fetch(env.faucetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: pk.toBase58() }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      console.log("[keeper] faucet top-up ok");
      await balances(true);
    }
  } catch {
    // try again next hour
  }
}

async function runTick(): Promise<TickResult> {
  const now = nowSecs();
  const result: TickResult = { ok: true, now, open: 0, touched: [], resolved: [] };
  const env = keeperEnv();
  if (!env.keypair) return { ...result, ok: false, error: "KEEPER_SECRET_KEY is not configured" };
  // One writer at a time (invariant I8): a keeper without the lease does nothing this pass.
  const blocked = tickBlocker();
  if (blocked) return { ...result, ok: false, error: blocked };
  const lease = holdLease();
  if (!lease.held) return { ...result, standby: { holder: lease.holder, untilMs: lease.expiresMs } };

  const d = loadStore();
  try {
    await discover();
  } catch (e) {
    rt.lastError = `discover: ${(e as Error).message}`;
  }

  // A process kept to its own pools (the smoke, ./scope) works on those alone.
  const markets = Object.values(d.markets).filter(mayWrite);
  result.open = markets.filter((m) => !m.resolved).length;

  // 0. all three assets in one read: the price log behind σ_eff and the crisis marks
  let ticks: Awaited<ReturnType<typeof observePrices>> = {};
  try {
    ticks = await observePrices();
  } catch (e) {
    rt.lastError = `prices: ${(e as Error).message}`;
  }

  // 1. prices → running min/max → touch → pull the keeper's liquidity → only then the receipt
  try {
    const touches = await sampleOpenMarkets(markets, now);
    for (const { market, proof } of touches) {
      result.touched.push(market.name);
      console.log(`[keeper] TOUCH ${market.name} @ ${proof.price} (${proof.source})`);
    }
    await pullThenPublish(
      touches.map((t) => t.market),
      publishTouchProof,
    );
  } catch (e) {
    rt.lastError = `sample: ${(e as Error).message}`;
  }

  // 1a. halt zone and crisis pulls, and pulls that have not landed yet
  try {
    await guardOpenPools(markets, ticks, now);
  } catch (e) {
    rt.lastError = `guard: ${(e as Error).message}`;
  }

  // 1b. a receipt that did not land earlier is retried (one per tick), once its pull is out
  const unproven = markets.find((m) => m.touch && !m.touch.memoSig && touchReleased(m) && now - m.endTs < 3600);
  if (unproven) {
    try {
      if (await ensureTouchProof(unproven)) flushStore(true);
    } catch (e) {
      rt.lastError = `proof ${unproven.name}: ${(e as Error).message}`;
    }
  }

  // 1c. kill switch: the daily loss stop, and pulling keeper LP from every open pool while it is on (./kill)
  try {
    await killTick(markets, now);
  } catch (e) {
    rt.lastError = `kill: ${(e as Error).message}`;
  }

  // 1d. a sandbox pool nobody bought into gives its seed back after UNSOLD_SANDBOX_PULL_SECS (./unsold; one per pass)
  try {
    await pullUnsoldSandbox(markets, now);
  } catch (e) {
    rt.lastError = `unsold: ${(e as Error).message}`;
  }

  // 1h. Hyperliquid (VENUES.HYPERLIQUID_ENABLED, off): one read of its mark feeds its own risk state, the touch rule
  // on `ABG-HL:` pools (pull, then the receipt, as above) and their halt-zone and crisis pulls (./hl-watch, ./hl-risk).
  // Read every pass while the switch is on, open pools or not, so live cover never opens on unmeasured volatility; and
  // with it off while any `ABG-HL:` pool is still open, so a pool is never left unguarded (the switch stops new pools
  // only). After every Phoenix step above: a slow venue never delays Phoenix's protection, and the candle reads that
  // judge gaps are bounded (HL_CANDLE_BUDGET_MS, security review M1).
  if (VENUES.HYPERLIQUID_ENABLED || openOn(markets, "hyperliquid")) {
    try {
      const hl = await hlMarksNow(0);
      noteHlPrices(hl);
      const hlTouches = await sampleHlMarkets(markets, hl, now);
      for (const { market, proof } of hlTouches) {
        result.touched.push(market.name);
        console.log(`[keeper] TOUCH ${market.name} @ ${proof.price} (${proof.source})`);
      }
      await pullThenPublish(
        hlTouches.map((t) => t.market),
        publishTouchProof,
      );
      await guardHlPools(markets, hl, now);
    } catch (e) {
      rt.lastError = `hyperliquid: ${redactError((e as Error).message ?? String(e))}`;
    }
  }

  // 1j. Jupiter (VENUES.JUPITER_ENABLED, off): the same, on Jupiter's dovesAg oracle read over Solana RPC (./jup-watch),
  // and with the switch off while any `ABG-JP:` pool is still open.
  if (VENUES.JUPITER_ENABLED || openOn(markets, "jupiter")) {
    try {
      const jp = await jupTicksNow(0);
      JUP_RISK.note(jp);
      const jpTouches = await sampleHlMarkets(markets, jp, now, JUP_WATCH.read, JUP_WATCH, jupOracleUsable);
      for (const { market, proof } of jpTouches) {
        result.touched.push(market.name);
        console.log(`[keeper] TOUCH ${market.name} @ ${proof.price} (${proof.source})`);
      }
      await pullThenPublish(
        jpTouches.map((t) => t.market),
        publishTouchProof,
      );
      await guardHlPools(markets, jp, now, JUP_WATCH);
    } catch (e) {
      rt.lastError = `jupiter: ${redactError((e as Error).message ?? String(e))}`;
    }
  }

  // 2. resolve what is due
  for (const m of markets) {
    if (m.resolved || now < m.endTs) continue;
    if (!holdLease().held) break; // refreshed before every send; lost mid-pass means another keeper took over
    try {
      const outcome = await resolveIfDue(m, now);
      if (outcome === "resolved") result.resolved.push(m.name);
    } catch (e) {
      rt.lastError = `resolve ${m.name}: ${(e as Error).message}`;
    }
  }

  // 2b. a resolution recorded without its signature gets it from chain (one per tick)
  const unsigned = markets.find((m) => now - m.endTs < 86_400 && resolveSigDue(m, Date.now()));
  if (unsigned) {
    try {
      if (await ensureResolveSig(unsigned)) flushStore(true);
    } catch (e) {
      rt.lastError = `resolve signature ${unsigned.name}: ${(e as Error).message}`;
    }
  }

  // 3. recycle seed liquidity from resolved pools (one per tick), and the daily sweeper (./recycle)
  try {
    await recycleTick(markets);
  } catch (e) {
    rt.lastError = `recycle: ${(e as Error).message}`;
  }

  // 4. index recent activity (one market per tick keeps public RPC happy). A pool with more than an
  // hour left (the standing pools) is read at most every LONG_POOL_INDEX_MS, so the short pools
  // visitors are using now are not kept waiting behind them.
  const nowMs = Date.now();
  const indexable = markets
    .filter((m) => now - m.endTs < 900)
    .filter((m) => m.endTs - now <= 3600 || nowMs - (m.lastIndexMs ?? 0) >= LONG_POOL_INDEX_MS)
    .sort((a, b) => (a.lastIndexMs ?? 0) - (b.lastIndexMs ?? 0))[0];
  if (indexable) {
    try {
      await indexMarket(indexable);
    } catch (e) {
      rt.lastError = `index: ${(e as Error).message}`;
    }
  }

  await autoFaucet().catch(() => undefined);

  // 5. standing pools: at most one new pool per pass (see ./standing)
  try {
    await maintainStanding(now);
  } catch (e) {
    rt.lastError = `standing: ${(e as Error).message}`;
  }

  // 6. pm-AMM still the pinned build (in the background; see ./program-watch)
  if (keeperEnv().programId === PM_AMM_PIN.programId) checkProgram();

  // 7. the house book (YIELD_SPEC Y2): scan, settle, epoch closes, memos, in the background (./yield/epoch)
  void yieldStep();
  // 8. recent resolutions re-checked against Phoenix candles (in the background; see ./verifier)
  checkResolutions(markets, now);

  d.lastTickTs = now;
  markDirty();
  flushStore();
  logHealthChange(now);
  return result;
}

/** Any pool of this venue still open: its venue is read and guarded even with the venue's switch off. */
const openOn = (markets: StoredMarket[], venue: "hyperliquid" | "jupiter"): boolean => markets.some((m) => m.venue === venue && !m.resolved);

/** Prices for the standing set (mark and oracle), from the same cached feed the watcher uses. Stale ones are left out. */
async function freshTicks(): Promise<Partial<Record<Sym, { mark: number; oracle: number }>>> {
  const out: Partial<Record<Sym, { mark: number; oracle: number }>> = {};
  for (const sym of ["SOL", "BTC", "ETH"] as Sym[]) {
    const t = await getTick(sym).catch(() => null);
    if (t && !feedBlocker(sym, feedHealth(t.ts, Date.now()))) out[sym] = { mark: t.mark, oracle: t.oracle };
  }
  return out;
}

/**
 * Keep the standing set open (./standing): recompute which slots the SOL budget keeps, and open a
 * pool for the first empty one. Throttled to one attempt every STANDING_EVERY_MS, never past the
 * open-pool cap less STANDING_OPEN_ROOM nor past half of it in standing pools (standingHasRoom),
 * never on a stale price, and through createPool, so the keeper's SOL floor and the seed cap still hold.
 */
async function maintainStanding(now: number): Promise<void> {
  const env = keeperEnv();
  if (!env.standingPools || !env.keypair || ownPoolsOnly()) return;
  // The kill switch stops every create; createPool would refuse it anyway, so do not even try (./kill).
  if (!killAllows("create", killActive())) return;
  if (Date.now() - rt.lastStandingCheckMs < STANDING_CHECK_MS) return;
  rt.lastStandingCheckMs = Date.now();
  const b = await balances();
  const ticks = await freshTicks();
  // The standing set is placed from the mark, as before; a new pool's price also reads the oracle (createPool).
  const spots: Partial<Record<Sym, number>> = {};
  for (const [sym, t] of Object.entries(ticks) as [Sym, { mark: number; oracle: number }][]) spots[sym] = t.mark;
  const stored = Object.values(loadStore().markets);
  // Never on an asset in a crisis pause or the CRISIS regime (a new pool would be pulled at once), nor
  // within STANDING_CRISIS_HOLD_SECS of a standing pool there being pulled in a crisis (./standing), nor
  // (24h slots) while the asset is ELEVATED (REGIME_BACKTEST §5 item 4). Health reads these empty slots
  // as held by design, not as a fault (FINAL_SWEEP B1).
  // Nor while the standing share is full (standingHasRoom): after a big crisis pull, pulled standing
  // pools keep their place until they end, and every slot waits for them (`room`, by design too).
  const unresolvedNow = stored.filter((m) => !m.resolved);
  const roomNow = standingHasRoom({
    open: unresolvedNow.length,
    standingOpen: unresolvedNow.filter((m) => m.standing).length,
    maxOpen: env.maxOpenMarkets,
  });
  const roomAt = roomNow ? null : standingRoomFreesAt(unresolvedNow, env.maxOpenMarkets);
  const live = (sym: Sym): boolean => crisisBlock(sym) != null || regimeBlock(sym) != null;
  const held = (sym: Sym): HoldReason | null => {
    if (live(sym) || crisisHoldUntil(sym, stored, now) != null) return "crisis";
    // After a restart: no live pool until the asset's volatility is measured again (about 6 minutes).
    if (measuringBlock(sym) != null) return "measuring";
    if (dayCoverBlocker(sym, "24h", false, regimeFor(sym).regime)) return "elevated";
    return roomNow ? null : "room";
  };
  // When the hold ends if the market stays calm: the later of the crisis's earliest resume and the
  // standing hold, and of when the standing share has room; null while the crisis has no end yet, or
  // for ELEVATED (no set end).
  const heldUntil = (sym: Sym): number | null => {
    const reason = held(sym);
    if (reason === "room") return roomAt;
    if (reason === "measuring") return regimeFor(sym).measuringUntil ?? null;
    if (reason !== "crisis") return null;
    const hold = crisisHoldUntil(sym, stored, now);
    let until: number | null = hold;
    if (live(sym)) {
      const resume = crisisNow(sym)?.earliestResumeTs ?? null;
      until = resume == null ? null : Math.max(resume, hold ?? 0);
    }
    return until == null ? null : roomNow ? until : roomAt == null ? null : Math.max(until, roomAt);
  };
  const status = standingStatus(b.sol, candidates(), spots, now, held, heldUntil);
  status.heldEndedAt = heldEndedAtOf(rt.standing, status, now);
  rt.standing = status;
  const slot = status.next;
  if (!slot || rt.standingBusy || Date.now() - rt.lastStandingMs < STANDING_EVERY_MS) return;
  const tick = ticks[slot.symbol];
  const spot = tick?.mark;
  if (tick == null || spot == null || held(slot.symbol) != null) return;
  // REGIME_BACKTEST §5 item 4: no live 24h pool while ELEVATED, nor past the 24h share of capital.
  if (dayPoolBlock(slot.symbol, slot.duration, false, STANDING_SEED_USDC, b.usdc)) return;
  const unresolved = Object.values(loadStore().markets).filter((m) => !m.resolved);
  const standingOpen = unresolved.filter((m) => m.standing).length;
  if (!standingHasRoom({ open: unresolved.length, standingOpen, maxOpen: env.maxOpenMarkets })) return;
  const strike = standingStrike(slot, spot, now);
  if (strike == null) return;
  const key = `${slot.symbol}:${slot.side}:${strike}:${slot.duration}:R`;
  if (rt.creating.has(key)) return;

  // Opened in the background: the pass that started it goes on resolving and indexing meanwhile.
  rt.lastStandingMs = Date.now();
  rt.standingBusy = true;
  const pending = createPool(slot.symbol, slot.side, strike, slot.duration, false, tick, {
    seedUsdc: STANDING_SEED_USDC,
    standing: true,
  }).finally(() => {
    rt.creating.delete(key);
    rt.standingBusy = false;
    rt.lastStandingCheckMs = 0;
  });
  rt.creating.set(key, pending);
  pending.then(
    (m) => console.log(`[keeper] standing pool ${m.name} open (${status.filled + 1}/${status.wanted})`),
    (e: unknown) => {
      rt.lastError = `standing ${slot.symbol} ${slot.side}: ${(e as Error).message}`;
      console.error(`[keeper] ${rt.lastError}`);
    },
  );
}

/**
 * The seed floor new pools open with: "fixed" (today's 3%) unless MODEL_SEED_FLOOR is "1" or "true", then
 * "tail" (src/lib/risk/seed-floor.ts), applied only while σ is measured, the price fresh and both regime
 * views NORMAL (`seedFloorNow` over `regimeFor` and `measuredRegimeFor`).
 * Read on each use, like RISK_MODES_V2.
 */
export function seedFloorRule(): SeedFloorRule {
  return seedFloorRuleFrom(process.env.MODEL_SEED_FLOOR);
}

/**
 * The sponsor whose RPC the keeper reads through now, for /health and /state: a name from the host of the
 * chain handle's current URL (it follows `rotateRpc`). Never the URL: a sponsor's URL carries the API key.
 */
function rpcSponsorNow(): RpcSponsor | null {
  try {
    return rpcSponsorOf(chain().rpcUrl);
  } catch {
    return null;
  }
}

/** What the health answer is computed from, as this process sees it now. */
function healthInput(
  now: number,
  b: { at: number; sol: number; usdc: number } | null,
  testFunds: { sol: number; usdc: number } | null = testFundsRead?.value ?? null,
): HealthInput {
  const env = keeperEnv();
  const d = loadStore();
  const markets = Object.values(d.markets);
  const known = b != null && b.at > 0;
  // Only an outside wallet's buy on a live pool pages; sandbox pools and our test wallets are counted apart.
  const late = classifySwapsAfterTouch(markets, d.events, keeperPubkey()?.toBase58() ?? null, new Set(notUsers()), now);
  return {
    configured: Boolean(env.keypair),
    keeperPubkey: keeperPubkey()?.toBase58() ?? null,
    lastTickTs: d.lastTickTs,
    lastTickMs: rt.lastTick?.endMs ?? null,
    now,
    nowMs: Date.now(),
    sol: known ? b.sol : null,
    usdc: known ? b.usdc : null,
    solBurn: solBurn(d.solLog, now),
    seedUsdc: env.seedUsdc,
    openPools: markets.filter((m) => !m.resolved && m.endTs > now).length,
    standingEnabled: env.standingPools,
    standing: rt.standing,
    leaseHolder: readLease()?.holder ?? null,
    deployed: deployedNow(b),
    overdueResolves: overdueResolves(markets, now),
    unpulledTouchedPools: unpulledTouchedPools(markets, now),
    swapsAfterTouch: late.live,
    swapsAfterTouchDemoOrTest: late.demoOrTest,
    program: rt.program,
    // On from ADMIN_KILL, POST /admin/kill or the daily loss stop (./kill).
    killSwitch: killActive(),
    verifier: rt.verifier,
    regimes: regimesNow(),
    // RISK_MODES_V2: each asset's mode on /health (PAUSE_REDUCTION_SPEC §6 P3).
    ...(riskModesOn() ? { modes: Object.fromEntries(SYMBOLS.map((s) => [s, assetModeNow(s)])) } : {}),
    testFunds: testFundsHealthInput(now, testFunds),
    statusReadHold: statusReadHold(),
    chainProvider: rpcSponsorNow(),
    forwardedIpTrusted: Boolean(keeperEnv().proxySecret),
  };
}

/**
 * Seed in open pools against the global seed cap, from balances read at `b` (null when never read).
 * The cap is the one a new live pool meets: the tighter of the fixed one, the profile's
 * GLOBAL_DEPLOYED_PCT (./profile) and REGIME_BACKTEST §5 item 6's 60% (./limits `seedCapFracs`).
 */
function deployedNow(b: { at: number; usdc: number } | null): { seededOpenUsdc: number; capUsdc: number } | null {
  if (b == null || !(b.at > 0)) return null;
  const seededOpen = deployedSeeds().reduce((sum, x) => sum + x.seedUsdc, 0);
  const frac = seedCapFracs(keeperEnv().caps, false).globalFrac;
  return { seededOpenUsdc: seededOpen, capUsdc: frac * (b.usdc + seededOpen) };
}

/** Health as the last pass left it (GET /health, /api/health). */
export async function getHealth(): Promise<KeeperHealth> {
  const env = keeperEnv();
  const b = env.keypair ? await balances() : null;
  const tf = env.keypair && env.burnersEnabled ? await testFundsBalances() : null;
  const feedDivergence: Partial<Record<Sym, number>> = {};
  for (const sym of ["SOL", "BTC", "ETH"] as Sym[]) {
    const t = await getTick(sym).catch(() => null);
    if (t && t.mark > 0 && t.oracle > 0) feedDivergence[sym] = Math.abs(t.mark - t.oracle) / t.mark;
  }
  const now = nowSecs();
  return { ...healthOf({ ...healthInput(now, b, tf), feedDivergence }), tape: tapeHealth(loadStore().tape ?? null, now) };
}

/** The alert path: a log line each time the set of alerts changes (red on stderr). */
function logHealthChange(now: number): void {
  if (!keeperEnv().keypair || !rt.balances) return;
  const h = healthOf(healthInput(now, rt.balances));
  const key = `${h.status}|${h.alerts.map((a) => `${a.level}:${a.signal}`).join(",")}`;
  if (key === rt.lastHealth) return;
  rt.lastHealth = key;
  if (h.status === "red") console.error(`[keeper] HEALTH RED: ${h.haltReason}`);
  else console.log(`[keeper] health ${h.status}${h.alerts.length ? `: ${h.alerts.map((a) => a.detail).join(" ")}` : ""}`);
}

/** Program-upgrade monitor (./program-watch): the header every few minutes, the full hash once. */
function checkProgram(): void {
  const env = keeperEnv();
  if (rt.programBusy || Date.now() - (rt.program?.checkedAt ?? 0) < PROGRAM_CHECK_EVERY_MS) return;
  rt.programBusy = true;
  const full = rt.program?.sha256 == null;
  withRpc((c) => readProgram(c.connection, env.programId, full))
    .then((read) => {
      const next = judgeProgram(read);
      if (next.ok === false && rt.program?.ok !== false) console.error(`[keeper] PROGRAM CHANGED: ${next.detail}`);
      // The header check carries no hash: keep the one the full read took.
      rt.program = full || next.ok === false ? next : { ...next, sha256: rt.program?.sha256 };
    })
    .catch((e: unknown) => {
      rt.program = { ok: null, checkedAt: Date.now(), deploySlot: null, detail: `The program could not be read: ${redactError((e as Error).message)}` };
    })
    .finally(() => {
      rt.programBusy = false;
    });
}

/**
 * Resolution verifier (./verifier): every VERIFY_EVERY_MS, each pool resolved in the last hour is
 * re-derived from Phoenix candles, one pool at a time. A mismatch is logged on stderr and pages
 * through /health; the run never changes a pool.
 */
function checkResolutions(markets: StoredMarket[], now: number): void {
  if (rt.verifierBusy || Date.now() - rt.lastVerifyMs < VERIFY_EVERY_MS) return;
  rt.verifierBusy = true;
  rt.lastVerifyMs = Date.now();
  // Phoenix pools are re-derived from Phoenix mark candles; a Hyperliquid pool from Hyperliquid trade candles (below).
  const pools = poolsToVerify(markets.filter((m) => !isVenuePool(m)), now);
  const symbolOf = new Map(pools.map((m) => [m.pda, m.symbol]));
  verifyPools(
    pools,
    (pool, startSec, endSec) => {
      const sym = symbolOf.get(pool.pda);
      return sym ? fetchCandles(sym, startSec, endSec) : Promise.reject(new Error("unknown pool"));
    },
    now,
  )
    .then(async (run) => {
      for (const m of run.details) {
        console.error(`[keeper] RESOLUTION MISMATCH ${m.name}: resolved ${m.resolved}, candles say ${m.expected} (${m.reason})`);
      }
      // Hyperliquid pools: the cross-check against public trade candles, kept with each pool for /proof. A
      // disagreement counts as a mismatch here too, so /health pages on it.
      if (VENUES.HYPERLIQUID_ENABLED || markets.some((m) => m.venue === "hyperliquid")) {
        const hl = await crossCheckHlPools(markets, now);
        for (const m of hl.details) console.error(`[keeper] RESOLUTION MISMATCH ${m.name} (Hyperliquid): resolved ${m.resolved}, ${m.reason}`);
        run.checked += hl.checked;
        run.mismatches += hl.disagreements;
        run.unknown += hl.unknown;
      }
      // Jupiter pools: the keeper's own record against its rule, then Pyth's candles (./jup-watch).
      if (VENUES.JUPITER_ENABLED || markets.some((m) => m.venue === "jupiter")) {
        const jp = await crossCheckJupPools(markets, now);
        for (const m of jp.details) console.error(`[keeper] RESOLUTION MISMATCH ${m.name} (Jupiter): resolved ${m.resolved}, ${m.reason}`);
        run.checked += jp.checked;
        run.mismatches += jp.disagreements;
        run.unknown += jp.unknown;
      }
      rt.verifier = { lastRunTs: run.lastRunTs, checked: run.checked, mismatches: run.mismatches, unknown: run.unknown };
    })
    .catch((e: unknown) => {
      rt.lastError = `verifier: ${redactError((e as Error).message)}`;
    })
    .finally(() => {
      rt.verifierBusy = false;
    });
}

/** One idempotent keeper pass. Concurrent callers share the in-flight pass. */
export function tick(): Promise<TickResult> {
  if (rt.ticking) return rt.ticking;
  rt.ticking = runTick()
    .catch((e) => {
      rt.lastError = (e as Error).message;
      return { ok: false, now: nowSecs(), open: 0, touched: [], resolved: [], error: rt.lastError };
    })
    .then((result) => {
      rt.lastTick = { endMs: Date.now(), result };
      return result;
    })
    .finally(() => {
      rt.ticking = null;
    });
  return rt.ticking;
}

/** Take back a slot `takeSlot(limits, at)` counted, in the store's rate log as it is now. */
function giveSlotBack(limits: Limit[], at: number): void {
  if (limits.length === 0) return;
  const d = loadStore();
  forgetEvent((d.rate ??= {}), limits, at);
  markDirty();
}

/** Count `caller` against `limits` now, or say how long to wait. Persisted with the store. */
function takeSlot(limits: Limit[], now: number): { ok: true } | { ok: false; retryAfter: number } {
  if (limits.length === 0) return { ok: true };
  const d = loadStore();
  d.rate = pruneRateLog(d.rate, now);
  const breach = firstBreach(d.rate, limits, now);
  if (breach) return { ok: false, retryAfter: breach.retryAfter };
  recordEvent(d.rate, limits, now);
  markDirty();
  return { ok: true };
}

export type TickRequest =
  | { ok: true; result: TickResult }
  | { ok: false; status: number; error: string; retryAfter?: number };

/**
 * POST /tick from outside the keeper's own loop (an uptime pinger, a browser, a test). Needs
 * KEEPER_TICK_SECRET when one is set. A pass that finished in the last TICK_COALESCE_SECS is
 * shared instead of starting another, and each caller may ask a limited number of times a minute.
 */
export async function requestTick(caller: Caller, presentedSecret?: string | null): Promise<TickRequest> {
  const env = keeperEnv();
  if (env.tickSecret && !secretMatches(presentedSecret, env.tickSecret)) {
    return { ok: false, status: 401, error: "This keeper runs on its own loop; scheduled ticks need the tick secret." };
  }
  const last = rt.lastTick;
  if (last && Date.now() - last.endMs < TICK_COALESCE_SECS * 1000) {
    return { ok: true, result: { ...last.result, coalesced: true } };
  }
  if (rt.ticking) return { ok: true, result: await rt.ticking };
  const slot = takeSlot(tickLimits(caller), nowSecs());
  if (!slot.ok) {
    return { ok: false, status: 429, error: `Too many keeper ticks from here. Try again in ${waitWords(slot.retryAfter)}.`, retryAfter: slot.retryAfter };
  }
  return { ok: true, result: await tick() };
}

/**
 * /safety's crisis log (./crisis `crisisLog`) over every pool the store and its archive hold. Worked
 * out again once per keeper pass, not on every `/state` read.
 */
function crisisLogNow(): CrisisLogEntry[] {
  const d = loadStore();
  const archive = loadArchive().markets;
  const key = `${d.lastTickTs}:${Object.keys(d.markets).length}:${Object.keys(archive).length}:${d.crisisHistory?.length ?? 0}:${d.events.length}`;
  if (rt.crisisLog?.key === key) return rt.crisisLog.entries;
  // The crisis log is Phoenix's: a Hyperliquid pool's crisis pull answers to Hyperliquid's own state (./hl-risk).
  const pools = [...Object.values(d.markets), ...Object.values(archive).filter((m) => !d.markets[m.pda])].filter((m) => (m.venue ?? "phoenix") === "phoenix");
  const entries = crisisLog({ pools, events: d.events, history: d.crisisHistory ?? [], keeper: keeperPubkey()?.toBase58() ?? null, ours: new Set(notUsers()) });
  rt.crisisLog = { key, entries };
  return entries;
}

export async function getState(): Promise<KeeperState> {
  const env = keeperEnv();
  const d = loadStore();
  const now = nowSecs();
  // Flagged over all events: an over-insured wallet is judged on its whole position in the pool.
  const events = markExcluded(d.events, tractionRules()).slice(-40).reverse();
  const markets = stateMarkets(d.markets, events, now);
  const b = env.keypair ? await balances() : null;
  const known = b != null && b.at > 0;
  const regimes = regimesNow();
  const risk = riskView();
  return {
    ok: Boolean(env.keypair),
    configured: Boolean(env.keypair),
    keeper: keeperPubkey()?.toBase58() ?? null,
    now,
    lastTickTs: d.lastTickTs,
    demoSimEnabled: env.demoSimEnabled,
    demoInCrisis: sandboxRunsInCrisis(env),
    // MODEL_SEED_FLOOR: published only when on, so the page's paused-cover estimate prices as the keeper will.
    ...(seedFloorRule() === "tail" ? { seedFloor: "tail" as const } : {}),
    pythEnabled: pythEnabled(),
    chainProvider: rpcSponsorNow(),
    markets,
    events,
    traction: traction(),
    // The live per-policy cap, shrunk with the seed when the seed is over the side cap's share of capital (§5 item 6).
    maxPayoutUsdc: livePayoutCap(b),
    keeperSol: b?.sol,
    tape: d.tape ?? null,
    solBurn: solBurn(d.solLog, now),
    // Where the SOL went: every transaction that changed the keeper's balance, by kind (./sol-ledger).
    ...(d.solMoves ? { solSpend: solSpend(d.solMoves, now, { gapAt: d.solMovesGapAt, behind: d.solMovesBehind }) } : {}),
    error: rt.lastError ? redactError(rt.lastError) : undefined,
    risk,
    // Hyperliquid cover's own risk view (VENUES.HYPERLIQUID_ENABLED, off): absent with the switch off.
    ...(VENUES.HYPERLIQUID_ENABLED ? { hlRisk: hlRiskView(hlMarksCached()) } : {}),
    ...(VENUES.JUPITER_ENABLED ? { jupRisk: JUP_RISK.riskView(jupTicksCached()) } : {}),
    // P0-3: the regime (worst asset; per asset in `risk`), seed against its cap, and what is paused.
    regime: worstRegime(Object.values(regimes).map((v) => v?.regime)),
    utilization: utilizationOf(deployedNow(b)),
    // The kill switch (./kill) stops every sale, so it is a pause reason too.
    haltReason: [killActive() ? KILL_MESSAGE : null, pauseReason({ regimes, keeperSol: known ? b.sol : null })].filter(Boolean).join(" ") || null,
    // FINAL_SWEEP J2 and J5: each asset's crisis pause now, and the latest crisis events from the store.
    crisis: crisesNow(),
    crisisLog: crisisLogNow(),
    seedUsdc: env.seedUsdc,
    standingSeedUsdc: STANDING_SEED_USDC,
    profile: env.profile,
    killSwitch: killState(),
    // RISK_MODES_V2: today's and the last 30 days' share per mode per asset (/safety); null with the flag off.
    riskModes: modeSummary(d.modeDays, now * 1000),
  };
}

/**
 * The all-time public numbers (GET /stats; see ./stats): every pool and trade the keeper has
 * indexed, with traction under R-TRACT-1. Read-only: it never starts a pass or spends anything.
 */
export async function getStats(): Promise<PublicStats> {
  const env = keeperEnv();
  const d = loadStore();
  const b = env.keypair ? await balances() : null;
  return computeStats({
    markets: d.markets,
    events: d.events,
    now: nowSecs(),
    keeper: keeperPubkey()?.toBase58() ?? null,
    keeperSol: b && b.at > 0 ? b.sol : null,
    exclude: notUsers(),
    maxPayoutUsdc: env.maxPayoutUsdc,
  });
}

/** GET /activity is built at most this often (it reads up to the whole event window). */
export const ACTIVITY_CACHE_SECS = 10;
const activityCache: { at: number; version: number; value: Activity | null } = { at: 0, version: -1, value: null };

/**
 * The events the keeper keeps (its newest MAX_EVENTS across all wallets), flagged with the traction rule /stats
 * uses (./stats `markExcluded`), the pools they are on (archived ones too, so an old cover keeps its row), and
 * the public profiles of the wallets in them (GET /activity): the site's /profile/[wallet] and /leaderboard.
 * Read-only; built at most every ACTIVITY_CACHE_SECS, and again at once after a profile changes.
 */
export function getActivity(nowMs = Date.now()): Activity {
  const version = profilesVersion();
  if (activityCache.value && activityCache.version === version && nowMs - activityCache.at < ACTIVITY_CACHE_SECS * 1000) return activityCache.value;
  const value = buildActivity();
  Object.assign(activityCache, { at: nowMs, version, value });
  return value;
}

function buildActivity(): Activity {
  const d = loadStore();
  const archive = loadArchive().markets;
  const events = markExcluded(d.events, tractionRules()).sort((a, b) => a.ts - b.ts);
  const markets: Record<string, ActivityMarket> = {};
  for (const e of events) {
    if (markets[e.market]) continue;
    const m = d.markets[e.market] ?? archive[e.market];
    if (m) markets[e.market] = slimMarket(m);
  }
  const wallets = new Set(events.map((e) => e.wallet));
  return { ok: true, now: nowSecs(), scope: "window", keeper: keeperPubkey()?.toBase58() ?? null, markets, events, profiles: publicProfiles(wallets) };
}

/**
 * One pool by address. `/state` lists only the newest pools; a policy page or a
 * shared payout link for an older one asks here, so its touch proof and
 * resolution stay on show for as long as the keeper remembers the pool.
 */
export function getMarket(pda: unknown): { market: KeeperMarket; now: number; maxPayoutUsdc: number } | null {
  // A settled pool the store has moved to its archive keeps its policy page, touch receipt included.
  const market = lookupMarket(loadStore().markets, pda) ?? lookupMarket(loadArchive().markets, pda);
  if (!market) return null;
  // RISK_MODES_V2 SURGE: one-third of the usual size on a live pool, so the page offers what the sale will accept.
  const mode = market.demo || isVenuePool(market) ? null : (assetModeNow(market.symbol)?.mode ?? null);
  return { market, now: nowSecs(), maxPayoutUsdc: modePayoutCap(livePayoutCap(rt.balances ?? null), mode) };
}

// ---- find-or-create a cover pool -------------------------------------------

export interface CoverMarketRequest {
  symbol: Sym;
  side: Side;
  /**
   * The liquidation price the page shows. Only used to look up an existing pool: before opening a
   * pool for a live position the keeper reads the position from Phoenix and uses Phoenix's figure.
   */
  liqPrice?: number | null;
  /** Price-move cover: barrier this many % from the live price. */
  movePct?: number;
  duration: DurationPreset;
  demo: boolean;
  /** When true, only look for an existing pool; never spend keeper SOL. */
  findOnly?: boolean;
  /** The Phoenix trader account of a live position (required to open a pool for one); a 0x address for Hyperliquid. */
  authority?: string;
  /** The venue of the position (absent: Phoenix). "hyperliquid" or "jupiter" only with that venue's switch on. */
  venue?: "phoenix" | "hyperliquid" | "jupiter";
  /**
   * A position the trader typed in (Any position mode, src/config/any-position.ts): there is no account to
   * read, so a sale on a quote signed for it uses `liqPrice` as typed. Refused while the mode is off.
   */
  declared?: boolean;
  /** A sale: the wallet about to buy (checked against the per-wallet sale caps, ./sales), and the signed quote for it (./quote-check). */
  buyer?: string;
  quote?: string;
}

/** The sale caps again now that the pool is known, and the sale counted (no await in between). */
function admitSale(req: CoverMarketRequest, pda: string, now: number): string | null {
  if (req.findOnly) return null;
  const refused = saleGate(req, now);
  if (!refused) recordSale(req, pda, now);
  // The buyer's swap lands next: from now this sandbox pool is theirs, not one to hand to the next visitor (./reuse).
  // The time is kept too: ./unsold leaves the pool alone until the buyer's swap has had its time to land.
  if (!refused && req.demo) noteSandboxSale(pda, now);
  return refused;
}

/**
 * An open sandbox pool a demo request may join instead of opening one (MASTER_DEV_HANDOFF §2 B2): near
 * the strike a new pool would get, with most of its window left (strikes.ts `sandboxReusable`), still
 * selling, and with nobody else's cover in it, so the visitor's own wick still runs (./reuse).
 */
function reusableSandboxPool(req: CoverMarketRequest, strike: number, liqPrice: number | null, spot: number, tick: { mark: number; oracle: number }, now: number): PoolCandidate | null {
  const d = loadStore();
  const keeper = keeperPubkey()?.toBase58() ?? null;
  const near = sandboxReusable(candidates(), { symbol: req.symbol, side: req.side, duration: req.duration, spot, now, strike, liqPrice });
  return near.find((p) => !saleClosed(p, tick, now) && !sandboxPoolTaken(d.events, p.pda, keeper)) ?? null;
}

function candidates(venue: "phoenix" | "hyperliquid" | "jupiter" = "phoenix"): PoolCandidate[] {
  // A pool the keeper has pulled its liquidity from (touch, halt zone, crisis, or a sandbox pool that went
  // unsold: ./unsold) is never offered again, from the moment the pull is recorded, before it lands;
  // nor an adopted one the keeper that opened it had pulled (./adopt). A process kept to its own pools
  // (./scope) offers only those.
  // A venue's request is only ever matched to that venue's pools: a Phoenix position never lands in a Hyperliquid pool.
  return Object.values(loadStore().markets).filter((m) => !m.pull && !adoptedEmpty(m) && mayWrite(m) && (m.venue ?? "phoenix") === venue).map((m) => ({
    pda: m.pda,
    symbol: m.symbol,
    dir: m.dir,
    strike: m.strike,
    endTs: m.endTs,
    demo: m.demo,
    touched: Boolean(m.touch),
    resolved: Boolean(m.resolved),
  }));
}

/**
 * Why an existing pool sells no cover right now, at the moment it is handed out (P0-3): the last
 * minute before its end (R-HALT-3), or spot inside its halt zone (R-HALT-1) between two keeper
 * passes, before Block C's pull has run (the same check, keeper/halt.ts). Touched and pulled pools
 * are never candidates in the first place.
 */
function saleClosed(pool: { pda: string; endTs: number }, tick: { mark: number; oracle: number }, now: number): string | null {
  const last = lastMinuteBlocker(pool.endTs, now);
  if (last) return last;
  const m = loadStore().markets[pool.pda];
  // Adopted, and its history not read yet: it may hold a touch this keeper never saw (./adopt).
  if (m && touchUnread(m, now)) return "This pool's history is still being read after a keeper restart. Try again in a minute.";
  // RISK_MODES_V2: a live pool's zone is its asset's mode's (1.5% ELEVATED, 2.5% SURGE), as keeper/pull.ts pulls it.
  // A Hyperliquid pool has no RISK_MODES_V2 mode (./hl-risk): its zone is the base one, on Hyperliquid's price.
  const mode = m && !m.demo && !isVenuePool(m) ? (assetModeNow(m.symbol, now * 1000)?.mode ?? null) : null;
  const h = m ? haltCheck(m, tick, mode ? modeHaltPct(mode, haltPctFromEnv()) : haltPctFromEnv()) : null;
  if (h?.halt) {
    return `Too close to the trigger: ${m!.symbol} is ${Math.max(0, h.distPct).toFixed(2)}% from the strike (halt zone ${h.haltPct.toFixed(2)}%), so this pool sells no more cover. Cover already bought still pays if it is touched.`;
  }
  // LP lever 2 (CEX_LEAD, off): Binance already in the zone, or running toward the trigger ahead of Phoenix. Live
  // Phoenix pools only; with the lever off this never refuses.
  if (h && m && !m.demo && !isVenuePool(m) && LP_LEVERS.CEX_LEAD.ENABLED) {
    const lead = cexLeadRefusal(cexLeadNow(m, h.haltPct), m.symbol);
    if (lead) return lead;
  }
  return null;
}

/**
 * LP lever 5 (CORRELATED_CAPS): Boost's NAV from the house book, or, before the book exists, the keeper's capital
 * (free + seeded) times BOOST_SHARE_FALLBACK.
 */
async function boostUsdcNow(): Promise<number> {
  const led = loadLedger();
  if (led) return Math.max(0, led.book.boost.nav);
  const b = await balances();
  const seeded = deployedSeeds().reduce((sum, d) => sum + d.seedUsdc, 0);
  return capitalUsdc({ freeUsdc: b.usdc, seededOpenUsdc: seeded }) * LP_LEVERS.CORRELATED_CAPS.BOOST_SHARE_FALLBACK;
}

/** LP lever 5: why a live cover paying `payoutUsdc` on (symbol, side) would break a correlated-touch cap, or null. */
async function correlatedCapBlock(symbol: Sym, side: Side, payoutUsdc: number): Promise<string | null> {
  const d = loadStore();
  const pools = Object.values(d.markets);
  const outstanding: Outstanding = {};
  for (const s of SYMBOLS) outstanding[s] = soldPayoutBySide(pools, d.events, s);
  const check = correlatedCapCheck({ symbol, side, payoutUsdc, outstanding, boostUsdc: await boostUsdcNow() });
  return correlatedCapRefusal(check, symbol, side);
}

/** The seed a new pool would get from `usdc` of free keeper mUSDC. */
const seedFor = (usdc: number): number => Math.floor(Math.min(keeperEnv().seedUsdc, usdc * 0.5));

/**
 * REGIME_BACKTEST §5 item 6's shrink factor from balances `b`: min(1, side cap × capital / the
 * configured seed), capital as the seed caps take it (free + seeded, or the house book's capacity
 * when lower). 1 while the balances were never read; createPool and a live sale read them first.
 */
function capShrinkNow(b: { at: number; usdc: number } | null): number {
  if (b == null || !(b.at > 0)) return 1;
  const env = keeperEnv();
  const seeded = deployedSeeds().reduce((sum, d) => sum + d.seedUsdc, 0);
  const capital = capitalUsdc({ freeUsdc: b.usdc, seededOpenUsdc: seeded, capacityUsdc: houseCapacityUsdc() });
  return capShrink({ seedPerPoolUsdc: env.seedUsdc, capitalUsdc: capital, perSideFrac: seedCapFracs(env.caps, false).perSideFrac });
}

/** The seed a new pool gets from balances `b`: seedFor, and for a live pool at most the configured seed × the §5 item 6 shrink. */
function newSeedUsdc(b: { at: number; usdc: number }, demo: boolean): number {
  const base = seedFor(b.usdc);
  return demo ? base : Math.min(base, Math.floor(keeperEnv().seedUsdc * capShrinkNow(b)));
}

/** The most one live cover pays from balances `b`: the per-policy cap × the §5 item 6 shrink, to the cent. */
function livePayoutCap(b: { at: number; usdc: number } | null): number {
  return Math.floor(keeperEnv().maxPayoutUsdc * capShrinkNow(b) * 100) / 100;
}

/**
 * mUSDC the keeper still has in open pools, per pool. An adopted pool counts the deposit its keeper LP
 * position records (./adopt). A pool with no seed on record (unread, or from before the seed was
 * recorded) counts at the configured seed. A pool the keeper has pulled its liquidity from no longer
 * counts, nor an adopted one it was read to hold no LP shares in.
 */
function deployedSeeds(): { symbol: Sym; seedUsdc: number }[] {
  const fallback = keeperEnv().seedUsdc;
  return Object.values(loadStore().markets)
    .filter(keeperLiquidityIn)
    .map((m) => ({ symbol: m.symbol, seedUsdc: m.seedUsdc ?? fallback }));
}

/**
 * REGIME_BACKTEST §5 item 4 for a new live 24h pool of `seedUsdc`: none while the asset is ELEVATED,
 * and seed in unresolved live 24h pools stays within MAX_24H_SEED_FRAC of capital (src/lib/risk/exposure.ts).
 * Null when it may open, or when it is not a live 24h pool.
 */
function dayPoolBlock(symbol: Sym, duration: DurationPreset, demo: boolean, seedUsdc: number, freeUsdc: number): string | null {
  if (demo || duration !== "24h") return null;
  const elevated = dayCoverBlocker(symbol, duration, demo, regimeFor(symbol).regime);
  if (elevated) return elevated;
  const seeded = deployedSeeds().reduce((sum, d) => sum + d.seedUsdc, 0);
  const capital = capitalUsdc({ freeUsdc, seededOpenUsdc: seeded, capacityUsdc: houseCapacityUsdc() });
  const open = daySeedOpen(Object.values(loadStore().markets), keeperEnv().seedUsdc);
  return dayExposureAllows({ daySeedOpenUsdc: open, nextSeedUsdc: seedUsdc, capitalUsdc: capital }) ? null : dayExposureRefusal();
}

class Underfunded extends Error {}
/** A seed cap (all pools, or one asset) has no room for another pool right now. */
class AtCap extends Error {}

async function createPool(
  symbol: Sym,
  side: Side,
  strike: number,
  duration: DurationPreset,
  demo: boolean,
  /** The price the pool is opened on: placed and checked against the mark, priced at the feed nearest the trigger. */
  tick: { mark: number; oracle: number },
  opts: { seedUsdc?: number; standing?: boolean; venue?: "hyperliquid" | "jupiter"; declared?: boolean } = {},
): Promise<StoredMarket> {
  const spot = tick.mark;
  // `hl`: a pool on another venue's price (Hyperliquid or Jupiter). Each answers to its own risk state, never Phoenix's.
  const venue = opts.venue ?? null;
  const hl = venue != null;
  if (venue === "hyperliquid" && (!VENUES.HYPERLIQUID_ENABLED || demo)) throw new Error("Hyperliquid cover is switched off on this deployment.");
  if (venue === "jupiter" && (!VENUES.JUPITER_ENABLED || demo)) throw new Error("Jupiter cover is switched off on this deployment.");
  const hlBlocked = venue === "hyperliquid" ? hlRiskBlock(symbol) : venue === "jupiter" ? JUP_RISK.riskBlock(symbol) : null;
  if (hlBlocked) throw new Error(hlBlocked);
  // No pool opens on an asset in a crisis pause, whoever asks (a visitor or the standing job), except a
  // sandbox pool while the sandbox runs during a circuit breaker (FINAL_SWEEP J3, devnet only).
  const paused = hl ? null : (crisisBlock(symbol) ?? regimeBlock(symbol));
  if (paused && !(demo && sandboxRunsInCrisis(keeperEnv()))) throw new Error(paused);
  // Nor a live pool while the asset's volatility is still being measured (a restart); the sandbox opens.
  const measuring = demo || hl ? null : measuringBlock(symbol);
  if (measuring) throw new Error(measuring);
  // RISK_MODES_V2 SURGE: a live pool opens only for 1-hour cover, its strike at least 4% from spot, at
  // the fast-market premium (PAUSE_REDUCTION_SPEC §4.2). Null with the flag off.
  const mode = hl ? null : (assetModeNow(symbol)?.mode ?? null);
  const surge = surgeSaleBlocker(symbol, mode, { duration, demo, spot, strike });
  if (surge) throw new AtCap(surge);
  const { client } = chain();
  const authority = keeperPubkey()!;
  const b = await balances(true);
  if (b.sol < KEEPER_MIN_SOL) throw new Underfunded(`keeper is low on devnet SOL (${b.sol.toFixed(3)})`);
  // A live pool's seed shrinks with the max payout when the seed is over the side cap's share of
  // capital (REGIME_BACKTEST §5 item 6).
  const seed = Math.min(newSeedUsdc(b, demo), opts.seedUsdc ?? Infinity);
  if (seed < MIN_SEED_USDC) throw new Underfunded(`keeper is low on mUSDC (${b.usdc.toFixed(2)})`);
  // Capital for the caps is the house book's capacity when that is lower than the wallet (§2.4).
  // Each cap is the tighter of the fixed one, the profile's and, for a live pool, §5 item 6's
  // (60% overall, 40% per side): ./limits `seedCapFracs`, never looser than any of them.
  const caps = keeperEnv().caps;
  const { globalFrac, perAssetFrac, perSideFrac } = seedCapFracs(caps, demo);
  const capacityUsdc = houseCapacityUsdc();
  const breach = seedCapBreach({
    freeUsdc: b.usdc,
    deployed: deployedSeeds(),
    next: { symbol, seedUsdc: seed },
    globalFrac,
    perAssetFrac,
    capacityUsdc,
  });
  if (breach === "global") throw new Underfunded("keeper mUSDC is at its seed cap");
  if (breach === "asset") {
    throw new AtCap(`${symbol} cover is at its cap: at most ${Math.round(perAssetFrac * 1000) / 10}% of the keeper's mUSDC sits in open ${symbol} pools. Try again when one settles.`);
  }
  if (breach) throw new Underfunded(`keeper is low on mUSDC (${b.usdc.toFixed(2)})`);
  // The profile's deployment caps (per pool, open pools, global, per side), to the micro-unit. Every
  // open pool counts toward the open-pool cap; only a pool the keeper still has its seed in counts
  // toward the seed caps (as in deployedSeeds).
  const fallback = keeperEnv().seedUsdc;
  const open = Object.values(loadStore().markets)
    .filter((m) => !m.resolved)
    .map((m) => ({ symbol: m.symbol, dir: m.dir, seedUsdc: keeperLiquidityIn(m) ? (m.seedUsdc ?? fallback) : 0 }));
  const capped = deployRefusal({
    freeUsdc: b.usdc,
    open,
    next: { symbol, dir: dirForSide(side), seedUsdc: seed },
    caps: { ...caps, globalDeployedFrac: globalFrac, perSideFrac },
    capacityUsdc,
  });
  if (capped) throw new Underfunded(capped);
  if (killActive()) throw new Error(KILL_MESSAGE);
  // REGIME_BACKTEST §5 item 4: live 24 h pools hold at most 25% of capital, and none opens while ELEVATED.
  const day = hl ? null : dayPoolBlock(symbol, duration, demo, seed, b.usdc);
  if (day) throw new AtCap(day);

  const window = DURATION_SECS[duration];
  const durationSecs = window + CREATE_PAD_SECS;
  // Seeded at σ_eff over the pool's whole life (window and pad), so a new pool does not open under
  // the buy page's model floor (R-PRICE-2), which reads the time left to endTs. A live pool opens at
  // PRICE_MULT × the busy-side multiplier × p_model (REGIME_BACKTEST §5 items 1 and 5), × SURGE_PRICE_MULT in
  // SURGE (RISK_MODES_V2); a sandbox pool at SANDBOX_SEED_MULT × p_model (1.05: 5% over its own floor, which
  // is p_model itself). At the spot that floor reads (the feed nearest the trigger, `openingPriceBps`), not
  // the mark alone: until Dec 7 a sandbox pool had no margin over its floor, and one seeded from the mark
  // was refused by its own buyer whenever the oracle sat nearer the trigger.
  // MODEL_SEED_FLOOR (off by default): the 3% floor on 5m and 15m pools becomes the tail floor read off
  // real history (src/lib/risk/seed-floor.ts), while σ is measured, the price fresh and both regime views
  // (the mode's and the measured one) NORMAL. Never above today's price.
  // Phoenix pools only: the tail floor and the regime views it reads are Phoenix's, so a Hyperliquid or Jupiter pool keeps the
  // fixed floor, as its own quote does (findOrCreateHlMarket).
  // Busy-side pricing reads Phoenix's last-hour move, so a Hyperliquid pool opens without it (docs/MULTI_VENUE.md).
  const busy = demo || hl ? 1 : busyFor(symbol, side).mult;
  const sigma = venue === "hyperliquid" ? hlSigmaEff(symbol) : venue === "jupiter" ? JUP_RISK.sigmaEff(symbol) : sigmaEffFor(symbol);
  const floor = hl ? "fixed" : seedFloorNow(seedFloorRule(), regimeFor(symbol), measuredRegimeFor(symbol));
  const priceBps = openingPriceBps({ dir: dirForSide(side), tick, strike, sigma, secs: durationSecs, mult: seedMult(demo, busy, modePriceMult(mode, demo)), floor });
  const endTs = nowSecs() + durationSecs;
  const name = venue
    ? encodeVenueMarketName({ venue, symbol, dir: dirForSide(side), strike, endTs, demo })
    : encodeMarketName({ symbol, dir: dirForSide(side), strike, endTs, demo });

  // Same instructions as send.createMarket, but with an endTs we choose so the
  // name and the account agree exactly.
  const idBytes = new Uint8Array(6);
  crypto.getRandomValues(idBytes);
  const marketId = idBytes.reduce((n, byte) => n * 256 + byte, 0);
  const marketPda = client.marketPda(marketId);
  const ixs = [
    cuIx(1_400_000),
    await client.ix.initializeMarket({ authority, marketId, endTs, name, initialPriceBps: priceBps }),
    await client.ix.depositLiquidity({ signer: authority, market: marketPda, amount: seed * 1_000_000 }),
  ];
  const signature = await client.sendIxs(ixs);
  rt.balances = null;
  console.log(`[keeper] created ${name} seed=${seed} mUSDC @ ${priceBps}bps${demo ? ` (x${seedMult(true).toFixed(2)} model, sandbox)` : ` (x${seedMult(false, busy, modePriceMult(mode)).toFixed(2)} model${mode === "SURGE" ? ", surge" : ""})`} (${signature})`);

  const stored = upsertMarket({
    pda: marketPda.toBase58(),
    marketId,
    name,
    symbol,
    dir: dirForSide(side),
    strike,
    endTs,
    demo,
    createdAt: nowSecs(),
    createSig: signature,
    seedUsdc: seed,
    ...(opts.standing ? { standing: true } : {}),
    ...(venue ? { venue } : {}),
    ...(opts.declared ? { declaredOpen: true as const } : {}),
    openDistPct: openDistancePct(spot, strike) ?? undefined,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
  });
  flushStore(true);
  return stored;
}

/** Said when typed-in asks already hold their share of open pools (ANY_POSITION.MAX_OPEN_POOLS). */
export const DECLARED_POOLS_FULL =
  "Too many open pools for typed-in positions right now. Cover on an open pool near your line can still be bought; try again in a minute.";

/**
 * The liquidation price the keeper itself trusts for a live position: Phoenix's, read now (or at
 * most two minutes ago when Phoenix is briefly unreachable). The browser's figure is never used to
 * spend keeper funds.
 */
async function verifiedLiq(
  req: CoverMarketRequest,
): Promise<{ ok: true; liqPrice: number | null } | { ok: false; res: CoverMarketResponse }> {
  if (!req.authority) {
    return { ok: false, res: { ok: false, code: "uninsurable", error: "Load the Phoenix position again to open a cover pool for it." } };
  }
  const read = await readTraderPositions(req.authority);
  if (!read.ok) {
    return read.busy
      ? { ok: false, res: { ok: false, code: "busy", error: "Phoenix is busy. Try again in a few seconds.", retryAfter: read.retryAfterSecs ?? 5 } }
      : { ok: false, res: { ok: false, code: "error", error: "Could not read the position from Phoenix right now." } };
  }
  const pos = read.positions.find((p) => p.symbol === req.symbol && p.side === req.side);
  if (!pos) {
    return { ok: false, res: { ok: false, code: "uninsurable", error: `Phoenix shows no open ${req.symbol} ${req.side} position for this account.` } };
  }
  const liq = pos.liqPrice != null && Number.isFinite(pos.liqPrice) && pos.liqPrice > 0 ? pos.liqPrice : null;
  return { ok: true, liqPrice: liq };
}

export async function findOrCreateMarket(req: CoverMarketRequest, caller: Caller): Promise<CoverMarketResponse> {
  if (req.venue === "hyperliquid") return findOrCreateHlMarket(req, caller, HL_SALE);
  if (req.venue === "jupiter") return findOrCreateHlMarket(req, caller, JUP_SALE);
  const env = keeperEnv();
  // Kill switch: no lookup to quote from, no new pool, no sale. Before any network call.
  const killed = killActive();
  if (!killAllows("create", killed) || !killAllows("sell", killed)) return { ok: false, code: "paused", error: KILL_MESSAGE };
  if (req.demo && !env.demoSimEnabled && !req.findOnly) {
    return { ok: false, code: "unconfigured", error: "The simulated position is switched off on this deployment." };
  }
  // A sale carries a quote the site signed after its own Phoenix read (R-API-3). Checked before any
  // network call, so a forged or stale one costs nothing.
  const sale = checkSaleQuote(req, env.proxySecret, nowSecs(), env.maxPayoutUsdc);
  if (!sale.ok) return { ok: false, code: "quote", error: sale.error };
  // RISK_MODES_V2 SURGE (PAUSE_REDUCTION_SPEC §4.2): only 1-hour cover, at one-third of the usual size.
  // Checked here, before any network call, and again on the fresh price below. Null with the flag off.
  const surgeAsk = (mode: RiskMode | null): { code: "uninsurable" | "capped"; error: string } | null => {
    const wrongWindow = surgeWindowBlocker(req.symbol, mode, req.duration, !!req.demo);
    if (wrongWindow) return { code: "uninsurable", error: wrongWindow };
    if (req.findOnly || mode !== "SURGE" || req.demo) return null;
    const cap = modePayoutCap(env.maxPayoutUsdc, mode);
    return checkSaleQuote(req, env.proxySecret, nowSecs(), cap).ok ? null : { code: "capped", error: surgeSizeRefusal(req.symbol, cap) };
  };
  const askedIn = assetModeNow(req.symbol)?.mode ?? null;
  const surgeRefused = surgeAsk(askedIn);
  if (surgeRefused) return { ok: false, ...surgeRefused };
  if (!req.findOnly) {
    const capped = saleGate(req, nowSecs());
    if (capped) return { ok: false, code: "capped", error: capped };
  }
  // REGIME_BACKTEST §5 item 6: a live sale's payout also meets the per-policy cap shrunk with the seed
  // (from balances the keeper has read; the cheap check above runs first, before any network call),
  // and in SURGE one-third of that.
  if (!req.findOnly && !req.demo && env.keypair) {
    const cap = modePayoutCap(livePayoutCap(await balances()), askedIn);
    if (!(cap > 0)) return { ok: false, code: "capped", error: "The keeper has no mUSDC to back new cover right now. Try again later." };
    if (cap < env.maxPayoutUsdc) {
      const shrunk = checkSaleQuote(req, env.proxySecret, nowSecs(), cap);
      if (!shrunk.ok) return { ok: false, code: "quote", error: shrunk.error };
    }
  }
  // LP lever 5 (CORRELATED_CAPS, off): cover outstanding on this asset and side, and on this side across every
  // asset, stays within its share of Boost. A live sale only; with the lever off nothing is read here.
  if (!req.findOnly && !req.demo && sale.claims && LP_LEVERS.CORRELATED_CAPS.ENABLED) {
    const refused = await correlatedCapBlock(req.symbol, req.side, sale.claims.payoutRaw / 1_000_000);
    if (refused) return { ok: false, code: "capped", error: refused };
  }
  const tick = await getTick(req.symbol);
  // A pool is never opened or matched against a missing or stale price.
  const feed = feedHealth(tick?.ts, Date.now());
  const blocked = feedBlocker(req.symbol, feed);
  if (!tick || blocked) return { ok: false, code: "error", error: blocked ?? "No live price from Phoenix right now." };
  const spot = tick.mark;
  const demo = req.demo && env.demoSimEnabled;
  const now = nowSecs();
  // R-DATA-1: nothing is sold or quoted on a price older than STALE_SALES_SECS (10 s).
  const old = saleFeedBlocker(req.symbol, (Date.now() - tick.ts) / 1000);
  if (old) return { ok: false, code: "uninsurable", error: old, spot };
  // This price is the keeper's newest: the stale-feed CRISIS below is judged against it.
  notePrice(tick);
  // Crisis on this asset: every pool on it has been pulled, and none opens until it is calm.
  // FINAL_SWEEP J3: the sandbox (demo pools, test mUSDC, a simulated wick) keeps running during a
  // circuit breaker when the keeper allows it (devnet only). Live cover stays paused.
  const sandbox = demo && sandboxRunsInCrisis(env);
  const paused = crisisBlock(req.symbol, now);
  if (paused && !sandbox) return { ok: false, code: "uninsurable", error: paused, spot };
  // The CRISIS regime (P0-3: a stale price, or volatility far over its usual level) sells nothing either.
  const volatile = regimeBlock(req.symbol);
  if (volatile && !sandbox) return { ok: false, code: "uninsurable", error: volatile, spot };
  // Nor any live cover while the asset's volatility is still being measured (after a keeper restart): an
  // unmeasured market is not a calm one. The sandbox (demo pools, test mUSDC) is not held.
  const measuring = demo ? null : measuringBlock(req.symbol);
  if (measuring) return { ok: false, code: "uninsurable", error: measuring, spot };
  // REGIME_BACKTEST §5 item 4: no live 24h cover while the asset is ELEVATED.
  const dayPaused = dayCoverBlocker(req.symbol, req.duration, demo, regimeFor(req.symbol).regime);
  if (dayPaused) return { ok: false, code: "uninsurable", error: dayPaused, spot };
  // RISK_MODES_V2: the mode on this fresh price; SURGE's window and size again if it began since the ask.
  const mode = demo ? null : (assetModeNow(req.symbol)?.mode ?? null);
  const surgeNow = mode !== askedIn ? surgeAsk(mode) : null;
  if (surgeNow) return { ok: false, ...surgeNow, spot };

  // A lookup spends nothing and may use the page's figure. Opening a pool for a live position uses
  // Phoenix's (the simulated demo position has no Phoenix account; its pools are badged demo).
  let liqPrice = req.liqPrice ?? null;
  // Any position mode: a typed-in position has no account to read. Its sale stands on the quote the site signed
  // for it (checkSaleQuote above took it only with the mode on and the quote marked "declared"), and the payout
  // is held to that mode's cap. The strike rules below still decide whether the typed line can be covered.
  const declaredSale = !req.findOnly && !demo && req.declared === true && sale.claims?.exempt === "declared";
  if (!req.findOnly && !demo && !declaredSale) {
    const v = await verifiedLiq(req);
    if (!v.ok) return { ...v.res, spot } as CoverMarketResponse;
    liqPrice = v.liqPrice;
  }

  let choice = chooseStrike({
    symbol: req.symbol,
    side: req.side,
    liqPrice,
    movePct: req.movePct ?? null,
    spot,
    duration: req.duration,
    demo,
    now,
    pools: candidates(),
  });
  // Each new pool's rent is SOL the keeper never gets back: a sandbox request joins an open sandbox pool
  // near its line before it opens one (lookups too, so the quote and the sale name the same pool).
  if (demo && (choice.kind === "bucket" || choice.kind === "custom")) {
    const reuse = reusableSandboxPool(req, choice.strike, liqPrice, spot, tick, now);
    if (reuse) choice = { kind: "existing", pool: reuse, strike: reuse.strike };
  }
  if (choice.kind === "uninsurable") return { ok: false, code: "uninsurable", error: choice.reason, spot };
  // RISK_MODES_V2 SURGE: a trigger at least 4% from the live price, an open pool's as well as a new one's.
  const surgeStrike = surgeSaleBlocker(req.symbol, mode, { duration: req.duration, demo, spot, strike: choice.strike });
  if (surgeStrike) return { ok: false, code: "uninsurable", error: surgeStrike, strike: choice.strike, spot };
  if (choice.kind === "existing") {
    const closed = saleClosed(choice.pool, tick, now);
    if (closed) return { ok: false, code: "uninsurable", error: closed, strike: choice.strike, spot };
    const misfit = quoteFitsPool(sale.claims, { pda: choice.pool.pda, strike: choice.pool.strike });
    if (misfit) return { ok: false, code: "quote", error: misfit, strike: choice.strike, spot };
    // Counted last, once nothing else can refuse the sale.
    const capped = admitSale(req, choice.pool.pda, now);
    if (capped) return { ok: false, code: "capped", error: capped, strike: choice.strike, spot };
    return { ok: true, created: false, market: toPublic(loadStore().markets[choice.pool.pda]), spot };
  }

  const window = DURATION_SECS[req.duration];
  // The price a new pool would open at: the same function createPool prices it with, so the page's quote
  // for a pool not yet open and the pool itself agree.
  const seedBps = openingPriceBps({
    dir: dirForSide(req.side),
    tick,
    strike: choice.strike,
    sigma: sigmaEffFor(req.symbol),
    secs: window + CREATE_PAD_SECS,
    mult: seedMult(demo, demo ? 1 : busyFor(req.symbol, req.side).mult, modePriceMult(mode, demo)),
    floor: seedFloorNow(seedFloorRule(), regimeFor(req.symbol), measuredRegimeFor(req.symbol)),
  });
  if (req.findOnly) {
    const b = env.keypair ? await balances() : null;
    return {
      ok: false,
      code: "not-found",
      error: "No open pool yet for this strike and window.",
      strike: choice.strike,
      spot,
      seedBps,
      seedUsdc: b ? newSeedUsdc(b, demo) : env.seedUsdc,
    };
  }
  if (!env.keypair) {
    return { ok: false, code: "unconfigured", error: "Keeper wallet is not configured on this deployment.", strike: choice.strike, spot };
  }
  const misfit = quoteFitsPool(sale.claims, { pda: null, strike: choice.strike });
  if (misfit) return { ok: false, code: "quote", error: misfit, strike: choice.strike, spot };
  if (!strikeInBand(req.symbol, req.side, spot, choice.strike, { duration: req.duration, demo })) {
    return { ok: false, code: "uninsurable", error: "That trigger is too close to (or too far from) the live price for a new pool.", strike: choice.strike, spot };
  }

  const unresolved = Object.values(loadStore().markets).filter((m) => !m.resolved);
  const openCount = unresolved.length;
  if (openCount >= env.maxOpenMarkets) {
    return { ok: false, code: "busy", error: "Too many open cover pools right now. Try again in a minute.", strike: choice.strike, spot, retryAfter: 60 };
  }
  // Any position mode: typed-in asks open at most ANY_POSITION.MAX_OPEN_POOLS live pools between them, so they
  // never crowd Phoenix covers out of the shared cap above. Joining an open pool (above) is not limited here.
  if (declaredSale && unresolved.filter((m) => m.declaredOpen && !m.demo).length >= ANY_POSITION.MAX_OPEN_POOLS) {
    return { ok: false, code: "busy", error: DECLARED_POOLS_FULL, strike: choice.strike, spot, retryAfter: 60 };
  }

  const key = `${req.symbol}:${req.side}:${choice.strike}:${req.duration}:${demo ? "D" : "R"}`;
  let pending = rt.creating.get(key);
  if (!pending) {
    // A visitor's sandbox pools never fill the open-pool cap that live and standing pools need.
    const demoFull = demo ? demoOpenRefusal(caller, unresolved.filter((m) => m.demo).length) : null;
    if (demoFull) return { ok: false, code: "busy", error: demoFull, strike: choice.strike, spot, retryAfter: 60 };
    // A new pool counts against the caller's and the global limits (a sandbox pool against its own,
    // ./limits DEMO_POOL_LIMITS); an identical request already in flight shares that one.
    const limits = poolLimits(caller, demo);
    const slot = takeSlot(limits, now);
    if (!slot.ok) {
      return {
        ok: false,
        code: "busy",
        error: `New ${demo ? "sandbox" : "cover"} pools are rate-limited. Try again in ${waitWords(slot.retryAfter)}.`,
        strike: choice.strike,
        spot,
        retryAfter: slot.retryAfter,
      };
    }
    pending = createPool(req.symbol, req.side, choice.strike, req.duration, demo, tick, declaredSale ? { declared: true } : {})
      .catch((e: unknown) => {
        // No pool was opened: hand the slot back.
        forgetEvent(loadStore().rate, limits, now);
        markDirty();
        throw e;
      })
      .finally(() => rt.creating.delete(key));
    rt.creating.set(key, pending);
  }
  try {
    const m = await pending;
    const capped = admitSale(req, m.pda, nowSecs());
    if (capped) return { ok: false, code: "capped", error: capped, strike: choice.strike, spot };
    return { ok: true, created: true, market: toPublic(m), spot };
  } catch (e) {
    const msg = (e as Error).message;
    const underfunded = e instanceof Underfunded;
    const atCap = e instanceof AtCap;
    return {
      ok: false,
      code: underfunded ? "underfunded" : atCap ? "busy" : "error",
      error: `Could not open a cover pool: ${redactError(msg)}`,
      strike: choice.strike,
      spot,
      ...(underfunded ? { retryAfter: UNDERFUNDED_RETRY_SECS } : atCap ? { retryAfter: AT_CAP_RETRY_SECS } : {}),
    };
  }
}

// ---- find-or-create a Hyperliquid cover pool (VENUES.HYPERLIQUID_ENABLED, off) ---------------------------

/**
 * The liquidation price the keeper trusts for a Hyperliquid position: Hyperliquid's own `liquidationPx`, read now
 * (a fresh read: a cached copy is refused, as the quote does). The browser's figure is never used to spend keeper funds.
 */
async function verifiedHlLiq(
  req: CoverMarketRequest,
): Promise<{ ok: true; liqPrice: number | null } | { ok: false; res: CoverMarketResponse }> {
  const user = req.authority?.toLowerCase();
  if (!user || !isEvmAddress(user)) {
    return { ok: false, res: { ok: false, code: "uninsurable", error: "Load the Hyperliquid position again to open a cover pool for it." } };
  }
  const read = await readHyperliquidPositions(user);
  if (!read.ok || read.stale) {
    return read.ok || read.busy
      ? { ok: false, res: { ok: false, code: "busy", error: "Hyperliquid is busy. Try again in a few seconds.", retryAfter: (!read.ok && read.retryAfterSecs) || 5 } }
      : { ok: false, res: { ok: false, code: "error", error: "Could not read the position from Hyperliquid right now." } };
  }
  const pos = read.positions.find((p) => p.symbol === req.symbol && p.side === req.side);
  if (!pos) {
    return { ok: false, res: { ok: false, code: "uninsurable", error: `Hyperliquid shows no open ${req.symbol} ${req.side} position for this account.` } };
  }
  const liq = pos.liqPrice != null && Number.isFinite(pos.liqPrice) && pos.liqPrice > 0 ? pos.liqPrice : null;
  return { ok: true, liqPrice: liq };
}

/**
 * The liquidation price the keeper trusts for a Jupiter position: ours, worked out from Jupiter's accounts read now
 * (src/lib/venues/jupiter.ts; Jupiter publishes none). A stale copy is refused. The browser's figure is never used.
 */
async function verifiedJupLiq(
  req: CoverMarketRequest,
): Promise<{ ok: true; liqPrice: number | null } | { ok: false; res: CoverMarketResponse }> {
  const wallet = req.authority?.trim();
  if (!wallet || !isSolanaAddress(wallet)) {
    return { ok: false, res: { ok: false, code: "uninsurable", error: "Load the Jupiter position again to open a cover pool for it." } };
  }
  const read = await readJupiterPositions(wallet);
  if (!read.ok || read.stale) {
    return read.ok || read.busy
      ? { ok: false, res: { ok: false, code: "busy", error: "Solana RPC is busy reading Jupiter. Try again in a few seconds.", retryAfter: (!read.ok && read.retryAfterSecs) || 5 } }
      : { ok: false, res: { ok: false, code: "error", error: "Could not read the position from Jupiter right now." } };
  }
  const pos = read.positions.find((p) => p.symbol === req.symbol && p.side === req.side);
  if (!pos) {
    return { ok: false, res: { ok: false, code: "uninsurable", error: `Jupiter shows no open ${req.symbol} ${req.side} position for this account.` } };
  }
  const liq = pos.liqPrice != null && Number.isFinite(pos.liqPrice) && pos.liqPrice > 0 ? pos.liqPrice : null;
  return { ok: true, liqPrice: liq };
}

/** What the open path reads per venue: its switch, its price, its risk state, and the position's liquidation price. */
interface VenueSale {
  venue: "hyperliquid" | "jupiter";
  name: string;
  on: () => boolean;
  ticksNow: () => Promise<Partial<Record<Sym, { mark: number; oracle: number; readMs: number; hlTs: number | null }>>>;
  feedBlock: (sym: Sym, t: { mark: number; oracle: number; readMs: number; hlTs: number | null } | undefined) => string | null;
  riskBlock: (sym: Sym) => string | null;
  sigmaEff: (sym: Sym) => number;
  verifiedLiq: (req: CoverMarketRequest) => Promise<{ ok: true; liqPrice: number | null } | { ok: false; res: CoverMarketResponse }>;
  /** The in-flight key's prefix. */
  key: string;
}

const HL_SALE: VenueSale = {
  venue: "hyperliquid",
  name: "Hyperliquid",
  on: () => VENUES.HYPERLIQUID_ENABLED,
  ticksNow: () => hlMarksNow(),
  feedBlock: (s, t) => hlFeedBlock(s, t),
  riskBlock: (s) => hlRiskBlock(s),
  sigmaEff: (s) => hlSigmaEff(s),
  verifiedLiq: verifiedHlLiq,
  key: "HL",
};

const JUP_SALE: VenueSale = {
  venue: "jupiter",
  name: "Jupiter",
  on: () => VENUES.JUPITER_ENABLED,
  ticksNow: () => jupTicksNow(),
  feedBlock: (s, t) => JUP_RISK.feedBlock(s, t),
  riskBlock: (s) => JUP_RISK.riskBlock(s),
  sigmaEff: (s) => JUP_RISK.sigmaEff(s),
  verifiedLiq: verifiedJupLiq,
  key: "JP",
};

/**
 * findOrCreateMarket for a Hyperliquid or Jupiter position (docs/MULTI_VENUE.md §4 step 6, §9b). The same gates in the
 * same order, on that venue's price and its own risk state (./hl-risk), matched only to that venue's pools (`ABG-HL:`,
 * `ABG-JP:`). Defaults the owner can change: live cover only (the simulated position is Phoenix's), no 24-hour cover,
 * no RISK_MODES_V2 modes, no busy-side multiplier. Refused outright while the venue's switch is off.
 */
async function findOrCreateHlMarket(req: CoverMarketRequest, caller: Caller, v: VenueSale = HL_SALE): Promise<CoverMarketResponse> {
  const env = keeperEnv();
  if (!v.on()) return { ok: false, code: "unconfigured", error: `${v.name} cover is switched off on this deployment.` };
  const killed = killActive();
  if (!killAllows("create", killed) || !killAllows("sell", killed)) return { ok: false, code: "paused", error: KILL_MESSAGE };
  if (req.demo) return { ok: false, code: "uninsurable", error: `The simulated position is on Phoenix only. ${v.name} cover is for a real ${v.name} position.` };
  if (req.duration === "24h") return { ok: false, code: "uninsurable", error: `24-hour cover is not offered on ${v.name} positions yet. Pick a shorter window.` };
  const sale = checkSaleQuote(req, env.proxySecret, nowSecs(), env.maxPayoutUsdc);
  if (!sale.ok) return { ok: false, code: "quote", error: sale.error };
  if (!req.findOnly) {
    const capped = saleGate(req, nowSecs());
    if (capped) return { ok: false, code: "capped", error: capped };
  }
  if (!req.findOnly && env.keypair) {
    const cap = livePayoutCap(await balances());
    if (!(cap > 0)) return { ok: false, code: "capped", error: "The keeper has no mUSDC to back new cover right now. Try again later." };
    if (cap < env.maxPayoutUsdc) {
      const shrunk = checkSaleQuote(req, env.proxySecret, nowSecs(), cap);
      if (!shrunk.ok) return { ok: false, code: "quote", error: shrunk.error };
    }
  }
  const ticks = await v.ticksNow().catch(() => ({}) as Awaited<ReturnType<VenueSale["ticksNow"]>>);
  const tick = ticks[req.symbol];
  const feed = v.feedBlock(req.symbol, tick);
  if (!tick || feed) return { ok: false, code: "error", error: feed ?? `No live ${req.symbol} price from ${v.name} right now.` };
  const spot = tick.mark;
  const now = nowSecs();
  const risk = v.riskBlock(req.symbol);
  if (risk) return { ok: false, code: "uninsurable", error: risk, spot };

  let liqPrice = req.liqPrice ?? null;
  if (!req.findOnly) {
    const vl = await v.verifiedLiq(req);
    if (!vl.ok) return { ...vl.res, spot } as CoverMarketResponse;
    liqPrice = vl.liqPrice;
  }
  const choice = chooseStrike({
    symbol: req.symbol,
    side: req.side,
    liqPrice,
    movePct: req.movePct ?? null,
    spot,
    duration: req.duration,
    demo: false,
    now,
    pools: candidates(v.venue),
  });
  if (choice.kind === "uninsurable") return { ok: false, code: "uninsurable", error: choice.reason, spot };
  if (choice.kind === "existing") {
    const closed = saleClosed(choice.pool, tick, now);
    if (closed) return { ok: false, code: "uninsurable", error: closed, strike: choice.strike, spot };
    const misfit = quoteFitsPool(sale.claims, { pda: choice.pool.pda, strike: choice.pool.strike });
    if (misfit) return { ok: false, code: "quote", error: misfit, strike: choice.strike, spot };
    const capped = admitSale(req, choice.pool.pda, now);
    if (capped) return { ok: false, code: "capped", error: capped, strike: choice.strike, spot };
    return { ok: true, created: false, market: toPublic(loadStore().markets[choice.pool.pda]), spot };
  }

  const window = DURATION_SECS[req.duration];
  const seedBps = openingPriceBps({
    dir: dirForSide(req.side),
    tick,
    strike: choice.strike,
    sigma: v.sigmaEff(req.symbol),
    secs: window + CREATE_PAD_SECS,
    mult: seedMult(false, 1, modePriceMult(null, false)),
  });
  if (req.findOnly) {
    const b = env.keypair ? await balances() : null;
    return { ok: false, code: "not-found", error: "No open pool yet for this strike and window.", strike: choice.strike, spot, seedBps, seedUsdc: b ? newSeedUsdc(b, false) : env.seedUsdc };
  }
  if (!env.keypair) {
    return { ok: false, code: "unconfigured", error: "Keeper wallet is not configured on this deployment.", strike: choice.strike, spot };
  }
  const misfit = quoteFitsPool(sale.claims, { pda: null, strike: choice.strike });
  if (misfit) return { ok: false, code: "quote", error: misfit, strike: choice.strike, spot };
  if (!strikeInBand(req.symbol, req.side, spot, choice.strike, { duration: req.duration, demo: false })) {
    return { ok: false, code: "uninsurable", error: "That trigger is too close to (or too far from) the live price for a new pool.", strike: choice.strike, spot };
  }
  const unresolved = Object.values(loadStore().markets).filter((m) => !m.resolved);
  if (unresolved.length >= env.maxOpenMarkets) {
    return { ok: false, code: "busy", error: "Too many open cover pools right now. Try again in a minute.", strike: choice.strike, spot, retryAfter: 60 };
  }
  const key = `${v.key}:${req.symbol}:${req.side}:${choice.strike}:${req.duration}:R`;
  let pending = rt.creating.get(key);
  if (!pending) {
    const limits = poolLimits(caller, false);
    const slot = takeSlot(limits, now);
    if (!slot.ok) {
      return { ok: false, code: "busy", error: `New cover pools are rate-limited. Try again in ${waitWords(slot.retryAfter)}.`, strike: choice.strike, spot, retryAfter: slot.retryAfter };
    }
    pending = createPool(req.symbol, req.side, choice.strike, req.duration, false, tick, { venue: v.venue })
      .catch((e: unknown) => {
        forgetEvent(loadStore().rate, limits, now);
        markDirty();
        throw e;
      })
      .finally(() => rt.creating.delete(key));
    rt.creating.set(key, pending);
  }
  try {
    const m = await pending;
    const capped = admitSale(req, m.pda, nowSecs());
    if (capped) return { ok: false, code: "capped", error: capped, strike: choice.strike, spot };
    return { ok: true, created: true, market: toPublic(m), spot };
  } catch (e) {
    const msg = (e as Error).message;
    const underfunded = e instanceof Underfunded;
    const atCap = e instanceof AtCap;
    return {
      ok: false,
      code: underfunded ? "underfunded" : atCap ? "busy" : "error",
      error: `Could not open a cover pool: ${redactError(msg)}`,
      strike: choice.strike,
      spot,
      ...(underfunded ? { retryAfter: UNDERFUNDED_RETRY_SECS } : atCap ? { retryAfter: AT_CAP_RETRY_SECS } : {}),
    };
  }
}

// ---- demo wick simulator ---------------------------------------------------

export type SimResponse =
  | { ok: true; market: KeeperMarket; proof: TouchProof }
  | { ok: false; status: number; error: string; retryAfter?: number };

/**
 * DEMO TOOL. Records a simulated touch on a ":D" demo pool only. It cannot
 * touch a real pool, and it cannot resolve anything before endTs — the keeper
 * still resolves on-chain at expiry like any other touch. It refuses a pool
 * where anyone but the requesting wallet (`wallet`) and the keeper holds YES (./wick-guard),
 * and it is off while the kill switch is on.
 */
export async function simulateWick(pda: string, caller: Caller, adminToken?: string, wallet?: string): Promise<SimResponse> {
  const env = keeperEnv();
  if (!env.demoSimEnabled && !secretMatches(adminToken, env.adminToken)) {
    return { ok: false, status: 403, error: "The wick simulator is switched off on this deployment." };
  }
  if (!killAllows("sim-wick", killActive())) return { ok: false, status: 503, error: KILL_MESSAGE };
  if (!env.keypair) return { ok: false, status: 503, error: "Keeper wallet is not configured." };
  const m = loadStore().markets[pda];
  if (!m) return { ok: false, status: 404, error: "Unknown cover pool." };
  if (!m.demo) return { ok: false, status: 403, error: "Only sandbox pools take a simulated wick: real pools resolve from recorded prices only." };
  if (refuseForeign(m, "simulated wick")) return { ok: false, status: 409, error: "This process only acts on pools it opened." };
  const now = nowSecs();
  if (m.resolved || now >= m.endTs) return { ok: false, status: 409, error: "This pool has already expired." };
  if (m.touch) return { ok: true, market: toPublic(m), proof: m.touch };
  const slot = takeSlot(simLimits(caller), now);
  if (!slot.ok) {
    return { ok: false, status: 429, error: `Too many simulated wicks from here. Try again in ${waitWords(slot.retryAfter)}.`, retryAfter: slot.retryAfter };
  }
  // Only a pool nobody but the requesting wallet holds YES in (§1.4, attack A3; ./wick-guard).
  try {
    const others = await readYesHeldByOthers(m.pda, { requester: wallet ?? null, keeper: keeperPubkey()?.toBase58() ?? null });
    if (others > 0n) return { ok: false, status: 409, error: WICK_SHARED_POOL };
  } catch {
    return { ok: false, status: 503, error: WICK_HOLDERS_UNAVAILABLE };
  }
  // Another request may have wicked it while the holders were read.
  if (m.touch) return { ok: true, market: toPublic(m), proof: m.touch };

  const tick = await getTick(m.symbol);
  const proof = applySimWick(m, tick, now);
  flushStore(true);
  // As on a real touch, the keeper's liquidity comes out of the pool before anything announces the
  // touch. Then the (clearly labelled sim=1) receipt goes out without holding up the UI. A pull that
  // has not landed by the deadline is retried by the tick, which publishes the receipt after it.
  await Promise.race([pullKeeperLiquidity(m, "touch").catch(() => null), sleep(SIM_PULL_WAIT_MS)]);
  flushStore(true);
  if (touchReleased(m)) void publishTouchProof(m, proof).then(() => flushStore());
  return { ok: true, market: toPublic(m), proof };
}

// ---- fee sponsorship --------------------------------------------------------

const GAS_LOW_SOL = 0.003;
const GAS_MIN_MUSDC = 1;

export type GasResponse =
  | { ok: true; sent: boolean; sol: number; sig?: string }
  | { ok: false; status: number; error: string; retryAfter?: number };

/**
 * Predict's faucet funds a burner with mUSDC, but its devnet-SOL drip is not
 * always enabled, and a wallet with no SOL cannot sign its own swap. The
 * keeper covers that: a small fee grant to a wallet that already holds faucet
 * mUSDC and is out of SOL, repeatable a few times an hour for a wallet that
 * keeps trading (budget in ./gas). Devnet SOL only; capped per wallet per
 * hour and for life, and by a daily budget; never below the keeper's own
 * KEEPER_MIN_SOL floor.
 */
export async function sponsorGas(wallet: string, caller: Caller): Promise<GasResponse> {
  const env = keeperEnv();
  if (!env.burnersEnabled) return { ok: false, status: 403, error: "Fee grants are for burner wallets, which are off on this deployment." };
  if (!env.keypair) return { ok: false, status: 503, error: "Keeper wallet is not configured." };
  let to: PublicKey;
  try {
    to = new PublicKey(wallet);
  } catch {
    return { ok: false, status: 400, error: "Not a Solana address." };
  }
  if (!PublicKey.isOnCurve(to.toBytes())) return { ok: false, status: 400, error: "Not a wallet address." };
  // Per network, before any RPC read (SECURITY_REVIEW M3).
  const slot = takeSlot(fundingLimits("gas", caller), nowSecs());
  if (!slot.ok) {
    return { ok: false, status: 429, error: `Too many fee requests from here. Try again in ${waitWords(slot.retryAfter)}.`, retryAfter: slot.retryAfter };
  }
  if (to.equals(env.keypair.publicKey)) return { ok: true, sent: false, sol: (await balances()).sol };

  const { connection } = chain();
  const ata = getAssociatedTokenAddressSync(new PublicKey(env.usdcMint), to);
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(to),
    connection
      .getTokenAccountBalance(ata)
      .then((b) => Number(b.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);
  const sol = lamports / LAMPORTS_PER_SOL;
  if (sol >= GAS_LOW_SOL) return { ok: true, sent: false, sol };
  if (usdc < GAS_MIN_MUSDC) {
    return { ok: false, status: 409, error: "Fund the wallet with faucet mUSDC first." };
  }

  const store = loadStore();
  const key = to.toBase58();
  /**
   * The limits as the store holds them right now. Synchronous: Node runs it to the end without letting
   * another request in, so a look and the reservation right after it are never split by an await.
   */
  const gasLimits = () => {
    const at = nowSecs();
    const log = pruneGasLog(store.gas, at);
    store.gas = log;
    const lifetime = (store.gasLifetime ??= {});
    return { at, log, lifetime, refusal: gasRefusal(log, key, at, { lifetime: lifetime[key] ?? 0, dailyBudgetSol: env.gasDailyBudgetSol }) };
  };
  const refused = (r: NonNullable<ReturnType<typeof gasRefusal>>): GasResponse => ({
    ok: false,
    status: 429,
    error: r.error,
    ...(r.retryAfter != null ? { retryAfter: r.retryAfter } : {}),
  });
  // A first look, so a refused wallet costs no keeper-balance read.
  const first = gasLimits();
  if (first.refusal) return refused(first.refusal);
  // Read the keeper balance directly: a failed read must not look like "0 SOL". Grants that settle while
  // it is read may or may not be in it; they are counted as not in it (SECURITY_REVIEW L1).
  const settledBefore = gasFlight.settled;
  let keeperSol: number;
  try {
    keeperSol = (await keeperBalances()).sol;
  } catch {
    return { ok: false, status: 503, error: "Devnet RPC is rate-limiting; fee sponsorship will retry shortly." };
  }

  // Look again now that the await is over, and reserve in the same synchronous step: parallel requests
  // used to pass the per-wallet, hourly and daily limits together on one stale look (SECURITY_REVIEW H1).
  const { at: now, log, lifetime, refusal } = gasLimits();
  if (refusal) return refused(refusal);
  // The keeper's floor, less every grant the balance read may not show yet and this one (SECURITY_REVIEW L1).
  const unseen = gasFlight.inFlight + (gasFlight.settled - settledBefore);
  if (keeperSol - (unseen + 1) * (GAS_GRANT_SOL + TX_FEE_SOL) < KEEPER_MIN_SOL) {
    return { ok: false, status: 503, error: "The keeper is low on devnet SOL and cannot sponsor fees right now.", retryAfter: UNDERFUNDED_RETRY_SECS };
  }
  // Grants in all, counted only now that one is reserved (SECURITY_REVIEW M3 review).
  const global = fundingGlobalLimits("gas", caller);
  const busy = takeSlot(global, now);
  if (!busy.ok) {
    return { ok: false, status: 429, error: `Fee grants are busy right now. Try again in ${waitWords(busy.retryAfter)}.`, retryAfter: busy.retryAfter };
  }
  (log[key] ??= []).push(now);
  lifetime[key] = (lifetime[key] ?? 0) + 1;
  markDirty();
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: env.keypair.publicKey,
      toPubkey: to,
      lamports: Math.round(GAS_GRANT_SOL * LAMPORTS_PER_SOL),
    }),
  );
  gasFlight.inFlight += 1;
  try {
    const sig = await sendAndConfirmTransaction(connection, tx, [env.keypair], { commitment: "confirmed" });
    rt.balances = null;
    flushStore(true);
    return { ok: true, sent: true, sol: sol + GAS_GRANT_SOL, sig };
  } catch (e) {
    // The confirm may have failed after the grant landed: look before handing anything back (SECURITY_REVIEW L2).
    const outcome = await sendOutcome(connection, tx, e);
    if (outcome.landed) {
      rt.balances = null;
      flushStore(true);
      return { ok: true, sent: true, sol: sol + GAS_GRANT_SOL, sig: outcome.sig };
    }
    if (!outcome.sure) {
      // It may still land: keep the slot, as if it had.
      rt.balances = null;
      flushStore(true);
      console.warn(`[keeper] fee grant to ${key.slice(0, 4)}…${key.slice(-4)} unconfirmed (${outcome.sig.slice(0, 8)}…): slot kept`);
      return { ok: false, status: 502, error: "The fee grant was sent but is not confirmed yet; check the wallet again shortly." };
    }
    // The grant never landed: hand the slot back, in the store's log as it is now (another request may
    // have rebuilt it while this one was sending; editing the old copy would be lost).
    giveSlotBack(global, now);
    const cur = pruneGasLog(store.gas, nowSecs());
    const mine = cur[key] ?? [];
    const i = mine.lastIndexOf(now);
    if (i >= 0) mine.splice(i, 1);
    if (mine.length) cur[key] = mine;
    else delete cur[key];
    store.gas = cur;
    const lives = (store.gasLifetime ??= {});
    const life = (lives[key] ?? 1) - 1;
    if (life > 0) lives[key] = life;
    else delete lives[key];
    markDirty();
    return { ok: false, status: 502, error: `Fee grant failed: ${redactError((e as Error).message).slice(0, 140)}` };
  } finally {
    gasFlight.inFlight -= 1;
    gasFlight.settled += 1;
  }
}

/**
 * Fee grants reserved and not settled yet, and how many have settled since the keeper started: a request
 * counts the ones its keeper-balance read may not show against the KEEPER_MIN_SOL floor (SECURITY_REVIEW L1).
 */
const gasFlight = { inFlight: 0, settled: 0 };

// ---- Airbag's test funds (DEV_PROMPT_TONIGHT Session 2) ------------------------

export type TestFundsResponse =
  /** `usdc`/`sol`: the wallet's balances after the claim; `grant`: what the claim sent. */
  | { ok: true; sent: boolean; usdc: number; sol: number; grant: { usdc: number; sol: number }; sig?: string }
  | { ok: false; status: number; error: string; retryAfter?: number };

/** The test-funds wallet derived from the keeper's key (./test-funds-wallet), once per key; null without one. */
let testFundsKey: { keeper: string; wallet: Keypair; salt: string } | null = null;
function testFundsSigner(): { wallet: Keypair; salt: string } | null {
  const kp = keeperEnv().keypair;
  if (!kp) return null;
  const keeper = kp.publicKey.toBase58();
  if (testFundsKey?.keeper !== keeper) {
    testFundsKey = { keeper, wallet: testFundsWallet(kp.secretKey), salt: testFundsIpSalt(kp.secretKey) };
  }
  return testFundsKey;
}

/** The test-funds wallet's address, or null where the keeper has no key (./indexer leaves it out of traction). */
export function testFundsAddress(): string | null {
  return testFundsSigner()?.wallet.publicKey.toBase58() ?? null;
}

/** The store's test-funds log as it is now, cleaned and kept on the store (settle and hand-back edit it). */
function cleanStoreFundsLog(store: ReturnType<typeof loadStore>): TestFundsLog {
  const log = cleanTestFundsLog(store.testFunds, nowSecs());
  store.testFunds = log;
  return log;
}

/** A wallet's SOL and test mUSDC. No token account is 0 mUSDC; a failed read throws, never 0. */
async function walletBalances(connection: Connection, owner: PublicKey): Promise<{ sol: number; usdc: number; hasTokenAccount: boolean }> {
  const ata = getAssociatedTokenAddressSync(new PublicKey(keeperEnv().usdcMint), owner);
  const [lamports, info] = await Promise.all([connection.getBalance(owner), connection.getAccountInfo(ata)]);
  const usdc = info ? Number((await connection.getTokenAccountBalance(ata)).value.uiAmount ?? 0) : 0;
  return { sol: lamports / LAMPORTS_PER_SOL, usdc, hasTokenAccount: info != null };
}

const TEST_FUNDS_TTL_MS = 30_000;
/** After a failed read, read again on the next ask after this long. */
const TEST_FUNDS_FAILED_TTL_MS = 10_000;
/** The test-funds wallet's last balance read for /health: null when it failed. */
let testFundsRead: { at: number; value: { sol: number; usdc: number } | null } | null = null;

/** The test-funds wallet's balances for /health, read at most every 30 s; null when the read failed (never 0). */
async function testFundsBalances(): Promise<{ sol: number; usdc: number } | null> {
  const signer = testFundsSigner();
  if (!signer) return null;
  const fresh = testFundsRead && Date.now() - testFundsRead.at < (testFundsRead.value ? TEST_FUNDS_TTL_MS : TEST_FUNDS_FAILED_TTL_MS);
  if (fresh) return testFundsRead!.value;
  try {
    const b = await withRpc(({ connection }) => walletBalances(connection, signer.wallet.publicKey));
    testFundsRead = { at: Date.now(), value: { sol: b.sol, usdc: b.usdc } };
  } catch {
    testFundsRead = { at: Date.now(), value: null };
  }
  return testFundsRead.value;
}

/** `/health`'s test-funds block input (keeper/health.ts): null where test funds are off or the keeper has no key. */
function testFundsHealthInput(now: number, b: { sol: number; usdc: number } | null): HealthInput["testFunds"] {
  const address = keeperEnv().burnersEnabled ? testFundsAddress() : null;
  if (!address) return null;
  return { address, usdc: b?.usdc ?? null, sol: b?.sol ?? null, claimsToday: claimsToday(cleanTestFundsLog(loadStore().testFunds, now), now) };
}

/**
 * Airbag's test funds, for a visitor whose wallet holds less than one cover costs: TEST_FUNDS_USDC test
 * mUSDC, and TEST_FUNDS_SOL for fees to a wallet holding less, in one transaction out of the test-funds
 * wallet (./test-funds-wallet). Never out of the keeper's wallet: when the test-funds wallet is short the
 * claim is refused. Devnet burners only (the mainnet-beta profile turns burners off). The limits (one per
 * wallet per 24 hours, per network, a global daily cap) are ./test-funds; `caller` is who asked.
 */
export async function sendTestFunds(wallet: string, caller: Caller): Promise<TestFundsResponse> {
  const env = keeperEnv();
  if (!env.burnersEnabled) return { ok: false, status: 403, error: TEST_FUNDS_COPY.off };
  const signer = testFundsSigner();
  if (!env.keypair || !signer) return { ok: false, status: 503, error: TEST_FUNDS_COPY.notConfigured };
  let to: PublicKey;
  try {
    to = new PublicKey(wallet);
  } catch {
    return { ok: false, status: 400, error: "Not a Solana address." };
  }
  if (!PublicKey.isOnCurve(to.toBytes())) return { ok: false, status: 400, error: "Not a wallet address." };
  const from = signer.wallet.publicKey;
  if (to.equals(env.keypair.publicKey) || to.equals(from)) return { ok: false, status: 400, error: TEST_FUNDS_COPY.ownWallet };

  // The limits first: they need no RPC.
  const store = loadStore();
  const key = to.toBase58();
  const net = caller.operator ? null : netHash(signer.salt, caller.netKey ?? caller.ipKey);
  /**
   * The limits as the store holds them right now. Synchronous: Node runs it to the end without letting
   * another request in, so a look and the reservation right after it are never split by an await.
   */
  const fundsLimits = () => {
    const at = nowSecs();
    const log = cleanTestFundsLog(store.testFunds, at);
    store.testFunds = log;
    return { at, log, refusal: testFundsRefusal(log, key, net, at) };
  };
  const first = fundsLimits();
  if (first.refusal) return { ok: false, status: 429, error: first.refusal.error, retryAfter: first.refusal.retryAfter };
  // Per network, before any RPC read (SECURITY_REVIEW M3).
  const slot = takeSlot(fundingLimits("faucet", caller), nowSecs());
  if (!slot.ok) {
    return { ok: false, status: 429, error: `Too many test-fund requests from here. Try again in ${waitWords(slot.retryAfter)}.`, retryAfter: slot.retryAfter };
  }

  const { connection } = chain();
  let mine: { sol: number; usdc: number; hasTokenAccount: boolean };
  let fund: { sol: number; usdc: number };
  try {
    [mine, fund] = await Promise.all([walletBalances(connection, to), walletBalances(connection, from)]);
  } catch {
    // A failed read must not look like an empty wallet, on either side.
    return { ok: false, status: 503, error: TEST_FUNDS_COPY.rpc, retryAfter: 10 };
  }
  testFundsRead = { at: Date.now(), value: { sol: fund.sol, usdc: fund.usdc } };
  if (mine.usdc >= TEST_FUNDS_FUNDED_USDC) return { ok: false, status: 409, error: TEST_FUNDS_COPY.alreadyFunded };
  const sendsSol = mine.sol < TEST_FUNDS_SOL;
  const costSol = claimSolCost({ sendsSol, hasTokenAccount: mine.hasTokenAccount });
  // The wallet keeps its rent-exempt reserve: Solana refuses a claim that would leave less (but not 0).
  if (fund.usdc + 1e-9 < TEST_FUNDS_USDC || fund.sol + 1e-9 < costSol + TEST_FUNDS_RESERVE_SOL) {
    return { ok: false, status: 503, error: TEST_FUNDS_COPY.walletShort, retryAfter: UNDERFUNDED_RETRY_SECS };
  }

  // Look again now that the reads are over, and reserve in the same synchronous step: parallel requests
  // used to pass the per-wallet, per-network and daily limits together on one stale look (SECURITY_REVIEW H1).
  const { at: now, log, refusal } = fundsLimits();
  if (refusal) return { ok: false, status: 429, error: refusal.error, retryAfter: refusal.retryAfter };
  // Claims in all, counted only now that one is reserved (SECURITY_REVIEW M3 review).
  const global = fundingGlobalLimits("faucet", caller);
  const busy = takeSlot(global, now);
  if (!busy.ok) {
    return { ok: false, status: 429, error: `Test funds are busy right now. Try again in ${waitWords(busy.retryAfter)}.`, retryAfter: busy.retryAfter };
  }
  const claim = reserveClaim(log, { wallet: key, ts: now, usdc: TEST_FUNDS_USDC, sol: sendsSol ? TEST_FUNDS_SOL : 0 }, net);
  markDirty();
  const mint = new PublicKey(env.usdcMint);
  const ata = getAssociatedTokenAddressSync(mint, to);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(from, ata, to, mint),
    createTransferInstruction(getAssociatedTokenAddressSync(mint, from), ata, from, BigInt(Math.round(TEST_FUNDS_USDC * 1_000_000))),
  );
  if (sendsSol) tx.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: Math.round(TEST_FUNDS_SOL * LAMPORTS_PER_SOL) }));
  const grant = { usdc: TEST_FUNDS_USDC, sol: sendsSol ? TEST_FUNDS_SOL : 0 };
  const landed = (sig: string): TestFundsResponse => {
    // On the store's log as it is now: another request may have rebuilt it while this one was sending.
    settleClaim(claim, sig, cleanStoreFundsLog(store));
    testFundsRead = null;
    flushStore(true);
    console.log(`[keeper] test funds: ${TEST_FUNDS_USDC} mUSDC${sendsSol ? ` + ${TEST_FUNDS_SOL} SOL` : ""} to ${key.slice(0, 4)}…${key.slice(-4)} (${costSol.toFixed(5)} SOL spent)`);
    return { ok: true, sent: true, usdc: mine.usdc + grant.usdc, sol: mine.sol + grant.sol, grant, sig };
  };
  try {
    // The test-funds wallet signs and pays the fee: the keeper's wallet is not in this transaction.
    return landed(await sendAndConfirmTransaction(connection, tx, [signer.wallet], { commitment: "confirmed" }));
  } catch (e) {
    // The confirm may have failed after the claim landed: look before handing it back (SECURITY_REVIEW L2).
    const outcome = await sendOutcome(connection, tx, e);
    if (outcome.landed) return landed(outcome.sig);
    if (!outcome.sure) {
      // It may still land: keep the claim, with its signature, as if it had.
      settleClaim(claim, outcome.sig, cleanStoreFundsLog(store));
      testFundsRead = null;
      flushStore(true);
      console.warn(`[keeper] test funds to ${key.slice(0, 4)}…${key.slice(-4)} unconfirmed (${outcome.sig.slice(0, 8)}…): claim kept`);
      return { ok: false, status: 502, error: "The test funds were sent but are not confirmed yet; check the wallet again shortly." };
    }
    // Nothing landed: hand the claim back, in the store's log as it is now.
    giveSlotBack(global, now);
    forgetClaim(cleanStoreFundsLog(store), claim, net);
    markDirty();
    return { ok: false, status: 502, error: `Sending test funds failed: ${redactError((e as Error).message).slice(0, 140)}` };
  }
}

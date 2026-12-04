/**
 * Keeper core. The same `tick()` runs in the standalone worker (keeper/index.ts)
 * and in the Next.js fallback route (/api/keeper/tick), so resolution still
 * completes if the worker host sleeps.
 */
import {
  LAMPORTS_PER_SOL,
  PublicKey,
  sendAndConfirmTransaction,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { DEFAULT_VOL, seedPriceBps } from "../src/lib/engine/barrier";
import { chooseStrike, CREATE_PAD_SECS, DURATION_SECS, type PoolCandidate } from "../src/lib/engine/strikes";
import { decodeMarketName, encodeMarketName, nameFromBytes } from "../src/lib/market-name";
import { getTick, pythEnabled } from "../src/lib/adapters/price";
import { feedBlocker, feedHealth } from "../src/lib/engine/guards";
import type {
  CoverMarketResponse,
  DurationPreset,
  KeeperMarket,
  KeeperState,
  Side,
  Sym,
  TouchProof,
} from "../src/lib/types";
import { dirForSide } from "../src/lib/types";
import {
  chain,
  cuIx,
  fetchKeeperMarkets,
  keeperBalances,
  keeperPubkey,
} from "./chain";
import { keeperEnv } from "./env";
import { gasRefusal, pruneGasLog } from "./gas";
import { indexMarket, notUsers, traction } from "./indexer";
import { listMarkets, lookupMarket, markTestEvents, toPublic } from "./public";
import { resolveSigDue } from "./resolve-log";
import { ensureResolveSig, ensureTouchProof, publishTouchProof, recycleSeed, resolveIfDue } from "./resolver";
import { flushStore, loadStore, markDirty, upsertMarket, type StoredMarket } from "./store";
import { applySimWick, sampleOpenMarkets } from "./watcher";

const DISCOVER_EVERY_MS = 60_000;
const FAUCET_EVERY_MS = 61 * 60_000;
const BALANCE_TTL_MS = 30_000;
/** createMarket needs endTs >= chain clock + 300; pad for clock skew and landing time. */
const MIN_SEED_USDC = 5;
const MIN_KEEPER_SOL = 0.08;

interface Runtime {
  ticking: Promise<TickResult> | null;
  creating: Map<string, Promise<StoredMarket>>;
  balances: { at: number; sol: number; usdc: number } | null;
  lastError: string | null;
  createdRecently: number[];
}
const g = globalThis as unknown as { __airbagKeeper?: Runtime };
const rt: Runtime = (g.__airbagKeeper ??= {
  ticking: null,
  creating: new Map(),
  balances: null,
  lastError: null,
  createdRecently: [],
});

export interface TickResult {
  ok: boolean;
  now: number;
  open: number;
  touched: string[];
  resolved: string[];
  error?: string;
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

/** Adopt keeper-owned ABG: markets that exist on chain but not in the store. */
async function discover(): Promise<void> {
  const d = loadStore();
  if (Date.now() - d.lastDiscoverMs < DISCOVER_EVERY_MS) return;
  d.lastDiscoverMs = Date.now();
  markDirty();
  const all = await fetchKeeperMarkets();
  for (const { publicKey, account } of all) {
    const name = nameFromBytes(account.name as unknown as number[]);
    const decoded = decodeMarketName(name);
    if (!decoded) continue;
    const pda = publicKey.toBase58();
    const known = d.markets[pda];
    const endTs = account.endTs.toNumber();
    if (!known) {
      upsertMarket({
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
      });
    } else if (account.resolved && !known.resolved) {
      known.resolved = { side: account.winningSide === 1 ? "yes" : "no", sig: null, ts: endTs };
      markDirty();
    }
  }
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

  const d = loadStore();
  try {
    await discover();
  } catch (e) {
    rt.lastError = `discover: ${(e as Error).message}`;
  }

  const markets = Object.values(d.markets);
  result.open = markets.filter((m) => !m.resolved).length;

  // 1. prices → running min/max → touch receipts
  try {
    const touches = await sampleOpenMarkets(markets, now);
    for (const { market, proof } of touches) {
      result.touched.push(market.name);
      console.log(`[keeper] TOUCH ${market.name} @ ${proof.price} (${proof.source})`);
      flushStore(true); // persist before any network call
      await publishTouchProof(market, proof);
    }
  } catch (e) {
    rt.lastError = `sample: ${(e as Error).message}`;
  }

  // 1b. a receipt that did not land earlier is retried (one per tick)
  const unproven = markets.find((m) => m.touch && !m.touch.memoSig && now - m.endTs < 3600);
  if (unproven) {
    try {
      if (await ensureTouchProof(unproven)) flushStore(true);
    } catch (e) {
      rt.lastError = `proof ${unproven.name}: ${(e as Error).message}`;
    }
  }

  // 2. resolve what is due
  for (const m of markets) {
    if (m.resolved || now < m.endTs) continue;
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

  // 3. recycle seed liquidity from resolved pools (one per tick)
  const toRecycle = markets.find((m) => m.resolved && !m.residualsClaimed && now - m.endTs < 86_400);
  if (toRecycle) {
    try {
      await recycleSeed(toRecycle);
    } catch (e) {
      rt.lastError = `recycle: ${(e as Error).message}`;
    }
  }

  // 4. index recent activity (one market per tick keeps public RPC happy)
  const indexable = markets
    .filter((m) => now - m.endTs < 900)
    .sort((a, b) => (a.lastIndexMs ?? 0) - (b.lastIndexMs ?? 0))[0];
  if (indexable) {
    try {
      await indexMarket(indexable);
    } catch (e) {
      rt.lastError = `index: ${(e as Error).message}`;
    }
  }

  await autoFaucet().catch(() => undefined);

  d.lastTickTs = now;
  markDirty();
  flushStore();
  return result;
}

/** One idempotent keeper pass. Concurrent callers share the in-flight pass. */
export function tick(): Promise<TickResult> {
  if (rt.ticking) return rt.ticking;
  rt.ticking = runTick()
    .catch((e) => {
      rt.lastError = (e as Error).message;
      return { ok: false, now: nowSecs(), open: 0, touched: [], resolved: [], error: rt.lastError };
    })
    .finally(() => {
      rt.ticking = null;
    });
  return rt.ticking;
}

export async function getState(): Promise<KeeperState> {
  const env = keeperEnv();
  const d = loadStore();
  const now = nowSecs();
  const markets = listMarkets(d.markets);
  const b = env.keypair ? await balances() : null;
  return {
    ok: Boolean(env.keypair),
    configured: Boolean(env.keypair),
    keeper: keeperPubkey()?.toBase58() ?? null,
    now,
    lastTickTs: d.lastTickTs,
    demoSimEnabled: env.demoSimEnabled,
    pythEnabled: pythEnabled(),
    markets,
    events: markTestEvents(d.events.slice(-40).reverse(), notUsers()),
    traction: traction(),
    maxPayoutUsdc: env.maxPayoutUsdc,
    keeperSol: b?.sol,
    error: rt.lastError ?? undefined,
  };
}

/**
 * One pool by address. `/state` lists only the newest pools; a policy page or a
 * shared payout link for an older one asks here, so its touch proof and
 * resolution stay on show for as long as the keeper remembers the pool.
 */
export function getMarket(pda: unknown): { market: KeeperMarket; now: number; maxPayoutUsdc: number } | null {
  const market = lookupMarket(loadStore().markets, pda);
  return market ? { market, now: nowSecs(), maxPayoutUsdc: keeperEnv().maxPayoutUsdc } : null;
}

// ---- find-or-create a cover pool -------------------------------------------

export interface CoverMarketRequest {
  symbol: Sym;
  side: Side;
  /** Missing for accounts with no liquidation price (price-move cover only). */
  liqPrice?: number | null;
  /** Price-move cover: barrier this many % from the live price. */
  movePct?: number;
  duration: DurationPreset;
  demo: boolean;
  /** When true, only look for an existing pool; never spend keeper SOL. */
  findOnly?: boolean;
}

function candidates(): PoolCandidate[] {
  return Object.values(loadStore().markets).map((m) => ({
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

async function createPool(
  symbol: Sym,
  side: Side,
  strike: number,
  duration: DurationPreset,
  demo: boolean,
  spot: number,
): Promise<StoredMarket> {
  const env = keeperEnv();
  const { client } = chain();
  const authority = keeperPubkey()!;
  const b = await balances(true);
  if (b.sol < MIN_KEEPER_SOL) throw new Error(`keeper is low on devnet SOL (${b.sol.toFixed(3)})`);
  const seed = Math.floor(Math.min(env.seedUsdc, b.usdc * 0.5));
  if (seed < MIN_SEED_USDC) throw new Error(`keeper is low on mUSDC (${b.usdc.toFixed(2)})`);

  const window = DURATION_SECS[duration];
  const durationSecs = window + CREATE_PAD_SECS;
  const priceBps = seedPriceBps(spot, strike, DEFAULT_VOL[symbol], window);
  const endTs = nowSecs() + durationSecs;
  const name = encodeMarketName({ symbol, dir: dirForSide(side), strike, endTs, demo });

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
  rt.createdRecently.push(Date.now());
  console.log(`[keeper] created ${name} seed=${seed} mUSDC @ ${priceBps}bps (${signature})`);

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
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: null,
  });
  flushStore(true);
  return stored;
}

export async function findOrCreateMarket(req: CoverMarketRequest): Promise<CoverMarketResponse> {
  const env = keeperEnv();
  const tick = await getTick(req.symbol);
  // A pool is never opened or matched against a missing or stale price.
  const feed = feedHealth(tick?.ts, Date.now());
  const blocked = feedBlocker(req.symbol, feed);
  if (!tick || blocked) return { ok: false, code: "error", error: blocked ?? "No live price from Phoenix right now." };
  const spot = tick.mark;
  const demo = req.demo && env.demoSimEnabled;
  const now = nowSecs();

  const choice = chooseStrike({
    symbol: req.symbol,
    side: req.side,
    liqPrice: req.liqPrice ?? null,
    movePct: req.movePct ?? null,
    spot,
    duration: req.duration,
    demo,
    now,
    pools: candidates(),
  });
  if (choice.kind === "uninsurable") return { ok: false, code: "uninsurable", error: choice.reason, spot };
  if (choice.kind === "existing") {
    return { ok: true, created: false, market: toPublic(loadStore().markets[choice.pool.pda]), spot };
  }

  const window = DURATION_SECS[req.duration];
  const seedBps = seedPriceBps(spot, choice.strike, DEFAULT_VOL[req.symbol], window);
  if (req.findOnly) {
    const b = env.keypair ? await balances() : null;
    return {
      ok: false,
      code: "not-found",
      error: "No open pool yet for this strike and window.",
      strike: choice.strike,
      spot,
      seedBps,
      seedUsdc: b ? Math.floor(Math.min(env.seedUsdc, b.usdc * 0.5)) : env.seedUsdc,
    };
  }
  if (!env.keypair) {
    return { ok: false, code: "unconfigured", error: "Keeper wallet is not configured on this deployment.", strike: choice.strike, spot };
  }

  const openCount = Object.values(loadStore().markets).filter((m) => !m.resolved).length;
  if (openCount >= env.maxOpenMarkets) {
    return { ok: false, code: "busy", error: "Too many open cover pools right now. Try again in a minute.", strike: choice.strike, spot };
  }
  rt.createdRecently = rt.createdRecently.filter((t) => Date.now() - t < 60_000);
  if (rt.createdRecently.length >= 6) {
    return { ok: false, code: "busy", error: "Pool creation is rate-limited. Try again in a minute.", strike: choice.strike, spot };
  }

  const key = `${req.symbol}:${req.side}:${choice.strike}:${req.duration}:${demo ? "D" : "R"}`;
  let pending = rt.creating.get(key);
  if (!pending) {
    pending = createPool(req.symbol, req.side, choice.strike, req.duration, demo, spot).finally(() =>
      rt.creating.delete(key),
    );
    rt.creating.set(key, pending);
  }
  try {
    const m = await pending;
    return { ok: true, created: true, market: toPublic(m), spot };
  } catch (e) {
    const msg = (e as Error).message;
    return {
      ok: false,
      code: /low on/.test(msg) ? "underfunded" : "error",
      error: `Could not open a cover pool: ${msg}`,
      strike: choice.strike,
      spot,
    };
  }
}

// ---- demo wick simulator ---------------------------------------------------

export type SimResponse =
  | { ok: true; market: KeeperMarket; proof: TouchProof }
  | { ok: false; status: number; error: string };

/**
 * DEMO TOOL. Records a simulated touch on a ":D" demo pool only. It cannot
 * touch a real pool, and it cannot resolve anything before endTs — the keeper
 * still resolves on-chain at expiry like any other touch.
 */
export async function simulateWick(pda: string, adminToken?: string): Promise<SimResponse> {
  const env = keeperEnv();
  if (!env.demoSimEnabled && !(env.adminToken && adminToken === env.adminToken)) {
    return { ok: false, status: 403, error: "The demo simulator is disabled on this deployment." };
  }
  if (!env.keypair) return { ok: false, status: 503, error: "Keeper wallet is not configured." };
  const m = loadStore().markets[pda];
  if (!m) return { ok: false, status: 404, error: "Unknown cover pool." };
  if (!m.demo) return { ok: false, status: 403, error: "Not a demo pool: real pools resolve from recorded prices only." };
  const now = nowSecs();
  if (m.resolved || now >= m.endTs) return { ok: false, status: 409, error: "This pool has already expired." };
  if (m.touch) return { ok: true, market: toPublic(m), proof: m.touch };

  const tick = await getTick(m.symbol);
  const proof = applySimWick(m, tick, now);
  flushStore(true);
  // Publish the (clearly labelled sim=1) receipt without holding up the UI.
  void publishTouchProof(m, proof).then(() => flushStore());
  return { ok: true, market: toPublic(m), proof };
}

// ---- fee sponsorship --------------------------------------------------------

const GAS_GRANT_SOL = 0.012; // ~4 first trades (each opens a token account)
const GAS_LOW_SOL = 0.003;
const GAS_KEEPER_FLOOR_SOL = 0.3; // never spend the SOL the keeper needs to open pools
const GAS_MIN_MUSDC = 1;

export type GasResponse =
  | { ok: true; sent: boolean; sol: number; sig?: string }
  | { ok: false; status: number; error: string };

/**
 * Predict's faucet funds a burner with mUSDC, but its devnet-SOL drip is not
 * always enabled, and a wallet with no SOL cannot sign its own swap. The
 * keeper covers that: a small fee grant to a wallet that already holds faucet
 * mUSDC and is out of SOL, repeatable a few times an hour for a wallet that
 * keeps trading (budget in ./gas). Devnet SOL only; capped per wallet and
 * globally; never below the keeper's own floor.
 */
export async function sponsorGas(wallet: string): Promise<GasResponse> {
  const env = keeperEnv();
  if (!env.keypair) return { ok: false, status: 503, error: "Keeper wallet is not configured." };
  let to: PublicKey;
  try {
    to = new PublicKey(wallet);
  } catch {
    return { ok: false, status: 400, error: "Not a Solana address." };
  }
  if (!PublicKey.isOnCurve(to.toBytes())) return { ok: false, status: 400, error: "Not a wallet address." };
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
  const now = nowSecs();
  const key = to.toBase58();
  const log = pruneGasLog(store.gas, now);
  store.gas = log;
  const refusal = gasRefusal(log, key, now);
  if (refusal) return { ok: false, status: 429, error: refusal };
  // Read the keeper balance directly: a failed read must not look like "0 SOL".
  let keeperSol: number;
  try {
    keeperSol = (await keeperBalances()).sol;
  } catch {
    return { ok: false, status: 503, error: "Devnet RPC is rate-limiting; fee sponsorship will retry shortly." };
  }
  if (keeperSol < GAS_KEEPER_FLOOR_SOL) {
    return { ok: false, status: 503, error: "The keeper is low on devnet SOL and cannot sponsor fees right now." };
  }

  // Reserve the slot before sending so parallel requests cannot double-grant.
  (log[key] ??= []).push(now);
  markDirty();
  try {
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: env.keypair.publicKey,
        toPubkey: to,
        lamports: Math.round(GAS_GRANT_SOL * LAMPORTS_PER_SOL),
      }),
    );
    const sig = await sendAndConfirmTransaction(connection, tx, [env.keypair], { commitment: "confirmed" });
    rt.balances = null;
    flushStore(true);
    return { ok: true, sent: true, sol: sol + GAS_GRANT_SOL, sig };
  } catch (e) {
    // The grant never landed: hand the slot back.
    const mine = (log[key] ?? []).filter((ts) => ts !== now);
    if (mine.length) log[key] = mine;
    else delete log[key];
    markDirty();
    return { ok: false, status: 502, error: `Fee grant failed: ${(e as Error).message.slice(0, 140)}` };
  }
}

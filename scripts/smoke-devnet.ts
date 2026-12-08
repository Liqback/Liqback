/**
 * npm run smoke
 *
 * End-to-end devnet loop through the SAME code paths the app uses:
 *   keeper opens a 5m demo cover pool → a fresh buyer wallet (funded by Predict's
 *   faucet or, when it refuses, by Liqback's own test funds, as a visitor's is)
 *   buys cover sized by quoteSwap → demo wick records a touch → keeper resolves
 *   YES after endTs → buyer claims $1.00 per YES.
 *
 * Around that loop it also proves, against the live services (nothing here
 * is stubbed):
 *   - Phoenix `stats/latest` for SOL/BTC/ETH and `trader/state` for a real
 *     mainnet authority return parseable bodies
 *   - the Wick Tape job reads Phoenix's 24h liquidation fills inside its
 *     request budget, its counts match an independent recount of the raw
 *     pages, and the snapshot lands in the keeper store
 *   - the /safety ledger's own chain read (src/lib/safety/read.ts) on this
 *     pool: open, its vault covers every token outside it (I2: vault ≥
 *     max(YES, NO) supply) and the buyer's YES count as owed; resolved and
 *     claimed, the vault covers the winning side (I1)
 *   - the touch and running min/max survive a keeper restart (store re-read
 *     from disk)
 *   - tick() is idempotent: concurrent and repeated ticks after resolution do
 *     not resolve again
 *   - the hosted keeper's HTTP /tick answers two concurrent calls
 *   - Phoenix 1-minute mark candles, read by time, cover every minute of the
 *     pool's own window (the evidence a NO resolution needs)
 *   - Liqback's test funds (keeper/test-funds.ts): the keeper's own test-funds
 *     wallet, empty, refuses without touching the keeper's wallet; topped up
 *     with one claim from this keeper, it sends a fresh test wallet 100 mUSDC
 *     and 0.02 SOL in one transaction, logs the claim, refuses a second one the
 *     same day, and everything goes back (the proof costs only fees)
 *
 * Takes ~6 minutes (the on-chain minimum market duration is 300 s).
 * Pass --no-wick to let the pool expire untouched (resolves NO).
 *
 * It signs as the TEST keeper (scripts/lib/test-keeper.ts), never the live keeper's wallet
 * (MASTER_DEV_HANDOFF §0). `npm run smoke:final` (--live-keeper) signs with the production key from
 * `.env.local`: that is the one final pre-submission smoke, and nothing else.
 */
import "../keeper/load-env";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { findOrCreateMarket, getStats, sendTestFunds, simulateWick, sponsorGas, tick } from "../keeper/core";
import { testFundsWallet } from "../keeper/test-funds-wallet";
import { CLAIM_MAX_SOL, claimsLeft, TEST_FUNDS_COPY, TEST_FUNDS_RESERVE_SOL, TEST_FUNDS_SOL, TEST_FUNDS_USDC } from "../src/lib/test-funds";
import { indexMarket, tractionRules } from "../keeper/indexer";
import { exclusions } from "../keeper/stats";
import { OPERATOR } from "../keeper/limits";
import { returnAllTestFunds, returnTestFunds } from "./lib/return-funds";
import { freshTestWallet } from "./lib/test-wallet";
import { LIVE_KEEPER, TEST_KEEPER_MIN_SOL, TEST_KEEPER_STORE, testKeeper, testKeeperEnv } from "./lib/test-keeper";
import { keeperEnv } from "../keeper/env";
import { cuIx, keeperBalances, memoIx, referenceIx } from "../keeper/chain";
import { encodeTouchMemo } from "../src/lib/engine/proof";
import { resolveFromLogs } from "../keeper/resolve-log";
import { liveRecycleChain } from "../keeper/recycle-chain";
import { WICK_SHARED_POOL } from "../keeper/wick-guard";
import { installStrayRejectionHandler, strayRejections } from "../keeper/stray";
import { loadStore } from "../keeper/store";
import { measuringBlock, regimeFor } from "../keeper/pull";
import { fmtCstClock } from "../src/lib/format";
import { keepToOwnPools, mayWrite, ownPoolsOnly } from "../keeper/scope";
import { judgeWindow, windowMinutes } from "../keeper/coverage";
import { fetchCandles } from "../keeper/watcher";
import { fetchMarketsMeta, fetchStats, fetchTraderState, parseTraderState } from "../src/lib/adapters/phoenix";
import { getTick } from "../src/lib/adapters/price";
import { DEMO_PRESET, liqPriceIsolated } from "../src/lib/engine/liq";
import { landingNow, quoteCover } from "../src/lib/engine/quote";
import { createBurnerClient, fundBurner, getBalances } from "../src/lib/pmamm-kit/burner";
import { solscanTx } from "../src/lib/config";
import path from "node:path";
import { forceClose, houseCapacityUsdc, ledgerFile, loadLedger, scanCaughtUp, yieldStep, yieldStepError } from "../keeper/yield/epoch";
import { hashRecord, memoHash, readLedgerFile, replayBook } from "../keeper/yield/ledger";
import { LP_FEE_SHARE } from "../src/lib/yield/params";
import { serializeState } from "../src/lib/yield/waterfall";
import { TAPE_MAX_REQUESTS } from "../src/config/tape";
import { runTapeJob } from "../keeper/tape";
import { compareWithRecount, pagesInOrder, type Pages } from "./lib/tape-recount";
import { PmAmmClient } from "@pm-amm/sdk";
import { readPools } from "../src/lib/safety/read";
import type { PoolChain } from "../src/lib/safety/ledger";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (n: number | string, msg: string) => console.log(`\n[${n}] ${msg}`);

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";
/** A public Phoenix mainnet trader, used only as a read fixture. Open positions are not required. */
const PHOENIX_FIXTURE_AUTHORITY = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";

function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`check failed: ${what}`);
  console.log(`    ok  ${what}`);
}

// web3.js's confirm leaves a status read unhandled; a 429 on it ended the 5 Dec 17:59 run. Such a
// rejection is logged and the run goes on: the checks decide the verdict (as in sniper-check).
installStrayRejectionHandler((line) => console.log(`    NOTE  ${line}`));

/** Drop the in-memory store so the next loadStore() reads the file, as a restarted keeper would. */
function simulateRestart() {
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
}

async function main() {
  const wick = !process.argv.includes("--no-wick");
  // BUILD_REVIEW_02671a5 §4 item 3. This run's keeper signs with the production key, so it keeps to the
  // pools it opens itself (keeper/scope.ts):
  // - a store of its own, empty at the start and kept as this run's record, next to where a keeper's
  //   store would be;
  // - no adoption from chain;
  // - every pull, receipt, resolution, recycle and sweep on another store's pool is refused.
  // The hosted keeper's pools are never touched, and their number no longer decides whether this runs.
  //
  // MASTER_DEV_HANDOFF §0: no test run spends the live keeper's wallet, except one final pre-submission
  // smoke. By default this run signs as the test keeper, from its key under .data/e2e/; only
  // `npm run smoke:final` (--live-keeper) keeps the production key `.env.local` holds.
  const liveKeeper = process.argv.includes("--live-keeper");
  let testKey: string | null = null;
  if (!liveKeeper) {
    const kp = testKeeper({ create: true })!;
    process.env.KEEPER_SECRET_KEY = testKeeperEnv(kp).KEEPER_SECRET_KEY;
    testKey = kp.publicKey.toBase58();
  }
  const runId = `smoke-${Date.now()}`;
  const dataDir = liveKeeper ? path.dirname(process.env.KEEPER_STORE_PATH || ".data/keeper-store.json") : path.dirname(TEST_KEEPER_STORE);
  process.env.KEEPER_STORE_PATH = path.join(dataDir, `${runId}.keeper-store.json`);
  keepToOwnPools();
  const env = keeperEnv();
  if (path.resolve(env.storePath) !== path.resolve(process.env.KEEPER_STORE_PATH)) {
    throw new Error("the keeper's environment was read before this run chose its own store; refusing to tick another store");
  }
  if (!env.keypair) throw new Error("KEEPER_SECRET_KEY is not set. Run `npm run keeper:keygen`.");
  if (liveKeeper) {
    console.log("");
    console.log("*** FINAL PRE-SUBMISSION SMOKE: this run signs with the LIVE keeper's wallet (MASTER_DEV_HANDOFF §0 allows one). ***");
  } else if (env.keypair.publicKey.toBase58() !== testKey || testKey === LIVE_KEEPER) {
    throw new Error("this run would not sign as the test keeper; refusing (the live keeper's wallet is for `npm run smoke:final` only)");
  }
  const connection = new Connection(env.rpcUrl, "confirmed");
  // The house book (YIELD_SPEC §2.6) on a ledger of this run's own: a fresh genesis, and a forced test
  // close that never touches the book a keeper keeps next to its store.
  process.env.YIELD_LEDGER_PATH = path.join(dataDir, `${runId}.yield-ledger.json`);
  const nowSecs = () => Math.floor(Date.now() / 1000);

  step(1, "Keeper wallet");
  console.log(`    this run's keeper store: ${env.storePath}`);
  check(ownPoolsOnly() && !mayWrite({ createSig: undefined }), "this run's keeper writes only to pools it opens (no adoption, no other store's pool)");
  const kb = await keeperBalances();
  const lamports0 = await connection.getBalance(env.keypair.publicKey, "confirmed");
  console.log(`    ${env.keypair.publicKey.toBase58()}  ${kb.sol.toFixed(4)} SOL · ${kb.usdc.toFixed(2)} mUSDC${liveKeeper ? "  (LIVE keeper)" : "  (test keeper)"}`);
  if (!liveKeeper && kb.sol < TEST_KEEPER_MIN_SOL) {
    throw new Error(
      `the test keeper ${testKey} holds ${kb.sol.toFixed(4)} devnet SOL; a run needs ${TEST_KEEPER_MIN_SOL}. Fund it from a devnet faucet (faucet.solana.com), never from the live keeper.`,
    );
  }

  step("1y", "House book: genesis on this run's own ledger, before the pool exists (YIELD_SPEC §2.6)");
  for (let i = 0; i < 40 && !loadLedger(); i++) {
    await tick();
    await yieldStep();
    if (!loadLedger()) await sleep(env.pollMs);
  }
  const book0 = loadLedger();
  if (!book0) throw new Error(`the house book did not start: ${yieldStepError() ?? "no genesis yet"}`);
  const g0 = book0.genesis;
  const bookNav0 = book0.book.safe.nav + book0.book.boost.nav;
  console.log(`    ${ledgerFile()}`);
  check(
    Math.abs(bookNav0 - (g0.walletUsdc + g0.open.reduce((a, p) => a + p.cost, 0))) <= 0.01,
    `book ${book0.bookId}: wallet ${g0.walletUsdc.toFixed(2)} + ${g0.open.length} open pool(s) at cost = Safe ${book0.book.safe.nav.toFixed(2)} + Boost ${book0.book.boost.nav.toFixed(2)}`,
  );
  check(Math.abs((houseCapacityUsdc() ?? -1) - bookNav0) <= 0.01, `at Boost ⅓ the seed-cap base is the whole book (capacity ${houseCapacityUsdc()?.toFixed(2)})`);

  step(2, "Live Phoenix price → 25x Long SOL demo position");
  const t = await getTick("SOL");
  if (!t) throw new Error("no Phoenix price");
  const liq = liqPriceIsolated(DEMO_PRESET.side, t.mark, DEMO_PRESET.leverage);
  console.log(`    mark ${t.mark} · oracle ${t.oracle} · liq ${liq.toFixed(4)}`);
  // The two-sample touch rule tells samples apart by Phoenix's own snapshot time, and a receipt records it.
  check(t.sourceMs != null && Math.abs(Date.now() - t.sourceMs) < 60_000, `Phoenix stamps the sample with its own time (${t.sourceMs != null ? ((Date.now() - t.sourceMs) / 1000).toFixed(1) : "?"} s old)`);

  step("2b", "Live Phoenix HTTP: stats for SOL/BTC/ETH and a real trader state");
  const ticks: Partial<Record<"SOL" | "BTC" | "ETH", { mark: number; oracle: number }>> = {};
  for (const sym of ["SOL", "BTC", "ETH"] as const) {
    const st = await fetchStats(PHOENIX_URL, sym);
    const mark = Number(st.mark_price);
    const oracle = Number(st.oracle_price);
    check(mark > 0 && oracle > 0 && Math.abs(mark / oracle - 1) < 0.05, `${sym} stats/latest → mark ${mark} · oracle ${oracle}`);
    ticks[sym] = { mark, oracle };
  }
  const traderState = await fetchTraderState(PHOENIX_URL, PHOENIX_FIXTURE_AUTHORITY);
  const metas = (await fetchMarketsMeta(PHOENIX_URL)).filter((x) => ["SOL", "BTC", "ETH"].includes(x.symbol));
  const livePositions = parseTraderState(PHOENIX_FIXTURE_AUTHORITY, traderState, metas, ticks);
  check(typeof traderState === "object" && traderState !== null, `trader/state/${PHOENIX_FIXTURE_AUTHORITY.slice(0, 6)}… returned a JSON body`);
  check(
    livePositions.every((p) => p.sizeBase > 0 && Number.isFinite(p.leverage) && (p.liqPrice === null || p.liqPrice > 0)),
    `parsed ${livePositions.length} open SOL/BTC/ETH position(s): ${livePositions.map((p) => `${p.side} ${p.symbol} ${p.leverage.toFixed(2)}x liq ${p.liqPrice ?? "none"}`).join(" · ") || "none open"}`,
  );

  step("2c", "Wick Tape: one keeper pass over Phoenix's live fills feed (24h, at most 80 requests)");
  const tapePages: Pages = [];
  const tapeRun = await runTapeJob({ onPage: (asset, page) => tapePages.push({ asset, page }) });
  if (!tapeRun.ok) throw new Error(`tape pass failed: ${tapeRun.error}`);
  const tape = tapeRun.tape;
  check(tape.requests <= TAPE_MAX_REQUESTS, `${tape.requests} Phoenix requests (budget ${TAPE_MAX_REQUESTS})`);
  const tapeOrder = pagesInOrder(tapePages);
  for (const l of tapeOrder.lines) console.log(`    ${l}`);
  check(tapeOrder.ok, "fills pages run newest → oldest without overlap");
  const tapeCmp = compareWithRecount(tape, tapePages);
  for (const l of tapeCmp.lines) console.log(`    ${l}`);
  check(tapeCmp.ok, "tape counts match an independent recount of the raw pages (within 2%)");
  check(loadStore().tape?.asOf === tape.asOf, "the snapshot is in the keeper store (served as `tape` by /state)");
  if (!tape.total.complete) console.log("    NOTE: the request budget ran out before 24h; the page shows lower bounds");
  const tapeLine = `${tape.total.fills} liquidation fills · ${tape.total.txs} txs · $${tape.total.notionalUsd.toFixed(2)} · ${tape.requests} requests`;

  step(3, "Find-or-create the 5m demo cover pool (keeper signs)");
  // The tape pass's ~30 requests can leave Phoenix rate-limiting this machine for a few seconds, and the
  // price read then falls back to the step-2 sample. A sale is refused on a price older than 10 s
  // (R-DATA-1), so wait for a fresh one, as the hosted keeper does at its next tick; the rule is unchanged.
  const priceBy = Date.now() + 60_000;
  for (;;) {
    const fresh = await getTick("SOL");
    if (fresh && Date.now() - fresh.ts < 5_000) break;
    if (Date.now() > priceBy) throw new Error("no fresh SOL price from Phoenix within 60 s of the tape pass");
    await sleep(2_000);
  }
  const found = await findOrCreateMarket({ symbol: "SOL", side: "long", liqPrice: liq, duration: "5m", demo: true }, OPERATOR);
  if (!found.ok) throw new Error(found.error);
  const m = found.market;
  console.log(`    ${m.name}  ${found.created ? "created" : "joined"}  ${m.pda}`);
  if (m.createSig) console.log(`    ${solscanTx(m.createSig)}`);
  check(found.created && Boolean(m.createSig), "a pool this run opened (it joins no other store's pool)");

  // This process is a fresh keeper: its price log began this run, so realized volatility needs about 6
  // minutes of prices. Until then the regime is "not measured", never NORMAL, and no live cover or live pool
  // is sold; the sandbox pool above opened anyway. Read-only: nothing is sent.
  step("3m", "Restart guard: a fresh keeper sells no live cover until volatility is measured; the sandbox pool above opened anyway");
  {
    const sol = regimeFor("SOL");
    if (sol.regime == null) {
      const until = sol.measuringUntil;
      check(until != null && until > Math.floor(Date.now() / 1000), `SOL reads "not measured", not NORMAL, until ~${until != null ? fmtCstClock(until) : "?"}`);
      const refused = measuringBlock("SOL");
      check(refused != null && refused.startsWith("The keeper is still measuring SOL volatility"), `a live SOL pool is refused: "${refused}"`);
    } else {
      console.log(`    SOL volatility is already measured (${sol.regime}): the guard is no longer in force this run`);
    }
  }

  // /safety (F4): the ledger's own chain read on this pool, at each step.
  const ledgerClient = PmAmmClient.readOnly(connection, new PublicKey(env.programId), new PublicKey(env.usdcMint));
  const keeperId = env.keypair.publicKey.toBase58();
  const backingLines: string[] = [];
  const backing = async (label: string, winner: "yes" | "no" | null = null): Promise<PoolChain> => {
    const [r] = await readPools(connection, ledgerClient, [m.pda], keeperId, { usdcMint: env.usdcMint, maxLpScans: 2 });
    if (!r?.ok) throw new Error(`check failed: ledger read (${label}): ${r ? r.error : "no answer"}`);
    const c = r.chain;
    const usd = (raw: number) => (raw / 1e6).toFixed(6);
    const owedRaw = winner === "yes" ? c.yesSupplyRaw : winner === "no" ? c.noSupplyRaw : Math.max(c.yesSupplyRaw, c.noSupplyRaw);
    const rule = winner ? `I1 vault ≥ winning ${winner.toUpperCase()} supply` : "I2 vault ≥ max(YES, NO) supply";
    check(
      c.vaultRaw >= owedRaw,
      `${label}: ${rule}: vault ${usd(c.vaultRaw)} · YES ${usd(c.yesSupplyRaw)} · NO ${usd(c.noSupplyRaw)} · LP seed ${c.lpDepositRaw == null ? "?" : usd(c.lpDepositRaw)}`,
    );
    backingLines.push(`${label}: vault ${usd(c.vaultRaw)} / YES ${usd(c.yesSupplyRaw)} / NO ${usd(c.noSupplyRaw)}`);
    return c;
  };
  step("3s", "Solvency ledger: the pool's vault covers every token outside it");
  const opened = await backing("open");
  if (found.created) {
    check(opened.yesSupplyRaw === 0 && opened.keeperDepositRaw > 0 && opened.lpDepositRaw === opened.keeperDepositRaw, "a new pool: nothing owed yet, the keeper is its only LP");
  }

  step(4, "Fresh buyer wallet, funded by the Predict faucet or, when it refuses, by Liqback's test-fund fallback");
  // Never used before, like a first-time visitor's, but taken from the test family the keeper
  // derives from its own key, so this run does not show up as a wallet and a policy in traction.
  if (!env.keypair) throw new Error("KEEPER_SECRET_KEY is not set");
  const keeperKey = env.keypair;
  // Liqback's test funds (keeper/test-funds.ts) come out of the test-funds wallet this keeper derives
  // (keeper/test-funds-wallet.ts): the test keeper's own, which starts empty, never the live one (with
  // --live-keeper, the live one). Step 4 claims from it when Predict's faucet refuses the buyer; 4f proves it
  // on a wallet of its own. Strict reads: a failed read stops the step instead of reading as an empty wallet.
  const mint = new PublicKey(env.usdcMint);
  const funds = testFundsWallet(keeperKey.secretKey);
  const strict = async (owner: PublicKey) => {
    const ata = getAssociatedTokenAddressSync(mint, owner);
    const [lamports, info] = await Promise.all([connection.getBalance(owner, "confirmed"), connection.getAccountInfo(ata, "confirmed")]);
    const usdc = info ? Number((await connection.getTokenAccountBalance(ata, "confirmed")).value.amount) / 1_000_000 : 0;
    return { sol: lamports / LAMPORTS_PER_SOL, usdc, hasAccount: info != null };
  };
  /** Tops the test-funds wallet (holding `f`) up from this keeper with exactly one claim's worth, its reserve and the fee to hand it back. */
  const topUpOneClaim = async (f: { usdc: number; sol: number }): Promise<void> => {
    const needUsdc = Math.max(0, TEST_FUNDS_USDC - f.usdc);
    const needSol = Math.max(0, CLAIM_MAX_SOL + TEST_FUNDS_RESERVE_SOL + 0.000005 - f.sol);
    const fundsAta = getAssociatedTokenAddressSync(mint, funds.publicKey);
    const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(keeperKey.publicKey, fundsAta, funds.publicKey, mint));
    if (needUsdc > 0) {
      tx.add(createTransferInstruction(getAssociatedTokenAddressSync(mint, keeperKey.publicKey), fundsAta, keeperKey.publicKey, BigInt(Math.round(needUsdc * 1_000_000))));
    }
    if (needSol > 0) tx.add(SystemProgram.transfer({ fromPubkey: keeperKey.publicKey, toPubkey: funds.publicKey, lamports: Math.ceil(needSol * LAMPORTS_PER_SOL) }));
    const topSig = await sendAndConfirmTransaction(connection, tx, [keeperKey], { commitment: "confirmed" });
    console.log(`    topped up the test-funds wallet with ${needUsdc} mUSDC + ${needSol.toFixed(6)} SOL from this keeper  ${solscanTx(topSig)}`);
  };

  const { wallet: buyer, index: buyerIndex } = await freshTestWallet(connection, keeperKey.secretKey);
  console.log(`    test wallet #${buyerIndex} of the keeper's family (left out of traction)`);
  const fund = await fundBurner(connection, buyer.publicKey);
  // Which path funded the buyer, said here and in the recap: the Predict faucet is never credited with a
  // wallet it refused.
  let fundedBy = "Predict faucet";
  let fundedByFallback = false;
  if (!fund.funded) {
    // Predict's faucet refused (its daily cap, 7 Dec 00:00 CST). The buyer gets what a visitor gets in the
    // app then: Liqback's test funds, TEST_FUNDS_USDC mUSDC + TEST_FUNDS_SOL SOL from the test-funds wallet
    // (POST /api/cover/faucet), the claim step 4f proves on a wallet of its own. That wallet starts a test
    // keeper's run empty, so it gets 4f's one-claim top-up first. This claim and 4f's fit one run's limits:
    // two of the TEST_FUNDS_GLOBAL_DAY a day in this run's own store, one per wallet (the buyer and 4f's
    // visitor are two unused wallets), and the operator's scripts are exempt from the per-network limit.
    const f = await strict(funds.publicKey);
    if ((claimsLeft(f.usdc, f.sol) ?? 0) < 1) await topUpOneClaim(f);
    const fallback = await sendTestFunds(buyer.publicKey.toBase58(), OPERATOR);
    if (!fallback.ok) throw new Error(`faucet: ${fund.reason}; test-fund fallback: ${fallback.error}`);
    if (!fallback.sent || !fallback.sig) throw new Error(`faucet: ${fund.reason}; test-fund fallback: nothing was sent`);
    fundedByFallback = true;
    fundedBy = `Liqback's test-fund fallback (Predict faucet refused: ${fund.reason})`;
    console.log(`    Predict faucet refused: ${fund.reason} → funded by Liqback's test-fund fallback  ${solscanTx(fallback.sig)}`);
  } else {
    console.log("    funded by the Predict faucet");
  }
  let b0 = await getBalances(connection, buyer.publicKey);
  if (b0.sol < 0.003) {
    // The faucet's SOL drip is off: the keeper sponsors the buyer's fees, as in the app.
    const gas = await sponsorGas(buyer.publicKey.toBase58(), OPERATOR);
    if (!gas.ok) throw new Error(`fee sponsorship: ${gas.error}`);
    console.log(`    faucet sent no SOL → keeper sponsored fees${gas.sig ? `  ${solscanTx(gas.sig)}` : ""}`);
    b0 = await getBalances(connection, buyer.publicKey);
  }
  console.log(`    ${buyer.publicKey.toBase58()}  ${b0.sol} SOL · ${b0.usdc} mUSDC`);

  step("4f", `Liqback's test funds: ${TEST_FUNDS_USDC} mUSDC + ${TEST_FUNDS_SOL} SOL from the separate test-funds wallet, once a day per wallet (keeper/test-funds.ts)`);
  {
    // The test-funds wallet above (mint, funds, strict and the one-claim top-up are step 4's).
    check([...tractionRules().exclude].includes(funds.publicKey.toBase58()), "the test-funds wallet is left out of traction");
    const { wallet: visitor, index: visitorIndex } = await freshTestWallet(connection, env.keypair.secretKey);
    console.log(`    test wallet #${visitorIndex} of the keeper's family (left out of traction) asks`);
    const f0 = await strict(funds.publicKey);
    console.log(`    test-funds wallet ${funds.publicKey.toBase58()}  ${f0.usdc} mUSDC · ${f0.sol} SOL (${claimsLeft(f0.usdc, f0.sol)} claims)`);

    let toppedUp = false;
    if ((claimsLeft(f0.usdc, f0.sol) ?? 0) < 1) {
      // Empty: the claim is refused, and nothing moves out of the keeper's own wallet instead.
      const k0 = await strict(env.keypair.publicKey);
      const short = await sendTestFunds(visitor.publicKey.toBase58(), OPERATOR);
      check(!short.ok && short.status === 503 && short.error === TEST_FUNDS_COPY.walletShort, `an empty test-funds wallet refuses (${short.ok ? "sent" : short.error})`);
      const k1 = await strict(env.keypair.publicKey);
      check(k1.usdc === k0.usdc && k1.sol === k0.sol, "the keeper's own wallet did not pay instead");
      // Top it up from this keeper with exactly one claim's worth, its reserve and the fee to hand it back.
      await topUpOneClaim(f0);
      toppedUp = true;
    }

    const sent = await sendTestFunds(visitor.publicKey.toBase58(), OPERATOR);
    if (!sent.ok) throw new Error(`test funds: ${sent.error}`);
    check(sent.sent && Boolean(sent.sig), `the test-funds wallet sent them  ${sent.sig ? solscanTx(sent.sig) : ""}`);
    check(sent.grant.usdc === TEST_FUNDS_USDC && sent.grant.sol === TEST_FUNDS_SOL, `the grant is ${TEST_FUNDS_USDC} mUSDC + ${TEST_FUNDS_SOL} SOL (${sent.grant.usdc} + ${sent.grant.sol})`);
    const got = await strict(visitor.publicKey);
    check(Math.abs(got.usdc - TEST_FUNDS_USDC) < 1e-6, `the wallet holds ${TEST_FUNDS_USDC} mUSDC (${got.usdc})`);
    check(Math.abs(got.sol - TEST_FUNDS_SOL) < 1e-9, `the wallet holds ${TEST_FUNDS_SOL} SOL for fees (${got.sol})`);
    const logged = loadStore().testFunds?.claims.at(-1);
    check(logged?.wallet === visitor.publicKey.toBase58() && logged.sig === sent.sig && logged.usdc === TEST_FUNDS_USDC, "the claim is in the keeper's claim log with its signature");
    const again = await sendTestFunds(visitor.publicKey.toBase58(), OPERATOR);
    check(
      !again.ok && again.status === 429 && again.error.startsWith("This wallet already claimed its test funds today.") && (again.retryAfter ?? 0) > 86_000,
      `a second claim the same day is refused (${again.ok ? "sent" : again.error})`,
    );

    // Hand it all back: the visitor's claim to the test-funds wallet, and, when this run topped that wallet up,
    // its whole balance to this keeper. The proof costs only fees.
    const back = await returnAllTestFunds({ connection, from: visitor, to: funds.publicKey, mint });
    console.log(`    the wallet returned ${back.sentUsdc.toFixed(2)} mUSDC + ${back.sentSol.toFixed(6)} SOL and its account rent  ${back.sig}`);
    const empty = await strict(visitor.publicKey);
    check(empty.usdc === 0 && empty.sol === 0 && !empty.hasAccount, "the wallet is empty again");
    if (toppedUp) {
      const home = await returnAllTestFunds({ connection, from: funds, to: env.keypair.publicKey, mint });
      console.log(`    the test-funds wallet returned ${home.sentUsdc.toFixed(2)} mUSDC + ${home.sentSol.toFixed(6)} SOL and its account rent  ${home.sig}`);
      const f2 = await strict(funds.publicKey);
      check(f2.usdc === 0 && f2.sol === 0 && !f2.hasAccount, "the test-funds wallet is empty again, as the next run expects");
    }
  }

  step(5, "Quote with quoteSwap (15-step search) and buy cover");
  const client = createBurnerClient(connection, buyer);
  const pda = new PublicKey(m.pda);
  const account = await client.fetchMarket(pda);
  if (!account) throw new Error("market account missing");
  const q = quoteCover({
    market: account,
    marginUsdc: DEMO_PRESET.collateralUsd,
    alpha: 0.5,
    notionalUsd: DEMO_PRESET.collateralUsd * DEMO_PRESET.leverage,
    maxPayoutUsdc: env.maxPayoutUsdc,
    now: landingNow(),
  });
  if (!q) throw new Error("pool cannot fill this cover");
  // The buyer pays the premium out of what step 4 gave it: on Liqback's test funds that is one claim,
  // TEST_FUNDS_USDC mUSDC. A premium that does not fit stops the run here, in words, and never asks for more.
  if (q.premiumUsdc > b0.usdc) {
    throw new Error(
      `the demo cover costs ${q.premiumUsdc.toFixed(2)} mUSDC, more than the ${b0.usdc.toFixed(2)} mUSDC the buyer holds (funded by ${fundedBy}); the smoke does not ask for more`,
    );
  }
  console.log(
    `    pay $${q.premiumUsdc.toFixed(2)} (${q.premiumPctOfMargin.toFixed(2)}% of margin) → $${q.payoutUsdc.toFixed(2)} if SOL touches $${m.strike}  (${q.payoutMultiple.toFixed(1)}x, pool ${(q.poolPrice * 100).toFixed(2)}%)`,
  );
  const buySig = await client.send.swap(pda, "usdcToYes", q.premiumRaw, q.minOutRaw);
  console.log(`    LIQBACK ARMED  ${solscanTx(buySig)}`);
  const yesAta = getAssociatedTokenAddressSync(account.yesMint, buyer.publicKey);
  const yesHeld = Number((await connection.getTokenAccountBalance(yesAta, "confirmed")).value.amount) / 1e6;
  console.log(`    filled ${yesHeld.toFixed(6)} YES (quoted ${(q.outRaw / 1e6).toFixed(6)}, target $${q.payoutUsdc.toFixed(2)})`);

  step("5s", "Solvency ledger after the buy: the buyer's YES are owed, and backed");
  const bought = await backing("after the buy");
  const yesHeldRaw = Math.round(yesHeld * 1e6);
  check(bought.yesSupplyRaw >= yesHeldRaw, `the buyer's ${yesHeld.toFixed(6)} YES count as owed (${(bought.yesSupplyRaw / 1e6).toFixed(6)} YES outside the pool)`);
  if (found.created) check(bought.yesSupplyRaw === yesHeldRaw, "on a new pool, owed YES is exactly the buyer's");

  if (wick) {
    step("5b", "One live keeper tick before the wick: a real sample goes into the path min/max");
    await tick();
    const sampled = loadStore().markets[m.pda];
    check(sampled.minPx != null && sampled.maxPx != null && !sampled.touch, `live sample recorded, no touch yet (min ${sampled.minPx} · max ${sampled.maxPx})`);
    const liveMax = sampled.maxPx as number;

    step(6, "DEMO TOOL: simulate the wick for the buyer's own pool (records a touch; cannot resolve early)");
    // The buyer asks, as the policy page does: the keeper refuses a pool someone else holds YES in (§1.4).
    const sim = await simulateWick(m.pda, OPERATOR, undefined, buyer.publicKey.toBase58());
    if (!sim.ok && sim.error === WICK_SHARED_POOL) {
      // This run joined an open demo pool that a visitor also holds cover in: it is not ours to wick.
      console.log(`    refused, as it should be: ${sim.error}`);
      console.log("    the pool expires untouched instead");
    } else {
      if (!sim.ok) throw new Error(sim.error);
      console.log(`    touch @ ${sim.proof.price} (${sim.proof.source})  PAYOUT LOCKED`);
      const pulled = loadStore().markets[m.pda].pull;
      check(pulled?.state === "landed" && Boolean(pulled.withdrawSig), `the keeper withdrew its liquidity before the receipt  ${pulled?.withdrawSig ? solscanTx(pulled.withdrawSig) : `(${pulled?.state ?? "no pull"})`}`);

      step("6b", "Keeper restart mid-window: the touch and min/max are read back from disk");
      simulateRestart();
      const reloaded = loadStore().markets[m.pda];
      check(Boolean(reloaded), "the pool is in the store file");
      check(reloaded.touch?.price === sim.proof.price && reloaded.touch.simulated === true, `touch survived the restart (@ ${reloaded.touch?.price})`);
      check(
        reloaded.minPx != null && reloaded.maxPx != null && reloaded.minPx <= sim.proof.price && reloaded.maxPx >= liveMax,
        `running min/max survived the restart and include the wick (min ${reloaded.minPx} · max ${reloaded.maxPx})`,
      );
    }
  } else {
    step(6, "No wick: letting the pool expire untouched");
  }

  step("6c", "A live-rule touch receipt, every optional field filled, would land: simulated only, nothing sent");
  {
    const signer = env.keypair.publicKey;
    const nowS = Math.floor(Date.now() / 1000);
    const phx = t.sourceMs != null ? t.sourceMs / 1000 : nowS;
    const memo = encodeTouchMemo(m, {
      price: t.mark, source: "pyth", ts: nowS, mark: t.mark, oracle: t.oracle, pyth: t.mark, min: t.mark, max: t.oracle, simulated: false,
      rule: "2of3", confirmTs: nowS + 2, confirmPx: t.mark, markTs: phx, oracleTs: phx, pythTs: nowS - 1,
    });
    const { blockhash } = await connection.getLatestBlockhash("confirmed");
    // The same three instructions publishTouchProof sends.
    const ixs = [cuIx(150_000), memoIx(memo, signer), referenceIx(signer, new PublicKey(m.pda))];
    const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: signer, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage());
    const simTx = await connection.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true });
    check(
      simTx.value.err == null,
      `${Buffer.byteLength(memo)}-byte receipt in a ${vtx.serialize().length}-byte transaction (limit 1232): simulation ok, ${simTx.value.unitsConsumed ?? "?"} CU of 150,000`,
    );
  }

  let proofMissing = false;
  let claimSig: string | null = null;
  step(7, "Keeper ticks until it has resolved the pool on-chain (50 parallel ticks at endTs+2 s)");
  let raced = false;
  for (;;) {
    if (!raced && Date.now() / 1000 >= m.endTs + 2) {
      // Adversarial A5: a burst of ticks around expiry. The hosted keeper holds the same key and may
      // race for the same pool too; step 7r counts what actually landed on chain.
      raced = true;
      const burst = await Promise.all(Array.from({ length: 50 }, () => tick()));
      console.log(`\n    50 parallel ticks at endTs+${Math.floor(Date.now() / 1000) - m.endTs}s → ${new Set(burst).size} pass(es)`);
    }
    const r = await tick();
    const sm = loadStore().markets[m.pda];
    if (sm?.resolved) {
      console.log(`\n    resolved ${sm.resolved.side.toUpperCase()}${sm.resolved.sig ? `  ${solscanTx(sm.resolved.sig)}` : ""}`);
      // give the receipt a few more ticks if its first send did not land
      for (let i = 0; i < 20 && sm.touch && !sm.touch.memoSig; i++) {
        await sleep(env.pollMs * 2);
        await tick();
      }
      if (sm.touch?.memoSig) console.log(`    proof receipt  ${solscanTx(sm.touch.memoSig)}`);
      else if (sm.touch) proofMissing = true;
      break;
    }
    const left = m.endTs - Math.floor(Date.now() / 1000);
    process.stdout.write(`\r    ${left > 0 ? `${left}s to endTs` : "resolving…"}  ${r.error ?? ""}      `);
    await sleep(env.pollMs);
  }

  // When this process did not send the resolve itself (the hosted keeper holds the same key and can get
  // there first, or the confirmation was lost), the keeper finds the transaction in the market's history.
  step("7a", "The resolution signature is on record");
  for (let i = 0; i < 45 && !loadStore().markets[m.pda].resolved?.sig; i++) {
    await sleep(env.pollMs * 2);
    await tick();
  }
  const recorded = loadStore().markets[m.pda].resolved!;
  check(Boolean(recorded.sig), recorded.sig ? `resolve transaction  ${solscanTx(recorded.sig)}` : "the keeper never recorded a resolution signature");
  let resolveLogs: string[] | null | undefined;
  for (let i = 0; i < 5 && !resolveLogs; i++) {
    if (i > 0) await sleep(1500 * i);
    resolveLogs = await connection
      .getParsedTransaction(recorded.sig!, { maxSupportedTransactionVersion: 0 })
      .then((t) => t?.meta?.logMessages)
      .catch(() => null);
  }
  check(resolveFromLogs(resolveLogs, env.programId) === recorded.side, `on-chain, that transaction is this pool's ResolveMarket → ${recorded.side.toUpperCase()}`);

  step("7r", "Exactly one ResolveMarket landed for this pool (every keeper, every tick)");
  const resolves: string[] = [];
  let failedResolves = 0;
  const sigs = await connection.getSignaturesForAddress(pda, { limit: 100 });
  for (const s of sigs) {
    let logs: string[] | null | undefined;
    for (let i = 0; i < 4 && logs === undefined; i++) {
      if (i > 0) await sleep(1500 * i);
      logs = await connection
        .getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 })
        .then((t) => t?.meta?.logMessages ?? null)
        .catch(() => undefined);
    }
    if (resolveFromLogs(logs, env.programId) == null) continue;
    if (s.err) failedResolves += 1;
    else resolves.push(s.signature);
  }
  check(resolves.length === 1 && resolves[0] === recorded.sig, `one successful ResolveMarket (${resolves.length}); ${failedResolves} refused re-resolve attempt(s)`);

  step("7b", "tick() is idempotent after resolution");
  const first = { ...loadStore().markets[m.pda].resolved! };
  const [a, b] = await Promise.all([tick(), tick()]);
  check(a === b, "two concurrent ticks share one pass (in-flight lock)");
  const again = await tick();
  check(again.ok && !again.resolved.includes(m.name) && !a.resolved.includes(m.name), "later ticks do not resolve the pool again");
  const after = loadStore().markets[m.pda].resolved!;
  check(after.side === first.side && after.sig === first.sig && after.ts === first.ts, "the stored resolution is unchanged");
  simulateRestart();
  const afterRestart = loadStore().markets[m.pda].resolved;
  check(afterRestart?.side === first.side, "the resolution survives a keeper restart");
  const onChain = await client.fetchMarket(pda);
  check(Boolean(onChain?.resolved) && (onChain!.winningSide === 1) === (first.side === "yes"), `on-chain: resolved ${first.side.toUpperCase()}`);

  step("7s", "Solvency ledger after resolution: the vault covers the winning side");
  await backing("resolved", first.side);

  const workerUrl = (process.env.NEXT_PUBLIC_KEEPER_URL || "").replace(/\/$/, "");
  if (workerUrl) {
    step("7c", `Hosted keeper HTTP /tick, twice at once (${workerUrl})`);
    const hit = () => fetch(`${workerUrl}/tick`, { method: "POST", signal: AbortSignal.timeout(45_000) }).then(async (r) => ({ status: r.status, body: (await r.json()) as { ok: boolean; resolved?: string[] } }));
    const [h1, h2] = await Promise.all([hit(), hit()]);
    check(h1.status === 200 && h2.status === 200 && h1.body.ok && h2.body.ok, `both calls returned 200 ok (resolved: ${JSON.stringify(h1.body.resolved)} / ${JSON.stringify(h2.body.resolved)})`);
    const h3 = await hit();
    check(h3.status === 200 && h3.body.ok && (h3.body.resolved ?? []).every((n) => !(h1.body.resolved ?? []).includes(n)), "a third call resolves nothing a previous call already resolved");
  }

  // The read a NO depends on (REAL_MONEY_TEST_PLAN.md §1.3): Phoenix mark candles for this pool's own window,
  // by time. Live, once the minute containing endTs is over. The wick above was simulated, so the real path
  // may well read clear: this checks coverage, not the side.
  step("7d", "Phoenix 1-minute mark candles cover every minute of this pool's own window");
  const sm = loadStore().markets[m.pda];
  while (Math.floor(Date.now() / 1000) < sm.endTs + 75) await sleep(2000);
  const windowCandles = await fetchCandles(sm.symbol, sm.createdAt - 60, sm.endTs + 60);
  const verdict = judgeWindow(sm, windowCandles, Math.floor(Date.now() / 1000));
  const needed = windowMinutes(sm.createdAt, sm.endTs).length;
  check(verdict.kind !== "incomplete", verdict.kind === "incomplete" ? `${verdict.missing.length} of ${needed} minutes missing` : `${needed} of ${needed} minutes present (${windowCandles.length} candles read for [createdAt − 60 s, endTs + 60 s]); the real path reads: ${verdict.kind}`);

  step(8, "Buyer claims");
  const resolved = loadStore().markets[m.pda].resolved!;
  if (resolved.side === "yes") {
    claimSig = await client.send.claimWinnings(pda);
    console.log(`    claimed  ${solscanTx(claimSig)}`);
  } else {
    console.log("    resolved NO: cover expired worthless, underwriters keep the premium");
  }
  await sleep(1500);
  const b1 = await getBalances(connection, buyer.publicKey);
  const delta = b1.usdc - b0.usdc;
  await backing("after the claim", resolved.side);
  console.log(`    buyer mUSDC ${b0.usdc.toFixed(2)} → ${b1.usdc.toFixed(2)}  (${delta >= 0 ? "+" : ""}${delta.toFixed(2)})`);

  // The claim pays exactly $1.00 per YES actually held.
  const expected = resolved.side === "yes" ? yesHeld - q.premiumUsdc : -q.premiumUsdc;
  const paid = Math.abs(delta - expected) < 0.01;
  const onTarget = yesHeld >= q.payoutUsdc - 0.005;
  if (!onTarget) console.log(`    NOTE: fill ${yesHeld.toFixed(4)} YES is under the $${q.payoutUsdc.toFixed(2)} target`);
  if (proofMissing) console.log("    NOTE: the touch proof memo did not land on-chain");
  const ok = paid && onTarget && !proofMissing;

  step("8b", "Public stats (GET /stats): this pool counts, this buyer is not traction");
  {
    // Read this pool's transactions from chain now, as the keeper's indexer does on its own.
    const stored = loadStore().markets[m.pda];
    stored.lastIndexMs = 0;
    await indexMarket(stored);
    const buyerId = buyer.publicKey.toBase58();
    const buys = loadStore().events.filter((e) => e.market === m.pda && e.wallet === buyerId && e.kind === "buy");
    check(buys.some((e) => e.sig === buySig), "the buy is indexed from chain");
    check(
      exclusions(buys, tractionRules()).every((w) => w === "not-user"),
      `the buyer is left out of traction as test wallet #${buyerIndex} of the keeper's family`,
    );
    const s = await getStats();
    const settledHere = loadStore().markets[m.pda].resolved;
    check(s.pools.created >= 1 && s.pools.settled >= 1, `stats: ${s.pools.created} pools created, ${s.pools.settled} settled, avg lag ${s.pools.avgSettleLagSecs ?? "n/a"} s`);
    check(
      s.lists.settled.items.some((i) => (settledHere?.sig ? i.sig === settledHere.sig : i.account === m.pda)),
      "stats: this pool is in the settled list, with its resolve transaction",
    );
    check(!s.lists.wallets.items.some((i) => i.account === buyerId), "stats: this buyer is not among the unique wallets");
    console.log(`    traction  ${s.traction.wallets} wallets · ${s.traction.policies} covers · ${s.excluded.trades} trades left out`);
  }

  step("8r", "The keeper recycles its seed from the pool, and the chain shows it holds nothing there (I10)");
  for (let i = 0; i < 45 && !loadStore().markets[m.pda].residualsClaimed; i++) {
    await tick();
    if (!loadStore().markets[m.pda].residualsClaimed) await sleep(env.pollMs * 2);
  }
  const recycled = loadStore().markets[m.pda];
  check(recycled.residualsClaimed === true, `recorded as recycled${recycled.recycle?.lastError ? ` (last error: ${recycled.recycle.lastError})` : ""}`);
  const io = liveRecycleChain();
  const [lpLeft, held, reserves] = await Promise.all([io.lp(m.pda), io.tokens(m.pda), io.pool(m.pda)]);
  const sharesWorthless = !lpLeft || lpLeft.shares === 0n || (reserves != null && reserves.reserveYes === 0n && reserves.reserveNo === 0n);
  check(sharesWorthless && (!lpLeft || (lpLeft.excessYes === 0n && lpLeft.excessNo === 0n)), `keeper LP left in the pool: ${lpLeft ? `${lpLeft.shares} shares` : "none"}`);
  check(held.yes === 0n && held.no === 0n, `keeper YES / NO left in the pool: ${held.yes} / ${held.no}`);

  step(9, "Buyer returns its test mUSDC to the keeper (keeps the public demo pools deep)");
  let returned = "(not returned)";
  try {
    if (fundedByFallback) {
      // Liqback's test funds: all of it goes back to this keeper, which paid the test-funds wallet's top-up for
      // the claim on a test keeper (mUSDC, the account's rent, the fee SOL), as 4f's top-up goes back.
      const r = await returnAllTestFunds({ connection, from: buyer, to: env.keypair.publicKey, mint: new PublicKey(env.usdcMint) });
      returned = `${r.sentUsdc.toFixed(2)} mUSDC + ${r.sentSol.toFixed(6)} SOL and the account rent  ${r.sig}`;
    } else {
      const r = await returnTestFunds({ connection, from: buyer, to: env.keypair.publicKey, mint: new PublicKey(env.usdcMint), keepUsdc: 0 });
      returned = `${r.sentUsdc.toFixed(2)} mUSDC${r.sig ? `  ${r.sig}` : `  (${r.note})`}`;
    }
    console.log(`    ${returned}`);
  } catch (e) {
    console.log(`    NOTE: ${(e as Error).message}`);
  }

  step(10, "House book: the scan files this run's transactions and the pool settles (§2.6)");
  // A scan that started after step 9, with the signature-index lag behind it, has seen everything above.
  const scanSince = nowSecs() + 20;
  const settleBy = Date.now() + 20 * 60_000;
  for (;;) {
    await tick();
    await yieldStep();
    const p = loadLedger()?.pools[m.pda];
    if (p?.settled && scanCaughtUp(scanSince)) break;
    if (Date.now() > settleBy) {
      throw new Error(`the pool did not settle in the house book: ${yieldStepError() ?? (p ? "waiting on the scan or the indexer" : "the pool is not in the book")}`);
    }
    const sm = loadStore().markets[m.pda];
    const waiting = !p ? "the scan to file the pool" : !sm?.residualsClaimed ? "the seed to be recycled" : "the scan and the indexer";
    process.stdout.write(`\r    waiting for ${waiting}…      `);
    await sleep(env.pollMs);
  }
  const ps = loadLedger()!.pools[m.pda].settled!;
  const rent = loadLedger()!.pools[m.pda].rent;
  console.log(
    `\n    seed ${ps.seed} → recovered ${ps.recovered} · creator fee ${ps.fee} · net premium ${ps.netPremium} (lpShare ${ps.lpShare}${ps.incRaised ? ", raised to the P&L" : ""})`,
  );
  if (rent) console.log(`    rent ${rent.sol.toFixed(6)} SOL ≈ $${rent.usdc.toFixed(4)} at SOL $${rent.solUsd ?? "?"}  (create ${rent.sig})`);
  check(ps.sigs.premium.includes(buySig) && ps.sigs.fee.includes(buySig), "the buy is in the pool's premium and creator-fee records");

  step(11, "House book: force this epoch's close now (a test close, marked in its memo; real closes are at 00:00 UTC)");
  let fc: Awaited<ReturnType<typeof forceClose>> | null = null;
  for (let i = 0; !fc; i++) {
    try {
      fc = await forceClose();
    } catch (e) {
      if (i >= 10) throw e;
      await tick();
      await yieldStep();
      await sleep(env.pollMs);
    }
  }
  const rec = fc.entry.record;
  const tt = rec.totals;
  console.log(
    `    epoch ${rec.epoch} at ${new Date(rec.closeTs * 1000).toISOString()}: ${rec.settled.length} pool(s) · inc ${tt.inc.toFixed(6)} · owe ${tt.owe.toFixed(6)} · coupon ${tt.coupon.toFixed(6)} · Boost net ${tt.boostNet.toFixed(6)}`,
  );
  let memoSig = fc.memoSig;
  for (let i = 0; i < 30 && !memoSig; i++) {
    await sleep(env.pollMs * 2);
    await tick();
    await yieldStep();
    memoSig = loadLedger()!.epochs.find((e) => e.record.closeTs === rec.closeTs)?.memoSig ?? null;
  }
  check(Boolean(memoSig), memoSig ? `epoch memo  ${solscanTx(memoSig)}` : "the epoch memo never landed");

  const mine = rec.settled.find((s) => s.pool === m.pda);
  check(Boolean(mine), `this run's pool is booked by the close (inc ${mine?.inc.toFixed(6)} · pnl ${mine?.pnl.toFixed(6)} · owe ${mine?.owe.toFixed(6)})`);
  const safeGot = rec.afterWaterfall.safe.nav - rec.before.safe.nav;
  check(tt.coupon > 0 && Math.abs(safeGot - tt.coupon - tt.repaid) <= 1e-6, `Safe is credited its coupon and nothing else: +${safeGot.toFixed(6)}`);
  check(Math.abs(mine!.inc - (ps.netPremium + LP_FEE_SHARE * ps.fee)) <= 1e-6, `inc = net premium ${ps.netPremium} + ${LP_FEE_SHARE} × creator fee ${ps.fee}`);
  if (ps.side === "no") {
    step("12a", "T-I1: untouched pool → owe ≈ 0, its income is the premium and the fee share");
    check(Math.abs(mine!.owe) <= 0.01, `owe ${mine!.owe.toFixed(6)} ≈ 0`);
    check(Math.abs(ps.recovered - ps.seed - ps.netPremium) <= 0.01, `recovered − seed ${(ps.recovered - ps.seed).toFixed(6)} = net premium ${ps.netPremium}`);
  } else {
    step("12a", "T-I2: touched pool → owe ≈ the YES claims, and Boost, not Safe, carries it");
    const keeperWallet = env.keypair.publicKey.toBase58();
    const holders = loadStore().events.filter((e) => e.market === m.pda && e.wallet !== keeperWallet);
    const yesOut = holders.reduce((a, e) => a + (e.kind === "buy" ? e.yes : e.kind === "sell" ? -e.yes : 0), 0);
    check(Math.abs(mine!.owe - yesOut * ps.lpShare) <= 0.01, `owe ${mine!.owe.toFixed(6)} ≈ YES claims ${yesOut.toFixed(6)} × lpShare ${ps.lpShare} (this run's buyer held ${yesHeld.toFixed(6)})`);
    check(mine!.pnl < 0 && mine!.inc - mine!.owe < 0, `the pool lost money (pnl ${mine!.pnl.toFixed(6)}): Boost pays it`);
  }

  step("12b", "T-I3: Σ NAV + reserve (+ in flight) = book wallet + open seed at cost, within $0.01");
  let recon = fc.reconciliation;
  for (let i = 0; i < 20 && !recon; i++) {
    await sleep(env.pollMs * 2);
    await tick();
    await yieldStep();
    recon = loadLedger()!.epochs.find((e) => e.record.closeTs === rec.closeTs)?.reconciliation ?? null;
  }
  check(Boolean(recon), "the wallet was read at a quiet moment after the close");
  check(
    Math.abs(recon!.diff) <= 0.01,
    `ledger ${recon!.ledgerUsdc.toFixed(6)} vs wallet ${recon!.walletUsdc.toFixed(6)} + pools at cost ${recon!.inPoolsUsdc.toFixed(6)} → diff ${recon!.diff.toFixed(6)}`,
  );

  step("12c", "T-I4: the memo on chain carries the sha256 of the record on disk, and the record replays");
  let memoText: string | null = null;
  for (let i = 0; i < 6 && !memoText; i++) {
    if (i > 0) await sleep(1500 * i);
    const tx = await connection.getParsedTransaction(memoSig!, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
    const ix = tx?.transaction.message.instructions.find((x) => "parsed" in x && typeof x.parsed === "string" && x.parsed.includes("ABG-EPOCH"));
    memoText = ix && "parsed" in ix ? (ix.parsed as string) : null;
  }
  const onChainMemo = memoHash(memoText);
  check(Boolean(onChainMemo), `memo text: ${memoText}`);
  const fresh = readLedgerFile(ledgerFile())!;
  const stored = fresh.epochs.find((e) => e.record.closeTs === rec.closeTs)!;
  check(
    onChainMemo!.book === fresh.bookId && onChainMemo!.closeTs === rec.closeTs && onChainMemo!.hash === hashRecord(stored.record),
    `sha256(record on disk) = ${onChainMemo!.hash.slice(0, 16)}… = the memo's hash`,
  );
  check(serializeState(replayBook(fresh)) === serializeState(fresh.book), "genesis + the recorded epochs replay to the book on disk");

  const lamports1 = await connection.getBalance(env.keypair!.publicKey, "confirmed");
  const memoFee = (await connection.getParsedTransaction(memoSig!, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null))?.meta?.fee ?? null;

  const final = loadStore().markets[m.pda];
  const kept = Object.values(loadStore().markets);
  check(kept.every((x) => Boolean(x.createSig)), `this run's store holds only pools it opened (${kept.length}): nothing adopted`);
  console.log("\nRECAP");
  console.log(`    buyer funded  ${b0.usdc} mUSDC to ${buyer.publicKey.toBase58()}, by ${fundedBy}`);
  console.log(`    market        ${m.name}  ${m.pda}`);
  console.log(`    create sig    ${m.createSig ?? "(joined an open pool)"}`);
  console.log(`    swap sig      ${buySig}`);
  console.log(`    pull sig      ${final.pull?.withdrawSig ?? "(none)"}`);
  console.log(`    proof sig     ${final.touch?.memoSig ?? "(none)"}`);
  console.log(`    resolve sig   ${final.resolved?.sig ?? "(none recorded)"}  → ${final.resolved?.side.toUpperCase()}`);
  console.log(`    claim sig     ${claimSig ?? "(nothing to claim)"}`);
  console.log(`    recycled      ${final.residualsClaimed ? "yes: the keeper holds no LP, YES or NO in the pool" : "no"}`);
  console.log(`    returned      ${returned}`);
  console.log(`    house book    ${fresh.bookId}  ${ledgerFile()}`);
  console.log(`    epoch memo    ${memoSig}  (forced test close ${rec.closeTs}, fee ${memoFee ?? "?"} lamports)`);
  console.log(`    T-I3 diff     ${recon!.diff.toFixed(6)} USDC`);
  console.log(
    `    keeper SOL    ${(lamports0 / 1e9).toFixed(6)} → ${(lamports1 / 1e9).toFixed(6)}  (${((lamports1 - lamports0) / 1e9).toFixed(6)}; ${liveKeeper ? "LIVE keeper: the hosted keeper signs with the same key" : "the test keeper's wallet"})`,
  );
  console.log(`    wick tape     ${tapeLine}`);
  for (const l of backingLines) console.log(`    backing       ${l}`);
  console.log(`    stray RPC     ${strayRejections().count} unhandled rejection(s) logged and run past`);
  console.log(`\n${ok ? "SMOKE GREEN" : "SMOKE MISMATCH"}: expected net ${expected.toFixed(2)}, got ${delta.toFixed(2)}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("\nSMOKE FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

/**
 * Probe V7 — pull-to-par on touch (DIFFERENTIATORS.md §4 F2). Real devnet transactions, no mocks.
 *
 *   npx tsx scripts/probe-v7.ts        (hold the machine-wide e2e lock; takes ~7 minutes)
 *
 * Runs the keeper in-process against a THROWAWAY store (scripts/lib/probe-v7-env.ts), never the
 * production keeper's:
 *   1. opens a non-demo SOL 5m pool with a small seed (the same instructions as keeper createPool)
 *   2. a test wallet from the keeper-derived family (left out of traction) buys cover with quoteSwap
 *   3. forces the pool's touched state in the throwaway store, as a SIMULATED touch, and publishes
 *      its receipt (memo says sim=1), so the production keeper, which adopts every keeper pool,
 *      resolves it the same way
 *   4. runs the pull-to-par step (keeper/touch-par.ts) with the spec's caps
 *   5. the holder sells everything back with yesToUsdc
 *   6. after endTs the keeper resolves YES, claims its residuals and winnings
 *
 * Records the pool price before and after, the holder's proceeds as a fraction of the payout, the
 * keeper's net (whole pool, and the part the pull-to-par step changed), and the solvency invariant
 * at every step, with signatures.
 *
 * Pass: proceeds >= 90% of payout, keeper net change >= -2% of payout, invariant holds throughout.
 */
import { PROBE_SEED_USDC, PROBE_STORE } from "./lib/probe-v7-env";
import "../keeper/load-env";
import fs from "node:fs";
import { PublicKey, type ParsedTransactionWithMeta, type TokenBalance } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import { chain, cuIx, keeperBalances } from "../keeper/chain";
import { sponsorGas } from "../keeper/core";
import { keeperEnv } from "../keeper/env";
import { OPERATOR } from "../keeper/limits";
import { publishTouchProof, recycleSeed, resolveIfDue } from "../keeper/resolver";
import { flushStore, upsertMarket, type StoredMarket } from "../keeper/store";
import { pullToPar } from "../keeper/touch-par";
import { returnTestFunds } from "./lib/return-funds";
import { freshTestWallet } from "./lib/test-wallet";
import { getTick } from "../src/lib/adapters/price";
import { DEFAULT_VOL, seedPriceBps } from "../src/lib/engine/barrier";
import { landingNow, quoteExit, solvePremium } from "../src/lib/engine/quote";
import { CREATE_PAD_SECS, DURATION_SECS, roundStrike, strikeInBand } from "../src/lib/engine/strikes";
import { priceAfterYesBuy } from "../src/lib/engine/touch-par";
import { encodeMarketName } from "../src/lib/market-name";
import { createBurnerClient, fundBurner, getBalances } from "../src/lib/pmamm-kit/burner";
import { marketState } from "../src/lib/pmamm-kit/pm-amm-helpers";
import { solscanTx } from "../src/lib/config";
import type { TouchProof } from "../src/lib/types";

/** Cover the test wallet buys, in YES ($1 each). Seed 50 / cover 25 on a 3% pool is the most favourable in-spec ratio. */
const COVER_YES = 25;
/** Strike distance below spot: a real-distance (3%-class) pool, off the standard buckets so no visitor joins it. */
const STRIKE_DIST = 0.026;
const DUST_RAW = 2;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const step = (n: number | string, msg: string) => console.log(`\n[${n}] ${msg}`);
const usd = (raw: number) => (raw / 1e6).toFixed(6);
const nowSecs = () => Math.floor(Date.now() / 1000);

/** Run 1 lost a single fetch after the pool resolved and had to be finished by hand: reads after resolution retry. */
async function retry<T>(label: string, fn: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      console.log(`    (${label}: ${(e as Error).message?.slice(0, 80)}; retry ${i})`);
      await sleep(1500 * i);
    }
  }
}

interface Snap {
  label: string;
  price: number | null;
  vaultRaw: number;
  yesSupplyRaw: number;
  noSupplyRaw: number;
  reserveYesRaw: number;
  reserveNoRaw: number;
  /** V1 form: vault >= max(yesSupply, noSupply). */
  i1: boolean;
  /** V7 doc form: vault >= max(yesSupply + reserveYes, noSupply + reserveNo). */
  i1Reserves: boolean;
  /** Strictest: also LP residuals distributed but not yet claimed, and unclaimed entry excess. */
  i1Strict: boolean | null;
}

async function main() {
  const env = keeperEnv();
  if (env.storePath !== PROBE_STORE) throw new Error(`refusing to run: the keeper store is not the throwaway one (${env.storePath})`);
  if (env.seedUsdc !== PROBE_SEED_USDC) throw new Error("refusing to run: the probe seed did not take effect");
  if (!env.keypair) throw new Error("KEEPER_SECRET_KEY is not set");
  const keeper = env.keypair.publicKey;
  const { connection, client: keeperClient } = chain();
  const usdcMint = new PublicKey(env.usdcMint);
  const keeperUsdcAta = getAssociatedTokenAddressSync(usdcMint, keeper);
  const started = new Date().toLocaleString("sv-SE", { timeZone: "America/Chicago" });

  step(0, `Probe V7 · ${started} CST · throwaway store ${PROBE_STORE}`);
  const kb0 = await keeperBalances();
  console.log(`    keeper ${kb0.sol.toFixed(4)} SOL · ${kb0.usdc.toFixed(2)} mUSDC`);
  if (kb0.sol < 3) throw new Error("keeper is under 3 devnet SOL: the shared budget rule says stop");

  step(1, "Open a non-demo SOL 5m pool with a small seed (keeper signs)");
  const tick = await getTick("SOL");
  if (!tick) throw new Error("no Phoenix price");
  const spot = tick.mark;
  const strike = roundStrike("SOL", spot * (1 - STRIKE_DIST), "long");
  if (!strikeInBand("SOL", "long", spot, strike)) throw new Error("strike outside the band a pool may use");
  const window = DURATION_SECS["5m"];
  const priceBps = seedPriceBps(spot, strike, DEFAULT_VOL.SOL, window);
  const endTs = nowSecs() + window + CREATE_PAD_SECS;
  const name = encodeMarketName({ symbol: "SOL", dir: "DN", strike, endTs, demo: false });
  const idBytes = new Uint8Array(6);
  crypto.getRandomValues(idBytes);
  const marketId = idBytes.reduce((n, byte) => n * 256 + byte, 0);
  const pda = keeperClient.marketPda(marketId);
  const createSig = await keeperClient.sendIxs([
    cuIx(1_400_000),
    await keeperClient.ix.initializeMarket({ authority: keeper, marketId, endTs, name, initialPriceBps: priceBps }),
    await keeperClient.ix.depositLiquidity({ signer: keeper, market: pda, amount: PROBE_SEED_USDC * 1_000_000 }),
  ]);
  const m: StoredMarket = upsertMarket({
    pda: pda.toBase58(),
    marketId,
    name,
    symbol: "SOL",
    dir: "DN",
    strike,
    endTs,
    demo: false,
    createdAt: nowSecs(),
    createSig,
    seedUsdc: PROBE_SEED_USDC,
    minPx: spot,
    maxPx: spot,
    samples: 1,
    touch: null,
    resolved: null,
  });
  flushStore(true);
  console.log(`    ${name}  spot ${spot} · strike ${strike} · seed ${PROBE_SEED_USDC} mUSDC @ ${priceBps} bps`);
  console.log(`    ${pda.toBase58()}  ${solscanTx(createSig)}`);

  const snapshot = async (label: string): Promise<Snap> => {
    const acc = await keeperClient.fetchMarket(pda);
    if (!acc) throw new Error("market account missing");
    const [yesS, noS, vault] = await Promise.all([
      connection.getTokenSupply(acc.yesMint),
      connection.getTokenSupply(acc.noMint),
      connection.getTokenAccountBalance(acc.vault),
    ]);
    const vaultRaw = Number(vault.value.amount);
    const yesSupplyRaw = Number(yesS.value.amount);
    const noSupplyRaw = Number(noS.value.amount);
    const reserveYesRaw = i80f48ToNumber(acc.reserveYes);
    const reserveNoRaw = i80f48ToNumber(acc.reserveNo);
    const extra = acc as unknown as Record<string, { toString(): string } | undefined>;
    const num = (k: string) => Number(extra[k]?.toString() ?? "0");
    const lpClaimed = false; // the keeper is the only LP and claims nothing before resolution
    const strictYes = yesSupplyRaw + reserveYesRaw + num("totalYesDistributed") + num("unclaimedExcessYes");
    const strictNo = noSupplyRaw + reserveNoRaw + num("totalNoDistributed") + num("unclaimedExcessNo");
    const s: Snap = {
      label,
      price: acc.resolved ? (acc.winningSide === 1 ? 1 : 0) : marketState(acc).price,
      vaultRaw,
      yesSupplyRaw,
      noSupplyRaw,
      reserveYesRaw: Math.round(reserveYesRaw),
      reserveNoRaw: Math.round(reserveNoRaw),
      i1: vaultRaw + DUST_RAW >= Math.max(yesSupplyRaw, noSupplyRaw),
      i1Reserves: vaultRaw + DUST_RAW >= Math.max(yesSupplyRaw + reserveYesRaw, noSupplyRaw + reserveNoRaw),
      i1Strict: acc.resolved || lpClaimed ? null : vaultRaw + DUST_RAW >= Math.max(strictYes, strictNo),
    };
    console.log(
      `    [${label}] price ${s.price == null ? "-" : (s.price * 100).toFixed(2) + "%"} · vault ${usd(vaultRaw)} · YES supply ${usd(yesSupplyRaw)} + reserve ${usd(s.reserveYesRaw)} · NO supply ${usd(noSupplyRaw)} + reserve ${usd(s.reserveNoRaw)} · I1 ${s.i1 ? "ok" : "FAIL"} · I1+reserves ${s.i1Reserves ? "ok" : "FAIL"} · strict ${s.i1Strict == null ? "n/a" : s.i1Strict ? "ok" : "FAIL"}`,
    );
    return s;
  };
  const snaps: Snap[] = [await snapshot("seeded")];

  step(2, "Test wallet from the keeper-derived family buys cover (quoteSwap, 15-step search)");
  const { wallet: buyer, index: buyerIndex } = await freshTestWallet(connection, env.keypair.secretKey);
  console.log(`    test wallet #${buyerIndex} ${buyer.publicKey.toBase58()} (left out of traction)`);
  const fund = await fundBurner(connection, buyer.publicKey);
  let fundSig: string | null = null;
  if (!fund.funded) {
    // Faucet refused: the keeper lends the test wallet a little mUSDC (it is returned at the end).
    console.log(`    faucet: ${fund.reason} → keeper sends 10 mUSDC instead`);
    const buyerAta = getAssociatedTokenAddressSync(usdcMint, buyer.publicKey);
    fundSig = await keeperClient.sendIxs([
      createAssociatedTokenAccountIdempotentInstruction(keeper, buyerAta, buyer.publicKey, usdcMint),
      createTransferInstruction(keeperUsdcAta, buyerAta, keeper, 10_000_000),
    ]);
  }
  let b0 = await getBalances(connection, buyer.publicKey);
  if (b0.sol < 0.003) {
    const gas = await sponsorGas(buyer.publicKey.toBase58(), OPERATOR);
    if (!gas.ok) throw new Error(`fee sponsorship: ${gas.error}`);
    b0 = await getBalances(connection, buyer.publicKey);
  }
  const buyerClient = createBurnerClient(connection, buyer);
  const acc1 = await buyerClient.fetchMarket(pda);
  if (!acc1) throw new Error("market account missing");
  const sol = solvePremium(acc1, COVER_YES * 1_000_000, landingNow());
  if (!sol) throw new Error("the pool cannot fill this cover");
  const buySig = await buyerClient.send.swap(pda, "usdcToYes", sol.premiumRaw, sol.minOutRaw);
  const yesAta = getAssociatedTokenAddressSync(acc1.yesMint, buyer.publicKey);
  await sleep(1500);
  const heldRaw = Number((await connection.getTokenAccountBalance(yesAta, "confirmed")).value.amount);
  console.log(`    paid ${usd(sol.premiumRaw)} mUSDC → ${usd(heldRaw)} YES  ${solscanTx(buySig)}`);
  snaps.push(await snapshot("after buy"));
  const afterBuy = snaps[snaps.length - 1];

  step(3, "Force the touched state in the throwaway store (SIMULATED touch, receipt published with sim=1)");
  const proof: TouchProof = {
    price: strike,
    source: "demo-sim",
    ts: nowSecs(),
    mark: tick.mark,
    oracle: tick.oracle,
    min: Math.min(m.minPx ?? strike, strike),
    max: m.maxPx ?? spot,
    simulated: true,
  };
  m.touch = proof;
  flushStore(true);
  const memoSig = await publishTouchProof(m, proof);
  flushStore(true);
  console.log(`    touch receipt ${memoSig ? solscanTx(memoSig) : "(memo did not land)"}`);
  if (!memoSig) throw new Error("the touch receipt did not land; the production keeper would resolve this pool NO");

  step(4, "Pull-to-par step (keeper/touch-par.ts, spec caps)");
  const accBefore = await keeperClient.fetchMarket(pda);
  if (!accBefore) throw new Error("market account missing");
  // What reaching 95% would have needed with no cap at all (not executed; context for the report).
  let needed = 0;
  {
    let lo = 0;
    let hi = 1_000_000;
    const t = landingNow();
    while (priceAfterYesBuy(accBefore, hi, t) < 0.95 && hi < 1e13) {
      lo = hi;
      hi *= 2;
    }
    for (let i = 0; i < 40 && hi - lo > 1000; i++) {
      const mid = Math.floor((lo + hi) / 2);
      if (priceAfterYesBuy(accBefore, mid, t) >= 0.95) hi = mid;
      else lo = mid;
    }
    needed = hi;
  }
  const par = await pullToPar(m, { acceptSimulatedTouch: true, enabled: true });
  let parSig: string | null = null;
  if (par.kind === "skip") {
    console.log(`    no par trade: ${par.reason}`);
  } else {
    parSig = par.record.sig ?? null;
    console.log(
      `    ${par.kind}: ${usd(par.plan.usdcInRaw)} mUSDC (cap ${usd(par.plan.capRaw)}, ${par.plan.capBinding ? "cap binding" : "target reached"}) · planned price ${(par.plan.priceBefore * 100).toFixed(2)}% → ${(par.plan.priceAfter * 100).toFixed(2)}%  ${parSig ? solscanTx(parSig) : par.record.error}`,
    );
  }
  console.log(`    reaching 95% with no cap would have needed ${usd(needed)} mUSDC (not executed)`);
  const again = await pullToPar(m, { acceptSimulatedTouch: true, enabled: true });
  console.log(`    a second call: ${again.kind === "skip" ? `skip (${again.reason})` : "TRADED AGAIN — idempotency broken"}`);
  await sleep(1500);
  snaps.push(await snapshot("after par"));
  const afterPar = snaps[snaps.length - 1];

  step(5, "Holder sells all of its cover back (yesToUsdc, 1% slippage floor)");
  const accSell = await buyerClient.fetchMarket(pda);
  if (!accSell) throw new Error("market account missing");
  const exitQ = quoteExit(accSell, heldRaw, landingNow());
  const sellSig = await buyerClient.send.swap(pda, "yesToUsdc", heldRaw, exitQ.minOutRaw);
  console.log(`    quoted ${usd(exitQ.outRaw)} (floor ${usd(exitQ.minOutRaw)})  ${solscanTx(sellSig)}`);
  await sleep(1500);
  snaps.push(await snapshot("after sale"));

  step(6, "Wait for endTs, resolve YES, claim the keeper's residuals and winnings");
  for (;;) {
    const left = m.endTs - nowSecs();
    if (left < -2) break;
    process.stdout.write(`\r    ${Math.max(0, left)}s to endTs   `);
    await sleep(Math.min(10_000, Math.max(1000, (left + 3) * 1000)));
  }
  let outcome = "";
  for (let i = 0; i < 20 && !m.resolved; i++) {
    outcome = await resolveIfDue(m, nowSecs()).catch((e: Error) => `error: ${e.message.slice(0, 80)}`);
    if (!m.resolved) await sleep(3000);
  }
  flushStore(true);
  if (!m.resolved) throw new Error("could not resolve the pool");
  console.log(`\n    resolved ${m.resolved.side.toUpperCase()} (${outcome})${m.resolved.sig ? `  ${solscanTx(m.resolved.sig)}` : " by the production keeper (same key)"}`);
  await sleep(3000);
  m.residualsClaimed = false;
  await retry("recycle seed", () => recycleSeed(m));
  flushStore(true);
  await sleep(4000);
  snaps.push(await retry("settled snapshot", () => snapshot("settled")));

  step(7, "Keeper USDC flows from every transaction on the pool");
  const sigs = await retry("pool signatures", () => connection.getSignaturesForAddress(pda, { limit: 100 }, "confirmed"));
  const flows: { sig: string; keeperDelta: number; holderDelta: number }[] = [];
  const holderAta = getAssociatedTokenAddressSync(usdcMint, buyer.publicKey).toBase58();
  const deltaOf = (tx: ParsedTransactionWithMeta, owner: string, ata: string): number => {
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
    const idx = keys.indexOf(ata);
    if (idx < 0) return 0;
    const pick = (list: TokenBalance[] | null | undefined) =>
      Number((list ?? []).find((b) => b.accountIndex === idx && b.mint === usdcMint.toBase58() && b.owner === owner)?.uiTokenAmount.amount ?? "0");
    return pick(tx.meta?.postTokenBalances) - pick(tx.meta?.preTokenBalances);
  };
  for (const s of sigs.reverse()) {
    if (s.err) continue;
    let tx: ParsedTransactionWithMeta | null = null;
    for (let i = 0; i < 4 && !tx; i++) {
      tx = await connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      if (!tx) await sleep(800 * (i + 1));
    }
    if (!tx) throw new Error(`could not read ${s.signature}`);
    flows.push({ sig: s.signature, keeperDelta: deltaOf(tx, keeper.toBase58(), keeperUsdcAta.toBase58()), holderDelta: deltaOf(tx, buyer.publicKey.toBase58(), holderAta) });
  }
  for (const f of flows) console.log(`    ${f.sig.slice(0, 12)}…  keeper ${f.keeperDelta >= 0 ? "+" : ""}${usd(f.keeperDelta)}  holder ${f.holderDelta >= 0 ? "+" : ""}${usd(f.holderDelta)}`);
  const at = (sig: string | null) => flows.find((f) => f.sig === sig);
  const keeperNetRaw = flows.reduce((a, f) => a + f.keeperDelta, 0);
  const creatorFeeOnBuy = at(buySig)?.keeperDelta ?? 0;
  const seedDelta = at(createSig)?.keeperDelta ?? -PROBE_SEED_USDC * 1_000_000;
  // Without the pull-to-par step and the early sale, the holder claims its YES at $1 and the keeper,
  // the only underwriter, takes the rest of the vault: seed out, its fee share in, vault less payout back.
  const baselineRaw = seedDelta + creatorFeeOnBuy + (afterBuy.vaultRaw - heldRaw);
  const changeRaw = keeperNetRaw - baselineRaw;
  const proceedsRaw = at(sellSig)?.holderDelta ?? 0;

  const proceedsFrac = proceedsRaw / heldRaw;
  const keeperChangeFrac = changeRaw / heldRaw;
  const invariantOk = snaps.every((s) => s.i1 && s.i1Reserves && s.i1Strict !== false);
  const resolvedYes = m.resolved.side === "yes";
  const pass = proceedsFrac >= 0.9 && keeperChangeFrac >= -0.02 && invariantOk && resolvedYes;

  step(8, "Return the test wallet's mUSDC to the keeper");
  let returned = "(not returned)";
  try {
    const r = await returnTestFunds({ connection, from: buyer, to: keeper, mint: usdcMint, keepUsdc: 0 });
    returned = `${r.sentUsdc.toFixed(2)} mUSDC${r.sig ? ` ${r.sig}` : ` (${r.note})`}`;
  } catch (e) {
    returned = `NOTE: ${(e as Error).message}`;
  }
  console.log(`    ${returned}`);
  const kb1 = await retry("keeper balances", () => keeperBalances());

  const result = {
    started,
    pass,
    market: pda.toBase58(),
    name,
    seedUsdc: PROBE_SEED_USDC,
    initialPriceBps: priceBps,
    payoutUsdc: heldRaw / 1e6,
    premiumUsdc: sol.premiumRaw / 1e6,
    priceBeforePar: afterBuy.price,
    priceAfterPar: afterPar.price,
    priceAfterSale: snaps[snaps.length - 2].price,
    parSpentUsdc: par.kind === "skip" ? 0 : par.plan.usdcInRaw / 1e6,
    parCapUsdc: par.kind === "skip" ? null : par.plan.capRaw / 1e6,
    parCapBinding: par.kind === "skip" ? null : par.plan.capBinding,
    parSkipReason: par.kind === "skip" ? par.reason : null,
    neededFor95Usdc: needed / 1e6,
    secondCall: again.kind === "skip" ? again.reason : "traded",
    proceedsUsdc: proceedsRaw / 1e6,
    proceedsFracOfPayout: proceedsFrac,
    keeperNetPoolUsdc: keeperNetRaw / 1e6,
    keeperBaselineUsdc: baselineRaw / 1e6,
    keeperChangeFromParUsdc: changeRaw / 1e6,
    keeperChangeFracOfPayout: keeperChangeFrac,
    resolved: m.resolved.side,
    invariantOk,
    snaps,
    sigs: { create: createSig, fund: fundSig, buy: buySig, touchMemo: memoSig, par: parSig, sell: sellSig, resolve: m.resolved.sig },
    keeperSol: { before: kb0.sol, after: kb1.sol },
    keeperUsdc: { before: kb0.usdc, after: kb1.usdc },
  };
  console.log("\nRECAP");
  console.log(`    pool price   ${((afterBuy.price ?? 0) * 100).toFixed(2)}% before the par step → ${((afterPar.price ?? 0) * 100).toFixed(2)}% after`);
  console.log(`    holder       sold ${usd(heldRaw)} YES for ${usd(proceedsRaw)} mUSDC = ${(proceedsFrac * 100).toFixed(1)}% of the payout (pass ≥ 90%)`);
  console.log(`    keeper       pool net ${usd(keeperNetRaw)} vs ${usd(baselineRaw)} without par/early sale → change ${usd(changeRaw)} = ${(keeperChangeFrac * 100).toFixed(2)}% of payout (pass ≥ −2%)`);
  console.log(`    invariant    ${invariantOk ? "held at every step" : "FAILED"} · resolved ${m.resolved.side.toUpperCase()}`);
  console.log(`    keeper SOL   ${kb0.sol.toFixed(4)} → ${kb1.sol.toFixed(4)}`);
  console.log(`\nV7_RESULT ${JSON.stringify(result)}`);
  console.log(`\n${pass ? "V7 PASS" : "V7 FAIL"}`);
  try {
    fs.unlinkSync(PROBE_STORE);
  } catch {
    // already gone
  }
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error("\nPROBE V7 ERROR:", e instanceof Error ? e.message : e);
  process.exit(2);
});

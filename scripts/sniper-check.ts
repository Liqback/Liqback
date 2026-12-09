/**
 * D3 (REAL_MONEY_TEST_PLAN §1.1): nobody can buy cover from a pool after it is touched.
 *
 *   npx tsx scripts/sniper-check.ts
 *
 * Hold the devnet test lock while it runs (one devnet run at a time), as for `npm run smoke`.
 * The keeper runs in-process, with its own store file, on a fresh 5m demo pool:
 *   1. buyer A buys cover; sniper B's swap is simulated against the open pool (it would fill)
 *   2. the demo wick records a touch, and the keeper withdraws its liquidity at once
 *   3. B sends a real swap 1 s, 5 s and 30 s after the touch, preflight off so each lands on
 *      chain: every one must fail with InsufficientLiquidity (6004)
 *   4. the withdraw landed before B's swaps and before the touch receipt, and the keeper holds
 *      no LP shares in the pool
 *   5. a $50 LP deposit into the pulled pool is simulated (the judge path makes one)
 *   6. the keeper resolves the pool YES, A claims, and recycleSeed ends with nothing to retry
 *   7. A and B hand their mUSDC back to the keeper
 * Every signature is printed. A and B come from the keeper's test-wallet family, so the run
 * stays out of traction. Nothing here is stubbed.
 */
import "../keeper/load-env";
import path from "node:path";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type Keypair,
  type TransactionError,
  type TransactionInstruction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { findOrCreateMarket, simulateWick, sponsorGas, tick } from "../keeper/core";
import { chain, keeperBalances } from "../keeper/chain";
import { keeperEnv } from "../keeper/env";
import { OPERATOR } from "../keeper/limits";
import { pullPrepared, recycleSteps } from "../keeper/pull";
import { recycleSeed } from "../keeper/resolver";
import { flushStore, loadStore } from "../keeper/store";
import { getTick } from "../src/lib/adapters/price";
import { DEMO_PRESET, liqPriceIsolated } from "../src/lib/engine/liq";
import { landingNow, quoteCover } from "../src/lib/engine/quote";
import { createBurnerClient, fundBurner, getBalances } from "../src/lib/pmamm-kit/burner";
import { solscanTx } from "../src/lib/config";
import { returnTestFunds } from "./lib/return-funds";
import { freshTestWallet } from "./lib/test-wallet";

// Before anything reads the keeper's settings (none of the imports above does): this run keeps
// its own store file, inside this checkout. main() checks it took.
const STORE = path.resolve(".data/sniper-check-store.json");
process.env.KEEPER_STORE_PATH = STORE;

const INSUFFICIENT_LIQUIDITY = 6004;
const SNIPE_AFTER_MS = [1_000, 5_000, 30_000];
const SNIPE_USDC = 20;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (n: number | string, msg: string) => console.log(`\n[${n}] ${msg}`);
const fails: string[] = [];
/** Returns A's and B's mUSDC to the keeper; set once both are funded. */
let handBack: (() => Promise<void>) | null = null;
/**
 * A devnet connect timeout inside web3.js's confirm logic (a status check it starts without a
 * handler) killed run 5 on 5 Dec half-way through. Such a rejection is logged and the run goes
 * on; the checks decide the verdict.
 */
const stray: string[] = [];
process.on("unhandledRejection", (e) => {
  const msg = (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/gi, "[url]").slice(0, 160);
  stray.push(msg);
  console.log(`    NOTE  unhandled RPC rejection, run continues: ${msg}`);
});
function check(ok: boolean, what: string): boolean {
  console.log(`    ${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) fails.push(what);
  return ok;
}

/** The custom program error in a transaction error, or null. */
function customCode(err: TransactionError | null | undefined): number | null {
  if (!err || typeof err !== "object" || !("InstructionError" in err)) return null;
  const inner = (err as { InstructionError: [number, unknown] }).InstructionError[1];
  return inner && typeof inner === "object" && "Custom" in inner ? Number((inner as { Custom: number }).Custom) : null;
}

type Blockhash = { blockhash: string; lastValidBlockHeight: number };

async function v0(connection: Connection, payer: Keypair, ixs: TransactionInstruction[], recent?: Blockhash) {
  const { blockhash, lastValidBlockHeight } = recent ?? (await connection.getLatestBlockhash("confirmed"));
  const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([payer]);
  return { tx, blockhash, lastValidBlockHeight };
}

async function simulate(connection: Connection, payer: Keypair, ixs: TransactionInstruction[]) {
  const { tx } = await v0(connection, payer, ixs);
  const r = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  return { err: r.value.err, logs: r.value.logs ?? [], units: r.value.unitsConsumed ?? null };
}

/** Where a landed transaction is: its slot, error and compute. Retries while the RPC catches up. */
async function landed(connection: Connection, sig: string) {
  for (let i = 0; i < 20; i++) {
    const t = await connection
      .getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
      .catch(() => null);
    if (t) return { slot: t.slot, err: t.meta?.err ?? null, units: t.meta?.computeUnitsConsumed ?? null, fee: t.meta?.fee ?? null, logs: t.meta?.logMessages ?? [] };
    await sleep(1500);
  }
  return null;
}

/**
 * Send with preflight off, so a swap the program refuses still lands (and pays its fee) on chain.
 * A sniper signs with a blockhash it fetched beforehand, so its shot costs one send, as the keeper's pull does.
 */
async function sendLanding(connection: Connection, payer: Keypair, ixs: TransactionInstruction[], recent?: Blockhash): Promise<string> {
  const { tx, blockhash, lastValidBlockHeight } = await v0(connection, payer, ixs, recent);
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed").catch(() => null);
  return sig;
}

async function fund(connection: Connection, w: Keypair, label: string) {
  const f = await fundBurner(connection, w.publicKey);
  if (!f.funded) throw new Error(`faucet for ${label}: ${f.reason}`);
  let b = await getBalances(connection, w.publicKey);
  if (b.sol < 0.003) {
    const gas = await sponsorGas(w.publicKey.toBase58(), OPERATOR);
    if (!gas.ok) throw new Error(`fee sponsorship for ${label}: ${gas.error}`);
    b = await getBalances(connection, w.publicKey);
  }
  console.log(`    ${label} ${w.publicKey.toBase58()}  ${b.sol} SOL · ${b.usdc} mUSDC`);
  return b;
}

async function main() {
  const env = keeperEnv();
  if (path.resolve(env.storePath) !== STORE) throw new Error("the keeper settings were read before this run could point the store at its own file");
  if (!env.keypair) throw new Error("KEEPER_SECRET_KEY is not set");
  const keeper = env.keypair.publicKey;
  const connection = new Connection(env.rpcUrl, "confirmed");
  const sigs: Record<string, string> = {};

  step(1, "Keeper wallet");
  const k0 = await keeperBalances();
  console.log(`    ${keeper.toBase58()}  ${k0.sol.toFixed(4)} SOL · ${k0.usdc.toFixed(2)} mUSDC`);

  step(2, "A fresh 5m demo pool (keeper signs)");
  const t = await getTick("SOL");
  if (!t) throw new Error("no Phoenix price");
  const liq = liqPriceIsolated(DEMO_PRESET.side, t.mark, DEMO_PRESET.leverage);
  const found = await findOrCreateMarket({ symbol: "SOL", side: "long", liqPrice: liq, duration: "5m", demo: true }, OPERATOR);
  if (!found.ok) throw new Error(found.error);
  const m = found.market;
  const pda = new PublicKey(m.pda);
  console.log(`    ${m.name}  ${found.created ? "created" : "joined"}  ${m.pda}`);
  if (m.createSig) sigs.create = m.createSig;

  step(3, "Buyer A and sniper B, from the keeper's test-wallet family");
  const { wallet: buyer, index: ia } = await freshTestWallet(connection, env.keypair.secretKey);
  let pick = await freshTestWallet(connection, env.keypair.secretKey);
  while (pick.index === ia) pick = await freshTestWallet(connection, env.keypair.secretKey);
  const sniper = pick.wallet;
  console.log(`    test wallets #${ia} (A) and #${pick.index} (B)`);
  // Step 11, and also what a run that dies part-way does on its way out.
  handBack = async () => {
    for (const [label, from] of [["A", buyer], ["B", sniper]] as const) {
      try {
        const r = await returnTestFunds({ connection, from, to: keeper, mint: new PublicKey(env.usdcMint), keepUsdc: 0 });
        console.log(`    ${label}: ${r.sentUsdc.toFixed(2)} mUSDC${r.sig ? `  ${r.sig}` : `  (${r.note})`}`);
        if (r.sig) sigs[`return${label}`] = r.sig;
      } catch (e) {
        console.log(`    ${label}: NOTE ${(e as Error).message.replace(/https?:\/\/\S+/gi, "[url]")}`);
      }
    }
    handBack = null;
  };
  const a0 = await fund(connection, buyer, "A");
  await fund(connection, sniper, "B");

  step(4, "A buys cover");
  const clientA = createBurnerClient(connection, buyer);
  const account = await clientA.fetchMarket(pda);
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
  sigs.buyA = await clientA.send.swap(pda, "usdcToYes", q.premiumRaw, q.minOutRaw);
  const yesA = Number((await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(account.yesMint, buyer.publicKey), "confirmed")).value.amount) / 1e6;
  console.log(`    paid $${q.premiumUsdc.toFixed(2)} → ${yesA.toFixed(6)} YES  ${solscanTx(sigs.buyA)}`);

  step(5, "B's swap, built now; simulated against the open pool");
  const clientB = createBurnerClient(connection, sniper);
  const lp0 = await chain().client.fetchLpPosition(pda, keeper);
  const live = await clientB.fetchMarket(pda);
  check(Boolean(lp0 && live && lp0.shares.toString() === live.totalLpShares.toString()), `the keeper is the pool's only LP (${lp0?.shares.toString()} of ${live?.totalLpShares.toString()} shares)`);
  const B = sniper.publicKey;
  const snipeIxs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    createAssociatedTokenAccountIdempotentInstruction(B, getAssociatedTokenAddressSync(account.yesMint, B), B, account.yesMint),
    createAssociatedTokenAccountIdempotentInstruction(B, getAssociatedTokenAddressSync(account.noMint, B), B, account.noMint),
    await clientB.ix.swap({
      signer: B,
      market: pda,
      direction: "usdcToYes",
      amountIn: SNIPE_USDC * 1_000_000,
      minOutput: 1,
      creatorAuthority: account.authority,
      collateralMint: account.collateralMint,
    }),
  ];
  const control = await simulate(connection, sniper, snipeIxs);
  check(control.err == null, `before the touch B's $${SNIPE_USDC} swap would fill (simulated${control.err ? `: ${JSON.stringify(control.err)}` : ""})`);

  step(6, "One live keeper tick, then the demo wick; B fires 1 s, 5 s and 30 s after the touch");
  // A live keeper prepares a few pools' withdraws per tick; tick until it has reached this one.
  for (let i = 0; i < 5; i++) {
    await tick();
    if (pullPrepared(m.pda)) break;
  }
  console.log(`    keeper's withdraw prepared before the touch:${pullPrepared(m.pda) ? "yes" : "no (the touch reads shares first)"}`);
  const sniperBlockhash = await connection.getLatestBlockhash("confirmed");
  const wick = simulateWick(m.pda, OPERATOR);
  let touchMs = 0;
  for (let i = 0; i < 1500 && !touchMs; i++) {
    if (loadStore().markets[m.pda]?.touch) touchMs = Date.now();
    else await sleep(10);
  }
  if (!touchMs) throw new Error("the wick recorded no touch");
  const shots = SNIPE_AFTER_MS.map(async (after, i) => {
    // Each shot's compute limit differs by a unit, so the three signatures differ under one blockhash.
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 - i }), ...snipeIxs.slice(1)];
    await sleep(Math.max(0, touchMs + after - Date.now()));
    const sentMs = Date.now();
    // A send the RPC drops (429, a reset) is sent again once; a shot never sent is a failed check, not a crash.
    for (let tries = 0; ; tries++) {
      try {
        return { after, sentMs, sig: await sendLanding(connection, sniper, ixs, sniperBlockhash), error: null };
      } catch (e) {
        if (tries >= 1) return { after, sentMs, sig: null, error: (e as Error).message.replace(/https?:\/\/\S+/gi, "[url]").slice(0, 120) };
        await sleep(300);
      }
    }
  });
  const sim = await wick;
  if (!sim.ok) throw new Error(sim.error);
  const pulledMs = Date.now();
  const stored = loadStore().markets[m.pda];
  console.log(`    touch @ ${sim.proof.price} (${sim.proof.source}); simulateWick answered ${pulledMs - touchMs} ms after the touch`);
  check(stored.pull?.state === "landed" && Boolean(stored.pull.withdrawSig), `the keeper's withdraw landed (${stored.pull?.state})`);
  if (stored.pull?.withdrawSig) sigs.withdraw = stored.pull.withdrawSig;
  const shotResults = await Promise.all(shots);

  step(7, "Where everything landed");
  const w = sigs.withdraw ? await landed(connection, sigs.withdraw) : null;
  if (w) console.log(`    withdraw  slot ${w.slot}  ${w.units} CU  fee ${w.fee} lamports  ${solscanTx(sigs.withdraw)}`);
  for (let i = 0; i < 30 && stored.pull?.redeemedUsdc == null; i++) {
    await sleep(2000);
    await tick();
  }
  if (stored.pull?.redeemSig) {
    sigs.redeem = stored.pull.redeemSig;
    console.log(`    redeem    ${stored.pull.redeemedUsdc} YES+NO pairs → mUSDC  ${solscanTx(sigs.redeem)}`);
  }
  for (const s of shotResults) {
    if (!s.sig) {
      check(false, `B's swap ${s.after / 1000} s after the touch was sent (${s.error})`);
      continue;
    }
    sigs[`snipe+${s.after / 1000}s`] = s.sig;
    const r = await landed(connection, s.sig);
    const code = customCode(r?.err);
    console.log(`    B +${s.after / 1000}s (sent ${s.sentMs - touchMs} ms after the touch)  slot ${r?.slot ?? "?"}  ${r?.err ? JSON.stringify(r.err) : "no error"}  ${solscanTx(s.sig)}`);
    check(code === INSUFFICIENT_LIQUIDITY, `B's swap ${s.after / 1000} s after the touch failed with InsufficientLiquidity (${code ?? "none"})`);
    if (w && r) check(r.slot > w.slot, `B's swap at +${s.after / 1000}s landed after the withdraw (slot ${r.slot} > ${w.slot})`);
  }
  const lp1 = await chain().client.fetchLpPosition(pda, keeper);
  check(lp1 == null || lp1.shares.isZero(),`the keeper holds no LP shares in the pool (${lp1?.shares.toString() ?? "none"})`);
  const yesB = await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(account.yesMint, B), "confirmed").then((b) => Number(b.value.amount)).catch(() => 0);
  check(yesB === 0, `B holds no YES (${yesB})`);

  for (let i = 0; i < 30 && !loadStore().markets[m.pda].touch?.memoSig; i++) {
    await sleep(2000);
    await tick();
  }
  const memoSig = loadStore().markets[m.pda].touch?.memoSig;
  if (memoSig) {
    sigs.receipt = memoSig;
    const r = await landed(connection, memoSig);
    console.log(`    receipt   slot ${r?.slot ?? "?"}  ${solscanTx(memoSig)}`);
    if (w && r) check(r.slot > w.slot, `the touch receipt landed after the withdraw (slot ${r.slot} > ${w.slot})`);
  } else {
    check(false, "the touch receipt was published");
  }

  step(8, "Judge path: a $50 LP deposit into the pulled pool (simulated)");
  const depositIxs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    await clientB.ix.depositLiquidity({ signer: B, market: pda, amount: 50_000_000, collateralMint: account.collateralMint }),
  ];
  const dep = await simulate(connection, sniper, depositIxs);
  console.log(`    ${dep.err ? `refused: ${JSON.stringify(dep.err)}` : `would land (${dep.units} CU)`}`);
  if (dep.err) console.log(dep.logs.slice(-6).map((l) => `      ${l}`).join("\n"));

  step(9, "Keeper ticks until it has resolved the pool");
  for (;;) {
    const r = await tick();
    const sm = loadStore().markets[m.pda];
    if (sm?.resolved) {
      console.log(`\n    resolved ${sm.resolved.side.toUpperCase()}${sm.resolved.sig ? `  ${solscanTx(sm.resolved.sig)}` : ""}`);
      break;
    }
    const left = m.endTs - Math.floor(Date.now() / 1000);
    process.stdout.write(`\r    ${left > 0 ? `${left}s to endTs` : "resolving…"}  ${r.error ?? ""}      `);
    await sleep(env.pollMs);
  }
  for (let i = 0; i < 30 && !loadStore().markets[m.pda].resolved?.sig; i++) {
    await sleep(env.pollMs * 2);
    await tick();
  }
  const sm = loadStore().markets[m.pda];
  if (sm.resolved?.sig) sigs.resolve = sm.resolved.sig;
  check(sm.resolved?.side === "yes", `the pool resolved YES (${sm.resolved?.side})`);

  step(10, "A claims; recycleSeed after the pull");
  if (sm.resolved?.side === "yes") {
    sigs.claimA = await clientA.send.claimWinnings(pda);
    console.log(`    A claimed  ${solscanTx(sigs.claimA)}`);
  }
  await sleep(1500);
  const a1 = await getBalances(connection, buyer.publicKey);
  const expected = sm.resolved?.side === "yes" ? yesA - q.premiumUsdc : -q.premiumUsdc;
  check(Math.abs(a1.usdc - a0.usdc - expected) < 0.01, `A's mUSDC ${a0.usdc.toFixed(2)} → ${a1.usdc.toFixed(2)} (expected ${expected >= 0 ? "+" : ""}${expected.toFixed(2)})`);
  const steps = await recycleSteps(sm);
  console.log(`    recycleSeed still has to: ${steps.length ? steps.join(", ") : "nothing"}`);
  if (!sm.residualsClaimed) await recycleSeed(sm);
  flushStore(true);
  check(sm.residualsClaimed === true, "recycleSeed marked the pool done (no retry loop)");

  step(11, "A and B hand their mUSDC back to the keeper");
  await handBack?.();

  const k1 = await keeperBalances();
  console.log("\nRECAP");
  console.log(`    pool          ${m.name}  ${m.pda}`);
  for (const [k, v] of Object.entries(sigs)) console.log(`    ${k.padEnd(13)} ${v}`);
  console.log(`    LP deposit    ${dep.err ? `refused in simulation: ${JSON.stringify(dep.err)}` : "would land (simulated)"}`);
  console.log(`    keeper        ${k0.sol.toFixed(4)} → ${k1.sol.toFixed(4)} SOL · ${k0.usdc.toFixed(2)} → ${k1.usdc.toFixed(2)} mUSDC`);
  if (stray.length) console.log(`    stray RPC     ${stray.length} unhandled rejection(s) logged above`);
  console.log(`\n${fails.length === 0 ? "D3 GREEN" : `D3 FAILED (${fails.length}): ${fails.join("; ")}`}`);
  process.exit(fails.length === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("\nD3 FAILED:", e instanceof Error ? e.message.replace(/https?:\/\/\S+/gi, "[url]") : e);
  if (fails.length) console.error(`    failed checks before that: ${fails.join("; ")}`);
  if (handBack) {
    console.error("    handing A's and B's mUSDC back to the keeper");
    await handBack().catch(() => undefined);
  }
  process.exit(1);
});

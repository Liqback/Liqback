/**
 * npm run smoke
 *
 * End-to-end devnet loop through the SAME code paths the app uses:
 *   keeper opens a 5m demo cover pool → a fresh buyer wallet (faucet-funded)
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
 *
 * Takes ~6 minutes (the on-chain minimum market duration is 300 s).
 * Pass --no-wick to let the pool expire untouched (resolves NO).
 */
import "../keeper/load-env";
import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { findOrCreateMarket, simulateWick, sponsorGas, tick } from "../keeper/core";
import { OPERATOR } from "../keeper/limits";
import { returnTestFunds } from "./lib/return-funds";
import { freshTestWallet } from "./lib/test-wallet";
import { keeperEnv } from "../keeper/env";
import { keeperBalances } from "../keeper/chain";
import { resolveFromLogs } from "../keeper/resolve-log";
import { loadStore } from "../keeper/store";
import { judgeWindow, windowMinutes } from "../keeper/coverage";
import { fetchCandles } from "../keeper/watcher";
import { fetchMarketsMeta, fetchStats, fetchTraderState, parseTraderState } from "../src/lib/adapters/phoenix";
import { getTick } from "../src/lib/adapters/price";
import { DEMO_PRESET, liqPriceIsolated } from "../src/lib/engine/liq";
import { landingNow, quoteCover } from "../src/lib/engine/quote";
import { createBurnerClient, fundBurner, getBalances } from "../src/lib/pmamm-kit/burner";
import { solscanTx } from "../src/lib/config";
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

/** Drop the in-memory store so the next loadStore() reads the file, as a restarted keeper would. */
function simulateRestart() {
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
}

async function main() {
  const wick = !process.argv.includes("--no-wick");
  const env = keeperEnv();
  if (!env.keypair) throw new Error("KEEPER_SECRET_KEY is not set. Run `npm run keeper:keygen`.");
  const connection = new Connection(env.rpcUrl, "confirmed");

  step(1, "Keeper wallet");
  const kb = await keeperBalances();
  console.log(`    ${env.keypair.publicKey.toBase58()}  ${kb.sol.toFixed(4)} SOL · ${kb.usdc.toFixed(2)} mUSDC`);

  step(2, "Live Phoenix price → 25x Long SOL demo position");
  const t = await getTick("SOL");
  if (!t) throw new Error("no Phoenix price");
  const liq = liqPriceIsolated(DEMO_PRESET.side, t.mark, DEMO_PRESET.leverage);
  console.log(`    mark ${t.mark} · oracle ${t.oracle} · liq ${liq.toFixed(4)}`);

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
  const found = await findOrCreateMarket({ symbol: "SOL", side: "long", liqPrice: liq, duration: "5m", demo: true }, OPERATOR);
  if (!found.ok) throw new Error(found.error);
  const m = found.market;
  console.log(`    ${m.name}  ${found.created ? "created" : "joined"}  ${m.pda}`);
  if (m.createSig) console.log(`    ${solscanTx(m.createSig)}`);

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

  step(4, "Fresh buyer wallet, funded by the Predict faucet");
  // Never used before, like a first-time visitor's, but taken from the test family the keeper
  // derives from its own key, so this run does not show up as a wallet and a policy in traction.
  if (!env.keypair) throw new Error("KEEPER_SECRET_KEY is not set");
  const { wallet: buyer, index: buyerIndex } = await freshTestWallet(connection, env.keypair.secretKey);
  console.log(`    test wallet #${buyerIndex} of the keeper's family (left out of traction)`);
  const fund = await fundBurner(connection, buyer.publicKey);
  if (!fund.funded) throw new Error(`faucet: ${fund.reason}`);
  let b0 = await getBalances(connection, buyer.publicKey);
  if (b0.sol < 0.003) {
    // The faucet's SOL drip is off: the keeper sponsors the buyer's fees, as in the app.
    const gas = await sponsorGas(buyer.publicKey.toBase58());
    if (!gas.ok) throw new Error(`fee sponsorship: ${gas.error}`);
    console.log(`    faucet sent no SOL → keeper sponsored fees${gas.sig ? `  ${solscanTx(gas.sig)}` : ""}`);
    b0 = await getBalances(connection, buyer.publicKey);
  }
  console.log(`    ${buyer.publicKey.toBase58()}  ${b0.sol} SOL · ${b0.usdc} mUSDC`);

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
  console.log(
    `    pay $${q.premiumUsdc.toFixed(2)} (${q.premiumPctOfMargin.toFixed(2)}% of margin) → $${q.payoutUsdc.toFixed(2)} if SOL touches $${m.strike}  (${q.payoutMultiple.toFixed(1)}x, pool ${(q.poolPrice * 100).toFixed(2)}%)`,
  );
  const buySig = await client.send.swap(pda, "usdcToYes", q.premiumRaw, q.minOutRaw);
  console.log(`    AIRBAG ARMED  ${solscanTx(buySig)}`);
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

    step(6, "DEMO TOOL: simulate the wick (records a touch; cannot resolve early)");
    const sim = await simulateWick(m.pda, OPERATOR);
    if (!sim.ok) throw new Error(sim.error);
    console.log(`    touch @ ${sim.proof.price} (${sim.proof.source})  PAYOUT LOCKED`);

    step("6b", "Keeper restart mid-window: the touch and min/max are read back from disk");
    simulateRestart();
    const reloaded = loadStore().markets[m.pda];
    check(Boolean(reloaded), "the pool is in the store file");
    check(reloaded.touch?.price === sim.proof.price && reloaded.touch.simulated === true, `touch survived the restart (@ ${reloaded.touch?.price})`);
    check(
      reloaded.minPx != null && reloaded.maxPx != null && reloaded.minPx <= sim.proof.price && reloaded.maxPx >= liveMax,
      `running min/max survived the restart and include the wick (min ${reloaded.minPx} · max ${reloaded.maxPx})`,
    );
  } else {
    step(6, "No wick: letting the pool expire untouched");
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

  step(9, "Buyer returns its test mUSDC to the keeper (keeps the public demo pools deep)");
  let returned = "(not returned)";
  try {
    const r = await returnTestFunds({ connection, from: buyer, to: env.keypair.publicKey, mint: new PublicKey(env.usdcMint), keepUsdc: 0 });
    returned = `${r.sentUsdc.toFixed(2)} mUSDC${r.sig ? `  ${r.sig}` : `  (${r.note})`}`;
    console.log(`    ${returned}`);
  } catch (e) {
    console.log(`    NOTE: ${(e as Error).message}`);
  }

  const final = loadStore().markets[m.pda];
  console.log("\nRECAP");
  console.log(`    faucet        funded ${b0.usdc} mUSDC to ${buyer.publicKey.toBase58()}`);
  console.log(`    market        ${m.name}  ${m.pda}`);
  console.log(`    create sig    ${m.createSig ?? "(joined an open pool)"}`);
  console.log(`    swap sig      ${buySig}`);
  console.log(`    proof sig     ${final.touch?.memoSig ?? "(none)"}`);
  console.log(`    resolve sig   ${final.resolved?.sig ?? "(none recorded)"}  → ${final.resolved?.side.toUpperCase()}`);
  console.log(`    claim sig     ${claimSig ?? "(nothing to claim)"}`);
  console.log(`    returned      ${returned}`);
  console.log(`    wick tape     ${tapeLine}`);
  for (const l of backingLines) console.log(`    backing       ${l}`);
  console.log(`\n${ok ? "SMOKE GREEN" : "SMOKE MISMATCH"}: expected net ${expected.toFixed(2)}, got ${delta.toFixed(2)}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("\nSMOKE FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

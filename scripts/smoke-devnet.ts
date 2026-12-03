/**
 * npm run smoke
 *
 * End-to-end devnet loop through the SAME code paths the app uses:
 *   keeper opens a 5m demo cover pool → a fresh buyer wallet (faucet-funded)
 *   buys cover sized by quoteSwap → demo wick records a touch → keeper resolves
 *   YES after endTs → buyer claims $1.00 per YES.
 *
 * Takes ~6 minutes (the on-chain minimum market duration is 300 s).
 * Pass --no-wick to let the pool expire untouched (resolves NO).
 */
import "../keeper/load-env";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { findOrCreateMarket, simulateWick, sponsorGas, tick } from "../keeper/core";
import { keeperEnv } from "../keeper/env";
import { keeperBalances } from "../keeper/chain";
import { loadStore } from "../keeper/store";
import { getTick } from "../src/lib/adapters/price";
import { DEMO_PRESET, liqPriceIsolated } from "../src/lib/engine/liq";
import { landingNow, quoteCover } from "../src/lib/engine/quote";
import { createBurnerClient, fundBurner, getBalances } from "../src/lib/pmamm-kit/burner";
import { solscanTx } from "../src/lib/config";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (n: number, msg: string) => console.log(`\n[${n}] ${msg}`);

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

  step(3, "Find-or-create the 5m demo cover pool (keeper signs)");
  const found = await findOrCreateMarket({ symbol: "SOL", side: "long", liqPrice: liq, duration: "5m", demo: true });
  if (!found.ok) throw new Error(found.error);
  const m = found.market;
  console.log(`    ${m.name}  ${found.created ? "created" : "joined"}  ${m.pda}`);
  if (m.createSig) console.log(`    ${solscanTx(m.createSig)}`);

  step(4, "Fresh buyer wallet, funded by the Predict faucet");
  const buyer = Keypair.generate();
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

  if (wick) {
    step(6, "DEMO TOOL: simulate the wick (records a touch; cannot resolve early)");
    const sim = await simulateWick(m.pda);
    if (!sim.ok) throw new Error(sim.error);
    console.log(`    touch @ ${sim.proof.price} (${sim.proof.source})  PAYOUT LOCKED`);
  } else {
    step(6, "No wick: letting the pool expire untouched");
  }

  let proofMissing = false;
  step(7, "Keeper ticks until it has resolved the pool on-chain");
  for (;;) {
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

  step(8, "Buyer claims");
  const resolved = loadStore().markets[m.pda].resolved!;
  if (resolved.side === "yes") {
    const sig = await client.send.claimWinnings(pda);
    console.log(`    claimed  ${solscanTx(sig)}`);
  } else {
    console.log("    resolved NO: cover expired worthless, underwriters keep the premium");
  }
  await sleep(1500);
  const b1 = await getBalances(connection, buyer.publicKey);
  const delta = b1.usdc - b0.usdc;
  console.log(`    buyer mUSDC ${b0.usdc.toFixed(2)} → ${b1.usdc.toFixed(2)}  (${delta >= 0 ? "+" : ""}${delta.toFixed(2)})`);

  // The claim pays exactly $1.00 per YES actually held.
  const expected = resolved.side === "yes" ? yesHeld - q.premiumUsdc : -q.premiumUsdc;
  const paid = Math.abs(delta - expected) < 0.01;
  const onTarget = yesHeld >= q.payoutUsdc - 0.005;
  if (!onTarget) console.log(`    NOTE: fill ${yesHeld.toFixed(4)} YES is under the $${q.payoutUsdc.toFixed(2)} target`);
  if (proofMissing) console.log("    NOTE: the touch proof memo did not land on-chain");
  const ok = paid && onTarget && !proofMissing;
  console.log(`\n${ok ? "SMOKE GREEN" : "SMOKE MISMATCH"}: expected net ${expected.toFixed(2)}, got ${delta.toFixed(2)}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("\nSMOKE FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

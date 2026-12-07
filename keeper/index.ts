/**
 * Airbag keeper worker. Run ONE replica:  npm run keeper
 *
 * Watches Phoenix mark/oracle (and Pyth when keyed), records each cover
 * pool's running min/max, stamps a proof receipt on first touch, and resolves
 * every pool on-chain at endTs. It is the oracle adapter pm-AMM does not have.
 */
import "./load-env";
import { tick, getState } from "./core";
import { backfillPriceLog } from "./pull";
import { keeperEnv } from "./env";
import { leaseFile, leaseSelf, releaseLease } from "./lease";
import { flushStore } from "./store";
import { startServer } from "./server";
import { startTapeLoop } from "./tape";
import { startSolLog } from "./sol-log";
import { installStrayRejectionHandler } from "./stray";

// A stray RPC rejection (web3.js's confirm leaves one unhandled on a 429) must not exit the keeper mid-pass.
installStrayRejectionHandler();

async function main() {
  const env = keeperEnv();
  if (!env.keypair) {
    console.error("KEEPER_SECRET_KEY is not set. Run `npm run keeper:keygen` first.");
    process.exit(1);
  }
  const state = await getState();
  console.log(`[keeper] wallet   ${state.keeper}`);
  console.log(`[keeper] rpc      ${new URL(env.rpcUrl).host}`);
  console.log(`[keeper] pools    ${state.markets.length} known · sim ${env.demoSimEnabled ? "on" : "off"} · pyth ${state.pythEnabled ? "on" : "off"}`);
  console.log(`[keeper] lease    ${leaseFile()} as ${leaseSelf().id} (one keeper ticks at a time)`);

  startServer(Number(process.env.PORT || process.env.KEEPER_PORT || 8787));
  // The hour before this start, from Phoenix's candles, for the 60-minute move rule (in the background; never fails the start).
  void backfillPriceLog().catch(() => undefined);
  const stopTape = startTapeLoop(); // Wick Tape: Phoenix liquidation fills, every 10 min
  const stopSolLog = startSolLog(); // /safety: keeper SOL every 20 min, for its runway

  let stopping = false;
  const stop = () => {
    stopping = true;
    stopTape();
    stopSolLog();
    flushStore(true);
    releaseLease(); // a restart on this volume takes over at once instead of waiting out the TTL
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopping) {
    const started = Date.now();
    const r = await tick();
    if (!r.ok && r.error) console.error("[keeper] tick:", r.error);
    const wait = Math.max(250, env.pollMs - (Date.now() - started));
    await new Promise((res) => setTimeout(res, wait));
  }
}

main().catch((e) => {
  console.error("[keeper] fatal:", e);
  process.exit(1);
});

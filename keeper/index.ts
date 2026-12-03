/**
 * Airbag keeper worker. Run ONE replica:  npm run keeper
 *
 * Watches Phoenix mark/oracle (and Pyth when keyed), records each cover
 * pool's running min/max, stamps a proof receipt on first touch, and resolves
 * every pool on-chain at endTs. It is the oracle adapter pm-AMM does not have.
 */
import "./load-env";
import { tick, getState } from "./core";
import { keeperEnv } from "./env";
import { flushStore } from "./store";
import { startServer } from "./server";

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

  startServer(Number(process.env.PORT || process.env.KEEPER_PORT || 8787));

  let stopping = false;
  const stop = () => {
    stopping = true;
    flushStore(true);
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

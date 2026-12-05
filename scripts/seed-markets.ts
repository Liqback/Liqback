/**
 * npm run seed
 *
 * Pre-opens the judge-demo pool (SOL 25x long, 5m, demo) so the first visitor
 * never waits on createMarket. Safe to re-run: it joins a live pool if one
 * already qualifies.
 */
import "../keeper/load-env";
import { findOrCreateMarket } from "../keeper/core";
import { OPERATOR } from "../keeper/limits";
import { keeperBalances } from "../keeper/chain";
import { getTick } from "../src/lib/adapters/price";
import { DEMO_PRESET, liqPriceIsolated } from "../src/lib/engine/liq";

async function main() {
  const t = await getTick("SOL");
  if (!t) throw new Error("no Phoenix price");
  const liq = liqPriceIsolated(DEMO_PRESET.side, t.mark, DEMO_PRESET.leverage);
  const r = await findOrCreateMarket({ symbol: "SOL", side: "long", liqPrice: liq, duration: "5m", demo: true }, OPERATOR);
  if (!r.ok) throw new Error(r.error);
  console.log(`${r.created ? "created" : "already live"}: ${r.market.name}  ${r.market.pda}`);
  const b = await keeperBalances();
  console.log(`keeper: ${b.sol.toFixed(4)} SOL · ${b.usdc.toFixed(2)} mUSDC`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

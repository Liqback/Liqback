/**
 * Books the test keeper's pending top-ups into its house book now, instead of at the next 00:00 UTC
 * close: one forced test close (keeper/yield `forceClose`, marked "test" in its memo, as the smoke does
 * on its own ledger) on the e2e test keeper's own book. Never another keeper's book.
 *
 * Why: the house book starts once (genesis) from what the keeper holds then; mUSDC that arrives later
 * joins it at the next close. Every cap is taken of the book's capacity, so a test keeper whose book
 * started before its mUSDC came prices nothing until then (Dec 6: its book started at 10:06 CST with
 * 0 mUSDC, the 30,000 came at 11:04, and the e2e quotes stayed on "Pricing on pm-AMM…").
 *
 *   npm run test-keeper:close
 *
 * Run it with no e2e server up: the server's keeper holds the tick lease, and the close is refused
 * while another process holds it. It sends one memo transaction, paid by the test keeper.
 */
import "../keeper/load-env";
import path from "node:path";
import { LIVE_KEEPER, TEST_KEEPER_STORE, testKeeper, testKeeperEnv } from "./lib/test-keeper";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const kp = testKeeper();
  if (!kp) throw new Error("there is no test keeper yet (the e2e suite makes it on its first run)");
  const me = kp.publicKey.toBase58();
  if (me === LIVE_KEEPER) throw new Error("the test keeper's key is the live keeper's; refusing");
  // The environment the e2e server's in-process keeper runs with (playwright.config.ts), set before
  // anything reads it.
  Object.assign(process.env, testKeeperEnv(kp));
  const { keeperEnv } = await import("../keeper/env");
  const env = keeperEnv();
  if (env.keypair?.publicKey.toBase58() !== me) throw new Error("this would not sign as the test keeper; refusing");
  if (path.resolve(env.storePath) !== path.resolve(TEST_KEEPER_STORE)) throw new Error("this is not the test keeper's e2e store; refusing");

  const { forceClose, houseCapacityUsdc, ledgerFile, loadLedger, yieldStep, yieldStepError } = await import("../keeper/yield/epoch");
  const { yieldStateOf } = await import("../keeper/yield/ledger");
  const d = loadLedger();
  if (!d) throw new Error(yieldStepError() ?? "the test keeper's house book has not started (it starts on the keeper's first tick)");
  if (d.genesis.keeper !== me) throw new Error(`the book at ${path.basename(ledgerFile())} is not the test keeper's; refusing`);
  const pending = (): number => yieldStateOf(loadLedger()!, Math.floor(Date.now() / 1000)).pendingTopUpsUsdc ?? 0;
  console.log(`test keeper ${me}: house book ${d.bookId}`);
  console.log(`  before: capacity ${houseCapacityUsdc()} mUSDC · pending top-ups ${pending()} mUSDC`);

  // The close is refused until the book-wallet scan has caught up; a yield step scans.
  let fc: Awaited<ReturnType<typeof forceClose>> | null = null;
  for (let i = 0; !fc; i++) {
    await yieldStep();
    try {
      fc = await forceClose();
    } catch (e) {
      if (i >= 10) throw e;
      console.log(`  waiting: ${(e as Error).message}`);
      await sleep(env.pollMs * 2);
    }
  }
  const r = fc.entry.record;
  console.log(`  forced test close: epoch ${r.epoch} at ${new Date(r.closeTs * 1000).toISOString()}`);
  console.log(`  after: capacity ${houseCapacityUsdc()} mUSDC · pending top-ups ${pending()} mUSDC`);
  console.log(`  memo ${fc.memoSig ?? "not landed yet (the keeper's next yield step retries it)"}`);
}

// Exit once done: the RPC connection's websocket would keep the process open.
main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`test-keeper:close failed: ${(e as Error).message}`);
    process.exit(1);
  },
);

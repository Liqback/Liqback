/**
 * The test keeper: a devnet keeper wallet of its own for `npm run test:e2e` and `npm run smoke`, so the
 * suites never spend the live keeper's SOL (MASTER_DEV_HANDOFF §0: "No e2e against the live keeper
 * wallet, except one final pre-submission smoke"; §2 B1).
 *
 * Before this, the e2e build pointed at the hosted keeper on Fly: every sandbox pool a run opened, every
 * fee grant to its burner and the burner's fee top-up came out of the live keeper's SOL, and the smoke
 * signed with the production key itself. Now both run an in-process keeper that signs with this key:
 *
 *   - its pools have this key as their market authority, so the live keeper never sees, adopts or acts
 *     on them (keeper/chain.ts fetchKeeperMarkets filters by authority), and they never reach the live
 *     /stats or traction counts, which read only the live keeper's pools;
 *   - its store sits next to the key, under `.data/e2e/` (git-ignored; every worktree links it to the
 *     main clone's), so its settled pools carry over from run to run;
 *   - it opens no standing pools (KEEPER_STANDING_POOLS stays off), and tops its mUSDC up from Predict's
 *     faucet like any keeper.
 *
 * The key is made once, here, and never printed. It holds devnet SOL only once someone funds it from a
 * devnet faucet: nothing in this repo moves the live keeper's SOL to it.
 */
import fs from "node:fs";
import path from "node:path";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";

const ROOT = path.resolve(__dirname, "..", "..");
/** The test keeper's key, a JSON byte array. Devnet only; under the git-ignored `.data/`. */
export const TEST_KEEPER_FILE = path.join(ROOT, ".data", "e2e", "test-keeper.json");
/** The test keeper's store, so its pools and settled history persist between runs. */
export const TEST_KEEPER_STORE = path.join(ROOT, ".data", "e2e", "test-keeper-store.json");
/**
 * The live keeper (the hosted worker on Fly). A public address: no suite may sign with it, and the e2e
 * setup refuses a build whose keeper it is. Its key is only ever used by the final pre-submission smoke
 * (`npm run smoke:final`).
 */
export const LIVE_KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
/**
 * The test keeper opens pools only above the 1 SOL reserve every keeper keeps (keeper/limits.ts
 * KEEPER_MIN_SOL); a full desktop + phone run spends a few tenths of a SOL above it.
 */
export const TEST_KEEPER_MIN_SOL = 1.5;

/**
 * The house-book capacity the suite needs from the test keeper: every cap is taken of the book's
 * capital, and a pool's seed and the max payout run full only from seed / per-side share = 5,000 / 0.4
 * (keeper/limits.ts capShrink). Under it the suite's quotes come out smaller or not at all.
 */
export const TEST_KEEPER_MIN_BOOK_USDC = 12_500;

/** The test keeper's key: read from TEST_KEEPER_FILE, or made and saved there the first time. */
export function testKeeper(opts: { create?: boolean } = {}): Keypair | null {
  if (fs.existsSync(TEST_KEEPER_FILE)) {
    const raw = JSON.parse(fs.readFileSync(TEST_KEEPER_FILE, "utf8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  }
  if (!opts.create) return null;
  const kp = Keypair.generate();
  fs.mkdirSync(path.dirname(TEST_KEEPER_FILE), { recursive: true });
  // `wx`: never overwrite a key another run wrote a moment ago.
  try {
    fs.writeFileSync(TEST_KEEPER_FILE, JSON.stringify(Array.from(kp.secretKey)), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return testKeeper();
    throw e;
  }
  return kp;
}

/**
 * The environment an in-process keeper needs to run as the test keeper. NEXT_PUBLIC_KEEPER_URL is set
 * to empty, which Next.js keeps over `.env.local` (a variable already in the environment wins), so the
 * build's API routes run the keeper in-process instead of forwarding to the hosted one.
 */
export function testKeeperEnv(kp: Keypair): Record<string, string> {
  if (kp.publicKey.toBase58() === LIVE_KEEPER) throw new Error("the test keeper's key is the live keeper's: refusing");
  return {
    KEEPER_SECRET_KEY: bs58.encode(kp.secretKey),
    NEXT_PUBLIC_KEEPER_URL: "",
    KEEPER_STORE_PATH: TEST_KEEPER_STORE,
    KEEPER_STANDING_POOLS: "false",
    // As fly.toml sets it on the live devnet keeper (FINAL_SWEEP J3): the sandbox keeps selling during a
    // circuit breaker, so the sandbox specs never wait on the market. Live cover stays paused either way.
    DEMO_IN_CRISIS: "true",
    E2E_TEST_KEEPER: kp.publicKey.toBase58(),
  };
}

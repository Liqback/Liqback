import fs from "node:fs";
import path from "node:path";
import bs58 from "bs58";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { expect, test as setup } from "@playwright/test";
import { topUpTestSol } from "../scripts/lib/return-funds";
import { LIVE_KEEPER, TEST_KEEPER_MIN_SOL, testKeeper } from "../scripts/lib/test-keeper";
import { BURNER_STATE } from "./paths";
import { waitForFundedWallet } from "./helpers";

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";

const keypairFrom = (raw: string): Keypair => {
  const s = raw.trim();
  return Keypair.fromSecretKey(s.startsWith("[") ? Uint8Array.from(JSON.parse(s) as number[]) : bs58.decode(s));
};

/** The saved test burner, if an earlier run created one. */
function savedBurner(): Keypair | null {
  if (!fs.existsSync(BURNER_STATE)) return null;
  const state = JSON.parse(fs.readFileSync(BURNER_STATE, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const secret = state.origins.flatMap((o) => o.localStorage).find((e) => e.name === "airbag")?.value;
  return secret ? keypairFrom(secret) : null;
}

/**
 * One real devnet burner for the whole run. First run: the app creates the
 * keypair in the browser and the official Predict faucet funds it. Later runs
 * reuse the same wallet from `.data/e2e/burner.json` (git-ignored), so a faucet
 * rate limit cannot block the suite while the wallet still holds mUSDC.
 *
 * The keeper is the test keeper (scripts/lib/test-keeper.ts), never the live one:
 * the run stops here, before a pool or a fee grant, if the build answers with any
 * other keeper, or if the test keeper is short of devnet SOL.
 *
 * The reused wallet opens a token account for every pool it trades, which eats
 * its fee SOL over many runs; it is topped up from the test keeper before the run.
 */
setup.use({ storageState: fs.existsSync(BURNER_STATE) ? BURNER_STATE : { cookies: [], origins: [] } });
// The keeper check first; nothing after it runs when it fails.
setup.describe.configure({ mode: "serial" });

setup("the build runs the test keeper, never the live one, and it can pay for the run", async ({ request }) => {
  setup.setTimeout(120_000);
  const keeper = testKeeper();
  expect(keeper, "the test keeper's key (playwright.config.ts makes it)").not.toBeNull();
  const want = keeper!.publicKey.toBase58();
  expect(want).not.toBe(LIVE_KEEPER);
  let answered: string | null = null;
  // The first state read ticks the in-process keeper, which reads chain: give it a few tries.
  for (let i = 0; i < 10 && !answered; i++) {
    const res = await request.get("/api/keeper/state", { timeout: 60_000 });
    if (res.ok()) answered = ((await res.json()) as { keeper?: string | null }).keeper ?? null;
    if (!answered) await new Promise((r) => setTimeout(r, 3000));
  }
  expect(answered, "the build's keeper (GET /api/keeper/state)").toBe(want);
  const sol = (await new Connection(RPC, "confirmed").getBalance(keeper!.publicKey, "confirmed")) / LAMPORTS_PER_SOL;
  setup.info().annotations.push({ type: "test keeper", description: `${want} · ${sol.toFixed(4)} SOL` });
  console.log(`    test keeper ${want}: ${sol.toFixed(4)} devnet SOL`);
  expect(
    sol,
    `the test keeper ${want} holds ${sol.toFixed(4)} devnet SOL; a run needs ${TEST_KEEPER_MIN_SOL} (its 1 SOL reserve plus the pools and fee grants a run opens). ` +
      "Fund it from a devnet faucet (faucet.solana.com); never from the live keeper.",
  ).toBeGreaterThanOrEqual(TEST_KEEPER_MIN_SOL);
});

setup("a funded devnet burner wallet exists", async ({ page }) => {
  setup.setTimeout(200_000);
  const burner = savedBurner();
  const keeper = testKeeper();
  if (burner && keeper) {
    const r = await topUpTestSol({
      connection: new Connection(RPC, "confirmed"),
      from: keeper,
      to: burner.publicKey,
      minSol: 0.03,
      targetSol: 0.08,
    });
    setup.info().annotations.push({ type: "fee SOL", description: `${r.note}${r.sig ? ` · +${r.sentSol.toFixed(4)} SOL · ${r.sig}` : ""}` });
    console.log(`    test wallet fee SOL: ${r.note}${r.sig ? `, sent ${r.sentSol.toFixed(4)} SOL` : ""}`);
  }
  await page.goto("/");
  const balance = await waitForFundedWallet(page);
  fs.mkdirSync(path.dirname(BURNER_STATE), { recursive: true });
  await page.context().storageState({ path: BURNER_STATE });
  setup.info().annotations.push({ type: "burner", description: `${balance.toFixed(2)} mUSDC` });
});

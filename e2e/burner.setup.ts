import fs from "node:fs";
import path from "node:path";
import bs58 from "bs58";
import { parse } from "dotenv";
import { Connection, Keypair } from "@solana/web3.js";
import { test as setup } from "@playwright/test";
import { topUpTestSol } from "../scripts/lib/return-funds";
import { BURNER_STATE } from "./paths";
import { waitForFundedWallet } from "./helpers";

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";

const keypairFrom = (raw: string): Keypair => {
  const s = raw.trim();
  return Keypair.fromSecretKey(s.startsWith("[") ? Uint8Array.from(JSON.parse(s) as number[]) : bs58.decode(s));
};

/** The devnet keeper key, when this machine has one in `.env.local`. Never logged. */
function localKeeper(): Keypair | null {
  try {
    const raw = process.env.KEEPER_SECRET_KEY || parse(fs.readFileSync(".env.local")).KEEPER_SECRET_KEY;
    return raw && raw.trim() ? keypairFrom(raw) : null;
  } catch {
    return null;
  }
}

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
 * The reused wallet opens a token account for every pool it trades, which eats
 * its fee SOL over many runs. When the devnet keeper key is on this machine, the
 * wallet is topped up from it before the run; otherwise the app's own fee
 * sponsorship has to cover it, as it does for a real visitor.
 */
setup.use({ storageState: fs.existsSync(BURNER_STATE) ? BURNER_STATE : { cookies: [], origins: [] } });

setup("a funded devnet burner wallet exists", async ({ page }) => {
  setup.setTimeout(200_000);
  const burner = savedBurner();
  const keeper = localKeeper();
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

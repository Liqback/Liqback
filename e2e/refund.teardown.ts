import fs from "node:fs";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { expect, test as teardown } from "@playwright/test";
import { returnTestFunds } from "../scripts/lib/return-funds";
import { BURNER_STATE } from "./paths";

// Devnet constants (the same defaults the app uses with no env set).
const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
const MUSDC = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT || "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
/** The burner keeps its own faucet grant, so the next run does not need the faucet. */
const KEEP_USDC = 1000;

/**
 * Runs after every other project. The judge path wins ~$240 of test mUSDC from
 * the keeper's demo pool on each run; this sends everything above the burner's
 * original 1,000 back, so running the suite does not thin the public demo pools.
 */
teardown("test winnings go back to the keeper", async ({ request }) => {
  teardown.setTimeout(120_000);
  expect(fs.existsSync(BURNER_STATE), "burner storage state from the setup project").toBe(true);
  const state = JSON.parse(fs.readFileSync(BURNER_STATE, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const secret = state.origins.flatMap((o) => o.localStorage).find((e) => e.name === "airbag")?.value;
  expect(Boolean(secret), "the burner key is in the saved browser storage").toBe(true);
  const burner = Keypair.fromSecretKey(bs58.decode(secret as string));

  const res = await request.get("/api/keeper/state");
  expect(res.status()).toBe(200);
  const keeper = ((await res.json()) as { keeper?: string | null }).keeper;
  expect(Boolean(keeper), "keeper address").toBe(true);

  const r = await returnTestFunds({
    connection: new Connection(RPC, "confirmed"),
    from: burner,
    to: new PublicKey(keeper as string),
    mint: MUSDC,
    keepUsdc: KEEP_USDC,
  });
  teardown.info().annotations.push({ type: "returned", description: `${r.sentUsdc.toFixed(2)} mUSDC · ${r.note}${r.sig ? ` · ${r.sig}` : ""}` });
  console.log(`    returned ${r.sentUsdc.toFixed(2)} mUSDC to the keeper (${r.note})${r.sig ? `  ${r.sig}` : ""}`);
});

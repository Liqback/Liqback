/**
 * npm run keeper:keygen
 *
 * Creates a fresh DEVNET-ONLY keeper keypair (if KEEPER_SECRET_KEY is not set),
 * writes it to .env.local (git-ignored), and tops it up from Predict's devnet
 * faucet (1,000 mUSDC + a little devnet SOL, 1 claim / wallet / hour).
 *
 * The secret is never printed. Never reuse a mainnet wallet here.
 */
import "../keeper/load-env";
import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { keeperBalances } from "../keeper/chain";
import { keeperEnv, parseSecretKey } from "../keeper/env";

const ENV_FILE = ".env.local";

async function main() {
  let kp: Keypair;
  const existing = process.env.KEEPER_SECRET_KEY?.trim();
  if (existing) {
    kp = parseSecretKey(existing);
    console.log(`Using existing keeper wallet ${kp.publicKey.toBase58()}`);
  } else {
    kp = Keypair.generate();
    const line = `KEEPER_SECRET_KEY=${bs58.encode(kp.secretKey)}\n`;
    const prev = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
    const cleaned = prev.replace(/^KEEPER_SECRET_KEY=.*\r?\n?/m, "");
    fs.writeFileSync(ENV_FILE, `${cleaned}${cleaned && !cleaned.endsWith("\n") ? "\n" : ""}${line}`);
    process.env.KEEPER_SECRET_KEY = bs58.encode(kp.secretKey);
    console.log(`Created devnet keeper wallet ${kp.publicKey.toBase58()}`);
    console.log(`Secret written to ${ENV_FILE} (git-ignored). It is NOT shown here.`);
  }

  const env = keeperEnv();
  console.log(`Requesting faucet funds from ${new URL(env.faucetUrl).host} ...`);
  try {
    const res = await fetch(env.faucetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
    });
    const body = (await res.json().catch(() => ({}))) as { amount?: number; sol?: number; error?: string };
    if (res.ok) console.log(`Faucet: +${body.amount ?? 0} mUSDC, +${body.sol ?? 0} SOL`);
    else console.log(`Faucet refused (${res.status}): ${body.error ?? "try again later"}`);
  } catch (e) {
    console.log(`Faucet unreachable: ${(e as Error).message}`);
  }

  await new Promise((r) => setTimeout(r, 4000));
  const b = await keeperBalances();
  console.log(`Balance: ${b.sol.toFixed(4)} SOL · ${b.usdc.toFixed(2)} mUSDC`);
  if (b.sol < 0.3) {
    console.log(
      `\nThe keeper pays about 0.028 SOL of rent per cover pool. Top it up to 2–3 devnet SOL at\n` +
        `  https://faucet.solana.com  (wallet ${kp.publicKey.toBase58()})\n` +
        `The RPC faucet behind "solana airdrop" is closed on devnet.`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

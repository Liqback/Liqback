/**
 * Airbag's test-funds wallet, and the salt its claim limits hash IPs with: both derived from the
 * keeper's own key, the way ./test-wallets derives the smoke test's family.
 *
 * Claims (./test-funds, keeper/core.ts `sendTestFunds`) are paid out of this wallet, never out of the
 * keeper's: a claim cannot touch the keeper's SOL runway or the mUSDC it seeds pools with. There is no
 * new secret and no new setting: only the keeper can produce this key, it exists only inside the
 * keeper process, and it reveals nothing about the keeper's key (the derivation is one-way). The
 * wallet is ours, so the traction figures leave it out (./indexer `notUsers`).
 *
 * The in-process test keeper derives its own test-funds wallet from the test keeper's key, so the
 * smoke test and e2e never touch the live one.
 *
 * Devnet only, like the keeper key itself.
 */
import { createHash } from "node:crypto";
import { Keypair } from "@solana/web3.js";

const WALLET_TAG = "airbag:test-funds-wallet:v1";
const SALT_TAG = "airbag:test-funds-ip-salt:v1";

function derive(tag: string, keeperSecretKey: Uint8Array): Buffer {
  if (keeperSecretKey.length < 32) throw new RangeError("keeper secret key is too short");
  return createHash("sha256").update(tag).update(keeperSecretKey.subarray(0, 32)).digest();
}

/** The test-funds wallet derived from a keeper secret key. */
export function testFundsWallet(keeperSecretKey: Uint8Array): Keypair {
  return Keypair.fromSeed(derive(WALLET_TAG, keeperSecretKey));
}

/**
 * The secret salt the per-network claim limit hashes with (hex). The keeper's caller key is already a
 * hash of the IP, but with a public salt, which anyone can reverse by trying every IPv4 address; this
 * second, keyed hash cannot be reversed without the keeper's key.
 */
export function testFundsIpSalt(keeperSecretKey: Uint8Array): string {
  return derive(SALT_TAG, keeperSecretKey).toString("hex");
}

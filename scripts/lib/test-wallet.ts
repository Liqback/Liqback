/**
 * A never-used wallet for a test run, taken from the family the keeper derives
 * from its own key (keeper/test-wallets.ts). It is as fresh as a random keypair
 * (no SOL, no mUSDC, no history), but the keeper knows it is a test wallet and
 * leaves it out of the traction counts.
 */
import { randomInt } from "node:crypto";
import type { Connection, Keypair } from "@solana/web3.js";
import { TEST_WALLET_COUNT, testWallet } from "../../keeper/test-wallets";

export async function freshTestWallet(
  connection: Connection,
  keeperSecretKey: Uint8Array,
  tries = 12,
): Promise<{ wallet: Keypair; index: number }> {
  for (let i = 0; i < tries; i++) {
    const index = randomInt(TEST_WALLET_COUNT);
    const wallet = testWallet(keeperSecretKey, index);
    const used = await connection.getSignaturesForAddress(wallet.publicKey, { limit: 1 }, "confirmed");
    if (used.length === 0) return { wallet, index };
  }
  throw new Error(`no unused test wallet found in ${tries} tries (family of ${TEST_WALLET_COUNT})`);
}

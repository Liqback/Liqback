/**
 * Test wallets the keeper can recognise without being told about each one.
 *
 * Every smoke run buys cover from a brand-new wallet, as a first-time visitor
 * would. Counted as they were, each run added one "wallet" and one "policy" to
 * the traction bar: test activity reading as adoption.
 *
 * The fix is a fixed family of wallets derived from the keeper's own key. The
 * smoke test picks an unused member; the keeper derives the same family and
 * leaves all of it out of traction. Nobody without the keeper key can produce
 * one of these wallets, so the rule cannot be used to hide a real trader, and a
 * member's key reveals nothing about the keeper's (the derivation is one-way).
 *
 * Devnet only, like the keeper key itself.
 */
import { createHash } from "node:crypto";
import { Keypair } from "@solana/web3.js";

/** Size of the family. One member is used per smoke run. */
export const TEST_WALLET_COUNT = 512;

const TAG = "airbag:test-wallet:v1";

/** Member `index` (0 … TEST_WALLET_COUNT − 1) of the family derived from a keeper secret key. */
export function testWallet(keeperSecretKey: Uint8Array, index: number): Keypair {
  if (!Number.isInteger(index) || index < 0 || index >= TEST_WALLET_COUNT) {
    throw new RangeError(`test wallet index must be an integer from 0 to ${TEST_WALLET_COUNT - 1}`);
  }
  if (keeperSecretKey.length < 32) throw new RangeError("keeper secret key is too short");
  const seed = createHash("sha256")
    .update(TAG)
    .update(keeperSecretKey.subarray(0, 32))
    .update(`:${index}`)
    .digest();
  return Keypair.fromSeed(seed);
}

/** Addresses of the whole family, in index order. */
export function testWalletAddresses(keeperSecretKey: Uint8Array): string[] {
  return Array.from({ length: TEST_WALLET_COUNT }, (_, i) => testWallet(keeperSecretKey, i).publicKey.toBase58());
}

import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { computeTraction } from "../keeper/public";
import { TEST_WALLET_COUNT, testWallet, testWalletAddresses } from "../keeper/test-wallets";
import type { PolicyEvent } from "../src/lib/types";

// Throwaway keys made for this test only. Neither is the keeper's.
const KEEPER = Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const OTHER = Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => 200 - i));

const buy = (wallet: string, n: number): PolicyEvent => ({
  sig: `buy-${n}`,
  market: "CZfatAuEmzvw4WChHZvQVyBhNcrcbToVw15bPLTiK9AX",
  wallet,
  ts: 1_796_333_000 + n,
  kind: "buy",
  yes: 100,
  usdc: 4,
});

describe("the keeper's test-wallet family", () => {
  const family = testWalletAddresses(KEEPER.secretKey);

  it("is the same every time for the same keeper key, so the keeper and the smoke test agree", () => {
    expect(testWalletAddresses(KEEPER.secretKey)).toEqual(family);
    expect(testWallet(KEEPER.secretKey, 7).publicKey.toBase58()).toBe(family[7]);
  });

  it("has the advertised number of distinct wallets, none of them the keeper", () => {
    expect(family).toHaveLength(TEST_WALLET_COUNT);
    expect(new Set(family).size).toBe(TEST_WALLET_COUNT);
    expect(family).not.toContain(KEEPER.publicKey.toBase58());
  });

  it("belongs to one keeper only: another key derives a disjoint family", () => {
    const other = new Set(testWalletAddresses(OTHER.secretKey));
    expect(family.some((w) => other.has(w))).toBe(false);
  });

  it("gives each member a working key that does not contain the keeper's", () => {
    const member = testWallet(KEEPER.secretKey, 0);
    expect(Keypair.fromSecretKey(member.secretKey).publicKey.equals(member.publicKey)).toBe(true);
    expect(Buffer.from(member.secretKey.subarray(0, 32)).equals(Buffer.from(KEEPER.secretKey.subarray(0, 32)))).toBe(false);
  });

  it("refuses an index outside the family", () => {
    for (const bad of [-1, TEST_WALLET_COUNT, 1.5, Number.NaN]) {
      expect(() => testWallet(KEEPER.secretKey, bad)).toThrow(RangeError);
    }
    expect(() => testWallet(new Uint8Array(8), 0)).toThrow(RangeError);
  });

  it("a smoke run's purchase is not traction; a stranger's purchase still is", () => {
    const stranger = Keypair.fromSeed(Uint8Array.from({ length: 32 }, () => 9)).publicKey.toBase58();
    const events = [buy(family[311], 1), buy(family[0], 2), buy(stranger, 3)];
    const t = computeTraction(events, 5, [KEEPER.publicKey.toBase58(), ...family]);
    expect(t).toEqual({ wallets: 1, policies: 1, coverUsd: 100, volumeUsd: 4, premiumsUsd: 4, pools: 5 });
  });
});

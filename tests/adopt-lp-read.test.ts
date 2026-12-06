/**
 * The adoption read itself (keeper/chain.ts `fetchKeeperLp`), with the real SDK client and its
 * account coder over a fake connection: each pool's market and the keeper's LP position from one
 * getMultipleAccounts call, decoded as the program lays them out.
 *
 * Its first version decoded the position as "LpPosition"; the SDK's IDL spells it "lpPosition", so
 * every position that still held shares read as unseen (safe, the pool kept counting, but never
 * settled). Found against devnet on 5 Dec 2026 (13 open pools, 4 with shares); this keeps it fixed.
 */
import { afterAll, describe, expect, it } from "vitest";
import { Connection, Keypair, PublicKey, type AccountInfo } from "@solana/web3.js";
import { BN } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT } from "../src/lib/config";

const keeper = Keypair.generate();
process.env.KEEPER_SECRET_KEY = JSON.stringify(Array.from(keeper.secretKey));

const programId = new PublicKey(PM_AMM_PROGRAM_ID_DEFAULT);
const accounts = new Map<string, AccountInfo<Buffer>>();
const calls: number[] = [];
let fail: string | null = null;
const connection = {
  getMultipleAccountsInfo: async (keys: PublicKey[]) => {
    calls.push(keys.length);
    if (fail) throw new Error(fail);
    return keys.map((k) => accounts.get(k.toBase58()) ?? null);
  },
};
// A read-only client builds PDAs and decodes accounts without any network call.
const client = PmAmmClient.readOnly(new Connection("http://127.0.0.1:9"), programId, new PublicKey(DEVNET_USDC_MINT));
const g = globalThis as { __airbagChain?: unknown };
const before = g.__airbagChain;
g.__airbagChain = { connection, client, rpcUrl: "fake", rpcIndex: 0 };
afterAll(() => {
  g.__airbagChain = before;
});

const { fetchKeeperLp } = await import("../keeper/chain");

const info = (data: Buffer, owner = programId): AccountInfo<Buffer> => ({ data, owner, executable: false, lamports: 1, rentEpoch: 0 });

async function lpData(market: PublicKey, shares: bigint, owner = keeper.publicKey): Promise<Buffer> {
  return client.program.coder.accounts.encode("lpPosition", {
    owner,
    market,
    shares: new BN(shares.toString()),
    collateralDeposited: new BN(2_000_000_000),
    yesPerShareCheckpoint: new BN(0),
    noPerShareCheckpoint: new BN(0),
    bump: 255,
    excessYes: new BN(0),
    excessNo: new BN(0),
  });
}

/** A pool on chain, with the keeper's LP position as given (null: no position account). */
async function pool(lp: { shares: bigint; owner?: PublicKey } | null, marketOwner = programId): Promise<string> {
  const market = Keypair.generate().publicKey;
  accounts.set(market.toBase58(), info(Buffer.alloc(443), marketOwner));
  if (lp) accounts.set(client.lpPosition(market, keeper.publicKey).toBase58(), info(await lpData(market, lp.shares, lp.owner)));
  return market.toBase58();
}

describe("fetchKeeperLp", () => {
  it("reads shares held, an emptied position and a closed one, from the SDK's own account layout", async () => {
    const shares = 281_474_976_710_656_000_000_000n; // a real devnet position's, wider than a u64
    const held = await pool({ shares });
    const zero = await pool({ shares: 0n });
    const closed = await pool(null);
    calls.length = 0;
    // The deposit the position records (2,000 mUSDC in lpData): an adopted pool's seed (keeper/adopt.ts).
    expect(await fetchKeeperLp([held, zero, closed])).toEqual([
      { seen: true, shares, deposited: 2_000_000_000n },
      { seen: true, shares: 0n, deposited: 2_000_000_000n },
      { seen: true, shares: null },
    ]);
    // One call: each pool's market and the keeper's position side by side.
    expect(calls).toEqual([6]);
  });

  it("says nothing (unseen) for a pool the node does not show, a market owned by another program, or a position that is not the keeper's", async () => {
    const missing = Keypair.generate().publicKey;
    accounts.set(client.lpPosition(missing, keeper.publicKey).toBase58(), info(await lpData(missing, 0n)));
    const foreignMarket = await pool(null, Keypair.generate().publicKey);
    const otherOwner = await pool({ shares: 0n, owner: Keypair.generate().publicKey });
    const garbage = await pool(null);
    accounts.set(client.lpPosition(new PublicKey(garbage), keeper.publicKey).toBase58(), info(Buffer.alloc(145, 7)));
    const foreignLp = await pool(null);
    accounts.set(client.lpPosition(new PublicKey(foreignLp), keeper.publicKey).toBase58(), info(await lpData(new PublicKey(foreignLp), 0n), Keypair.generate().publicKey));
    const unseen = { seen: false, shares: null };
    expect(await fetchKeeperLp([missing.toBase58(), foreignMarket, otherOwner, garbage, foreignLp])).toEqual([unseen, unseen, unseen, unseen, unseen]);
  });

  it("reads 120 pools in three calls of at most 100 accounts, in order", async () => {
    const pdas: string[] = [];
    for (let i = 0; i < 120; i++) pdas.push(await pool(i % 3 === 0 ? null : { shares: BigInt(i) }));
    calls.length = 0;
    const reads = await fetchKeeperLp(pdas);
    expect(calls).toEqual([100, 100, 40]);
    expect(reads.map((r) => r.shares)).toEqual(pdas.map((_, i) => (i % 3 === 0 ? null : BigInt(i))));
    expect(reads.every((r) => r.seen)).toBe(true);
  });

  it("throws when the RPC cannot answer (the caller keeps every pool counted)", async () => {
    const p = await pool({ shares: 5n });
    fail = "boom: node unavailable";
    await expect(fetchKeeperLp([p])).rejects.toThrow("boom");
    fail = null;
    expect(await fetchKeeperLp([])).toEqual([]);
  });
});

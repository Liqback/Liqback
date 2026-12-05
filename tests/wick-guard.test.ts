/**
 * Block E, A3 (§1.4): the simulated-wick guard's chain read (keeper/wick-guard.ts readYesHeldByOthers).
 * The YES mint and the requester's and keeper's token accounts come back from ONE getMultipleAccounts
 * call (one slot), in the real SPL layouts; the YES held by anyone else is the supply less those two.
 * A failed or partial read throws, so the wick is refused as unavailable, never let through.
 * The public devnet RPC refuses getTokenLargestAccounts (429 on every call), so the guard never uses it.
 */
import { Keypair, PublicKey, type AccountInfo } from "@solana/web3.js";
import { ACCOUNT_SIZE, AccountLayout, AccountState, getAssociatedTokenAddressSync, MINT_SIZE, MintLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  yes: "",
  /** Every getMultipleAccountsInfo call, with the addresses it asked for. */
  calls: [] as string[][],
  /** What each address reads as; a missing entry reads as no account. */
  infos: new Map<string, unknown>(),
  /** Any other RPC method the guard calls: there must be none. */
  other: [] as string[],
  fail: false,
}));

vi.mock("../keeper/chain", () => ({
  chain: () => ({ client: { yesMint: () => new PublicKey(fake.yes) } }),
  withRpc: async (fn: (c: unknown) => Promise<unknown>) =>
    fn({
      connection: new Proxy(
        {
          getMultipleAccountsInfo: async (keys: PublicKey[]) => {
            fake.calls.push(keys.map((k) => k.toBase58()));
            if (fake.fail) throw new Error("429 Too Many Requests");
            return keys.map((k) => fake.infos.get(k.toBase58()) ?? null);
          },
        },
        {
          get(target, prop) {
            if (prop in target) return target[prop as keyof typeof target];
            if (prop === "then") return undefined;
            fake.other.push(String(prop));
            return async () => {
              throw new Error(`unexpected RPC ${String(prop)}`);
            };
          },
        },
      ),
    }),
}));

const { readYesHeldByOthers } = await import("../keeper/wick-guard");

const YES = Keypair.generate().publicKey;
const POOL = Keypair.generate().publicKey.toBase58();
const burner = Keypair.generate().publicKey;
const keeper = Keypair.generate().publicKey;

function mintInfo(supply: bigint): AccountInfo<Buffer> {
  const data = Buffer.alloc(MINT_SIZE);
  MintLayout.encode(
    { mintAuthorityOption: 1, mintAuthority: Keypair.generate().publicKey, supply, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default },
    data,
  );
  return { data, owner: TOKEN_PROGRAM_ID, lamports: 1_461_600, executable: false, rentEpoch: 0 };
}

function tokenInfo(owner: PublicKey, amount: bigint, mint = YES): AccountInfo<Buffer> {
  const data = Buffer.alloc(ACCOUNT_SIZE);
  AccountLayout.encode(
    {
      mint,
      owner,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: AccountState.Initialized,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  return { data, owner: TOKEN_PROGRAM_ID, lamports: 2_039_280, executable: false, rentEpoch: 0 };
}

const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(YES, owner).toBase58();
const holds = (owner: PublicKey, amount: bigint) => fake.infos.set(ata(owner), tokenInfo(owner, amount));
const ask = (requester: string | null = burner.toBase58()) => readYesHeldByOthers(POOL, { requester, keeper: keeper.toBase58() });

beforeEach(() => {
  fake.yes = YES.toBase58();
  fake.calls.length = 0;
  fake.other.length = 0;
  fake.infos.clear();
  fake.fail = false;
});

describe("A3: the wick guard reads the pool's YES in one call, at one slot", () => {
  it("the burner's own pool (with the keeper's 1 µ) has nobody else in it: one getMultipleAccounts call, nothing else", async () => {
    fake.infos.set(YES.toBase58(), mintInfo(5_000_001n));
    holds(burner, 5_000_000n);
    holds(keeper, 1n);
    expect(await ask()).toBe(0n);
    expect(fake.calls).toEqual([[YES.toBase58(), ata(burner), ata(keeper)]]);
    expect(fake.other).toEqual([]);
  });

  it("1 µYES anywhere else is someone else's", async () => {
    fake.infos.set(YES.toBase58(), mintInfo(5_000_002n));
    holds(burner, 5_000_000n);
    holds(keeper, 1n);
    expect(await ask()).toBe(1n);
  });

  it("an allowed wallet with no token account holds 0; a request with no wallet counts only the keeper's", async () => {
    fake.infos.set(YES.toBase58(), mintInfo(7n));
    holds(burner, 7n);
    expect(await ask()).toBe(0n);
    expect(await ask(null)).toBe(7n);
    expect(fake.calls[1]).toEqual([YES.toBase58(), ata(keeper)]);
  });

  it("a token account that is not the wallet's YES counts for nobody", async () => {
    fake.infos.set(YES.toBase58(), mintInfo(9n));
    fake.infos.set(ata(burner), tokenInfo(burner, 9n, Keypair.generate().publicKey));
    expect(await ask()).toBe(9n);
  });

  it("an RPC that refuses, or a mint that cannot be read, throws: the wick is refused as unavailable", async () => {
    fake.fail = true;
    await expect(ask()).rejects.toThrow(/429/);
    fake.fail = false;
    holds(burner, 1n);
    await expect(ask()).rejects.toThrow();
  });
});

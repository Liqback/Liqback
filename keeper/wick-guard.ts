/**
 * DEMO TOOL guard (REAL_MONEY_TEST_PLAN.md §1.4, attack A3). The simulated wick makes every YES holder
 * of a demo pool a winner, paid from the keeper's seed. So it fires only on a pool where nobody but the
 * requesting wallet (and the keeper) holds YES. The program cannot enforce this, so the keeper reads the
 * pool's YES before every wick.
 *
 * pm-AMM keeps a pool's reserves as numbers, not tokens, so every YES token in existence is held outside
 * the pool: the mint's supply less the YES in the requester's and the keeper's token accounts is what
 * everyone else holds (another wallet, a program account, a second account of the requester's: all count
 * as someone else's). The mint and both accounts are read in ONE getMultipleAccounts call, so all three
 * come from the same slot and no buy, sell or claim can land between the supply and the balances.
 *
 * It does not list the holders: the public devnet RPC answers getTokenLargestAccounts with a 429 on every
 * call (measured 5 Dec 2026, 17:14 CST, with getTokenSupply answering in 260 ms), so a guard built on it
 * refused every wick.
 */
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, unpackAccount, unpackMint } from "@solana/spl-token";
import { chain, withRpc } from "./chain";

export const WICK_SHARED_POOL =
  "Someone else also holds cover in this demo pool, so its wick can't be simulated. Open a fresh demo position with a different cover window to get a pool of your own.";
export const WICK_HOLDERS_UNAVAILABLE = "Could not check who holds cover in this demo pool right now. Try again in a moment.";

/**
 * The wallets whose YES does not count against the wick: the requester and the keeper, each once. A
 * requester that is not a wallet key (unparseable, or off the curve) is dropped, so its YES counts as
 * someone else's.
 */
export function allowedOwners(a: { requester: string | null; keeper: string | null }): PublicKey[] {
  const keys = new Map<string, PublicKey>();
  for (const s of [a.requester, a.keeper]) {
    if (!s) continue;
    try {
      const k = new PublicKey(s);
      if (PublicKey.isOnCurve(k.toBytes())) keys.set(k.toBase58(), k);
    } catch {
      // not a key: counts for nobody
    }
  }
  return [...keys.values()];
}

/** YES held by anyone but the allowed wallets (raw): the supply less their balances, never below 0. */
export function yesHeldByOthers(supplyRaw: bigint, allowedRaw: readonly bigint[]): bigint {
  const others = allowedRaw.reduce((left, v) => left - v, supplyRaw);
  return others > 0n ? others : 0n;
}

/**
 * The YES in a pool held by anyone but the requester and the keeper (raw), from one read at one slot. An
 * allowed wallet with no token account holds 0. Throws when the RPC cannot answer or the mint cannot be
 * read: the wick is then refused as unavailable, never let through.
 */
export async function readYesHeldByOthers(pda: string, a: { requester: string | null; keeper: string | null }): Promise<bigint> {
  const mint = chain().client.yesMint(new PublicKey(pda));
  const owners = allowedOwners(a);
  const atas = owners.map((o) => getAssociatedTokenAddressSync(mint, o));
  const infos = await withRpc(({ connection }) => connection.getMultipleAccountsInfo([mint, ...atas], "confirmed"));
  const supplyRaw = unpackMint(mint, infos[0], TOKEN_PROGRAM_ID).supply;
  const allowedRaw = atas.map((ata, i) => {
    const info = infos[i + 1];
    if (!info) return 0n;
    const acc = unpackAccount(ata, info, TOKEN_PROGRAM_ID);
    // An account that is not this wallet's YES (it cannot be, at its own ATA address) counts for nobody.
    return acc.mint.equals(mint) && acc.owner.equals(owners[i]) ? acc.amount : 0n;
  });
  return yesHeldByOthers(supplyRaw, allowedRaw);
}

/**
 * DEMO TOOL guard (REAL_MONEY_TEST_PLAN.md §1.4, attack A3). The simulated wick makes every YES holder
 * of a demo pool a winner, paid from the keeper's seed. So it fires only on a pool where nobody but the
 * requesting wallet holds YES. The pool's own accounts (owned by a program address) and the keeper's
 * do not count. The program cannot enforce this, so the keeper reads the holders before every wick.
 */
import { PublicKey } from "@solana/web3.js";
import { chain, withRpc } from "./chain";

export interface YesHolder {
  owner: string;
  amount: bigint;
}

export const WICK_SHARED_POOL =
  "Someone else also holds cover in this demo pool, so its wick can't be simulated. Open a fresh demo position with a different cover window to get a pool of your own.";
export const WICK_HOLDERS_UNAVAILABLE = "Could not check who holds cover in this demo pool right now. Try again in a moment.";

/** A wallet (an on-curve key), as opposed to an account owned by a program. */
export function isWalletKey(owner: string): boolean {
  try {
    return PublicKey.isOnCurve(new PublicKey(owner).toBytes());
  } catch {
    return false;
  }
}

/** Marks a holder whose account could not be read: it always counts as someone else. */
export const UNKNOWN_OWNER = "unknown:";

/** Holders with a balance that are neither the requester, nor the keeper, nor a program-owned account. */
export function otherYesHolders(holders: readonly YesHolder[], a: { requester: string | null; keeper: string | null }): YesHolder[] {
  return holders.filter(
    (h) => h.amount > 0n && h.owner !== a.requester && h.owner !== a.keeper && (h.owner.startsWith(UNKNOWN_OWNER) || isWalletKey(h.owner)),
  );
}

/**
 * The YES holders of a pool: the mint's largest token accounts (up to 20) and their owners. Twenty
 * accounts with a balance cannot all belong to the requester and the keeper, so a pool with more
 * holders than that is refused on what is listed. Throws when the RPC cannot answer.
 */
export async function yesHolders(pda: string): Promise<YesHolder[]> {
  const mint = chain().client.yesMint(new PublicKey(pda));
  const largest = await withRpc(({ connection }) => connection.getTokenLargestAccounts(mint, "confirmed"));
  const held = largest.value.filter((a) => BigInt(a.amount) > 0n);
  if (held.length === 0) return [];
  const infos = await withRpc(({ connection }) => connection.getMultipleParsedAccounts(held.map((a) => a.address), { commitment: "confirmed" }));
  return held.map((a, i) => {
    const data = infos.value[i]?.data;
    const owner = data && typeof data === "object" && "parsed" in data ? String((data.parsed as { info?: { owner?: unknown } }).info?.owner ?? "") : "";
    // An account we cannot read is counted as someone else's.
    return { owner: owner || `${UNKNOWN_OWNER}${a.address.toBase58()}`, amount: BigInt(a.amount) };
  });
}

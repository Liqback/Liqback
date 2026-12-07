/**
 * Wallet balance reads, for both wallets (the burner and Solflare).
 *
 * `refresh()` runs after every trade as `void wallet.refresh()`. A devnet RPC refusal (429) there used to
 * throw out of it uncaught, as an unhandled rejection on the page. A re-read that fails now keeps the last
 * good balances: the wallet shows what it last read, never a made-up number.
 *
 * The kit's `getBalances` (./pmamm-kit, kept verbatim) turns every failed mUSDC read into 0, so a rate-limited
 * read showed a funded wallet as empty. `readBalances` reads 0 only for a wallet with no mUSDC account yet;
 * any other failure throws, as the SOL read does, and the wallet says the read failed.
 */
import { LAMPORTS_PER_SOL, type Connection, type PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { DEVNET, type Balances } from "./pmamm-kit/burner";

/** The RPC's answer for a token account that does not exist yet ("…: Invalid param: could not find account"). */
const NO_ACCOUNT = /could not find account/i;

/** True when a failed mUSDC read only means the wallet has no mUSDC account yet (it holds 0). */
export const isNoTokenAccount = (e: unknown): boolean => NO_ACCOUNT.test(e instanceof Error ? e.message : String(e));

/** SOL and mUSDC. 0 mUSDC only for a wallet with no mUSDC account yet; any other failed read throws. */
export async function readBalances(connection: Connection, owner: PublicKey): Promise<Balances> {
  const ata = getAssociatedTokenAddressSync(DEVNET.usdcMint, owner);
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(owner),
    connection.getTokenAccountBalance(ata).then(
      (b) => Number(b.value.uiAmount ?? 0),
      (e: unknown) => {
        if (isNoTokenAccount(e)) return 0;
        throw e;
      },
    ),
  ]);
  return { sol: lamports / LAMPORTS_PER_SOL, usdc };
}

/** Re-read the balances; null when the read failed (keep the last good ones). Never throws. */
export async function rereadBalances(connection: Connection, owner: PublicKey): Promise<Balances | null> {
  try {
    return await readBalances(connection, owner);
  } catch {
    return null;
  }
}

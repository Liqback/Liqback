/**
 * Wallet balance reads, for both wallets (the burner and Solflare).
 *
 * `refresh()` runs after every trade as `void wallet.refresh()`. A devnet RPC refusal (429) there used to
 * throw out of it uncaught, as an unhandled rejection on the page. A re-read that fails now keeps the last
 * good balances: the wallet shows what it last read, never a made-up number.
 */
import type { Connection, PublicKey } from "@solana/web3.js";
import { getBalances, type Balances } from "./pmamm-kit/burner";

/** Re-read the balances; null when the read failed (keep the last good ones). Never throws. */
export async function rereadBalances(connection: Connection, owner: PublicKey): Promise<Balances | null> {
  try {
    return await getBalances(connection, owner);
  } catch {
    return null;
  }
}

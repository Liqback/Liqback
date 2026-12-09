/**
 * Wallet balance reads, for both wallets (the burner and a connected wallet).
 *
 * `refresh()` runs after every trade as `void wallet.refresh()`. A devnet RPC refusal (429) there used to
 * throw out of it uncaught, as an unhandled rejection on the page. A re-read that fails now keeps the last
 * good balances: the wallet shows what it last read, never a made-up number. A failed read (on load or
 * after a trade) is read again a few times with backoff (`readBalancesWithBackoff`); until one read has
 * succeeded the wallet's balance is "unavailable" (./funding), never "No test funds yet" and never 0.
 *
 * The kit's `getBalances` (./pmamm-kit, kept verbatim) turns every failed mUSDC read into 0, so a rate-limited
 * read showed a funded wallet as empty. `readBalances` reads 0 only for a wallet with no mUSDC account yet;
 * any other failure throws, as the SOL read does, and the wallet says the read failed.
 */
import { LAMPORTS_PER_SOL, type Connection, type PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { DEVNET, LOW, type Balances } from "./pmamm-kit/burner";

/** Below LOW on either balance: a top-up is due. */
export const isLow = (b: Balances): boolean => b.sol < LOW.sol || b.usdc < LOW.usdc;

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

/**
 * The waits before each re-read of a failed balance read: 2, 4, 8 and 16 s. Bounded: at most 5 reads (the
 * first and 4 re-reads) with 30 s of waiting between them. Each read also carries web3.js's own 429 retries
 * (0.5 + 1 + 2 + 4 s per request), so the last read starts at most ~60 s after the first.
 */
export const REREAD_DELAYS_MS: readonly number[] = [2_000, 4_000, 8_000, 16_000];

export interface RereadOptions {
  /** False once the answer is no longer wanted (another wallet, the page left): no further read starts. */
  alive?: () => boolean;
  /** After each failed read, with how many reads have failed so far. */
  onMiss?: (misses: number) => void;
  delays?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read the balances; a failed read is read again after each of `delays` (REREAD_DELAYS_MS). Reads only:
 * nothing here asks a faucet or the keeper. Null when every read failed or `alive()` turned false: keep
 * the last good balances, or none (the wallet says its balance is unavailable). Never throws.
 */
export async function readBalancesWithBackoff(connection: Connection, owner: PublicKey, opts: RereadOptions = {}): Promise<Balances | null> {
  const { alive = () => true, onMiss, delays = REREAD_DELAYS_MS, sleep = pause } = opts;
  for (let misses = 0; alive(); ) {
    try {
      return await readBalances(connection, owner);
    } catch {
      misses += 1;
      onMiss?.(misses);
      if (misses > delays.length) return null;
      await sleep(delays[misses - 1]);
    }
  }
  return null;
}

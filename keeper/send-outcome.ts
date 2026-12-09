/**
 * After sendAndConfirmTransaction threw: did the transaction land anyway (SECURITY_REVIEW L2)?
 *
 * A confirm can time out, or the RPC can fail mid-wait, after the network has taken the transaction. A fee
 * grant or a test-funds claim handed back then would let the same wallet be paid twice, so the slot or claim
 * is released only when the transaction certainly did not land:
 * - it was never signed (so never sent), or the RPC refused it outright (SendTransactionError, a preflight);
 * - its status says it failed on chain;
 * - its blockhash expired with no status (TransactionExpiredBlockheightExceededError): it can no longer land.
 * Confirmed or finalized without an error is a landing. Anything else (no status yet, a failed status read)
 * is unknown: the caller keeps the reservation, as if it had landed.
 */
import bs58 from "bs58";
import { SendTransactionError, TransactionExpiredBlockheightExceededError, type Transaction } from "@solana/web3.js";

export type SendOutcome = { landed: true; sig: string } | { landed: false; sure: true } | { landed: false; sure: false; sig: string };

/** The one read this needs (a Connection has it). */
export interface StatusReader {
  getSignatureStatuses(
    sigs: string[],
    config?: { searchTransactionHistory?: boolean },
  ): Promise<{ value: ({ err: unknown; confirmationStatus?: string | null } | null)[] }>;
}

/** How long the status read may take before the answer is "unknown". */
export const STATUS_READ_MS = 5_000;

export async function sendOutcome(conn: StatusReader, tx: Transaction, err: unknown, timeoutMs = STATUS_READ_MS): Promise<SendOutcome> {
  const raw = tx.signature;
  if (!raw) return { landed: false, sure: true };
  if (err instanceof SendTransactionError) return { landed: false, sure: true };
  const sig = bs58.encode(raw);
  let status: { err: unknown; confirmationStatus?: string | null } | null;
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("status read timed out")), timeoutMs);
    });
    try {
      status = (await Promise.race([conn.getSignatureStatuses([sig], { searchTransactionHistory: true }), late])).value[0] ?? null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { landed: false, sure: false, sig };
  }
  if (status) {
    if (status.err) return { landed: false, sure: true };
    if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") return { landed: true, sig };
    return { landed: false, sure: false, sig };
  }
  if (err instanceof TransactionExpiredBlockheightExceededError) return { landed: false, sure: true };
  return { landed: false, sure: false, sig };
}

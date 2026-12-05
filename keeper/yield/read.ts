/**
 * Reading the house book from disk (YIELD_SPEC §2.6), with no chain code: the site's in-process
 * fallback for GET /api/yield/state imports this, so its bundle never pulls in the Solana SDK.
 */
import type { YieldState } from "../../src/lib/yield/state-types";
import { keeperEnv } from "../env";
import { ledgerPathFor, readLedgerFile, yieldStateOf, type LedgerData } from "./ledger";

/** The ledger file: next to the keeper's store, or YIELD_LEDGER_PATH (the smoke keeps its own). */
export const ledgerFile = (): string => ledgerPathFor(keeperEnv().storePath, process.env.YIELD_LEDGER_PATH);

export type YieldRead = { ok: true; state: YieldState } | { ok: false; status: number; error: string };

/**
 * The house book read straight from the ledger file. The reader may not be the process that writes the
 * ledger, so it never trusts a cached copy and never writes. Unavailable, with the reason, when the
 * file is missing or cannot be read: never a book of zeros.
 */
export function readYieldStateFromDisk(now = Math.floor(Date.now() / 1000)): YieldRead {
  let d: LedgerData | null;
  try {
    d = readLedgerFile(ledgerFile());
  } catch (e) {
    return { ok: false, status: 503, error: `The house book is unavailable: ${(e as Error).message}.` };
  }
  return d ? { ok: true, state: yieldStateOf(d, now) } : { ok: false, status: 503, error: "The house book has not started yet." };
}

/**
 * The parts of the Solflare path that need no browser and no React: reading what
 * the extension answers, and checking what it signed. Kept pure so they are
 * tested directly (tests/solflare.test.ts).
 */
import { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { errorText } from "./engine/guards";

export type AnyTx = Transaction | VersionedTransaction;

/** What the Solflare extension injects as `window.solflare` (the parts Liqback uses). */
export interface SolflareProvider {
  isSolflare?: boolean;
  isConnected?: boolean;
  publicKey?: { toString(): string } | null;
  /** Resolves `true` on approval and `false` when the user declines. Closing its window may never settle. */
  connect(): Promise<unknown>;
  disconnect(): Promise<void>;
  signTransaction(tx: AnyTx): Promise<unknown>;
  signAllTransactions(txs: AnyTx[]): Promise<unknown>;
  on?(event: string, cb: (...args: unknown[]) => void): void;
  off?(event: string, cb: (...args: unknown[]) => void): void;
  removeListener?(event: string, cb: (...args: unknown[]) => void): void;
}

/** Where the address of the last connected Solflare wallet is remembered (a public address, nothing secret). */
export const LAST_SOLFLARE_KEY = "airbag.solflare.last";

/** How long a connection request waits for Solflare before the app stops waiting. */
export const CONNECT_WAIT_MS = 90_000;

const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** The provider on this window, or null when the extension is not there. */
export function injectedSolflare(win: unknown): SolflareProvider | null {
  if (typeof win !== "object" || win === null) return null;
  const p = (win as { solflare?: SolflareProvider }).solflare;
  return p && p.isSolflare ? p : null;
}

/** A base58 address, or null when the value is not one. */
export function asAddress(value: unknown): string | null {
  try {
    const raw = typeof value === "string" ? value : value == null ? "" : String((value as { toString(): string }).toString());
    return raw ? new PublicKey(raw).toBase58() : null;
  } catch {
    return null;
  }
}

/** The user said no in the wallet (as a thrown Error, a `{ code: 4001 }` object, or a message). */
export function userRejected(e: unknown): boolean {
  if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === 4001) return true;
  return /reject|denied|cancel|declin/i.test(errorText(e));
}

/**
 * Whatever the wallet threw, as a real Error with a message the rest of the app
 * can read. Every refusal becomes the same sentence, so one rule recognises it.
 */
export function walletError(e: unknown): Error {
  if (userRejected(e)) return new Error("User rejected the request.");
  const why = errorText(e);
  return new Error(why ? `Solflare: ${why}` : "Solflare refused to sign and did not say why.");
}

export function missingSolflareCopy(touch: boolean): string {
  return touch
    ? "Solflare was not found here. On a phone, open this page in the Solflare app's browser, or keep using the burner wallet."
    : "Solflare was not found in this browser. Install the extension, or keep using the burner wallet.";
}

export type ConnectOutcome =
  | { ok: true; address: string }
  | { ok: false; reason: "cancelled" | "no-answer" | "failed"; message: string };

const CANCELLED: ConnectOutcome = { ok: false, reason: "cancelled", message: "Connection was cancelled in Solflare." };

/**
 * Ask Solflare to connect and say plainly how it went.
 *
 * Three answers need care: the extension resolves `false` (it does not throw)
 * when the user declines; it can throw a plain object instead of an Error; and
 * when its window is simply closed, the request may never settle at all. After
 * `waitMs` the app stops waiting, and a late approval still connects through `onLate`.
 */
export async function connectSolflare(
  p: SolflareProvider,
  opts: { waitMs?: number; onLate?: (address: string) => void } = {},
): Promise<ConnectOutcome> {
  const attempt = (async (): Promise<ConnectOutcome> => {
    try {
      const answer = await p.connect();
      if (answer === false) return CANCELLED;
      const address = asAddress(p.publicKey);
      return address
        ? { ok: true, address }
        : { ok: false, reason: "failed", message: "Solflare did not return an address. Unlock it and try again." };
    } catch (e) {
      if (userRejected(e)) return CANCELLED;
      const why = errorText(e);
      return { ok: false, reason: "failed", message: why ? `Solflare: ${why}` : "Solflare could not connect. Unlock it and try again." };
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), opts.waitMs ?? CONNECT_WAIT_MS);
  });
  const first = await Promise.race([attempt, gaveUp]);
  clearTimeout(timer);
  if (first) return first;
  void attempt.then((late) => {
    if (late.ok) opts.onLate?.(late.address);
  });
  return { ok: false, reason: "no-answer", message: "Solflare did not answer. Open the extension and try again." };
}

/**
 * Did `owner` sign this transaction? True or false when `owner` is one of its
 * required signers; null when it is not (or the transaction cannot be read).
 */
export function signedBy(tx: AnyTx, owner: PublicKey): boolean | null {
  try {
    const filled = (sig: Uint8Array | null | undefined) => Boolean(sig && sig.some((b) => b !== 0));
    if (tx instanceof VersionedTransaction) {
      const i = tx.message.staticAccountKeys.findIndex((k) => k.equals(owner));
      if (i < 0 || i >= tx.message.header.numRequiredSignatures) return null;
      return filled(tx.signatures[i]);
    }
    const entry = tx.signatures.find((s) => s.publicKey.equals(owner));
    return entry ? filled(entry.signature) : null;
  } catch {
    return null;
  }
}

/** Does this transaction, as the app built it, need `owner` to sign? (It may not be compiled yet.) */
export function needsSignature(tx: AnyTx, owner: PublicKey): boolean {
  try {
    if (tx instanceof VersionedTransaction) {
      const i = tx.message.staticAccountKeys.findIndex((k) => k.equals(owner));
      return i >= 0 && i < tx.message.header.numRequiredSignatures;
    }
    if (tx.feePayer?.equals(owner)) return true;
    return tx.instructions.some((ix) => ix.keys.some((k) => k.isSigner && k.pubkey.equals(owner)));
  } catch {
    return false;
  }
}

/**
 * Take what the wallet handed back and make it safe to send.
 *
 * The extension may return a transaction built by its own copy of web3.js, so
 * it is rebuilt from bytes into an instance of ours. And it is checked: the
 * wallet must have returned a transaction, and the connected account must have
 * signed it (Solflare can be switched to another account without telling the
 * page). Every failure here happens before anything is sent.
 */
export function adoptSigned<T extends AnyTx>(original: T, signed: unknown, owner: PublicKey): T {
  if (typeof signed !== "object" || signed === null || typeof (signed as { serialize?: unknown }).serialize !== "function") {
    throw new Error("Solflare did not return a signed transaction. Nothing was sent.");
  }
  let tx: T;
  try {
    tx = (
      original instanceof VersionedTransaction
        ? VersionedTransaction.deserialize((signed as VersionedTransaction).serialize())
        : Transaction.from((signed as Transaction).serialize({ requireAllSignatures: false, verifySignatures: false }))
    ) as T;
  } catch {
    tx = signed as T;
  }
  // The app only ever asks for transactions the connected account pays for, so its
  // signature must be on what comes back: missing, blank, or dropped all fail here.
  const mustSign = needsSignature(original, owner);
  const did = signedBy(tx, owner);
  if (did === false || (mustSign && did !== true)) {
    throw new Error(`Solflare did not sign as ${short(owner.toBase58())}. Switch back to that account in Solflare, or reconnect. Nothing was sent.`);
  }
  return tx;
}

/**
 * A policy bought with the Solflare wallet this browser used last, shown while
 * the burner is the active wallet (a reload forgets the connection): the fix is
 * to reconnect, and the page should offer exactly that.
 */
export function needsSolflareReconnect(a: {
  walletKind: "burner" | "solflare";
  lastSolflare: string | null;
  activeWallet: string | null;
  policyWallet: string | null | undefined;
}): boolean {
  if (a.walletKind !== "burner" || !a.lastSolflare || !a.policyWallet) return false;
  return a.policyWallet === a.lastSolflare && a.policyWallet !== a.activeWallet;
}

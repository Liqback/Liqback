/**
 * Connecting and signing, checked: what a wallet answers when asked to connect, and what it hands back when
 * asked to sign. Pure (no browser, no React), tested directly (tests/wallet-core.test.ts,
 * tests/wallet-standard.test.ts).
 *
 * Only needed once a wallet is in play, so it is loaded with the discovery code (wallet-standard.ts
 * re-exports it, and use-wallet.ts reaches it through the same on-demand import): a visitor on the test
 * wallet never downloads it.
 */
import { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { errorText } from "./engine/guards";
import { asAddress, networkProblem, type AnyTx, type WalletAccount, type WalletHandle } from "./wallet-core";

/** How long a connection request waits for the wallet before the app stops waiting. */
export const CONNECT_WAIT_MS = 90_000;

/** The network a wallet names for itself right now, where it exposes one; null when it does not say (or fails to). */
async function reportedNetwork(w: Pick<WalletHandle, "network">): Promise<string[] | null> {
  try {
    return (await w.network?.()) ?? null;
  } catch {
    return null;
  }
}

const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** The user said no in the wallet (as a thrown Error, a `{ code: 4001 }` object, or a message). */
export function userRejected(e: unknown): boolean {
  if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === 4001) return true;
  return /reject|denied|cancel|declin/i.test(errorText(e));
}

/** The wallet refused because of its network (some wallets say so when asked to sign for devnet while set to mainnet). */
const NETWORK_REFUSAL = /\b(chain|cluster|network)\b.*\b(not supported|unsupported|mismatch|invalid|wrong)\b|\b(unsupported|invalid|wrong)\b.*\b(chain|cluster|network)\b/i;

/**
 * Whatever the wallet threw while signing, as a real Error with a message the rest of the app can read.
 * Every refusal becomes the same sentence, so one rule recognises it; every other one ends in
 * "Nothing was sent." (true: the wallet only signs, Liqback sends), which `neverSent` also recognises.
 */
export function walletError(e: unknown, name: string): Error {
  if (userRejected(e)) return new Error("User rejected the request.");
  const why = errorText(e).replace(/\.$/, "");
  if (why && NETWORK_REFUSAL.test(why)) {
    return new Error(`${name} refused the devnet network (${why}). Switch ${name} to Devnet and try again. Nothing was sent.`);
  }
  return new Error(why ? `${name}: ${why}. Nothing was sent.` : `${name} refused to sign and did not say why. Nothing was sent.`);
}

export type ConnectOutcome =
  | { ok: true; account: WalletAccount }
  | { ok: false; reason: "cancelled" | "no-answer" | "failed" | "network"; message: string };

/**
 * Ask a wallet to connect and say plainly how it went.
 *
 * Three answers need care: some wallets resolve `false`/nothing (they do not throw) when the user
 * declines; some throw a plain object instead of an Error; and when the wallet's window is simply closed,
 * the request may never settle at all. After `waitMs` the app stops waiting, and a late approval still
 * connects through `onLate`. An account that does not sign for devnet never connects.
 */
export async function connectWallet(
  w: Pick<WalletHandle, "name" | "connect" | "network">,
  opts: { waitMs?: number; onLate?: (account: WalletAccount) => void } = {},
): Promise<ConnectOutcome> {
  const cancelled: ConnectOutcome = { ok: false, reason: "cancelled", message: `Connection was cancelled in ${w.name}.` };
  const attempt = (async (): Promise<ConnectOutcome> => {
    try {
      const account = await w.connect(false);
      if (!account) return cancelled;
      const address = asAddress(account.address);
      if (!address) return { ok: false, reason: "failed", message: `${w.name} did not return an address. Unlock it and try again.` };
      const wrongNet = networkProblem(w.name, (await reportedNetwork(w)) ?? account.chains);
      if (wrongNet) return { ok: false, reason: "network", message: wrongNet.replace("Nothing was sent.", "Nothing was connected.") };
      return { ok: true, account: { address, chains: account.chains } };
    } catch (e) {
      if (userRejected(e)) return cancelled;
      const why = errorText(e);
      return { ok: false, reason: "failed", message: why ? `${w.name}: ${why}` : `${w.name} could not connect. Unlock it and try again.` };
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
    if (late.ok) opts.onLate?.(late.account);
  });
  return { ok: false, reason: "no-answer", message: `${w.name} did not answer. Open it and try again.` };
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

/** The bytes a signature covers: the transaction's message. Throws when the transaction is not complete. */
export function messageBytes(tx: AnyTx): Uint8Array {
  return tx instanceof VersionedTransaction ? tx.message.serialize() : new Uint8Array(tx.serializeMessage());
}

/** The transaction on the wire, signatures that are missing left blank (what a Wallet Standard wallet is handed). */
export function wireBytes(tx: AnyTx): Uint8Array {
  return tx instanceof VersionedTransaction ? tx.serialize() : new Uint8Array(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Take what the wallet handed back and make it safe to send.
 *
 * A Wallet Standard wallet returns bytes; an injected one may return a transaction built by its own copy of
 * web3.js. Either way it is rebuilt from bytes into an instance of ours, and checked:
 *  - its message must be byte for byte the one Liqback built (`expected`, taken before the wallet saw it):
 *    a wallet that adds a fee instruction or changes anything else is refused, so what is signed and sent is
 *    exactly the swap the page quoted;
 *  - the connected account must have signed it (a wallet can be switched to another account without
 *    telling the page).
 * Every failure here happens before anything is sent.
 */
export function adoptSigned<T extends AnyTx>(original: T, expected: Uint8Array, signed: unknown, owner: PublicKey, name: string): T {
  let bytes: Uint8Array | null = null;
  if (signed instanceof Uint8Array) bytes = signed;
  else if (typeof signed === "object" && signed !== null && typeof (signed as { serialize?: unknown }).serialize === "function") {
    try {
      bytes = Uint8Array.from((signed as { serialize(o?: object): Uint8Array }).serialize({ requireAllSignatures: false, verifySignatures: false }));
    } catch {
      bytes = null;
    }
  }
  if (!bytes || bytes.length === 0) throw new Error(`${name} did not return a signed transaction. Nothing was sent.`);
  let tx: T;
  try {
    tx = (original instanceof VersionedTransaction ? VersionedTransaction.deserialize(bytes) : Transaction.from(bytes)) as T;
  } catch {
    throw new Error(`${name} returned a transaction Liqback could not read. Nothing was sent.`);
  }
  let same = false;
  try {
    same = sameBytes(messageBytes(tx), expected);
  } catch {
    same = false;
  }
  if (!same) throw new Error(`${name} changed the transaction before signing it. Liqback sends only what it showed you. Nothing was sent.`);
  // The app only ever asks for transactions the connected account pays for, so its
  // signature must be on what comes back: missing, blank, or dropped all fail here.
  const mustSign = needsSignature(original, owner);
  const did = signedBy(tx, owner);
  if (did === false || (mustSign && did !== true)) {
    throw new Error(`${name} did not sign as ${short(owner.toBase58())}. Switch back to that account in ${name}, or reconnect. Nothing was sent.`);
  }
  return tx;
}

/**
 * Sign through a wallet with every check above: the account's network first (nothing is asked of a wallet
 * on mainnet), then the wallet, then what it returned. Used for one transaction and for several.
 */
export async function signChecked<T extends AnyTx>(
  w: Pick<WalletHandle, "name" | "signTransactions" | "network">,
  account: WalletAccount,
  owner: PublicKey,
  txs: T[],
): Promise<T[]> {
  // The network the wallet names now, where it names one; else the chains its account listed.
  const wrongNet = networkProblem(w.name, (await reportedNetwork(w)) ?? account.chains);
  if (wrongNet) throw new Error(wrongNet);
  // Taken before the wallet sees them: an injected wallet is handed our own objects, and could change them in place.
  const expected = txs.map((tx) => {
    try {
      return messageBytes(tx);
    } catch {
      throw new Error(`Liqback could not prepare the transaction for ${w.name}. Nothing was sent.`);
    }
  });
  let signed: unknown[];
  try {
    signed = await w.signTransactions(txs, owner);
  } catch (e) {
    throw walletError(e, w.name);
  }
  if (!Array.isArray(signed) || signed.length !== txs.length) {
    throw new Error(`${w.name} did not return every signed transaction. Nothing was sent.`);
  }
  return txs.map((tx, i) => adoptSigned(tx, expected[i], signed[i], owner, w.name));
}

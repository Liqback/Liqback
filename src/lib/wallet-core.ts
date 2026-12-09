/**
 * The small, always-loaded part of the connected-wallet path: its types, the remembered wallet, and the
 * devnet-only rule. Connecting and signing (and their checks) are in wallet-sign.ts, loaded on demand.
 *
 * Any Solana wallet the page finds (Wallet Standard, or one of the two injected providers kept for older
 * in-app browsers, see wallet-standard.ts) is reduced to one shape, `WalletHandle`. Liqback builds every
 * transaction itself and sends it over its own DEVNET connection: a wallet is only ever asked to sign, and
 * what it hands back must be exactly the transaction Liqback built, signed by the connected account.
 */
import { PublicKey, type Transaction, type VersionedTransaction } from "@solana/web3.js";

export type AnyTx = Transaction | VersionedTransaction;

/** The only chain Liqback asks a wallet to sign for (Wallet Standard's name for Solana devnet). */
export const DEVNET_CHAIN = "solana:devnet" as const;
export const MAINNET_CHAIN = "solana:mainnet";

/**
 * Where the address of the last connected wallet is remembered (a public address, nothing secret). The key
 * is the one the Solflare-only version used, unchanged, so a wallet connected before still reconnects.
 */
export const LAST_WALLET_KEY = "airbag.solflare.last";
/** The name of that wallet ("Phantom", "Backpack", …). Absent for wallets remembered before it existed: those were Solflare. */
export const LAST_WALLET_NAME_KEY = "liqback.wallet.name";
/** What a remembered address without a name was connected with: the only wallet there was then. */
export const LEGACY_WALLET_NAME = "Solflare";

/** An account a wallet connected: its address and the chains it says it can sign for (null: it does not say). */
export interface WalletAccount {
  address: string;
  chains: readonly string[] | null;
}

/**
 * One wallet, whatever the page found it as. Every method may throw what the wallet threw;
 * the callers below turn that into a sentence.
 */
export interface WalletHandle {
  /** The wallet's own name, as it registers ("Phantom", "Solflare", "Backpack", "Coinbase Wallet", …). */
  name: string;
  /** The wallet's own icon (a data: URI it supplies), or null. */
  icon: string | null;
  kind: "standard" | "injected";
  /** Already connected to this page without asking (no window opens): its account, or null. */
  current(): WalletAccount | null;
  /** Ask the wallet to connect. `silent`: only if it already trusts this site, never opening a window. Null: it declined. */
  connect(silent: boolean): Promise<WalletAccount | null>;
  disconnect(): Promise<void>;
  /** Sign each transaction as `owner`; nothing is sent. Returns what the wallet gave back, one per transaction. */
  signTransactions(txs: AnyTx[], owner: PublicKey): Promise<unknown[]>;
  /**
   * Sign a plain message as `owner` (`solana:signMessage`): no transaction, nothing sent. Returns what the wallet
   * gave back for the signature (bytes, or an object holding them; src/lib/profile/sign.ts reads either).
   */
  signMessage(message: Uint8Array, owner: PublicKey): Promise<unknown>;
  /** Follow the wallet: an account switch, a disconnect (null), or a change of the chains it offers. */
  onChange(cb: (account: WalletAccount | null) => void): () => void;
  /**
   * The network the wallet says it is set to right now, as chains, where it exposes one (a provider's
   * `getNetwork()` genesis hash, or a `cluster` / `network` field); null when it does not say. Optional.
   */
  network?(): Promise<string[] | null>;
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

/**
 * Does the wallet say it signs for Solana devnet? This reads only what the wallet reports: the chains its
 * account lists, or the network it names where it exposes one (`WalletHandle.network`). A wallet that leaves
 * devnet out is told so and asked for nothing. One that reports nothing (the injected providers, unless they
 * name a network) is taken at its word, and some wallets list every chain whatever they are set to.
 *
 * So this is a courtesy, not the safety: Liqback builds every transaction with a devnet blockhash and sends
 * it over its own devnet connection, so nothing a wallet signs here can land on mainnet, whatever network
 * the wallet is set to. A wallet left on mainnet only shows the wrong balances, and may warn about a mismatch.
 */
export function networkProblem(name: string, chains: readonly string[] | null): string | null {
  if (!chains || chains.length === 0 || chains.includes(DEVNET_CHAIN)) return null;
  const where = chains.includes(MAINNET_CHAIN) ? "Solana mainnet, not devnet" : "a network other than Solana devnet";
  return `${name} reports ${where}. Liqback runs on devnet only: switch ${name} to Devnet, or use the test wallet. Nothing was sent.`;
}

/**
 * Which wallet the page is still waiting on to say yes. A yes counts only while the user's latest choice is
 * still that wallet: an approval that arrives after they picked another wallet, chose the test wallet, or
 * disconnected is ignored, so a slow window can never swap the wallet out from under them. Asking the same
 * wallet again keeps it the one waited on, so a yes to the earlier window still connects.
 */
export function connectGate() {
  let waitingOn: string | null = null;
  const key = (name: string) => name.trim().toLowerCase();
  return {
    /** The user asked this wallet to connect. */
    begin(name: string) {
      waitingOn = key(name);
    },
    /** The user chose something else (the test wallet, a disconnect), or a wallet connected. */
    cancel() {
      waitingOn = null;
    },
    /** May this wallet's approval connect now? */
    mayAdopt(name: string): boolean {
      return waitingOn !== null && waitingOn === key(name);
    },
    /** Nothing is being waited on. */
    idle(): boolean {
      return waitingOn === null;
    },
  };
}

/** The wallet the user picked is not in this browser. */
export function missingWalletCopy(name: string, touch: boolean): string {
  return touch
    ? `${name} was not found here. On a phone, open this page in the ${name} app's browser, or keep using the test wallet.`
    : `${name} was not found in this browser. Install it, or keep using the test wallet.`;
}

/** The wallet this browser connected last: its address and name, or null. A bare address (from before names were kept) was Solflare. */
export function readRemembered(get: (key: string) => string | null): { address: string; name: string } | null {
  try {
    const address = asAddress(get(LAST_WALLET_KEY));
    if (!address) return null;
    const name = (get(LAST_WALLET_NAME_KEY) ?? "").trim();
    return { address, name: name || LEGACY_WALLET_NAME };
  } catch {
    return null;
  }
}

/**
 * A policy bought with the wallet this browser used last, shown while the test wallet is the active one
 * (a reload forgets the connection): the fix is to reconnect, and the page should offer exactly that.
 */
export function needsWalletReconnect(a: {
  walletKind: "burner" | "connected";
  lastWallet: string | null;
  activeWallet: string | null;
  policyWallet: string | null | undefined;
}): boolean {
  if (a.walletKind !== "burner" || !a.lastWallet || !a.policyWallet) return false;
  return a.policyWallet === a.lastWallet && a.policyWallet !== a.activeWallet;
}

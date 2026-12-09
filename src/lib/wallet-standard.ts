/**
 * Finding the Solana wallets in this browser, and reducing each to a `WalletHandle` (wallet-core.ts).
 *
 * Wallet Standard (`@wallet-standard/app`) is the one discovery path: Phantom, Solflare, Backpack,
 * Coinbase Wallet and the other current Solana wallets register themselves with it, and a wallet installed
 * later shows up through its "register" event. No per-wallet adapter is bundled.
 *
 * Two injected providers are kept for in-app browsers that may not register a standard wallet:
 * `window.solflare` (the provider the Solflare-only version used) and `window.phantom.solana`. Each is used
 * only when no standard wallet of the same name is there.
 *
 * This module is loaded on demand (use-wallet.ts imports it when the picker opens, or when this browser
 * remembers a connected wallet), so a visitor on the test wallet never downloads it.
 */
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount as StandardAccount } from "@wallet-standard/base";
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from "@wallet-standard/features";
import type { SolanaSignMessageFeature, SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import { VersionedTransaction, type PublicKey } from "@solana/web3.js";
import { SOLFLARE_ICON } from "./solflare-icon";
import { asAddress, DEVNET_CHAIN, MAINNET_CHAIN, type AnyTx, type WalletAccount, type WalletHandle } from "./wallet-core";
import { wireBytes } from "./wallet-sign";

// Connecting and signing travel with discovery: use-wallet.ts gets them from this module's on-demand import.
export { connectWallet, signChecked } from "./wallet-sign";

const CONNECT = "standard:connect";
const DISCONNECT = "standard:disconnect";
const EVENTS = "standard:events";
const SIGN = "solana:signTransaction";
const SIGN_MESSAGE = "solana:signMessage";

type Features = Partial<StandardConnectFeature & StandardDisconnectFeature & StandardEventsFeature & SolanaSignTransactionFeature & SolanaSignMessageFeature>;
const featuresOf = (w: Wallet) => w.features as Features;

const isSolanaChain = (c: string) => c.startsWith("solana:");
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** A standard wallet Liqback can use: it connects, signs Solana transactions, and offers a Solana chain. */
export function isSolanaWallet(w: Wallet): boolean {
  const f = featuresOf(w);
  return Boolean(f[CONNECT] && f[SIGN]) && w.chains.some(isSolanaChain);
}

/** An account that signs Solana transactions (an account that lists no features or chains is taken at its word). */
const usable = (a: StandardAccount) =>
  (a.features.length === 0 || a.features.includes(SIGN)) && (a.chains.length === 0 || a.chains.some(isSolanaChain));

/** The chains an account signs for: its own list, else the wallet's. Solana's only. */
const chainsOf = (w: Wallet, a: StandardAccount): string[] => (a.chains.length > 0 ? [...a.chains] : [...w.chains]).filter(isSolanaChain);

const asAccount = (w: Wallet, a: StandardAccount | undefined): WalletAccount | null => {
  const address = a ? asAddress(a.address) : null;
  return a && address ? { address, chains: chainsOf(w, a) } : null;
};

const handles = new WeakMap<object, WalletHandle>();

/** One standard wallet as a `WalletHandle` (the same object every time for the same wallet). */
export function standardHandle(w: Wallet): WalletHandle {
  const known = handles.get(w);
  if (known) return known;
  const accountFor = (address?: string) => w.accounts.filter(usable).find((a) => !address || asAddress(a.address) === address);
  const handle: WalletHandle = {
    name: w.name,
    icon: typeof w.icon === "string" && w.icon.startsWith("data:image/") ? w.icon : null,
    kind: "standard",
    current: () => asAccount(w, accountFor()),
    async connect(silent) {
      const connect = featuresOf(w)[CONNECT];
      if (!connect) throw new Error("it cannot connect to sites");
      const { accounts } = await connect.connect(silent ? { silent: true } : undefined);
      return asAccount(w, (accounts ?? []).filter(usable)[0]);
    },
    async disconnect() {
      await featuresOf(w)[DISCONNECT]?.disconnect();
    },
    async signTransactions(txs: AnyTx[], owner: PublicKey) {
      const feature = featuresOf(w)[SIGN];
      if (!feature) throw new Error("it cannot sign Solana transactions");
      const account = accountFor(owner.toBase58());
      if (!account) throw new Error(`the account ${short(owner.toBase58())} is no longer connected. Reconnect it`);
      const versions = feature.supportedTransactionVersions ?? ["legacy"];
      for (const tx of txs) {
        const version = tx instanceof VersionedTransaction ? tx.version : "legacy";
        if (!versions.includes(version)) throw new Error(`it cannot sign this kind of transaction (version ${String(version)})`);
      }
      // One request for all of them, each for devnet: a wallet that honours `chain` checks it against its own network.
      const out = await feature.signTransaction(...txs.map((tx) => ({ account, transaction: wireBytes(tx), chain: DEVNET_CHAIN })));
      return Array.isArray(out) ? out.map((o) => o?.signedTransaction) : (out as unknown[]);
    },
    async signMessage(message: Uint8Array, owner: PublicKey) {
      const feature = featuresOf(w)[SIGN_MESSAGE];
      if (!feature) throw new Error("it cannot sign messages");
      const account = accountFor(owner.toBase58());
      if (!account) throw new Error(`the account ${short(owner.toBase58())} is no longer connected. Reconnect it`);
      const out = await feature.signMessage({ account, message });
      const first = (Array.isArray(out) ? out[0] : out) as { signedMessage?: Uint8Array; signature?: Uint8Array } | undefined;
      // A wallet may sign a message it changed (a prefix, say): only the message Liqback built is accepted.
      if (first?.signedMessage && !sameBytes(first.signedMessage, message)) throw new Error("it changed the message before signing it");
      return first?.signature;
    },
    onChange(cb) {
      const events = featuresOf(w)[EVENTS];
      if (!events) return () => undefined;
      return events.on("change", (props) => {
        if (props.accounts || props.chains) cb(asAccount(w, accountFor()));
      });
    },
  };
  handles.set(w, handle);
  return handle;
}

/** What `window.solflare` / `window.phantom.solana` look like (the parts Liqback uses). */
export interface InjectedProvider {
  isSolflare?: boolean;
  isPhantom?: boolean;
  isConnected?: boolean;
  publicKey?: { toString(): string } | null;
  /** Solflare resolves `true` on approval and `false` when the user declines. Closing its window may never settle. */
  connect(): Promise<unknown>;
  /** Both providers answer `{ signature }` (or the bytes). */
  signMessage?(message: Uint8Array, display?: "utf8" | "hex"): Promise<unknown>;
  disconnect(): Promise<void>;
  signTransaction(tx: AnyTx): Promise<unknown>;
  signAllTransactions(txs: AnyTx[]): Promise<unknown>;
  on?(event: string, cb: (...args: unknown[]) => void): void;
  off?(event: string, cb: (...args: unknown[]) => void): void;
  removeListener?(event: string, cb: (...args: unknown[]) => void): void;
  /** Some providers name their current network: a `{ genesisHash }` answer, or a cluster field. Not every wallet has these. */
  getNetwork?(): Promise<unknown>;
  cluster?: unknown;
  network?: unknown;
}

/** The injected providers on this window, by wallet name (only the ones that say which wallet they are). */
export function injectedProviders(win: unknown): { name: string; icon: string | null; provider: InjectedProvider }[] {
  if (typeof win !== "object" || win === null) return [];
  const w = win as { solflare?: InjectedProvider; phantom?: { solana?: InjectedProvider } };
  const out: { name: string; icon: string | null; provider: InjectedProvider }[] = [];
  if (w.solflare?.isSolflare) out.push({ name: "Solflare", icon: SOLFLARE_ICON, provider: w.solflare });
  if (w.phantom?.solana?.isPhantom) out.push({ name: "Phantom", icon: null, provider: w.phantom.solana });
  return out;
}

/** Solana's genesis hashes: the one way a wallet can name its cluster beyond doubt. */
const GENESIS: Record<string, string> = {
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d": MAINNET_CHAIN,
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: DEVNET_CHAIN,
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY": "solana:testnet",
};

/**
 * The chain a wallet names for its current network, however it names it: a genesis hash (bare, or as
 * `{ genesisHash }`), a cluster word ("devnet", "mainnet-beta"), a Wallet Standard chain ("solana:devnet"),
 * or an object with a `cluster` / `network` field. Null when it is none of these.
 */
export function chainFromCluster(value: unknown): string | null {
  if (typeof value === "object" && value !== null) {
    const o = value as { genesisHash?: unknown; cluster?: unknown; network?: unknown; chain?: unknown };
    return chainFromCluster(o.genesisHash ?? o.chain ?? o.cluster ?? o.network ?? null);
  }
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (GENESIS[v]) return GENESIS[v];
  const word = v.toLowerCase();
  if (word === "solana:devnet" || word === "devnet") return DEVNET_CHAIN;
  if (word === "solana:mainnet" || word === "mainnet" || word === "mainnet-beta") return MAINNET_CHAIN;
  if (word === "solana:testnet" || word === "testnet") return "solana:testnet";
  return null;
}

/**
 * One injected provider as a `WalletHandle`. It lists no chains; where it names its current network
 * (`getNetwork()`, or a `cluster` / `network` field), that is checked. Otherwise it is taken at its word.
 */
export function injectedHandle(name: string, icon: string | null, p: InjectedProvider): WalletHandle {
  const known = handles.get(p);
  if (known) return known;
  const current = (): WalletAccount | null => {
    const address = p.isConnected ? asAddress(p.publicKey) : null;
    return address ? { address, chains: null } : null;
  };
  const handle: WalletHandle = {
    name,
    icon,
    kind: "injected",
    current,
    async connect(silent) {
      // Reading its state opens no window; asking does. A silent connect only reads.
      if (silent) return current();
      const answer = await p.connect();
      if (answer === false) return null;
      return { address: asAddress(p.publicKey) ?? "", chains: null };
    },
    disconnect: () => p.disconnect(),
    async network() {
      let named: unknown = null;
      if (typeof p.getNetwork === "function") {
        try {
          named = await p.getNetwork();
        } catch {
          named = null;
        }
      }
      const chain = chainFromCluster(named) ?? chainFromCluster(p.cluster ?? p.network ?? null);
      return chain ? [chain] : null;
    },
    async signTransactions(txs: AnyTx[]) {
      if (txs.length === 1) return [await p.signTransaction(txs[0])];
      const signed = await p.signAllTransactions(txs);
      return Array.isArray(signed) ? signed : [];
    },
    async signMessage(message: Uint8Array) {
      if (!p.signMessage) throw new Error("it cannot sign messages");
      return p.signMessage(message, "utf8");
    },
    onChange(cb) {
      if (!p.on) return () => undefined;
      const onDisconnect = () => cb(null);
      const onAccount = (next?: unknown) => {
        const address = asAddress(next) ?? asAddress(p.publicKey);
        cb(address ? { address, chains: null } : null);
      };
      p.on("disconnect", onDisconnect);
      p.on("accountChanged", onAccount);
      const off = p.off ?? p.removeListener;
      return () => {
        off?.call(p, "disconnect", onDisconnect);
        off?.call(p, "accountChanged", onAccount);
      };
    },
  };
  handles.set(p, handle);
  return handle;
}

/** What `getWallets()` returns, as far as this module uses it (tests hand in their own). */
export interface WalletsApi {
  get(): readonly Wallet[];
  on(event: "register" | "unregister", listener: (...wallets: Wallet[]) => void): () => void;
}

const api = (): WalletsApi => getWallets();

/**
 * Every Solana wallet this browser offers: the standard ones in the order they registered, then an injected
 * provider for a wallet that did not register (none of the same name). Duplicate names keep the first.
 */
export function solanaWallets(wallets: WalletsApi = api(), win: unknown = typeof window === "undefined" ? null : window): WalletHandle[] {
  const out: WalletHandle[] = [];
  const seen = new Set<string>();
  const add = (h: WalletHandle) => {
    const key = h.name.trim().toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(h);
  };
  for (const w of wallets.get()) if (isSolanaWallet(w)) add(standardHandle(w));
  for (const { name, icon, provider } of injectedProviders(win)) add(injectedHandle(name, icon, provider));
  return out;
}

/** Call `cb` whenever a wallet registers or goes away. Returns the unsubscribe. */
export function watchWallets(cb: () => void, wallets: WalletsApi = api()): () => void {
  const offRegister = wallets.on("register", cb);
  const offUnregister = wallets.on("unregister", cb);
  return () => {
    offRegister();
    offUnregister();
  };
}

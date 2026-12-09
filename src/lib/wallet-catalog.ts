import { moreWalletsCatalogOn } from "./config";

/**
 * The wallets the picker names when they are not installed: where to get each one, how a phone opens
 * Liqback inside its in-app browser (only where the wallet documents a link for it), and how to put it on
 * devnet. Wallets that are installed come from Wallet Standard (wallet-standard.ts), not from this list:
 * any Solana wallet that registers shows up, named here or not.
 *
 * Checked against each wallet's own docs on Dec 8, 2026:
 *  - Phantom: Testnet Mode (help.phantom.com "Use testnets in Phantom"); browse link docs.phantom.com/phantom-deeplinks/other-methods/browse.
 *  - Solflare: Settings → Network (help.solflare.com, mainnet/devnet/testnet); browse link docs.solflare.com/…/deeplinks/other-methods/browse.
 *  - Backpack: Developer Mode, then Add Network (support.backpack.exchange "add developer testnets"); browse link docs.backpack.app/deeplinks/other-methods/browse.
 *  - Coinbase Wallet: its supported-networks page lists Solana mainnet only, no Solana devnet, and documents no
 *    browse link any more. It is listed so the picker can say so; if it is installed, the devnet check refuses it plainly.
 *
 * Behind MORE_WALLETS.CATALOG (off), checked Dec 9, 2026 and not yet tried with the real extensions:
 *  - Jupiter Wallet: Solana-only extension (jup.ag/wallet, docs.jup.ag "What is Jupiter Wallet?"); its settings
 *    list no devnet or testnet switch, and Jupiter documents no in-app-browser link.
 *  - OKX Wallet: download page web3.okx.com/download; documents a provider-level changeNetwork({ genesisHash }) but
 *    no Solana devnet setting for users. Its universal link is left out until it is tried on a phone.
 *  Both keep `devnet: null` until a hands-on test shows each one signs a devnet transaction.
 */
export interface CatalogWallet {
  name: string;
  /** Other names the wallet may register under with Wallet Standard, matched like `name` (case-insensitive). */
  alsoNamed?: readonly string[];
  /** The wallet's own download page. */
  getUrl: string;
  /** Open `pageUrl` in the wallet app's own browser, where the wallet is injected. Null: no documented link. */
  browse: ((pageUrl: string, origin: string) => string) | null;
  /** Where its devnet setting is, in the user's words; null when it has none. */
  devnet: string | null;
}

const enc = encodeURIComponent;

export const WALLET_CATALOG: readonly CatalogWallet[] = Object.freeze([
  {
    name: "Phantom",
    getUrl: "https://phantom.com/download",
    browse: (pageUrl, origin) => `https://phantom.com/ul/browse/${enc(pageUrl)}?ref=${enc(origin)}`,
    devnet: "Settings → Developer Settings → Testnet Mode → Solana Devnet",
  },
  {
    name: "Solflare",
    getUrl: "https://solflare.com/download",
    browse: (pageUrl, origin) => `https://solflare.com/ul/v1/browse/${enc(pageUrl)}?ref=${enc(origin)}`,
    devnet: "Settings → Network → Devnet",
  },
  {
    name: "Backpack",
    getUrl: "https://backpack.app/download",
    browse: (pageUrl, origin) => `https://backpack.app/ul/v1/browse/${enc(pageUrl)}?ref=${enc(origin)}`,
    devnet: "Preferences → Developer Mode, then the network menu → Solana Devnet",
  },
  {
    name: "Coinbase Wallet",
    getUrl: "https://wallet.coinbase.com/",
    browse: null,
    devnet: null,
  },
]);

/**
 * Phase A of the more-wallets handoff: listed only while MORE_WALLETS.CATALOG is on. The names they register
 * under are not confirmed yet: "Jupiter" is a guess at Jupiter Wallet's, which the hands-on test settles.
 */
export const MORE_CATALOG: readonly CatalogWallet[] = Object.freeze([
  {
    name: "Jupiter Wallet",
    alsoNamed: ["Jupiter"],
    getUrl: "https://jup.ag/wallet",
    browse: null,
    devnet: null,
  },
  {
    name: "OKX Wallet",
    getUrl: "https://web3.okx.com/download",
    browse: null,
    devnet: null,
  },
]);

/** The catalog the picker uses: the four, then the Phase A rows when their flag is on. */
export function walletCatalog(more: boolean = moreWalletsCatalogOn()): readonly CatalogWallet[] {
  return more ? [...WALLET_CATALOG, ...MORE_CATALOG] : WALLET_CATALOG;
}

const key = (name: string) => name.trim().toLowerCase();
const names = (w: CatalogWallet) => [w.name, ...(w.alsoNamed ?? [])].map(key);

/** The catalog entry for a wallet name as a wallet registers it ("Coinbase Wallet", "Phantom", …), or null. */
export function catalogEntry(name: string, catalog: readonly CatalogWallet[] = walletCatalog()): CatalogWallet | null {
  const k = key(name);
  return catalog.find((w) => names(w).includes(k)) ?? null;
}

export interface WalletToGet {
  name: string;
  getUrl: string;
  /** On a phone: this page opened in the wallet app's browser. Null on a computer, or when the wallet has no such link. */
  openUrl: string | null;
  devnet: string | null;
}

/**
 * What the picker lists under "Get a wallet": every catalog wallet that is not installed, in catalog order.
 * On a phone each also gets its in-app-browser link (when it has one), so the page opens with the wallet in it.
 */
export function walletsToGet(
  installed: readonly string[],
  touch: boolean,
  page: { href: string; origin: string },
  catalog: readonly CatalogWallet[] = walletCatalog(),
): WalletToGet[] {
  const have = new Set(installed.map(key));
  return catalog.filter((w) => !names(w).some((n) => have.has(n))).map((w) => ({
    name: w.name,
    getUrl: w.getUrl,
    openUrl: touch && w.browse ? w.browse(page.href, page.origin) : null,
    devnet: w.devnet,
  }));
}

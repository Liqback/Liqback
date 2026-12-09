import { createPrivateKey, sign as edSign } from "node:crypto";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import type { Page } from "@playwright/test";

/**
 * A mock Wallet Standard wallet, registered in the page before any app code runs, the way a wallet
 * extension registers itself (the `wallet-standard:register-wallet` / `wallet-standard:app-ready` events).
 *
 * It is the wallet, not the chain: it signs with a fresh keypair made in this process (the key never enters
 * the page), and holds nothing. Its answers can be switched mid-test: approve, refuse with `{ code: 4001 }`,
 * and the chains it offers (devnet, or mainnet only).
 */
export type MockConnect = "approve" | "reject";
export type MockSign = "approve" | "reject";

export interface MockStandardWallet {
  name: string;
  address: string;
  setConnect: (mode: MockConnect) => Promise<void>;
  setSign: (mode: MockSign) => Promise<void>;
  /** Connect prompts (windows the user would see) and sign requests, as counted in the page. */
  calls: () => Promise<{ prompts: number; silent: number; sign: number; chains: string[]; messages: number }>;
}

interface PageConfig {
  name: string;
  address: string;
  publicKey: number[];
  chains: string[];
  trusted: boolean;
  connect: MockConnect;
  sign: MockSign;
}

/** Runs inside the page before any app code. Self-contained: it is serialised into the browser. */
function inject(cfg: PageConfig): void {
  type Account = { address: string; publicKey: Uint8Array; chains: string[]; features: string[] };
  type Listener = (p: { accounts?: Account[]; chains?: string[] }) => void;
  const w = window as unknown as { __mockWalletSign: (b64: string) => Promise<string>; __mockWalletSignMessage: (b64: string) => Promise<string>; __mockStandard?: unknown };
  const ctl = { connect: cfg.connect, sign: cfg.sign, prompts: 0, silent: 0, signCalls: 0, signChains: [] as string[], messageCalls: 0 };
  const listeners = new Set<Listener>();
  const account: Account = { address: cfg.address, publicKey: Uint8Array.from(cfg.publicKey), chains: cfg.chains, features: ["solana:signTransaction", "solana:signMessage"] };
  let accounts: Account[] = [];
  let trusted = cfg.trusted;
  const emit = (p: { accounts?: Account[] }) => listeners.forEach((l) => l(p));
  const toB64 = (bytes: Uint8Array) => {
    let s = "";
    bytes.forEach((b) => (s += String.fromCharCode(b)));
    return btoa(s);
  };
  const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  // A neutral square: the picker shows each wallet's own icon, and this is the mock's.
  const icon = "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect width="28" height="28" rx="6" fill="#525252"/><path d="M8 10h12v8H8z" fill="#F4F1EA"/></svg>');

  const wallet = {
    version: "1.0.0",
    name: cfg.name,
    icon,
    chains: cfg.chains,
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        async connect(input?: { silent?: boolean }) {
          if (input?.silent) {
            ctl.silent += 1;
            accounts = trusted ? [account] : [];
            return { accounts };
          }
          ctl.prompts += 1;
          if (ctl.connect === "reject") throw { code: 4001, message: "User rejected the request." };
          trusted = true;
          accounts = [account];
          emit({ accounts });
          return { accounts };
        },
      },
      "standard:disconnect": {
        version: "1.0.0",
        async disconnect() {
          accounts = [];
          emit({ accounts });
        },
      },
      "standard:events": {
        version: "1.0.0",
        on(_event: string, l: Listener) {
          listeners.add(l);
          return () => listeners.delete(l);
        },
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: ["legacy", 0],
        async signTransaction(...inputs: { transaction: Uint8Array; chain?: string }[]) {
          ctl.signCalls += 1;
          if (ctl.sign === "reject") throw { code: 4001, message: "User rejected the request." };
          const out = [];
          for (const i of inputs) {
            ctl.signChains.push(i.chain ?? "");
            out.push({ signedTransaction: fromB64(await w.__mockWalletSign(toB64(i.transaction))) });
          }
          return out;
        },
      },
      "solana:signMessage": {
        version: "1.0.0",
        async signMessage(...inputs: { message: Uint8Array }[]) {
          ctl.messageCalls += 1;
          if (ctl.sign === "reject") throw { code: 4001, message: "User rejected the request." };
          const out = [];
          for (const i of inputs) out.push({ signedMessage: i.message, signature: fromB64(await w.__mockWalletSignMessage(toB64(i.message))) });
          return out;
        },
      },
    },
  };

  const register = (api: { register: (x: unknown) => unknown }) => api.register(wallet);
  // The Wallet Standard handshake, both ways round: announce now, and answer the app when it is ready.
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
  w.__mockStandard = ctl;
}

/** Register the mock on `page`. Call before the first navigation. */
export async function installStandardWallet(
  page: Page,
  opts: { name?: string; chains?: string[]; trusted?: boolean; connect?: MockConnect; sign?: MockSign } = {},
): Promise<MockStandardWallet> {
  const key = Keypair.generate();
  await page.exposeFunction("__mockWalletSign", (b64: string): string => {
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
    tx.sign([key]);
    return Buffer.from(tx.serialize()).toString("base64");
  });
  // The same key signs plain messages (a profile name): Ed25519 over the bytes, as a wallet's signMessage does.
  const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
  const privateKey = createPrivateKey({
    key: { kty: "OKP", crv: "Ed25519", d: b64url(key.secretKey.slice(0, 32)), x: b64url(key.publicKey.toBytes()) },
    format: "jwk",
  });
  await page.exposeFunction("__mockWalletSignMessage", (b64: string): string => edSign(null, Buffer.from(b64, "base64"), privateKey).toString("base64"));
  const cfg: PageConfig = {
    name: opts.name ?? "Mock Wallet",
    address: key.publicKey.toBase58(),
    publicKey: [...key.publicKey.toBytes()],
    chains: opts.chains ?? ["solana:mainnet", "solana:devnet", "solana:testnet"],
    trusted: opts.trusted ?? false,
    connect: opts.connect ?? "approve",
    sign: opts.sign ?? "approve",
  };
  await page.addInitScript(inject, cfg);
  type Ctl = { connect: MockConnect; sign: MockSign; prompts: number; silent: number; signCalls: number; signChains: string[]; messageCalls: number };
  type Win = { __mockStandard: Ctl };
  return {
    name: cfg.name,
    address: cfg.address,
    setConnect: (mode) =>
      page.evaluate((m) => {
        (window as unknown as Win).__mockStandard.connect = m;
      }, mode),
    setSign: (mode) =>
      page.evaluate((m) => {
        (window as unknown as Win).__mockStandard.sign = m;
      }, mode),
    calls: () =>
      page.evaluate(() => {
        const c = (window as unknown as Win).__mockStandard;
        return { prompts: c.prompts, silent: c.silent, sign: c.signCalls, chains: c.signChains, messages: c.messageCalls };
      }),
  };
}

/**
 * Block every way a page funds a wallet: Predict's devnet faucet (the burner kit calls it from the browser),
 * Liqback's own test funds, and the keeper's fee SOL. Nothing in a run with this can move devnet funds.
 */
export async function blockFunding(page: Page): Promise<{ blocked: () => string[] }> {
  const blocked: string[] = [];
  const refuse = async (route: import("@playwright/test").Route) => {
    blocked.push(route.request().url());
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: "blocked in this test" }) });
  };
  await page.route("https://pm-amm-devnet.vercel.app/api/faucet**", refuse);
  await page.route("**/api/cover/gas**", refuse);
  await page.route("**/api/cover/faucet**", refuse);
  return { blocked: () => blocked };
}

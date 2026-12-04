import fs from "node:fs";
import bs58 from "bs58";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import type { Page } from "@playwright/test";
import { BURNER_STATE } from "./paths";

/**
 * A stand-in for the Solflare browser extension.
 *
 * A headless browser cannot run the real extension or tap its approval window,
 * so this puts an object with the extension's shape on `window.solflare`. It is
 * the wallet, not the chain: every signature it gives is a real ed25519
 * signature made with the suite's funded devnet test wallet, and everything
 * after it (RPC, the pm-AMM program, the keeper) is the real thing.
 *
 * Its answers can be switched mid-test to the ones the real extension gives
 * when a person says no: connect() resolving `false`, a thrown `{ code: 4001 }`
 * object, a request that never settles (its window was closed), a transaction
 * handed back without a signature.
 */
export type ConnectMode = "approve" | "decline" | "throw-object" | "never";
export type SignMode = "approve" | "refuse" | "blank";

export const LAST_SOLFLARE_KEY = "airbag.solflare.last";

/** The suite's funded devnet wallet (created by the setup project). The key never leaves this process. */
export function testWallet(): Keypair {
  const state = JSON.parse(fs.readFileSync(BURNER_STATE, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const secret = state.origins.flatMap((o) => o.localStorage).find((e) => e.name === "airbag")?.value;
  if (!secret) throw new Error("no test wallet in the saved browser storage: the setup project has not run");
  return Keypair.fromSecretKey(bs58.decode(secret));
}

export interface StandIn {
  address: string;
  /** How many transactions the wallet has actually signed (counted outside the page). */
  signatures: () => number;
  setConnect: (mode: ConnectMode) => Promise<void>;
  setSign: (mode: SignMode) => Promise<void>;
  calls: () => Promise<{ connect: number; sign: number }>;
}

interface PageConfig {
  address: string;
  connect: ConnectMode;
  sign: SignMode;
  alreadyConnected: boolean;
}

/** Runs inside the page before any app code. Self-contained: it is serialised into the browser. */
function inject(cfg: PageConfig): void {
  type Listener = (...args: unknown[]) => void;
  type SignFn = (b64: string, versioned: boolean) => Promise<string>;
  interface AnyTx {
    version?: unknown;
    serialize(o?: { requireAllSignatures: boolean; verifySignatures: boolean }): Uint8Array;
  }
  const w = window as unknown as { solflare?: unknown; __solflareStandIn?: unknown; __airbagSolflareSign: SignFn };
  const listeners: Record<string, Set<Listener>> = {};
  const emit = (event: string, ...args: unknown[]) => listeners[event]?.forEach((cb) => cb(...args));
  const key = { toString: () => cfg.address, toBase58: () => cfg.address };
  const ctl = { connect: cfg.connect, sign: cfg.sign, connectCalls: 0, signCalls: 0 };
  const toB64 = (bytes: Uint8Array) => {
    let s = "";
    bytes.forEach((b) => (s += String.fromCharCode(b)));
    return btoa(s);
  };
  const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  const signOne = async (tx: AnyTx) => {
    ctl.signCalls += 1;
    if (ctl.sign === "refuse") throw { code: 4001, message: "User rejected the request." };
    const versioned = typeof tx.version !== "undefined";
    const bytes = versioned ? tx.serialize() : tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    if (ctl.sign === "blank") return { serialize: () => bytes };
    const signed = fromB64(await w.__airbagSolflareSign(toB64(bytes), versioned));
    return { serialize: () => signed };
  };

  const provider = {
    isSolflare: true,
    isConnected: cfg.alreadyConnected,
    publicKey: cfg.alreadyConnected ? key : (null as typeof key | null),
    async connect(): Promise<boolean> {
      ctl.connectCalls += 1;
      if (ctl.connect === "decline") return false;
      if (ctl.connect === "throw-object") throw { code: 4001, message: "User rejected the request." };
      if (ctl.connect === "never") return new Promise<boolean>(() => undefined);
      provider.isConnected = true;
      provider.publicKey = key;
      emit("connect", key);
      return true;
    },
    async disconnect(): Promise<void> {
      provider.isConnected = false;
      provider.publicKey = null;
      emit("disconnect");
    },
    signTransaction: signOne,
    async signAllTransactions(txs: AnyTx[]) {
      const out = [];
      for (const tx of txs) out.push(await signOne(tx));
      return out;
    },
    on(event: string, cb: Listener) {
      (listeners[event] ??= new Set()).add(cb);
    },
    off(event: string, cb: Listener) {
      listeners[event]?.delete(cb);
    },
  };
  w.solflare = provider;
  w.__solflareStandIn = ctl;
}

/** Install the stand-in on `page`. Call before the first navigation. */
export async function installSolflare(
  page: Page,
  opts: { connect?: ConnectMode; sign?: SignMode; alreadyConnected?: boolean } = {},
): Promise<StandIn> {
  const wallet = testWallet();
  let signatures = 0;
  await page.exposeFunction("__airbagSolflareSign", (b64: string, versioned: boolean): string => {
    const bytes = Buffer.from(b64, "base64");
    signatures += 1;
    if (versioned) {
      const tx = VersionedTransaction.deserialize(bytes);
      tx.sign([wallet]);
      return Buffer.from(tx.serialize()).toString("base64");
    }
    const tx = Transaction.from(bytes);
    tx.partialSign(wallet);
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  });
  const cfg: PageConfig = {
    address: wallet.publicKey.toBase58(),
    connect: opts.connect ?? "approve",
    sign: opts.sign ?? "approve",
    alreadyConnected: opts.alreadyConnected ?? false,
  };
  await page.addInitScript(inject, cfg);
  type Ctl = { connect: ConnectMode; sign: SignMode; connectCalls: number; signCalls: number };
  type Win = { __solflareStandIn: Ctl };
  return {
    address: cfg.address,
    signatures: () => signatures,
    setConnect: (mode) =>
      page.evaluate((m) => {
        (window as unknown as Win).__solflareStandIn.connect = m;
      }, mode),
    setSign: (mode) =>
      page.evaluate((m) => {
        (window as unknown as Win).__solflareStandIn.sign = m;
      }, mode),
    calls: () =>
      page.evaluate(() => {
        const c = (window as unknown as Win).__solflareStandIn;
        return { connect: c.connectCalls, sign: c.signCalls };
      }),
  };
}

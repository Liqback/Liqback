"use client";
/**
 * Solflare as a first-class wallet, next to the burner.
 *
 * Talks to the Solflare extension's injected provider (`window.solflare`)
 * directly: connect, sign, disconnect. Airbag builds and sends every
 * transaction itself over its own DEVNET connection, so the wallet only ever
 * signs — it is never asked to send, and nothing here can reach mainnet (the
 * app refuses any cluster but devnet and any mint but mUSDC, see config.ts).
 *
 * The object it returns has the same shape as the kit's `useBurnerWallet()`,
 * so the rest of the app does not care which wallet is active.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { DEVNET, ensureFunded, getBalances, type Balances } from "./pmamm-kit/burner";
import type { BurnerStatus } from "./pmamm-kit/useBurnerWallet";

type AnyTx = Transaction | VersionedTransaction;

interface SolflareProvider {
  isSolflare?: boolean;
  isConnected?: boolean;
  publicKey?: { toString(): string } | null;
  connect(): Promise<unknown>;
  disconnect(): Promise<void>;
  signTransaction(tx: AnyTx): Promise<AnyTx>;
  signAllTransactions(txs: AnyTx[]): Promise<AnyTx[]>;
  on?(event: string, cb: (...args: unknown[]) => void): void;
  off?(event: string, cb: (...args: unknown[]) => void): void;
  removeListener?(event: string, cb: (...args: unknown[]) => void): void;
}

const provider = (): SolflareProvider | null => {
  if (typeof window === "undefined") return null;
  const p = (window as unknown as { solflare?: SolflareProvider }).solflare;
  return p?.isSolflare ? p : null;
};

/**
 * The extension may hand back a transaction built by its own copy of
 * web3.js. Round-trip it through bytes so the rest of the app always holds
 * an instance of ours.
 */
function adopt<T extends AnyTx>(original: T, signed: AnyTx): T {
  try {
    if (original instanceof VersionedTransaction) {
      return VersionedTransaction.deserialize(signed.serialize()) as T;
    }
    const bytes = (signed as Transaction).serialize({ requireAllSignatures: false, verifySignatures: false });
    return Transaction.from(bytes) as T;
  } catch {
    return signed as T;
  }
}

const userRejected = (e: unknown) => /reject|denied|cancel|declin/i.test(e instanceof Error ? e.message : String(e));

export function useSolflare(rpc: string) {
  const connection = useMemo(() => new Connection(rpc, "confirmed"), [rpc]);
  const [available, setAvailable] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [publicKey, setPublicKey] = useState<PublicKey | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [status, setStatus] = useState<BurnerStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const fundRun = useRef(0);

  // The extension injects after first paint on some browsers: look twice.
  useEffect(() => {
    const check = () => setAvailable(Boolean(provider()));
    check();
    const t1 = setTimeout(check, 600);
    const t2 = setTimeout(check, 2500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  const reset = useCallback(() => {
    setPublicKey(null);
    setBalances(null);
    setStatus("loading");
    setError(null);
  }, []);

  const connect = useCallback(async (): Promise<boolean> => {
    const p = provider();
    setConnectError(null);
    if (!p) {
      setConnectError("Solflare was not found in this browser. Install the extension, or keep using the burner wallet.");
      return false;
    }
    setConnecting(true);
    try {
      await p.connect();
      const key = p.publicKey?.toString();
      if (!key) throw new Error("Solflare did not return an address.");
      setPublicKey(new PublicKey(key));
      return true;
    } catch (e) {
      setConnectError(userRejected(e) ? "Connection was cancelled in Solflare." : `Solflare: ${(e as Error).message}`);
      return false;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    try {
      await provider()?.disconnect();
    } catch {
      // the local state is what matters
    }
    reset();
  }, [reset]);

  // Follow the wallet: a disconnect or an account switch inside Solflare.
  useEffect(() => {
    const p = provider();
    if (!p?.on || !publicKey) return;
    const onDisconnect = () => reset();
    const onAccount = () => {
      const key = provider()?.publicKey?.toString();
      if (!key) reset();
      else setPublicKey((cur) => (cur && cur.toBase58() === key ? cur : new PublicKey(key)));
    };
    p.on("disconnect", onDisconnect);
    p.on("accountChanged", onAccount);
    const off = p.off ?? p.removeListener;
    return () => {
      off?.call(p, "disconnect", onDisconnect);
      off?.call(p, "accountChanged", onAccount);
    };
  }, [publicKey, reset]);

  // Same funding rule as the burner: top up from Predict's devnet faucet when low.
  useEffect(() => {
    if (!publicKey) return;
    const run = ++fundRun.current;
    setStatus("funding");
    ensureFunded(connection, publicKey)
      .then(({ balances: b, fund }) => {
        if (run !== fundRun.current) return;
        setBalances(b);
        if (fund && !fund.funded && b.usdc === 0) {
          setError(fund.reason);
          setStatus("error");
        } else {
          setError(null);
          setStatus("ready");
        }
      })
      .catch((e: unknown) => {
        if (run !== fundRun.current) return;
        setError(e instanceof Error ? e.message : "Could not read devnet balances.");
        setStatus("error");
      });
  }, [connection, publicKey]);

  const client: PmAmmClient | null = useMemo(() => {
    if (!publicKey) return null;
    const wallet = {
      publicKey,
      signTransaction: async <T extends AnyTx>(tx: T): Promise<T> => {
        const p = provider();
        if (!p) throw new Error("Solflare is no longer available.");
        return adopt(tx, await p.signTransaction(tx));
      },
      signAllTransactions: async <T extends AnyTx>(txs: T[]): Promise<T[]> => {
        const p = provider();
        if (!p) throw new Error("Solflare is no longer available.");
        const signed = await p.signAllTransactions(txs);
        return txs.map((tx, i) => adopt(tx, signed[i]));
      },
    };
    const anchor = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
    return PmAmmClient.fromProvider(anchor, DEVNET.programId, DEVNET.usdcMint);
  }, [connection, publicKey]);

  const refresh = useCallback(async () => {
    if (publicKey) setBalances(await getBalances(connection, publicKey));
  }, [connection, publicKey]);

  /** Re-run the faucet check for the connected wallet. */
  const refund = useCallback(() => {
    setPublicKey((cur) => (cur ? new PublicKey(cur.toBase58()) : cur));
  }, []);

  return {
    available,
    connecting,
    connected: Boolean(publicKey),
    connectError,
    connect,
    disconnect,
    refund,
    /** Same shape as `useBurnerWallet()`. */
    wallet: {
      publicKey,
      client,
      connection,
      balances,
      status,
      error,
      refresh,
      exportKey: () => null as string | null,
      importKey: (_secret: string) => undefined,
      reset: () => void disconnect(),
    },
  };
}

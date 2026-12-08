"use client";
/**
 * Solflare as a first-class wallet, next to the burner.
 *
 * Talks to the Solflare extension's injected provider (`window.solflare`)
 * directly: connect, sign, disconnect. Liqback builds and sends every
 * transaction itself over its own DEVNET connection, so the wallet only ever
 * signs — it is never asked to send, and nothing here can reach mainnet (the
 * app refuses any cluster but devnet and any mint but mUSDC, see config.ts).
 *
 * The object it returns has the same shape as the kit's `useBurnerWallet()`,
 * so the rest of the app does not care which wallet is active.
 *
 * How the extension's answers are read, and how what it signs is checked,
 * lives in solflare-core.ts (pure, unit-tested).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { inFlightCount } from "./in-flight";
import { DEVNET, type Balances } from "./pmamm-kit/burner";
import { topUp, type FaucetAnswer, type WalletStatus } from "./burner-wallet";
import { BALANCE_READ_FAILED, useBalanceReads } from "./use-balance-reads";
import {
  adoptSigned,
  asAddress,
  connectSolflare,
  injectedSolflare,
  LAST_SOLFLARE_KEY,
  missingSolflareCopy,
  walletError,
  type AnyTx,
  type SolflareProvider,
} from "./solflare-core";

const provider = (): SolflareProvider | null => (typeof window === "undefined" ? null : injectedSolflare(window));

const readLast = (): string | null => {
  try {
    return asAddress(localStorage.getItem(LAST_SOLFLARE_KEY));
  } catch {
    return null;
  }
};

const writeLast = (address: string | null) => {
  try {
    if (address) localStorage.setItem(LAST_SOLFLARE_KEY, address);
    else localStorage.removeItem(LAST_SOLFLARE_KEY);
  } catch {
    // storage disabled: the connection still works, it is just not remembered
  }
};

const isTouch = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

export function useSolflare(rpc: string) {
  const connection = useMemo(() => new Connection(rpc, "confirmed"), [rpc]);
  const [available, setAvailable] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [publicKey, setPublicKey] = useState<PublicKey | null>(null);
  const [lastAddress, setLastAddress] = useState<string | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [status, setStatus] = useState<WalletStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  /** Predict's faucet's last answer for the connected wallet (null until it is asked). */
  const [lastFund, setLastFund] = useState<FaucetAnswer | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const fundRun = useRef(0);
  // Each connection request gets a number; only the newest may report a failure.
  const attempt = useRef(0);
  const { read, settleOnRead } = useBalanceReads(connection, publicKey, setBalances, setStatus, setError);

  /** Solflare said yes: make this address the active wallet and remember it. */
  const adopt = useCallback((address: string) => {
    attempt.current += 1;
    setConnecting(false);
    setConnectError(null);
    setPublicKey((cur) => (cur && cur.toBase58() === address ? cur : new PublicKey(address)));
    setLastAddress(address);
    writeLast(address);
  }, []);

  // The extension injects after first paint on some browsers: look a few times.
  // If it is already connected to the wallet used here last time, pick that up
  // without asking: reading state opens no window. Never under a running transaction.
  useEffect(() => {
    const last = readLast();
    setLastAddress(last);
    let done = false;
    const check = () => {
      const p = provider();
      setAvailable(Boolean(p));
      if (done || !p || !last || !p.isConnected || inFlightCount("tx:") > 0) return;
      if (asAddress(p.publicKey) === last) {
        done = true;
        adopt(last);
      }
    };
    check();
    const t1 = setTimeout(check, 600);
    const t2 = setTimeout(check, 2500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [adopt]);

  const reset = useCallback(() => {
    setPublicKey(null);
    setBalances(null);
    setStatus("loading");
    setError(null);
  }, []);

  /**
   * Ask Solflare to connect. Safe to call again while an earlier request is
   * still waiting (a closed Solflare window never answers): the newest request
   * wins, and an approval from any of them connects.
   */
  const connect = useCallback(async (): Promise<boolean> => {
    const p = provider();
    setConnectError(null);
    if (!p) {
      setConnectError(missingSolflareCopy(isTouch()));
      return false;
    }
    const run = ++attempt.current;
    setConnecting(true);
    const outcome = await connectSolflare(p, {
      // A yes that arrives after the app stopped waiting still connects, unless a transaction is mid-flight.
      onLate: (address) => {
        if (inFlightCount("tx:") === 0) adopt(address);
      },
    });
    if (outcome.ok) {
      adopt(outcome.address);
      return true;
    }
    if (run === attempt.current) {
      setConnecting(false);
      setConnectError(outcome.message);
    }
    return false;
  }, [adopt]);

  /** Back to the burner, by the user's choice: the wallet is no longer remembered. */
  const disconnect = useCallback(async () => {
    attempt.current += 1;
    setConnecting(false);
    setLastAddress(null);
    writeLast(null);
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
    const onAccount = (next?: unknown) => {
      const key = asAddress(next) ?? asAddress(provider()?.publicKey);
      if (!key) reset();
      else adopt(key);
    };
    p.on("disconnect", onDisconnect);
    p.on("accountChanged", onAccount);
    const off = p.off ?? p.removeListener;
    return () => {
      off?.call(p, "disconnect", onDisconnect);
      off?.call(p, "accountChanged", onAccount);
    };
  }, [publicKey, reset, adopt]);

  // Same funding rule as the burner: top up from Predict's devnet faucet when low. Connecting is
  // itself a tap, so a newly connected Solflare wallet is funded at once.
  const fundOnce = useCallback(async (key: PublicKey): Promise<FaucetAnswer | null> => {
    const run = ++fundRun.current;
    settleOnRead.current = false; // this run settles the status itself
    setStatus("funding");
    try {
      const { balances: b, fund: f } = await topUp(connection, key);
      if (run !== fundRun.current) return f;
      setBalances(b);
      setLastFund(f);
      if (f && !f.funded && b.usdc === 0) {
        setError(f.reason);
        setStatus("error");
      } else {
        setError(null);
        setStatus("ready");
      }
      return f;
    } catch {
      // The balance read failed; the faucet was not asked. Read again with backoff (reads only): the
      // first good read settles the status, and the next tap funds.
      if (run === fundRun.current) {
        setError(BALANCE_READ_FAILED);
        setStatus("error");
        settleOnRead.current = true;
        void read(key);
      }
      return null;
    }
  }, [connection, read, settleOnRead]);

  // One funding run at a time per wallet (a second claim would be refused and land after the first).
  const inflight = useRef<{ key: string; p: Promise<FaucetAnswer | null> } | null>(null);
  const fund = useCallback((): Promise<FaucetAnswer | null> => {
    if (!publicKey) return Promise.resolve(null);
    const key = publicKey.toBase58();
    if (inflight.current?.key === key) return inflight.current.p;
    const p: Promise<FaucetAnswer | null> = fundOnce(publicKey).finally(() => {
      if (inflight.current?.p === p) inflight.current = null;
    });
    inflight.current = { key, p };
    return p;
  }, [publicKey, fundOnce]);

  useEffect(() => {
    if (!publicKey) return;
    setLastFund(null);
    void fund();
  }, [publicKey, fund]);

  const client: PmAmmClient | null = useMemo(() => {
    if (!publicKey) return null;
    const live = (): SolflareProvider => {
      const p = provider();
      if (!p) throw new Error("Solflare is no longer available. Reconnect it, or switch back to the burner.");
      return p;
    };
    const wallet = {
      publicKey,
      signTransaction: async <T extends AnyTx>(tx: T): Promise<T> => {
        const p = live();
        let signed: unknown;
        try {
          signed = await p.signTransaction(tx);
        } catch (e) {
          throw walletError(e);
        }
        return adoptSigned(tx, signed, publicKey);
      },
      signAllTransactions: async <T extends AnyTx>(txs: T[]): Promise<T[]> => {
        const p = live();
        let signed: unknown;
        try {
          signed = await p.signAllTransactions(txs);
        } catch (e) {
          throw walletError(e);
        }
        if (!Array.isArray(signed) || signed.length !== txs.length) {
          throw new Error("Solflare did not return every signed transaction. Nothing was sent.");
        }
        return txs.map((tx, i) => adoptSigned(tx, (signed as unknown[])[i], publicKey));
      },
    };
    const anchor = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
    return PmAmmClient.fromProvider(anchor, DEVNET.programId, DEVNET.usdcMint);
  }, [connection, publicKey]);

  /** Re-read balances (call after a trade). Never throws: a failed read is read again with backoff, and keeps the last good balances. */
  const refresh = useCallback(async () => {
    if (publicKey) await read(publicKey);
  }, [publicKey, read]);

  /** Re-run the faucet check for the connected wallet. */
  const refund = useCallback(() => {
    setPublicKey((cur) => (cur ? new PublicKey(cur.toBase58()) : cur));
  }, []);

  return {
    available,
    connecting,
    connected: Boolean(publicKey),
    connectError,
    /** The Solflare address this browser used last (null after an explicit disconnect). */
    lastAddress,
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
      fund,
      lastFund,
      exportKey: () => null as string | null,
      importKey: (_secret: string) => undefined,
      reset: () => void disconnect(),
    },
  };
}

"use client";
/**
 * The visitor's own Solana wallet, next to the test (burner) wallet: Phantom, Solflare, Backpack or any
 * other wallet that registers with Wallet Standard (wallet-standard.ts finds them).
 *
 * Liqback builds and sends every transaction itself over its own DEVNET connection, through the same
 * PmAmmClient calls as the burner, so the wallet only ever signs: it is never asked to send, and what it
 * signs is checked byte for byte against what Liqback built (wallet-core.ts `signChecked`). A wallet whose
 * account does not offer devnet is told so and asked for nothing (the app itself refuses any cluster but
 * devnet and any mint but mUSDC, see config.ts).
 *
 * Bundle: the discovery code is loaded with `import()` only when the picker opens or when this browser
 * remembers a connected wallet; a visitor on the test wallet never downloads it.
 *
 * The object it returns has the same `wallet` shape as the kit's `useBurnerWallet()`, so the rest of the
 * app does not care which wallet is active.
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
  connectGate,
  LAST_WALLET_KEY,
  LAST_WALLET_NAME_KEY,
  missingWalletCopy,
  networkProblem,
  readRemembered,
  type AnyTx,
  type WalletAccount,
  type WalletHandle,
} from "./wallet-core";

type StandardModule = typeof import("./wallet-standard");
let standardModule: Promise<StandardModule> | null = null;
/** The discovery, connect and signing code (wallet-standard.ts, wallet-sign.ts), fetched once, on demand. */
const loadStandard = () => (standardModule ??= import("./wallet-standard"));

/** A wallet the picker can offer: its own name and icon. */
export interface WalletChoice {
  name: string;
  icon: string | null;
}

const readLast = () => {
  try {
    return readRemembered((k) => localStorage.getItem(k));
  } catch {
    return null;
  }
};

const writeLast = (w: { address: string; name: string } | null) => {
  try {
    if (w) {
      localStorage.setItem(LAST_WALLET_KEY, w.address);
      localStorage.setItem(LAST_WALLET_NAME_KEY, w.name);
    } else {
      localStorage.removeItem(LAST_WALLET_KEY);
      localStorage.removeItem(LAST_WALLET_NAME_KEY);
    }
  } catch {
    // storage disabled: the connection still works, it is just not remembered
  }
};

const isTouch = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function useWallet(rpc: string) {
  const connection = useMemo(() => new Connection(rpc, "confirmed"), [rpc]);
  /** The wallets found in this browser; null until discovery has run (it runs when the picker opens). */
  const [wallets, setWallets] = useState<WalletChoice[] | null>(null);
  /** The name of the wallet being asked to connect, while it is being asked. */
  const [connecting, setConnecting] = useState<string | null>(null);
  const [active, setActive] = useState<{ handle: WalletHandle; account: WalletAccount } | null>(null);
  const [publicKey, setPublicKey] = useState<PublicKey | null>(null);
  const [last, setLast] = useState<{ address: string; name: string } | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [status, setStatus] = useState<WalletStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  /** Predict's faucet's last answer for the connected wallet (null until it is asked). */
  const [lastFund, setLastFund] = useState<FaucetAnswer | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const fundRun = useRef(0);
  // Each connection request gets a number; only the newest may report a failure.
  const attempt = useRef(0);
  // Which wallet the user is waiting on: only its yes may connect (a late one after they moved on is ignored).
  const [gate] = useState(connectGate);
  const watching = useRef<(() => void) | null>(null);
  // The signer reads this at signing time: an account switch or a network change applies to the next signature.
  const activeRef = useRef(active);
  activeRef.current = active;
  const { read, settleOnRead } = useBalanceReads(connection, publicKey, setBalances, setStatus, setError);

  /** The wallet said yes: make this account the active wallet and remember it. */
  const adopt = useCallback((handle: WalletHandle, account: WalletAccount) => {
    attempt.current += 1;
    gate.cancel();
    setConnecting(null);
    setConnectError(null);
    const next = { handle, account };
    activeRef.current = next;
    setActive(next);
    setPublicKey((cur) => (cur && cur.toBase58() === account.address ? cur : new PublicKey(account.address)));
    const remembered = { address: account.address, name: handle.name };
    setLast(remembered);
    writeLast(remembered);
  }, [gate]);

  /** Find the wallets in this browser now (loading the discovery code the first time), and follow new ones. */
  const discover = useCallback(async (): Promise<WalletHandle[]> => {
    const m = await loadStandard();
    const list = m.solanaWallets();
    setWallets(list.map((h) => ({ name: h.name, icon: h.icon })));
    if (!watching.current) {
      watching.current = m.watchWallets(() => setWallets(m.solanaWallets().map((h) => ({ name: h.name, icon: h.icon }))));
    }
    return list;
  }, []);

  useEffect(
    () => () => {
      watching.current?.();
      watching.current = null;
    },
    [],
  );

  // A wallet used here before: pick it up again if it still trusts this site, without opening a window.
  // Wallets inject after first paint on some browsers: look a few times. Never under a running
  // transaction. With nothing remembered, nothing is loaded.
  useEffect(() => {
    const remembered = readLast();
    setLast(remembered);
    if (!remembered) return;
    let done = false;
    let cancelled = false;
    const asked = new Set<WalletHandle>();
    const check = async () => {
      if (done || cancelled || inFlightCount("tx:") > 0) return;
      let list: WalletHandle[];
      try {
        list = await discover();
      } catch {
        return;
      }
      const h = list.find((x) => sameName(x.name, remembered.name));
      if (!h || done || cancelled) return;
      let account = h.current();
      if (!account && h.kind === "standard" && !asked.has(h)) {
        asked.add(h); // one silent request per wallet: it opens no window, and is not repeated
        try {
          account = await h.connect(true);
        } catch {
          account = null;
        }
      }
      if (done || cancelled || !account || account.address !== remembered.address) return;
      if (networkProblem(h.name, account.chains) || inFlightCount("tx:") > 0) return;
      // The user is already connecting a wallet, or has one: a quiet pick-up never overrides that.
      if (!gate.idle() || activeRef.current) return;
      done = true;
      adopt(h, account);
    };
    void check();
    const t1 = setTimeout(() => void check(), 600);
    const t2 = setTimeout(() => void check(), 2500);
    return () => {
      cancelled = true;
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [adopt, discover, gate]);

  const reset = useCallback(() => {
    activeRef.current = null;
    setActive(null);
    setPublicKey(null);
    setBalances(null);
    setStatus("loading");
    setError(null);
  }, []);

  /**
   * Ask a wallet to connect: by name (the picker), or the one remembered here (a reconnect). Safe to call
   * again while an earlier request is still waiting (a closed wallet window never answers): the newest
   * request wins, and an approval from any of them connects.
   */
  const connect = useCallback(
    async (name?: string): Promise<boolean> => {
      setConnectError(null);
      const target = name ?? readLast()?.name ?? null;
      let list: WalletHandle[] = [];
      try {
        list = await discover();
      } catch {
        list = [];
      }
      const h = target ? list.find((x) => sameName(x.name, target)) : list[0];
      if (!h) {
        setConnectError(missingWalletCopy(target ?? "A Solana wallet", isTouch()));
        return false;
      }
      const run = ++attempt.current;
      gate.begin(h.name);
      setConnecting(h.name);
      const { connectWallet } = await loadStandard();
      const outcome = await connectWallet(h, {
        // A yes that arrives after the app stopped waiting still connects, but only while this wallet is
        // still the user's choice (not after they picked another or the test wallet) and no transaction is mid-flight.
        onLate: (account) => {
          if (inFlightCount("tx:") === 0 && gate.mayAdopt(h.name)) adopt(h, account);
        },
      });
      if (outcome.ok) {
        // The same rule for a yes inside the wait: the user may have moved on while this window was open.
        if (!gate.mayAdopt(h.name)) return false;
        adopt(h, outcome.account);
        return true;
      }
      if (run === attempt.current) {
        setConnecting(null);
        setConnectError(outcome.message);
      }
      return false;
    },
    [adopt, discover, gate],
  );

  /** The user chose the test wallet while a wallet was still being asked: stop waiting for it. */
  const cancelPending = useCallback(() => {
    attempt.current += 1;
    gate.cancel();
    setConnecting(null);
    setConnectError(null);
  }, [gate]);

  /** Back to the test wallet, by the user's choice: the wallet is no longer remembered. */
  const disconnect = useCallback(async () => {
    attempt.current += 1;
    gate.cancel();
    const h = activeRef.current?.handle;
    setConnecting(null);
    setLast(null);
    writeLast(null);
    reset();
    try {
      await h?.disconnect();
    } catch {
      // the local state is what matters
    }
  }, [reset, gate]);

  // Follow the wallet: a disconnect, an account switch, or a change of network inside it.
  const handle = active?.handle ?? null;
  useEffect(() => {
    if (!handle) return;
    return handle.onChange((account) => {
      if (!account) reset();
      else adopt(handle, account);
    });
  }, [handle, reset, adopt]);

  // Same funding rule as the burner: top up from Predict's devnet faucet when low. Connecting is
  // itself a tap, so a newly connected wallet is funded at once.
  const fundOnce = useCallback(
    async (key: PublicKey): Promise<FaucetAnswer | null> => {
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
    },
    [connection, read, settleOnRead],
  );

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
    const live = () => {
      const a = activeRef.current;
      if (!a || a.account.address !== publicKey.toBase58()) {
        throw new Error("The connected wallet is no longer available. Reconnect it, or switch back to the test wallet. Nothing was sent.");
      }
      return a;
    };
    // The same PmAmmClient the burner uses: only the signer differs, and it signs exactly what it is given.
    const wallet = {
      publicKey,
      // A wallet is connected, so the signing module is already loaded: this import() resolves at once.
      signTransaction: async <T extends AnyTx>(tx: T): Promise<T> => {
        const a = live();
        const { signChecked } = await loadStandard();
        const [signed] = await signChecked(a.handle, a.account, publicKey, [tx]);
        return signed;
      },
      signAllTransactions: async <T extends AnyTx>(txs: T[]): Promise<T[]> => {
        const a = live();
        const { signChecked } = await loadStandard();
        return signChecked(a.handle, a.account, publicKey, txs);
      },
    };
    const anchor = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
    return PmAmmClient.fromProvider(anchor, DEVNET.programId, DEVNET.usdcMint);
  }, [connection, publicKey]);

  /** Re-read balances (call after a trade). Never throws: a failed read is read again with backoff, and keeps the last good balances. */
  const refresh = useCallback(async () => {
    if (publicKey) await read(publicKey);
  }, [publicKey, read]);

  /**
   * Sign a plain message with the connected wallet (`solana:signMessage`): no transaction, nothing sent. Used
   * for a profile name (src/components/ProfileEditor.tsx). Throws a sentence when no wallet is connected, the
   * wallet is on another network, or it cannot sign messages.
   */
  const signMessage = useCallback(
    async (message: Uint8Array): Promise<unknown> => {
      const a = activeRef.current;
      if (!a || !publicKey || a.account.address !== publicKey.toBase58()) {
        throw new Error("The connected wallet is no longer available. Reconnect it, or switch back to the test wallet.");
      }
      const wrong = networkProblem(a.handle.name, a.account.chains);
      if (wrong) throw new Error(wrong);
      try {
        return await a.handle.signMessage(message, publicKey);
      } catch (e) {
        const { walletError } = await import("./wallet-sign");
        throw walletError(e, a.handle.name);
      }
    },
    [publicKey],
  );

  /** Re-run the faucet check for the connected wallet. */
  const refund = useCallback(() => {
    setPublicKey((cur) => (cur ? new PublicKey(cur.toBase58()) : cur));
  }, []);

  return {
    /** The wallets found in this browser (null until the picker has looked). */
    wallets,
    /** Look for wallets now (the picker calls this when it opens). */
    discover,
    /** The wallet being asked to connect, by name, while it is asked. */
    connecting,
    connected: Boolean(publicKey),
    connectError,
    /** The connected wallet's name and icon (null on the test wallet). */
    name: active?.handle.name ?? null,
    icon: active?.handle.icon ?? null,
    /** Said while the connected account does not offer devnet (it switched networks after connecting). */
    networkWarning: active ? networkProblem(active.handle.name, active.account.chains) : null,
    /** The wallet this browser used last (null after an explicit disconnect). */
    lastAddress: last?.address ?? null,
    lastName: last?.name ?? null,
    connect,
    cancelPending,
    disconnect,
    refund,
    signMessage,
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

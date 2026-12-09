"use client";
/**
 * Balance reads for both wallet hooks (the burner's and the connected wallet's): one read, with its re-reads
 * (./balances `readBalancesWithBackoff`), at a time per wallet. Reads only: nothing here asks a faucet or
 * the keeper. An answer lands only while its wallet is still the hook's wallet, and a switch to another
 * wallet drops the previous one's balances until the new one is read.
 *
 * While the wallet's status waits on a read (`settleOnRead.current`: from the burner's page load until a
 * read succeeds, and after a funding run whose read failed), a failed read sets the status to "error" with
 * BALANCE_READ_FAILED. With no balances read yet, ./funding shows that as "unavailable", never as "No test
 * funds yet" or 0. The first good read settles the status: "unfunded" when low, else "ready".
 */
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { Connection, PublicKey } from "@solana/web3.js";
import type { Balances } from "./pmamm-kit/burner";
import { isLow, readBalancesWithBackoff } from "./balances";
import type { WalletStatus } from "./burner-wallet";

export const BALANCE_READ_FAILED = "Devnet RPC is rate-limiting the balance check";

/**
 * Follows the wallet address a hook shows; `seen(next)` is true when `next` is another wallet than the last
 * one seen. Its balances are not known until read: never the previous wallet's (an account switch in the connected wallet).
 * The same address again (the connected wallet's `refund()`, React re-running an effect) and no wallet are not a switch.
 */
export function walletSwitches(): (next: string | null) => boolean {
  let last: string | null = null;
  return (next) => {
    if (next == null) return false;
    const switched = last != null && last !== next;
    last = next;
    return switched;
  };
}

export function useBalanceReads(
  connection: Connection,
  owner: PublicKey | null,
  setBalances: Dispatch<SetStateAction<Balances | null>>,
  setStatus: Dispatch<SetStateAction<WalletStatus>>,
  setError: Dispatch<SetStateAction<string | null>>,
) {
  // The wallet whose answers may land: null once the hook has let go of it (another wallet, unmount).
  const ownerKey = owner?.toBase58() ?? null;
  const activeKey = useRef<string | null>(null);
  useEffect(() => {
    activeKey.current = ownerKey;
    return () => {
      activeKey.current = null;
    };
  }, [ownerKey]);

  // Another wallet (an account switch in the connected wallet): drop the previous wallet's balances until this one is read.
  const switched = useRef(walletSwitches());
  useEffect(() => {
    if (switched.current(ownerKey)) setBalances(null);
  }, [ownerKey, setBalances]);

  /** True while the wallet's status waits on a balance read; the first good read settles it. */
  const settleOnRead = useRef(false);
  const reading = useRef<{ key: string; p: Promise<void> } | null>(null);

  /** Read `who`'s balances, re-reading a failed read with backoff. Joins a read already running for it. Never throws. */
  const read = useCallback(
    (who: PublicKey): Promise<void> => {
      const key = who.toBase58();
      if (reading.current?.key === key) return reading.current.p;
      const mine = () => activeKey.current === key;
      const p: Promise<void> = readBalancesWithBackoff(connection, who, {
        alive: mine,
        onMiss: () => {
          if (!mine() || !settleOnRead.current) return;
          setError(BALANCE_READ_FAILED);
          setStatus("error");
        },
      })
        .then((b) => {
          if (!b || !mine()) return;
          setBalances(b);
          if (settleOnRead.current) {
            settleOnRead.current = false;
            setError(null);
            setStatus(isLow(b) ? "unfunded" : "ready");
          }
        })
        .finally(() => {
          if (reading.current?.p === p) reading.current = null;
        });
      reading.current = { key, p };
      return p;
    },
    [connection, setBalances, setStatus, setError],
  );

  return { read, settleOnRead };
}

"use client";
/**
 * Airbag's burner wallet: the Predict kit's burner (./pmamm-kit, kept verbatim), funded lazily.
 *
 * The kit's `useBurnerWallet` asks Predict's faucet on every first load, so every page view (even
 * /stats or /safety) cost a faucet claim and, for a wallet out of SOL, a keeper fee grant
 * (FINAL_SWEEP P2-3). This hook reads the balances on load and asks the faucet only when `fund()`
 * is called: the first "Try it now" / "Get Covered" / Activate tap. It also keeps the faucet's
 * HTTP status, so a rate limit (429) can be told apart and answered with Airbag's own test funds.
 *
 * DEVNET ONLY, as the kit says: the secret key lives in localStorage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import {
  DEVNET,
  LOW,
  type Balances,
  createBurnerClient,
  exportBurner,
  importBurner,
  loadOrCreateBurner,
  resetBurner,
} from "./pmamm-kit/burner";
import { readBalances, rereadBalances } from "./balances";

/**
 * "unfunded": low on mUSDC or SOL and nobody has asked the faucet yet; `fund()` asks it.
 * "waiting" is never set here: ./funding derives it from a faucet refusal.
 */
export type WalletStatus = "loading" | "unfunded" | "funding" | "ready" | "error";

export type FaucetAnswer =
  | { funded: true; signature: string; usdc: number; sol: number }
  | {
      funded: false;
      reason: string;
      retryAfterSecs?: number;
      /** The faucet's HTTP status; absent when it could not be reached. */
      httpStatus?: number;
      /** HTTP 429: the faucet says "not now", and works again after `retryAfterSecs`. */
      rateLimited: boolean;
    };

/** Below LOW on either balance: a top-up is due. */
export const isLow = (b: Balances): boolean => b.sol < LOW.sol || b.usdc < LOW.usdc;

/**
 * Ask Predict's faucet for mUSDC (+ devnet SOL for fees) as a "player" wallet. Same request as the
 * kit's `fundBurner`, keeping the HTTP status. Never throws.
 */
export async function askFaucet(connection: Connection, owner: PublicKey): Promise<FaucetAnswer> {
  try {
    const res = await fetch(DEVNET.faucetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58(), role: "player" }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; signature?: string; amount?: number; sol?: number };
    if (!res.ok || !body.signature) {
      const retry = Number(res.headers.get("Retry-After")) || undefined;
      return { funded: false, reason: body.error ?? `faucet ${res.status}`, retryAfterSecs: retry, httpStatus: res.status, rateLimited: res.status === 429 };
    }
    await connection.confirmTransaction(body.signature, "confirmed");
    return { funded: true, signature: body.signature, usdc: body.amount ?? 0, sol: body.sol ?? 0 };
  } catch (e) {
    // fetch() only throws on network / CORS failures, with a cryptic message.
    const msg = e instanceof Error ? e.message : String(e);
    return { funded: false, reason: `faucet unreachable (${msg})`, rateLimited: false };
  }
}

/** Ask the faucet only if the wallet is low. Throws only when the balance read fails. */
export async function topUp(connection: Connection, owner: PublicKey): Promise<{ balances: Balances; fund: FaucetAnswer | null }> {
  const before = await readBalances(connection, owner);
  if (!isLow(before)) return { balances: before, fund: null };
  const fund = await askFaucet(connection, owner);
  return { balances: fund.funded ? await readBalances(connection, owner) : before, fund };
}

export function useLazyBurner(opts: { storageKey: string; rpc: string }) {
  const { storageKey, rpc } = opts;
  const connection = useMemo(() => new Connection(rpc, "confirmed"), [rpc]);
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [status, setStatus] = useState<WalletStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  /** The faucet's last answer for this wallet (null until it is asked). */
  const [lastFund, setLastFund] = useState<FaucetAnswer | null>(null);
  // Each balance read or funding run gets a number; only the newest may report.
  const run = useRef(0);

  // localStorage only exists in the browser: create/load after mount (SSR-safe). Creating the
  // keypair is local and free; nothing is asked of the faucet here.
  useEffect(() => setKeypair(loadOrCreateBurner(storageKey)), [storageKey]);

  const client: PmAmmClient | null = useMemo(() => (keypair ? createBurnerClient(connection, keypair) : null), [connection, keypair]);

  const fundOnce = useCallback(
    async (kp: Keypair): Promise<FaucetAnswer | null> => {
      const id = ++run.current;
      setStatus("funding");
      try {
        const { balances: b, fund: f } = await topUp(connection, kp.publicKey);
        if (id !== run.current) return f;
        setBalances(b);
        if (f) setLastFund(f);
        const empty = b.sol === 0 || b.usdc === 0;
        if (f && !f.funded && empty) {
          setError(f.reason);
          setStatus("error");
        } else {
          setError(null);
          setStatus("ready");
        }
        return f;
      } catch {
        // The balance read failed (devnet RPC rate limit); the faucet was not asked.
        if (id === run.current) {
          setError("Devnet RPC is rate-limiting the balance check");
          setStatus("error");
        }
        return null;
      }
    },
    [connection],
  );

  // One funding run at a time per wallet: two taps in a row must not ask the faucet twice (the
  // second claim is refused, and its refusal would land after the first one's success).
  const inflight = useRef<{ key: string; p: Promise<FaucetAnswer | null> } | null>(null);

  /** Ask the faucet now if the wallet is low; resolves with its answer (null when no top-up was due). */
  const fund = useCallback((): Promise<FaucetAnswer | null> => {
    if (!keypair) return Promise.resolve(null);
    const key = keypair.publicKey.toBase58();
    if (inflight.current?.key === key) return inflight.current.p;
    const p: Promise<FaucetAnswer | null> = fundOnce(keypair).finally(() => {
      if (inflight.current?.p === p) inflight.current = null;
    });
    inflight.current = { key, p };
    return p;
  }, [keypair, fundOnce]);

  // First load, and whenever the wallet changes: read the balances only.
  useEffect(() => {
    if (!keypair) return;
    const id = ++run.current;
    setLastFund(null);
    setStatus("loading");
    readBalances(connection, keypair.publicKey)
      .then((b) => {
        if (id !== run.current) return;
        setBalances(b);
        setError(null);
        setStatus(isLow(b) ? "unfunded" : "ready");
      })
      .catch(() => {
        if (id !== run.current) return;
        setError("Devnet RPC is rate-limiting the balance check");
        setStatus("error");
      });
  }, [connection, keypair]);

  /** Re-read balances (call after a trade). Never throws: a failed read keeps the last good balances. */
  const refresh = useCallback(async () => {
    if (!keypair) return;
    const b = await rereadBalances(connection, keypair.publicKey);
    if (b) setBalances(b);
  }, [connection, keypair]);

  // Keypair.publicKey is a getter that returns a new PublicKey on every access: memoize it, or every
  // effect that depends on it re-runs on every render (an endless RPC loop).
  const publicKey = useMemo(() => keypair?.publicKey ?? null, [keypair]);

  return {
    publicKey,
    client,
    connection,
    balances,
    status,
    error,
    refresh,
    /** Ask Predict's faucet now, if the wallet is low. */
    fund,
    /** Predict's faucet's last answer for this wallet, or null. */
    lastFund,
    /** Base58 secret, e.g. for a "copy my wallet" button. */
    exportKey: () => exportBurner(storageKey),
    /** Switch to an exported wallet (e.g. the same user on another device). */
    importKey: (secret: string) => setKeypair(importBurner(secret, storageKey)),
    /** Drop this wallet and start over with a new one (funded on the next tap). */
    reset: () => {
      resetBurner(storageKey);
      setKeypair(loadOrCreateBurner(storageKey));
    },
  };
}

export type LazyWallet = ReturnType<typeof useLazyBurner>;

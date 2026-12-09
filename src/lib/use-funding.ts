"use client";
/**
 * Funding for the active wallet (burner or a connected wallet), on top of what the wallet hooks read:
 *   - lazily: nothing asks Predict's faucet, or the keeper for fee SOL, until the visitor taps to trade
 *     (`requestFunds`), FINAL_SWEEP P2-3;
 *   - a refused faucet is asked again after its retry-after, a few times per page view;
 *   - Liqback's own test funds (`getTestFunds`, POST /api/cover/faucet) when the faucet will not, or whenever
 *     the wallet holds less than one cover costs (`testFunds.offer`), with a small toast once they land;
 *   - the keeper's fee grant (POST /api/cover/gas) for a wallet with mUSDC but no SOL.
 * What it all means on screen is ./funding (pure).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { FaucetAnswer, LazyWallet } from "./burner-wallet";
import { settleQuietly } from "./engine/guards";
import { fmtCstClock } from "./format";
import {
  BOTH_FAILED,
  FALLBACK_IDLE,
  FAUCET_MAX_RETRIES,
  fallbackAnswer,
  faucetRetryDelaySecs,
  fundingTaps,
  fundingView,
  GAS_LOW_SOL,
  grantOf,
  testFundsOffer,
  testFundsToast,
  type FallbackState,
  type FundingNotice,
  type FundingStatus,
} from "./funding";

const GAS_MAX_TRIES = 8;
/** How long the "Liqback sent …" toast stays up. */
const TOAST_MS = 6000;
const GAS_RETRY_MS = 12_000;

/** What the funding hook needs from a wallet hook (the burner's, or the connected wallet's). */
export type FundableWallet = Pick<LazyWallet, "publicKey" | "client" | "balances" | "status" | "error" | "refresh" | "fund"> & {
  lastFund: FaucetAnswer | null;
};

export interface Funding {
  status: FundingStatus;
  error: string | null;
  notice: FundingNotice | null;
  /**
   * The visitor wants to trade: fund the wallet if it is low (no-op when it is ready or already funding). A tap
   * while the balance is not known yet waits for the read, then funds only if the wallet is low.
   */
  requestFunds: () => void;
  /** Ask Predict's faucet again now. */
  retryFunding: () => void;
  /** Liqback's own test funds, when the faucet will not fund this wallet. */
  getTestFunds: () => void;
  /** The "Get test funds from Liqback" button on its own (./funding `testFundsOffer`), and the toast after a claim. */
  testFunds: {
    offer: boolean;
    phase: FallbackState["phase"];
    error: string | null;
    retryable: boolean;
    toast: string | null;
  };
}

export function useFunding(
  raw: FundableWallet,
  opts: { keeperConfigured: boolean | null; alwaysWanted: boolean; coverCostUsdc: number | null },
): Funding {
  const { publicKey, client, balances, status: rawStatus, error: rawError, refresh: rawRefresh, fund: rawFund, lastFund } = raw;
  const walletKey = publicKey?.toBase58() ?? null;
  const [tapped, setTapped] = useState(false);
  const wanted = tapped || opts.alwaysWanted;
  const [fallback, setFallback] = useState<FallbackState>(FALLBACK_IDLE);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);
  const [faucetRetryAt, setFaucetRetryAt] = useState<number | null>(null);
  const faucetRetries = useRef(0);
  const currentWallet = useRef<string | null>(null);

  // A different wallet starts over (Liqback's test funds are one claim per wallet per 24 hours, so their answer is per wallet too).
  useEffect(() => {
    currentWallet.current = walletKey;
    setFallback(FALLBACK_IDLE);
    setFaucetRetryAt(null);
    faucetRetries.current = 0;
  }, [walletKey]);

  const hasUsdc = (balances?.usdc ?? 0) > 0;
  const needsGas = Boolean(balances && balances.sol < GAS_LOW_SOL);
  const funded = hasUsdc && !needsGas;
  const settled = rawStatus === "ready" || rawStatus === "error" || rawStatus === "unfunded";

  // ---- Predict's faucet said no: ask again after its retry-after -----------------------------
  useEffect(() => {
    if (!lastFund || lastFund.funded || hasUsdc || faucetRetries.current >= FAUCET_MAX_RETRIES) {
      setFaucetRetryAt(null);
      return;
    }
    const delay = faucetRetryDelaySecs(lastFund);
    setFaucetRetryAt(Math.floor(Date.now() / 1000) + delay);
    const t = setTimeout(() => {
      faucetRetries.current += 1;
      setFaucetRetryAt(null);
      void rawFund();
    }, delay * 1000);
    return () => clearTimeout(t);
  }, [lastFund, hasUsdc, rawFund]);

  // ---- the keeper's fee grant: mUSDC but no SOL, once the visitor wants to trade ----------------
  const keeperReady = opts.keeperConfigured === true;
  const gasWallet = useRef<unknown>(null);
  const gasTries = useRef(0);
  const [gasRetryAt, setGasRetryAt] = useState(0);
  const [gasError, setGasError] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || !settled || !publicKey || !client || !hasUsdc || !needsGas || !keeperReady) return;
    if (gasWallet.current !== client) {
      gasWallet.current = client; // a new wallet load starts over
      gasTries.current = 0;
    } else if (gasRetryAt === 0 || gasTries.current >= GAS_MAX_TRIES) {
      return; // already asked for this wallet and no retry is due
    }
    gasTries.current += 1;
    const retryLater = (msg: string) => {
      // Public devnet RPC rate-limits hard; a refusal is usually transient.
      if (gasTries.current < GAS_MAX_TRIES) setTimeout(() => setGasRetryAt(Date.now()), GAS_RETRY_MS);
      else setGasError(msg);
    };
    fetch("/api/cover/gas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: publicKey.toBase58() }),
    })
      .then((r) => r.json() as Promise<{ ok: boolean; error?: string }>)
      .then((r) => {
        if (r.ok) setGasError(null);
        else retryLater(r.error ?? "The keeper could not sponsor fees.");
        return rawRefresh();
      })
      .catch(() => retryLater("Fee sponsorship is unreachable."));
  }, [wanted, settled, publicKey, client, hasUsdc, needsGas, keeperReady, rawRefresh, gasRetryAt]);

  // ---- while a wanted wallet is not funded yet, watch its balance ------------------------------
  const sent = fallback.phase === "sent";
  useEffect(() => {
    if (!settled || funded || !(wanted || sent)) return;
    const id = setInterval(() => void rawRefresh().catch(() => undefined), sent ? 2000 : 5000);
    return () => clearInterval(id);
  }, [settled, funded, wanted, sent, rawRefresh]);

  // ---- actions ----------------------------------------------------------------------------------
  const view = fundingView({
    rawStatus,
    balances,
    rawError,
    lastFund,
    wanted,
    faucetRetryAt,
    fallback,
    gasError,
    keeperOffline: opts.keeperConfigured === false,
    clock: fmtCstClock,
  });

  // A tap is never dropped (./funding `fundingTaps`): while the balance is not known yet (the first read in
  // flight, or refused), it waits for the read and then funds only if the wallet is low. The faucet is asked
  // only for a wallet it has not refused yet; a refused one has its retry timer.
  const refused = Boolean(lastFund && !lastFund.funded);
  const [taps] = useState(fundingTaps);
  const [tapSeq, setTapSeq] = useState(0);
  const requestFunds = useCallback(() => {
    setTapped(true);
    setTapSeq((n) => n + 1);
    taps.tap({ key: walletKey, status: rawStatus, refused }, { refresh: rawRefresh, fund: rawFund });
  }, [taps, walletKey, rawStatus, refused, rawRefresh, rawFund]);
  // The read a tap waits on has settled (or had already, between the render and the tap): act on it.
  useEffect(() => {
    taps.settle({ key: walletKey, status: rawStatus, refused }, { fund: rawFund });
  }, [taps, walletKey, rawStatus, refused, rawFund, tapSeq]);

  const retryFunding = useCallback(() => {
    setTapped(true);
    faucetRetries.current = 0;
    void rawFund();
  }, [rawFund]);

  const getTestFunds = useCallback(() => {
    if (!walletKey) return;
    const forWallet = walletKey;
    setTapped(true);
    setFallback({ phase: "sending", error: null, retryable: false });
    fetch("/api/cover/faucet", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: forWallet }),
    })
      .then(async (r) => {
        const body: unknown = await r.json().catch(() => null);
        const next = fallbackAnswer(r.status, body);
        if (currentWallet.current !== forWallet) return;
        setFallback(next);
        if (next.phase === "sent") {
          const grant = grantOf(body);
          if (grant) setToast(testFundsToast(grant));
          // Read the balances now, and twice more in case devnet's read lags the confirmation (a wallet that is
          // still unfunded is also watched below, every 2 s).
          void settleQuietly(rawRefresh);
          for (const ms of [3000, 8000]) setTimeout(() => void settleQuietly(rawRefresh), ms);
        }
      })
      .catch(() => {
        if (currentWallet.current !== forWallet) return;
        setFallback({ phase: "refused", error: BOTH_FAILED, retryable: true });
      });
  }, [walletKey, rawRefresh]);

  const offer = testFundsOffer({
    balances,
    coverCostUsdc: opts.coverCostUsdc,
    keeperOffline: opts.keeperConfigured === false,
    fallback,
    noticeUp: view.notice != null,
  });
  return {
    status: view.status,
    error: view.error,
    notice: view.notice,
    requestFunds,
    retryFunding,
    getTestFunds,
    testFunds: { offer, phase: fallback.phase, error: fallback.error, retryable: fallback.retryable, toast },
  };
}

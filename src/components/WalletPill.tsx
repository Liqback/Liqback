"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Coins, Copy, KeyRound, LogOut, RefreshCw, RotateCcw, UserRound, Wallet } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { solscanAccount } from "@/lib/config";
import { fmtNum, shortAddr } from "@/lib/format";
import { useTxBusy } from "@/lib/in-flight";
import { BALANCE_UNAVAILABLE_LABEL } from "@/lib/funding";
import { AccentPanel } from "./AccentPicker";
import { FundingNotice } from "./FundingNotice";
import { TestFundsOffer, TestFundsToast } from "./TestFundsOffer";

/**
 * The active wallet. Default: a devnet burner, funded on the first tap to trade (truncated address,
 * mUSDC, SOL, export / reset). "Connect wallet" opens the picker (Phantom, Solflare, Backpack, any Wallet
 * Standard wallet); one tap goes back to the burner. A wallet waiting for Predict's
 * faucet shows an amber dot, never red, and the way to Liqback's own test funds, which the menu also offers
 * whenever the wallet holds less than one cover costs. The toast after a claim shows from here.
 */
export function WalletPill() {
  const { burner, walletKind, external, funding, retryFunding } = useApp();
  const isConnected = walletKind === "connected";
  const walletName = external.name ?? "Wallet";
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  // While a transaction is in flight the wallet cannot be swapped out from under it.
  const txBusy = useTxBusy();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Focus inside the menu would be lost with it: it goes back to the key that opened it.
      const inside = box.current?.contains(document.activeElement);
      setOpen(false);
      if (inside) key.current?.focus({ preventScroll: true });
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const addr = burner.publicKey?.toBase58() ?? null;
  const dot =
    burner.status === "ready"
      ? "bg-green"
      : burner.status === "error"
        ? "bg-red"
        : burner.status === "waiting"
          ? "bg-orange"
          : burner.status === "unfunded" || burner.status === "unavailable"
            ? "bg-ink-3"
            : "bg-orange pulse-dot";
  const labels: Record<typeof burner.status, string> = {
    loading: "Creating wallet…",
    funding: "Getting test funds…",
    unfunded: "No test funds yet",
    unavailable: BALANCE_UNAVAILABLE_LABEL,
    waiting: "Waiting for faucet",
    error: (burner.balances?.usdc ?? 0) > 0 ? "Needs fee SOL" : "Not funded",
    ready: isConnected ? walletName : "Burner",
  };
  const label = labels[burner.status];
  // The key's name: what it is, then the words it shows (a phone shows only the figure, which this contains). Its
  // text alone read "GeYi…kjdE0.00 mUSDC" to a screen reader, run together and never saying "wallet".
  // Before the address and balance load both parts are the status label: it is said once ("Wallet Burner", not "Wallet Burner Burner").
  const keyParts = [addr ? shortAddr(addr) : label, burner.balances ? `${fmtNum(burner.balances.usdc, 2)} mUSDC` : label];
  const keyName = `Wallet ${keyParts[0] === keyParts[1] ? keyParts[0] : keyParts.join(" ")}`;

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(`${what} copied`);
    } catch {
      setNote("Copy failed");
    }
    setTimeout(() => setNote(null), 2200);
  };

  return (
    <div ref={box} className="relative">
      <button
        ref={key}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={keyName}
        data-tour="wallet"
        // Under 380px a long label ("Creating wallet…") may take two lines: the key grows for it there, and only there.
        // A phone's sides are 8px: with the unit always on ("956.44 mUSDC"), 10px sides left the logo 0.3px short of
        // its wordmark at 390px, so the wordmark dropped out of the lockup; 8px gives it 3.7px to spare.
        className="hit bar-key mono flex gap-1.5 px-2 text-[11.5px] max-[379px]:h-auto max-[379px]:min-h-9 sm:gap-2 sm:px-3"
      >
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        <span className="hidden sm:inline">{addr ? shortAddr(addr) : label}</span>{" "}
        <span className="text-ink-2">
          {/* The figure always carries its unit, a phone's too: "0.00" alone said nothing (trader walkthrough #20).
              Zero reads "0.00 mUSDC". */}
          {burner.balances ? (
            <>
              {fmtNum(burner.balances.usdc, 2)}
              <span> mUSDC</span>
            </>
          ) : (
            label
          )}
        </span>
        {/* On a phone the unit takes the chevron's room, so the wordmark keeps its place beside the logo. */}
        <ChevronDown size={13} aria-hidden className="max-sm:hidden" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={isConnected ? `${walletName} wallet` : "Burner wallet"}
          className="absolute right-0 z-30 mt-2 w-[300px] rounded-xl border-[1.5px] border-ink bg-card p-4"
        >
          <div className="flex items-center justify-between">
            <span className="label">{isConnected ? `${walletName} · devnet` : "Devnet burner wallet"}</span>
            <span className="badge badge-muted">{label}</span>
          </div>
          <p className="mono mt-3 break-all text-[11.5px] leading-relaxed text-ink">{addr ?? "—"}</p>
          {external.networkWarning && (
            <p role="alert" className="mt-2 text-[12px] leading-snug text-red" data-part="wallet-network-warning">
              {external.networkWarning}
            </p>
          )}
          <dl className="mono mt-3 grid grid-cols-2 gap-2 text-[12px]">
            <div className="rounded-lg border border-ink/20 p-2">
              <dt className="text-ink-3">mUSDC</dt>
              <dd className="mt-0.5 font-medium">{burner.balances ? fmtNum(burner.balances.usdc, 2) : "—"}</dd>
            </div>
            <div className="rounded-lg border border-ink/20 p-2">
              <dt className="text-ink-3">SOL</dt>
              <dd className="mt-0.5 font-medium">{burner.balances ? fmtNum(burner.balances.sol, 4) : "—"}</dd>
            </div>
          </dl>
          {funding.notice ? (
            <FundingNotice part="wallet-pill-funding" className="mt-3" />
          ) : burner.status === "unavailable" ? (
            <p className="mt-3 text-[12px] leading-snug text-ink-2" data-part="wallet-balance-unavailable">
              {burner.error}
            </p>
          ) : (
            burner.status === "error" && burner.error && <p className="mt-3 text-[12px] leading-snug text-red">{burner.error}</p>
          )}

          <div className="mt-3 flex flex-col gap-1.5 text-[12.5px]">
            {addr && (
              <button type="button" className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-bone" onClick={() => void copy(addr, "Address")}>
                <Copy size={14} aria-hidden /> Copy address
              </button>
            )}
            {/* This wallet's public page: its covers from chain, and an optional signed name (the test wallet or a connected wallet). */}
            {addr && (
              <Link
                href={`/profile/${addr}`}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-bone"
                data-part="wallet-profile-link"
              >
                <UserRound size={14} aria-hidden /> Your profile
              </Link>
            )}
            <button type="button" className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-bone" onClick={() => void burner.refresh()}>
              <RefreshCw size={14} aria-hidden /> Refresh balances
            </button>
            {funding.testFunds.offer ? (
              <TestFundsOffer variant="menu" part="wallet-test-funds" />
            ) : (
              burner.status === "unfunded" && (
                <button type="button" className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left font-semibold hover:bg-bone" onClick={funding.request}>
                  <Coins size={14} aria-hidden /> Get free test funds
                </button>
              )
            )}
            {(burner.status === "error" || burner.status === "waiting") && (
              <button type="button" className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-bone" onClick={retryFunding}>
                <RefreshCw size={14} aria-hidden /> Retry funding
              </button>
            )}
            {!isConnected && (
              <>
            <button
              type="button"
              className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-bone"
              onClick={() => {
                const k = burner.exportKey();
                if (k) void copy(k, "Devnet key");
              }}
            >
              <KeyRound size={14} aria-hidden /> Export key (devnet only)
            </button>
            <button
              type="button"
              className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left text-red hover:bg-bone disabled:opacity-50"
              disabled={txBusy}
              onClick={() => {
                if (window.confirm("Drop this burner and create a fresh one? Open policies stay claimable only from the old wallet.")) {
                  burner.reset();
                  setOpen(false);
                }
              }}
            >
              <RotateCcw size={14} aria-hidden /> Reset wallet
            </button>
                <button
                  type="button"
                  className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left font-semibold hover:bg-bone disabled:opacity-50"
                  disabled={txBusy}
                  aria-busy={Boolean(external.connecting)}
                  aria-label="Connect wallet"
                  onClick={() => {
                    external.openPicker();
                    setOpen(false);
                  }}
                >
                  <Wallet size={14} aria-hidden /> {external.connecting ? `Waiting for ${external.connecting}…` : "Connect wallet"}
                </button>
              </>
            )}
            {isConnected && (
              <button
                type="button"
                className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-bone disabled:opacity-50"
                disabled={txBusy}
                onClick={() => {
                  void external.disconnect();
                  setOpen(false);
                }}
              >
                <LogOut size={14} aria-hidden /> Disconnect · back to burner
              </button>
            )}
            {txBusy && <p className="px-1 text-[12px] leading-snug text-ink-2">A transaction is in flight. Wallet changes unlock when it lands.</p>}
            {external.connectError && <p className="px-1 text-[12px] leading-snug text-red">{external.connectError}</p>}
            {addr && (
              <a className="mono mt-1 px-1 text-[11px] text-ink-3 underline underline-offset-2" href={solscanAccount(addr)} target="_blank" rel="noreferrer">
                View on Solscan (devnet) ↗
              </a>
            )}
          </div>
          <p className="mt-3 text-[11px] leading-snug text-ink-3">
            {isConnected
              ? `Liqback only asks ${walletName} to sign devnet transactions, exactly as quoted, and funds this address with test mUSDC from Predict's faucet (or Liqback's own test funds when the faucet is busy). Switch ${walletName} to Devnet to see the balances there.`
              : "Created in this browser and funded on your first tap with test mUSDC from Predict's devnet faucet (or Liqback's own test funds when the faucet is busy). Test funds only — never send real assets here."}
          </p>
          {note && <p className="mono mt-2 text-[11px] text-green">{note}</p>}
          {/* A phone's header has no room for the colour key beside the theme switch: the same panel is here. */}
          <AccentPanel part="wallet-accent" className="mt-3 border-t border-line pt-3 sm:hidden" />
        </div>
      )}
      <TestFundsToast />
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { useTxBusy } from "@/lib/in-flight";
import { catalogEntry, walletsToGet } from "@/lib/wallet-catalog";

/**
 * "Connect wallet": the wallets in this browser first (any Solana wallet that registers with Wallet
 * Standard, each with its own name and icon), then "Use a test wallet" (the zero-setup devnet wallet),
 * then a way to get each named wallet that is not installed. On a phone, a wallet with an in-app browser
 * link opens this page inside that wallet.
 *
 * Loaded on demand (TopBar imports it with next/dynamic when it first opens), with the discovery code it
 * pulls in: none of it is in the page a visitor on the test wallet downloads.
 *
 * A centred dialog from `sm` up; a sheet along the bottom edge on a phone, within thumb reach.
 */
export default function WalletPicker() {
  const { external, funding, walletKind } = useApp();
  const { wallets, discover, connect, connecting, connectError, closePicker, cancelPending } = external;
  const txBusy = useTxBusy();
  const panel = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<{ href: string; origin: string; touch: boolean } | null>(null);

  useEffect(() => {
    void discover();
    setPage({
      href: window.location.href,
      origin: window.location.origin,
      touch: window.matchMedia?.("(pointer: coarse)").matches === true,
    });
  }, [discover]);

  // Focus moves into the dialog, Escape closes it, and focus goes back where it was.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && closePicker();
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("keydown", esc);
      before?.focus?.();
    };
  }, [closePicker]);

  const installed = useMemo(() => wallets ?? [], [wallets]);
  const toGet = useMemo(() => (page ? walletsToGet(installed.map((w) => w.name), page.touch, page) : []), [installed, page]);

  const pick = async (name: string) => {
    if (await connect(name)) closePicker();
  };
  const useTestWallet = () => {
    // A wallet still being asked is no longer wanted: its late yes must not switch the wallet afterwards.
    cancelPending();
    // The test wallet is funded on the first tap to trade; picking it is that tap.
    if (walletKind === "burner") funding.request();
    closePicker();
  };

  return (
    <div className="fixed inset-0 z-40" data-part="wallet-picker">
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 h-full w-full cursor-default bg-ink/40" onClick={closePicker} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-picker-title"
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-2xl border-t-[1.5px] border-ink bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] outline-none sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-20 sm:w-[420px] sm:-translate-x-1/2 sm:rounded-xl sm:border-[1.5px] sm:pb-5"
      >
        <div className="flex items-center justify-between">
          <h2 id="wallet-picker-title" className="font-display text-[18px] font-semibold tracking-[-0.01em] text-ink">
            Connect a wallet
          </h2>
          <button type="button" className="hit rounded-md p-1 text-ink-2 hover:text-ink" aria-label="Close wallet picker" onClick={closePicker}>
            <X size={18} aria-hidden />
          </button>
        </div>
        <p className="mt-1 text-[12.5px] leading-snug text-ink-2">
          Liqback runs on Solana devnet with test funds. Your wallet only signs; Liqback sends each transaction over devnet, exactly as quoted.
        </p>

        <h3 className="label mt-4">In this browser</h3>
        <ul className="mt-2 flex flex-col gap-1.5" data-part="wallet-installed">
          {wallets === null && <li className="px-1 py-2 text-[12.5px] text-ink-3">Looking for wallets…</li>}
          {wallets !== null && installed.length === 0 && (
            <li className="rounded-lg border border-dashed border-ink/30 px-3 py-2.5 text-[12.5px] leading-snug text-ink-2" data-part="wallet-none">
              No Solana wallet found here.{page?.touch ? " Open this page in your wallet app's browser, or use the test wallet." : " Install one below, or use the test wallet."}
            </li>
          )}
          {installed.map((w) => {
            const waiting = connecting === w.name;
            const entry = catalogEntry(w.name);
            const devnet = entry?.devnet;
            return (
              <li key={w.name}>
                <button
                  type="button"
                  // Not locked while waiting: a closed wallet window never answers, so a second tap must be able to ask again.
                  disabled={txBusy}
                  aria-busy={waiting}
                  onClick={() => void pick(w.name)}
                  className="flex w-full items-center gap-3 rounded-lg border-[1.5px] border-ink px-3 py-2.5 text-left hover:bg-bone disabled:opacity-50"
                  data-part="wallet-option"
                >
                  <WalletIcon name={w.name} icon={w.icon ?? entry?.icon ?? null} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-ink">{w.name}</span>
                    {devnet && <span className="block truncate text-[11px] text-ink-3">Devnet: {devnet}</span>}
                  </span>
                  <span className="mono shrink-0 text-[11px] text-ink-2">{waiting ? "Waiting… tap to ask again" : "Detected"}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {connectError && (
          <p role="alert" className="mt-2 text-[12px] leading-snug text-red" data-part="wallet-picker-error">
            {connectError}
          </p>
        )}

        <button
          type="button"
          className="key key-outline mt-4 w-full px-3 py-2.5 text-[13px]"
          onClick={useTestWallet}
          data-part="wallet-use-test"
        >
          Use a test wallet
          <span className="font-normal text-ink-2">· no setup</span>
        </button>

        {toGet.length > 0 && (
          <>
            <h3 className="label mt-5">Get a wallet</h3>
            <ul className="mt-2 flex flex-col divide-y divide-line" data-part="wallet-get">
              {toGet.map((w) => (
                <li key={w.name} className="flex items-center gap-3 py-2">
                  <WalletIcon name={w.name} icon={w.icon} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-ink">{w.name}</span>
                    <span className="block text-[11px] leading-snug text-ink-3">
                      {w.devnet ? `Devnet: ${w.devnet}` : "No Solana devnet setting: it cannot sign here yet"}
                    </span>
                  </span>
                  {w.openUrl && (
                    <a className="key key-outline shrink-0 px-2.5 py-1.5 text-[12px]" href={w.openUrl} rel="noreferrer">
                      Open in app
                    </a>
                  )}
                  <a
                    className="hit inline-flex shrink-0 items-center gap-0.5 text-[12px] font-semibold text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
                    href={w.getUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Get ${w.name}`}
                  >
                    Get <ArrowUpRight size={12} aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The wallet's own icon (as it registers it, or the site's unmodified copy of its mark under /brand/wallets), or its
 * initial in a plain square. An <img> keeps the file's own colours: the accent picker recolours CSS variables only.
 */
function WalletIcon({ name, icon }: { name: string; icon: string | null }) {
  if (icon) {
    // A wallet-supplied data: URI (or a local file) at 28px: nothing for next/image to do.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" width="28" height="28" className="h-7 w-7 shrink-0 rounded-md" data-part="wallet-icon" />;
  }
  return (
    <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink/30 text-[12px] font-semibold text-ink-2">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

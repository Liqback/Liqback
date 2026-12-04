"use client";

import { useApp } from "@/lib/app-context";
import { shortAddr } from "@/lib/format";
import { useTxBusy } from "@/lib/in-flight";
import { needsSolflareReconnect } from "@/lib/solflare-core";

/**
 * Cover bought with Solflare, looked at after a reload: the page is back on the
 * burner, which cannot claim or exit it. This offers the one thing that fixes
 * that. Renders nothing in every other case.
 */
export function SolflareReconnect({ wallet, className = "" }: { wallet: string; className?: string }) {
  const { burner, walletKind, solflare } = useApp();
  const txBusy = useTxBusy();
  const show = needsSolflareReconnect({
    walletKind,
    lastSolflare: solflare.lastAddress,
    activeWallet: burner.publicKey?.toBase58() ?? null,
    policyWallet: wallet,
  });
  if (!show) return null;
  return (
    <button
      type="button"
      className={`key key-outline px-3 py-2 text-[12px] ${className}`}
      disabled={txBusy}
      aria-busy={solflare.connecting}
      title="This cover was bought with your Solflare wallet. Reconnect it to claim or exit."
      onClick={() => void solflare.connect()}
    >
      {solflare.connecting ? "Waiting for Solflare…" : `Reconnect Solflare ${shortAddr(wallet)}`}
    </button>
  );
}

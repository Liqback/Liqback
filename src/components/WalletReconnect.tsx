"use client";

import { useApp } from "@/lib/app-context";
import { shortAddr } from "@/lib/format";
import { useTxBusy } from "@/lib/in-flight";
import { needsWalletReconnect } from "@/lib/wallet-core";

/**
 * Cover bought with the visitor's own wallet, looked at after a reload: the page is back on the test
 * wallet, which cannot claim or exit it. This offers the one thing that fixes that: reconnecting the wallet
 * this browser used (by its name, with no picker in between). Renders nothing in every other case.
 */
export function WalletReconnect({ wallet, className = "" }: { wallet: string; className?: string }) {
  const { burner, walletKind, external } = useApp();
  const txBusy = useTxBusy();
  const show = needsWalletReconnect({
    walletKind,
    lastWallet: external.lastAddress,
    activeWallet: burner.publicKey?.toBase58() ?? null,
    policyWallet: wallet,
  });
  if (!show) return null;
  const name = external.lastName ?? "your wallet";
  return (
    <button
      type="button"
      className={`key key-outline px-3 py-2 text-[12px] ${className}`}
      disabled={txBusy}
      aria-busy={Boolean(external.connecting)}
      title={`This cover was bought with your ${name} wallet. Reconnect it to claim or exit.`}
      onClick={() => void external.connect(external.lastName ?? undefined)}
    >
      {external.connecting ? `Waiting for ${external.connecting}…` : `Reconnect ${name} ${shortAddr(wallet)}`}
    </button>
  );
}

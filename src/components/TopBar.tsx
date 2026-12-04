"use client";

import Link from "next/link";
import { useApp, type Tab } from "@/lib/app-context";
import { CLUSTER_LABEL } from "@/lib/config";
import { keeperStatus, type KeeperTone } from "@/lib/engine/keeper-status";
import { fmtNum, fmtUsd } from "@/lib/format";
import { useTxBusy } from "@/lib/in-flight";
import { AirbagLockup } from "./AirbagLogo";
import { WalletPill } from "./WalletPill";

const DOT: Record<KeeperTone, string> = {
  live: "bg-green pulse-dot",
  warn: "bg-orange",
  down: "bg-red",
  quiet: "bg-ink-3",
};

const TABS: { value: Tab; label: string }[] = [
  { value: "protect", label: "Protect" },
  { value: "underwrite", label: "Underwrite" },
];

export function TopBar({ showTabs = true }: { showTabs?: boolean }) {
  const { tab, setTab, keeper, keeperUnreachable, walletKind, solflare } = useApp();
  // Ticking is not the whole of "live": a keeper under its SOL floors refuses what a tap asks of it.
  const status = keeperStatus(keeper, keeperUnreachable);
  const txBusy = useTxBusy();
  const t = keeper?.traction;

  return (
    // On a phone only the logo, wallet and tabs follow the scroll; the status strip stays at the top of
    // the page. `contents` lets the bar stick to the page rather than to this (short) element.
    // From `sm` up the whole header sticks, as one block.
    <header className="contents sm:sticky sm:top-0 sm:z-20 sm:block sm:border-b-[1.5px] sm:border-ink sm:bg-bone">
      <div className="sticky top-0 z-20 border-b-[1.5px] border-ink bg-bone sm:static sm:z-auto sm:border-b-0 sm:bg-transparent" data-part="top-bar">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-4 py-3 sm:flex-nowrap sm:px-6">
          <Link href="/" aria-label="Airbag home" className="shrink-0">
            <AirbagLockup size={36} />
          </Link>

          {showTabs && (
            <nav aria-label="Mode" className="pill-group order-3 w-full justify-center sm:order-none sm:w-auto">
              {TABS.map((x) => (
                <button
                  key={x.value}
                  type="button"
                  className="pill"
                  aria-pressed={tab === x.value}
                  onClick={() => {
                    setTab(x.value);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  {x.label}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-2">
            {walletKind === "burner" && (
              // Wide screens only (phones connect from the wallet menu). The wrapper does the hiding:
              // `.key` sets its own display and would win over `hidden` on the button itself.
              <span className="hidden lg:inline-flex">
                <button
                  type="button"
                  className="key key-outline px-3 py-2 text-[12px]"
                  // Not locked while waiting: a closed Solflare window never answers, so a second tap must be able to ask again.
                  disabled={txBusy}
                  aria-busy={solflare.connecting}
                  onClick={() => void solflare.connect()}
                  aria-label="Connect Solflare"
                >
                  {solflare.connecting ? "Waiting for Solflare…" : "Connect Solflare"}
                </button>
              </span>
            )}
            <WalletPill />
          </div>
        </div>

        {solflare.connectError && (
          <p role="alert" className="mx-auto max-w-[1240px] px-4 pb-2 text-right text-[12px] text-red sm:px-6">
            {solflare.connectError}
          </p>
        )}
      </div>

      {/* cluster honesty + live on-chain traction (zero is shown as zero) */}
      <div className="border-b border-ink/15 bg-bone sm:border-b-0 sm:border-t sm:bg-transparent" data-part="status-strip">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-1.5 sm:px-6">
          <span className="mono text-[10.5px] text-ink-3">{CLUSTER_LABEL}</span>
          <dl className="mono flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-ink-3" aria-label="On-chain traction">
            <div className="flex gap-1.5">
              <dt>WALLETS</dt>
              <dd className="font-bold text-ink">{t ? fmtNum(t.wallets, 0) : "—"}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>POLICIES</dt>
              <dd className="font-bold text-ink">{t ? fmtNum(t.policies, 0) : "—"}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>COVERED</dt>
              <dd className="font-bold text-ink">{t ? fmtUsd(t.coverUsd, 0) : "—"}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>VOLUME</dt>
              <dd className="font-bold text-ink">{t ? fmtUsd(t.volumeUsd, 0) : "—"}</dd>
            </div>
            <div className="hidden items-center gap-1.5 sm:flex">
              <span className={`h-1.5 w-1.5 rounded-full ${DOT[status.tone]}`} aria-hidden />
              <dt>KEEPER</dt>
              <dd className="font-bold text-ink" data-part="keeper-status" title={status.note ?? undefined}>
                {status.label}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </header>
  );
}

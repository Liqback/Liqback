"use client";

import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useAppMaybe } from "@/lib/app-context";
import { solscanTx } from "@/lib/config";
import { feedLine, feedTouches } from "@/lib/trigger/moment";
import { setAlertPrefs, useAlertPrefs } from "@/lib/trigger/store";
import { Phrases, SoundSwitch } from "./TriggerMoment";

/**
 * The footer's "Touch alerts" row: the two settings (the trigger sound, the toasts of other covers' touches) and a compact list of
 * recent touches on other covers, each labelled as what it is. Touches held only by Liqback's own test wallets are
 * not listed, only counted: they are not users.
 */
export function TouchAlerts() {
  const app = useAppMaybe();
  const prefs = useAlertPrefs();
  const keeper = app?.keeper;
  const policies = app?.policies;
  const now = app?.now ?? Math.floor(Date.now() / 1000);
  const items = useMemo(() => {
    const mine = new Set((policies ?? []).map((p) => p.market));
    return feedTouches(keeper?.markets ?? [], keeper?.events ?? [], { mine, keeper: keeper?.keeper ?? null });
  }, [keeper, policies]);
  const listed = items.filter((t) => t.kind !== "test").slice(0, 5);
  const testOnly = items.filter((t) => t.kind === "test").length;
  const live = listed.filter((t) => t.kind === "live").length;

  return (
    <details className="group mt-1 max-w-[92ch]" data-part="touch-alerts">
      <summary className="flex min-h-[44px] w-fit cursor-pointer list-none items-center gap-1.5 text-[12px] font-semibold text-ink-2 lg:min-h-[30px] [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden size={13} strokeWidth={2.5} className="shrink-0 text-ink-3 transition-transform group-open:rotate-90" />
        <span className="underline decoration-ink/30 underline-offset-2">Touch alerts</span>
      </summary>
      <div className="pb-2 text-[12px] leading-relaxed text-ink-3">
        <div className="flex flex-wrap items-center gap-2">
          <SoundSwitch muted={prefs.muted} />
          <button
            type="button"
            data-part="feed-switch"
            aria-pressed={prefs.feed}
            aria-label="Touch toasts from other covers"
            onClick={() => setAlertPrefs({ feed: !prefs.feed })}
            className="hit inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px] font-semibold text-ink-2 hover:text-ink"
          >
            {prefs.feed ? "Touch toasts on" : "Touch toasts off"}
          </button>
        </div>
        <p className="mt-2">
          A toast shows a touch on another cover held by an outside wallet, at most one every 20 seconds, labelled live
          pool or sandbox pool. Touches held only by Liqback&apos;s own test wallets never toast.
        </p>
        <p className="mt-2 font-semibold text-ink-2" data-part="touch-alerts-count">
          {live === 0 ? "No live-pool touches from outside wallets in the keeper's latest pools." : `${live} live-pool ${live === 1 ? "touch" : "touches"} from outside wallets.`}
        </p>
        {listed.length > 0 && (
          <ul className="mt-1 space-y-1" data-part="touch-alerts-list">
            {listed.map((t) => (
              <li key={t.pda} data-kind={t.kind}>
                <span className="text-ink-2">{feedLine(t, now)}</span>
                <span className="mono ml-1.5 text-[10.5px] uppercase tracking-wide"><Phrases parts={t.labels} /></span>
                {t.memoSig && (
                  <a href={solscanTx(t.memoSig)} target="_blank" rel="noreferrer" className="ml-1.5 underline underline-offset-2">
                    memo ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
        {testOnly > 0 && (
          <p className="mt-1" data-part="touch-alerts-test">
            {testOnly} {testOnly === 1 ? "touch" : "touches"} on pools held only by Liqback&apos;s own test wallets: not listed.
          </p>
        )}
      </div>
    </details>
  );
}

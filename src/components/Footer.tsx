import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { config, DECLUTTER_N2, FUNDS_DISCLOSURE } from "@/lib/config";
import { BRAND_NAME, X_HANDLE, X_URL } from "@/lib/brand";
import { TRUST_NOTE, TRUST_ROW_LABEL } from "@/lib/folds";
import { SponsorStrip } from "./SponsorStrip";
import { TouchAlerts } from "./TouchAlerts";
import { VenueBrandName, VenueClusterLine } from "./VenueBrand";

/**
 * A link in the footer's strip: small caps words, and on a phone a 44px line to tap (trader walkthrough #19: they
 * were 16px), as the X link has; from `lg` up, where a pointer clicks, the strip keeps its tight lines. A word
 * narrower than 44px ("PROOF") gets the rest from `.hit`, which draws nothing.
 */
const FOOT_LINK =
  "hit mono inline-flex min-h-[44px] items-center text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange lg:min-h-0";

/**
 * Until judging ends (Dec 15) the judges' link says what the hero used to: the 60-second tour, here and no
 * longer beside "Try it now" (trader walkthrough #16). After judging it goes back to "JUDGING? START HERE".
 */
export const JUDGES_FOOTER_LABEL = "JUDGES: 60-SECOND TOUR →";

/**
 * Every page's footer. The sponsor strip shows once per page: here, unless the page already carries it (the home
 * page has it under the hero, so it passes `sponsors={false}`).
 *
 * The trust note is one tap away on every page, behind "Trust note" (DECLUTTER_SPEC Ft4); the pages about
 * trust (/safety, /guide) pass `trustOpen` and show it open.
 */
export function Footer({ sponsors = true, trustOpen = false }: { sponsors?: boolean; trustOpen?: boolean }) {
  const source = config.sourceUrl;
  return (
    <footer className="mt-16 border-t-[1.5px] border-ink bg-bone">
      <div className="mx-auto max-w-[1240px] px-4 py-6 sm:px-6">
        <p className="text-[15px] leading-snug text-ink-2" data-part="brand">
          <b className="font-display font-bold text-ink">
            <VenueBrandName />
          </b> · Built on Predict&apos;s pm-AMM — no new on-chain program.
        </p>
        {sponsors && <SponsorStrip className="mt-2" />}
        <p className="mt-3 text-[13px] font-semibold text-ink" data-part="funds-disclosure">
          {FUNDS_DISCLOSURE}
        </p>
        {/* Where the position is read and where the cover lives: on every page, here (it left the header: DECLUTTER_SPEC H7). */}
        <p className="mono mt-1.5 text-[10.5px] leading-[1.4] text-ink-3" data-part="cluster-line">
          <VenueClusterLine />
        </p>
        {DECLUTTER_N2 ? (
          <details className="group mt-2 max-w-[92ch]" data-part="trust-note" open={trustOpen}>
            <summary className="flex min-h-[44px] w-fit cursor-pointer list-none items-center gap-1.5 text-[12px] font-semibold text-ink-2 lg:min-h-[30px] [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden size={13} strokeWidth={2.5} className="shrink-0 text-ink-3 transition-transform group-open:rotate-90" />
              <span className="underline decoration-ink/30 underline-offset-2">{TRUST_ROW_LABEL}</span>
            </summary>
            <p className="text-[12px] leading-relaxed text-ink-3" data-part="trust-note-text">
              {TRUST_NOTE}
            </p>
          </details>
        ) : (
          <p className="mt-2 max-w-[92ch] text-[12px] leading-relaxed text-ink-3" data-part="trust-note-text">
            {TRUST_NOTE}
          </p>
        )}
        {/* The trigger sound and the live touch toasts, and the touches on other covers (src/lib/trigger/moment.ts). */}
        <TouchAlerts />
      </div>
      {/* safety-manual footer strip */}
      <div className="border-t border-ink/15">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <span className="mono text-[10.5px] tracking-[0.08em] text-ink-3">
            LIQBACK PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT
          </span>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* The judge-facing proof page: live figures with their sources, simulated results apart. */}
            <Link
              href="/proof"
              data-part="proof-footer-link"
              className={FOOT_LINK}
            >
              PROOF
            </Link>
            {/* Public stats live here: the phone's nav has no room for a third item. */}
            <Link
              href="/stats"
              data-part="stats-footer-link"
              className={FOOT_LINK}
            >
              ON-CHAIN STATS
            </Link>
            {/* Outside wallets ranked from chain, under the same rule as /stats. Footer only: no top-nav item. */}
            <Link href="/leaderboard" data-part="leaderboard-footer-link" className={FOOT_LINK}>
              LEADERBOARD
            </Link>
            <Link href="/safety" data-part="safety-link" className={FOOT_LINK}>
              SOLVENCY LEDGER
            </Link>
            <Link
              href="/replay"
              data-part="replay-footer-link"
              className={FOOT_LINK}
            >
              REPLAY
            </Link>
            <Link
              href="/embed/docs"
              data-part="embed-footer-link"
              className={FOOT_LINK}
            >
              EMBED
            </Link>
            <Link
              href="/guide"
              data-part="guide-footer-link"
              className={FOOT_LINK}
            >
              GUIDE
            </Link>
            {/* FINAL_SWEEP §3 J6: a small "Judging?" link; the 60-second tour until Dec 15 (JUDGES_FOOTER_LABEL). */}
            <Link href="/guide#judges" data-part="judges-footer-link" className={FOOT_LINK}>
              {JUDGES_FOOTER_LABEL}
            </Link>
            {source && (
              <a
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                data-part="source-link"
                className={FOOT_LINK}
              >
                {new URL(source).hostname === "github.com" ? "SOURCE ON GITHUB ↗" : "SOURCE ↗"}
              </a>
            )}
            {/* The X account: its logo in black and white (currentColor, never the accent), a 44px tap target on a phone. */}
            <a
              href={X_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${BRAND_NAME} on X: ${X_HANDLE}`}
              data-part="x-link"
              className="mono inline-flex min-h-[44px] items-center gap-1.5 text-[10.5px] tracking-[0.08em] text-ink-2 hover:text-orange lg:min-h-0"
            >
              <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden className="shrink-0 text-ink" data-part="x-logo">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
              <span className="underline decoration-ink/30 underline-offset-2">{X_HANDLE}</span>
            </a>
            <span className="mono text-[10.5px] tracking-[0.08em] text-ink-3">NO TOKEN · 100% TYPESCRIPT</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

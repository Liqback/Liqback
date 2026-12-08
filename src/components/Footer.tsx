import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { BRAND, CLUSTER_LABEL, config, DECLUTTER_N2, FUNDS_DISCLOSURE } from "@/lib/config";
import { TRUST_NOTE, TRUST_ROW_LABEL } from "@/lib/folds";
import { SponsorStrip } from "./SponsorStrip";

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
          <b className="font-display font-bold text-ink">{BRAND}</b> · Built on Predict&apos;s pm-AMM — no new on-chain trust.
        </p>
        {sponsors && <SponsorStrip className="mt-2" />}
        <p className="mt-3 text-[13px] font-semibold text-ink" data-part="funds-disclosure">
          {FUNDS_DISCLOSURE}
        </p>
        {/* Where the position is read and where the cover lives: on every page, here (it left the header: DECLUTTER_SPEC H7). */}
        <p className="mono mt-1.5 text-[10.5px] leading-[1.4] text-ink-3" data-part="cluster-line">
          {CLUSTER_LABEL}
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
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              PROOF
            </Link>
            {/* Public stats live here: the phone's nav has no room for a third item. */}
            <Link
              href="/stats"
              data-part="stats-footer-link"
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              ON-CHAIN STATS
            </Link>
            <Link href="/safety" data-part="safety-link" className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange">
              SOLVENCY LEDGER
            </Link>
            <Link
              href="/replay"
              data-part="replay-footer-link"
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              REPLAY
            </Link>
            <Link
              href="/embed/docs"
              data-part="embed-footer-link"
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              EMBED
            </Link>
            <Link
              href="/guide"
              data-part="guide-footer-link"
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              GUIDE
            </Link>
            {/* FINAL_SWEEP §3 J6: a small "Judging?" link. */}
            <Link
              href="/guide#judges"
              data-part="judges-footer-link"
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              JUDGING? START HERE
            </Link>
            {source && (
              <a
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                data-part="source-link"
                className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
              >
                {new URL(source).hostname === "github.com" ? "SOURCE ON GITHUB ↗" : "SOURCE ↗"}
              </a>
            )}
            <span className="mono text-[10.5px] tracking-[0.08em] text-ink-3">NO TOKEN · 100% TYPESCRIPT</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

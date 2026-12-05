import Link from "next/link";
import { config, FUNDS_DISCLOSURE } from "@/lib/config";
import { SponsorStrip } from "./SponsorStrip";

export function Footer() {
  const source = config.sourceUrl;
  return (
    <footer className="mt-16 border-t-[1.5px] border-ink bg-bone">
      <div className="mx-auto max-w-[1240px] px-4 py-6 sm:px-6">
        <SponsorStrip />
        <p className="mt-3 text-[13px] font-semibold text-ink" data-part="funds-disclosure">
          {FUNDS_DISCLOSURE}
        </p>
        <p className="mt-2 max-w-[92ch] text-[12px] leading-relaxed text-ink-3">
          Trust note: on devnet the Airbag keeper is the market authority and resolves each pool from recorded Phoenix
          (and optional Pyth) prices. pm-AMM has no on-chain oracle; Airbag is that oracle adapter for one-touch barrier
          markets. Resolution proofs — touch price, time and the min/max path — are published on every policy page.
          Not financial advice.
        </p>
      </div>
      {/* safety-manual footer strip */}
      <div className="border-t border-ink/15">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <span className="mono text-[10.5px] tracking-[0.08em] text-ink-3">
            AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT
          </span>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* Public stats live here: the phone's nav has no room for a third item. */}
            <Link
              href="/stats"
              data-part="stats-footer-link"
              className="mono text-[10.5px] tracking-[0.08em] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange"
            >
              ON-CHAIN STATS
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
            <span className="mono text-[10.5px] tracking-[0.08em] text-ink-3">NO TOKEN · NO CUSTOM PROGRAM · 100% TYPESCRIPT</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

"use client";

import Link from "next/link";
import { CircuitBreakerBanner } from "@/components/CircuitBreaker";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { HomeMore } from "@/components/HomeMore";
import { LiquidationTape, WICK_TAPE_ID } from "@/components/LiquidationTape";
import { PayoutStory } from "@/components/PayoutStory";
import { PolicyFeed } from "@/components/PolicyFeed";
import { ProofStrip } from "@/components/ProofStrip";
import { ProtectView } from "@/components/ProtectView";
import { RiskRules } from "@/components/RiskRules";
import { SponsorStrip } from "@/components/SponsorStrip";
import { TopBar } from "@/components/TopBar";
import { HowItWorks } from "@/components/WhyPmAmm";
import { WickTape } from "@/components/WickTape";
import { DECLUTTER_N2, HOME_SIMPLE } from "@/lib/config";
import { TAPE_FOLD_ROWS } from "@/lib/folds";

/** The cover card's column on this page (placed by ProtectView), where "Skip to cover" lands. */
const COVER_ID = "cover-quote";
const SKIP_TO_COVER = "Skip to cover";

const ENTRY_LINK = "font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[5px] hover:text-orange";

/**
 * Get Covered: the trader's flow is the home page. Underwriting lives at /earn (Earn Yield).
 *
 * Top to bottom: the hero with the cover card beside it, the one-row tape of Phoenix liquidations, the
 * position and its chart (all three placed by ProtectView), "How a payout happens", the devnet proof
 * tiles, then (HOME_SIMPLE) one "More about Liqback" card of closed rows and the sponsor credits.
 */
export default function Home() {
  return (
    <>
      {/* The first Tab stop: past the strip, the header and the hero to the cover card (trader walkthrough #25).
          Out of sight until it has the focus (`.skip-link` in globals.css). */}
      <a href={`#${COVER_ID}`} className="skip-link" data-part="skip-to-cover">
        {SKIP_TO_COVER}
      </a>
      {/* The circuit-breaker banner is placed here, not by the header: under the hero row (FINAL_SWEEP J2). */}
      <TopBar banner={false} />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6 lg:pt-9">
        <ProtectView
          lead={<Hero />}
          ticker={(asset) => (
            <>
              {/* FINAL_SWEEP J2: under the hero, right above the position its sandbox button leads to.
                  DECLUTTER_SPEC B1: only while the asset of the position on screen is paused; the other
                  assets are chips in the cover card. */}
              <CircuitBreakerBanner className="mb-4 mt-0!" asset={asset} />
              <LiquidationTape />
            </>
          )}
        />
        <PayoutStory className="mt-5" />
        <ProofStrip className="mt-4">
          {/* F3: the 24h stat line under the tiles; the latest liquidations are lower down (wick-tape-mount). */}
          <div className="mt-2 px-1" data-part="wick-tape-strip">
            <WickTape list={false} />
          </div>
        </ProofStrip>
        {HOME_SIMPLE ? (
          // The rest, as closed rows in one card (lib/config.ts HOME_SIMPLE). Earn Yield is in the header, Replay
          // in the position card and the footer, and the live activity on Earn Yield.
          <HomeMore className="mt-5" />
        ) : (
          <>
            <RiskRules />
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              <section className="card px-6 py-5" aria-label="The other side" data-part="other-side">
                <p className="text-[16px] leading-[1.4] text-ink-2">
                  <span className="font-semibold text-ink">Want the other side?</span> Earn the premiums{" "}
                  <span aria-hidden>→</span>{" "}
                  <Link href="/earn" className={ENTRY_LINK}>
                    Earn Yield
                  </Link>
                </p>
              </section>
              {/* F1: the way into Replay (the header keeps its two links, P0-4). */}
              <section className="card px-6 py-5" aria-label="Replay a liquidation" data-part="replay-entry">
                <p className="text-[16px] leading-[1.4] text-ink-2">
                  <span className="font-semibold text-ink">Liquidated on Phoenix before?</span> See what Liqback would have paid{" "}
                  <span aria-hidden>→</span>{" "}
                  <Link href="/replay" className={ENTRY_LINK}>
                    Replay
                  </Link>
                </p>
              </section>
            </div>
            <section className="card mt-5 p-5" aria-label="Live policy feed">
              <PolicyFeed limit={3} />
            </section>
            {/* F3: the latest Phoenix liquidations in full; the tape under the hero links here, and the 24h stat
                line is with the proof tiles above. */}
            <section id={WICK_TAPE_ID} className="card mt-5 scroll-mt-32 p-5" aria-label="Latest Phoenix liquidations" data-part="wick-tape-mount" data-tour="wick-tape">
              <WickTape stat={false} fold={DECLUTTER_N2 ? TAPE_FOLD_ROWS : undefined} />
            </section>
            <HowItWorks />
          </>
        )}
        {/* Sponsor credits, once on the page (the home footer leaves them out). */}
        <SponsorStrip className="mt-8" />
      </main>
      <Footer sponsors={false} />
    </>
  );
}

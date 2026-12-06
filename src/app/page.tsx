"use client";

import Link from "next/link";
import { CircuitBreakerBanner } from "@/components/CircuitBreaker";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { PolicyFeed } from "@/components/PolicyFeed";
import { ProofStrip } from "@/components/ProofStrip";
import { ProtectView } from "@/components/ProtectView";
import { RiskRules } from "@/components/RiskRules";
import { TopBar } from "@/components/TopBar";
import { HowItWorks } from "@/components/WhyPmAmm";
import { WickTape } from "@/components/WickTape";

/** Get Covered: the trader's flow is the home page. Underwriting lives at /earn (Earn Yield). */
export default function Home() {
  return (
    <>
      <TopBar banner={false} />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <Hero />
        <ProofStrip>
          {/* F3: the 24h stat line in the strip; the latest liquidations are lower down (wick-tape-mount). */}
          <div className="mt-2.5 border-t border-ink/12 pt-2" data-part="wick-tape-strip">
            <WickTape list={false} />
          </div>
        </ProofStrip>
        {/* FINAL_SWEEP J2: under the hero here, right above the card its sandbox button leads to. */}
        <CircuitBreakerBanner />
        {/* On a phone the pinned bar carries the jump row too: land the Cover jump clear of it. */}
        <div id="protect" className="max-sm:scroll-mt-10">
          <ProtectView />
        </div>
        <RiskRules />
        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
          <section className="card px-5 py-4 sm:px-7" aria-label="The other side" data-part="other-side">
            <p className="px-3 text-[15px] leading-snug text-ink-2">
              <span className="font-semibold text-ink">Want the other side?</span> Earn the premiums{" "}
              <span aria-hidden>→</span>{" "}
              <Link
                href="/earn"
                className="font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[5px] hover:text-orange"
              >
                Earn Yield
              </Link>
            </p>
          </section>
          {/* F1: the way into Replay (the header keeps its two links, P0-4). */}
          <section className="card px-5 py-4 sm:px-7" aria-label="Replay a liquidation" data-part="replay-entry">
            <p className="px-3 text-[15px] leading-snug text-ink-2">
              <span className="font-semibold text-ink">Liquidated on Phoenix before?</span> See what Airbag would have paid{" "}
              <span aria-hidden>→</span>{" "}
              <Link
                href="/replay"
                className="font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[5px] hover:text-orange"
              >
                Replay
              </Link>
            </p>
          </section>
        </div>
        <section className="card mt-5 p-5" aria-label="Live policy feed">
          <PolicyFeed limit={3} />
        </section>
        {/* F3: the latest Phoenix liquidations; the 24h stat line is in the proof strip above. */}
        <section className="card mt-5 p-5" aria-label="Latest Phoenix liquidations" data-part="wick-tape-mount" data-tour="wick-tape">
          <WickTape stat={false} />
        </section>
        <HowItWorks />
      </main>
      <Footer sponsors={false} />
    </>
  );
}

"use client";

import Link from "next/link";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { PolicyFeed } from "@/components/PolicyFeed";
import { ProofStrip } from "@/components/ProofStrip";
import { ProtectView } from "@/components/ProtectView";
import { TopBar } from "@/components/TopBar";
import { HowItWorks } from "@/components/WhyPmAmm";
import { WickTape } from "@/components/WickTape";

/** Get Covered: the trader's flow is the home page. Underwriting lives at /earn (Earn Yield). */
export default function Home() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <Hero />
        <ProofStrip />
        <div id="protect">
          <ProtectView />
        </div>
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
        {/* F3 Wick Tape, mounted on its own until the P0-5 proof strip takes the one-line stat (<WickTape list={false} />). */}
        <section className="card mt-5 p-5" aria-label="Wick tape: Phoenix liquidations" data-part="wick-tape-mount">
          <WickTape />
        </section>
        <HowItWorks />
      </main>
      <Footer sponsors={false} />
    </>
  );
}

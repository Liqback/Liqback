"use client";

import Link from "next/link";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { PolicyFeed } from "@/components/PolicyFeed";
import { ProtectView } from "@/components/ProtectView";
import { CrisisBanner, RiskRules } from "@/components/RiskRules";
import { TopBar } from "@/components/TopBar";
import { HowItWorks } from "@/components/WhyPmAmm";

/** Get Covered: the trader's flow is the home page. Underwriting lives at /earn (Earn Yield). */
export default function Home() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <Hero />
        <CrisisBanner />
        <div id="protect">
          <ProtectView />
        </div>
        <RiskRules />
        <section className="card mt-5 px-5 py-4 sm:px-7" aria-label="The other side" data-part="other-side">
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
        <section className="card mt-5 p-5" aria-label="Live policy feed">
          <PolicyFeed limit={3} />
        </section>
        <HowItWorks />
      </main>
      <Footer />
    </>
  );
}

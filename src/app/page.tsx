"use client";

import { useApp } from "@/lib/app-context";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { PolicyFeed } from "@/components/PolicyFeed";
import { ProtectView } from "@/components/ProtectView";
import { TopBar } from "@/components/TopBar";
import { UnderwriteView } from "@/components/UnderwriteView";
import { HowItWorks } from "@/components/WhyPmAmm";

export default function Home() {
  const { tab } = useApp();
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        {tab === "protect" ? (
          <>
            <Hero />
            <div id="protect">
              <ProtectView />
            </div>
            <section className="card mt-5 p-5" aria-label="Live policy feed">
              <PolicyFeed limit={3} />
            </section>
            <HowItWorks />
          </>
        ) : (
          <UnderwriteView />
        )}
      </main>
      <Footer />
    </>
  );
}

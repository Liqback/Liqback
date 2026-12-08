import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { StatsView } from "@/components/StatsView";
import { TopBar } from "@/components/TopBar";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata("/stats");

/** Public stats: no login, every number from the keeper's on-chain index, each one linked to its transactions. */
export default function StatsPage() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <StatsView />
      </main>
      <Footer />
    </>
  );
}

import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { StatsView } from "@/components/StatsView";
import { TopBar } from "@/components/TopBar";

export const metadata: Metadata = {
  title: "Stats",
  description:
    "Liqback on Solana devnet, counted from chain: pools opened and settled, settle lag, user traction with test and demo activity left out, and pm-AMM markets, swaps and fees. Every number links to Solscan.",
};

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

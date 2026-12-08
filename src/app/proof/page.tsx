import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { ProofLive } from "./ProofLive";

export const metadata: Metadata = {
  title: "Proof",
  description:
    "Liqback on Solana devnet, checkable: markets created and settled, settle lag, swaps and payouts, the keeper's balance and SOL runway, and live solvency, each with its source and time. Simulated results are labelled and kept apart. Links to devnet transactions on Solscan.",
};

/** `/proof`: live figures with their sources, simulated results labelled apart, and explorer links. Public, no wallet needed. */
export default function ProofPage() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <ProofLive />
      </main>
      <Footer />
    </>
  );
}

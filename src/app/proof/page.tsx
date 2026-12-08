import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { pageMetadata } from "@/lib/seo";
import { ProofLive } from "./ProofLive";

export const metadata: Metadata = pageMetadata("/proof");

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

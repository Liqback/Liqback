import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { SafetyLive } from "./SafetyLive";

export const metadata: Metadata = {
  title: "Proof of Solvency",
  description: "Every open Liqback cover pool, with its vault balance and what it owes, checkable on Solscan (devnet). Plus a crash test on the live pools.",
};

/** `/safety` (F4): the solvency ledger and the crash test. Public, no wallet needed. */
export default function SafetyPage() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <SafetyLive />
      </main>
      <Footer trustOpen />
    </>
  );
}

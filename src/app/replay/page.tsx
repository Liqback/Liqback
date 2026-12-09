import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { ReplayView } from "@/components/ReplayView";
import { TopBar } from "@/components/TopBar";

export const metadata: Metadata = {
  title: "Replay",
  description:
    "Real Phoenix liquidations next to what a Liqback cover struck at the liquidation line pays up to, with the modelled cost and its caveats.",
};

/** Liqback Replay: /replay, or /replay?wallet=<Phoenix wallet> to replay that wallet on arrival. */
export default async function ReplayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const wallet = typeof sp.wallet === "string" ? sp.wallet.trim().slice(0, 64) : null;
  return (
    <>
      <TopBar />
      {/* At least a screen tall: the footer starts below the fold, so the sponsor line growing when the keeper answers
          (and the replay's rows arriving) moves nothing on screen. */}
      <main className="mx-auto min-h-[100svh] max-w-[1240px] px-4 sm:px-6">
        <ReplayView initialWallet={wallet} />
      </main>
      <Footer />
    </>
  );
}

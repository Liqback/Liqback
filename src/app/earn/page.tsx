import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { UnderwriteView } from "@/components/UnderwriteView";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata("/earn");

/** Earn Yield: the underwriter's side, on its own page. */
export default function EarnPage() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <UnderwriteView />
      </main>
      <Footer />
    </>
  );
}

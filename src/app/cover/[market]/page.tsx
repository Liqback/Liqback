import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { X_HANDLE } from "@/lib/brand";
import { BRAND, SETTLEMENT_LINE } from "@/lib/config";
import { isSolanaAddress } from "@/lib/engine/guards";
import PolicyPage from "./policy-page";

type Props = {
  params: Promise<{ market: string }>;
};

/**
 * Link preview for a shared policy: the pool's facts, which the image route reads from the keeper.
 * The page's query is never read here. Links shared before Dec 6 carry `payout`, `cost` and `lev`;
 * they are the sharer's word, so the preview neither forwards nor draws them (SHARE_CARD_SPEC §4.4).
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { market } = await params;
  if (!isSolanaAddress(market)) return { title: "Pool not found" };
  const q = new URLSearchParams({ market });
  const image = { url: `/api/og/payout?${q.toString()}`, width: 1200, height: 630, alt: `${BRAND} policy preview` };
  const title = `${BRAND} policy`;
  return {
    title: "Policy",
    description: SETTLEMENT_LINE,
    openGraph: { title, description: SETTLEMENT_LINE, type: "website", siteName: BRAND, url: "./", images: [image] },
    twitter: { card: "summary_large_image", title, description: SETTLEMENT_LINE, site: X_HANDLE, images: [image] },
  };
}

/**
 * A pool link whose id is not a Solana address cannot name a pool: a 404 ("Pool not found"), with no
 * read and no explorer link to the junk id. A real address with no pool behind it is the page's own
 * "Pool not found" state, once the keeper has answered.
 */
export default async function Page({ params }: Props) {
  const { market } = await params;
  if (!isSolanaAddress(market)) notFound();
  return <PolicyPage />;
}

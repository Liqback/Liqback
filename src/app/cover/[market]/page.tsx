import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BRAND, SETTLEMENT_LINE } from "@/lib/config";
import { isSolanaAddress } from "@/lib/engine/guards";
import PolicyPage from "./policy-page";

type Props = {
  params: Promise<{ market: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const AMOUNT = /^\d{1,7}(\.\d{1,6})?$/;

/**
 * Link preview for a shared policy. The image route reads the pool's facts
 * from the keeper; the amounts ride along in the link.
 */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { market } = await params;
  if (!isSolanaAddress(market)) return { title: "Pool not found" };
  const sp = await searchParams;
  const q = new URLSearchParams({ market });
  for (const key of ["payout", "cost", "lev"]) {
    const v = sp[key];
    if (typeof v === "string" && AMOUNT.test(v)) q.set(key, v);
  }
  const image = { url: `/api/og/payout?${q.toString()}`, width: 1200, height: 630, alt: `${BRAND} policy receipt` };
  const title = `${BRAND} policy`;
  return {
    title: "Policy",
    description: SETTLEMENT_LINE,
    openGraph: { title, description: SETTLEMENT_LINE, type: "website", siteName: BRAND, images: [image] },
    twitter: { card: "summary_large_image", title, description: SETTLEMENT_LINE, images: [image] },
  };
}

/**
 * A pool link whose id is not a Solana address cannot name a pool: a 404 ("Pool not found"), with no
 * read and no explorer link to the junk id. A real address with no pool behind it is the page's own
 * "Pool not found" state, once the keeper has answered.
 */
export default async function Page({ params }: Pick<Props, "params">) {
  const { market } = await params;
  if (!isSolanaAddress(market)) notFound();
  return <PolicyPage />;
}

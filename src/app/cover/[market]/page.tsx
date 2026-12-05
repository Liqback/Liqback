import type { Metadata } from "next";
import { BRAND, SETTLEMENT_LINE } from "@/lib/config";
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

export default function Page() {
  return <PolicyPage />;
}

import { ImageResponse } from "next/og";
import { BRAND, BRAND_LINE, RELEASE_LABEL } from "@/lib/config";
import { OG_SIZE, ogFonts, siteCard } from "@/lib/server/og";

export const runtime = "nodejs";
export const alt = `${BRAND} (${RELEASE_LABEL}) — ${BRAND_LINE}`;
export const size = OG_SIZE;
export const contentType = "image/png";

/** Default link preview for the site (Option D receipt). */
export default async function OpengraphImage() {
  return new ImageResponse(siteCard(), { ...OG_SIZE, fonts: await ogFonts() });
}

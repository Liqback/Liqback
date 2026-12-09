import type { MetadataRoute } from "next";
import { APP_ICONS } from "@/app/app-icon/[size]/icons";
import { BRAND_NAME } from "@/lib/brand";
import { BRAND, BRAND_LINE } from "@/lib/config";
import { LOGO_ORANGE } from "@/lib/logo";
import { DEFAULT_THEME, THEME_COLOR } from "@/lib/theme";

/**
 * /manifest.webmanifest: the name a phone shows when the site is added to the home screen. The theme colour is
 * the brand's one orange (#FF4D00, lib/logo LOGO_ORANGE), never a visitor's own pick; the launch screen is the default theme's background,
 * the page a visitor first sees. Once a page loads, its own meta theme-color (app/layout.tsx) colours the bar.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND,
    short_name: BRAND_NAME,
    description: `${BRAND}: ${BRAND_LINE}.`,
    start_url: "/",
    display: "standalone",
    background_color: THEME_COLOR[DEFAULT_THEME],
    theme_color: LOGO_ORANGE,
    icons: [
      { src: "/icon", sizes: "64x64", type: "image/png" },
      ...APP_ICONS.map((i) => ({ src: `/app-icon/${i.id}`, sizes: `${i.px}x${i.px}`, type: "image/png", purpose: i.maskable ? ("maskable" as const) : ("any" as const) })),
    ],
  };
}

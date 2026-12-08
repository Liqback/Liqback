import type { MetadataRoute } from "next";
import { APP_ICONS } from "@/app/app-icon/[size]/icons";
import { BRAND_NAME } from "@/lib/brand";
import { BRAND, BRAND_LINE } from "@/lib/config";
import { DEFAULT_THEME, THEME_COLOR } from "@/lib/theme";

/**
 * /manifest.webmanifest: the name a phone shows when the site is added to the home screen. Its colours are the
 * default theme's, the same as the page's meta theme-color (app/layout.tsx), so the launch screen and the browser
 * bar match the page a visitor first sees.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND,
    short_name: BRAND_NAME,
    description: `${BRAND}: ${BRAND_LINE}.`,
    start_url: "/",
    display: "standalone",
    background_color: THEME_COLOR[DEFAULT_THEME],
    theme_color: THEME_COLOR[DEFAULT_THEME],
    icons: [
      { src: "/icon", sizes: "64x64", type: "image/png" },
      ...APP_ICONS.map((i) => ({ src: `/app-icon/${i.id}`, sizes: `${i.px}x${i.px}`, type: "image/png", purpose: i.maskable ? ("maskable" as const) : ("any" as const) })),
    ],
  };
}

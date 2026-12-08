import type { MetadataRoute } from "next";
import { BRAND_NAME } from "@/lib/brand";
import { BRAND, BRAND_LINE } from "@/lib/config";
import { THEME_COLOR } from "@/lib/theme";

/** /manifest.webmanifest: the name a phone shows when the site is added to the home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND,
    short_name: BRAND_NAME,
    description: `${BRAND}: ${BRAND_LINE}.`,
    start_url: "/",
    display: "standalone",
    background_color: THEME_COLOR.light,
    theme_color: THEME_COLOR.light,
    icons: [{ src: "/icon", sizes: "64x64", type: "image/png" }],
  };
}

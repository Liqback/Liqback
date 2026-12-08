import type { MetadataRoute } from "next";
import { SEARCH_INDEXING } from "@/config/launch";
import { SITE_URL } from "@/lib/brand";
import { PUBLIC_PAGES } from "@/lib/seo";

/**
 * /sitemap.xml: the public pages (lib/seo PUBLIC_PAGES), on the site's own address whichever host serves it.
 * Empty while the site is private (src/config/launch.ts), so it never lists what robots.txt closes.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  if (!SEARCH_INDEXING) return [];
  return PUBLIC_PAGES.map((p) => ({
    url: p.path === "/" ? SITE_URL : `${SITE_URL}${p.path}`,
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));
}

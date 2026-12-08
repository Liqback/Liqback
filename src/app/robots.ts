import type { MetadataRoute } from "next";
import { SEARCH_INDEXING } from "@/config/launch";
import { SITE_URL } from "@/lib/brand";

/** /robots.txt: every path closed to crawlers until launch, open after (src/config/launch.ts), with the sitemap once open. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: SEARCH_INDEXING ? { userAgent: "*", allow: "/" } : { userAgent: "*", disallow: "/" },
    ...(SEARCH_INDEXING ? { sitemap: `${SITE_URL}/sitemap.xml` } : {}),
  };
}

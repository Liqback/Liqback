import type { MetadataRoute } from "next";
import { SEARCH_INDEXING } from "@/config/launch";

/** /robots.txt: every path closed to crawlers until launch, open after (src/config/launch.ts). */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: SEARCH_INDEXING ? { userAgent: "*", allow: "/" } : { userAgent: "*", disallow: "/" },
  };
}

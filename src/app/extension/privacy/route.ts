import { renderPrivacyHtml } from "@/lib/extension-privacy";

export const dynamic = "force-static";

/**
 * GET /extension/privacy: the privacy policy of the Liqback for Phoenix browser extension
 * (src/lib/extension-privacy.ts). A route handler, not a page, so reading it loads no app script and makes
 * no test wallet. Static, built once.
 */
export function GET(): Response {
  return new Response(renderPrivacyHtml(), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=0, s-maxage=3600",
    },
  });
}

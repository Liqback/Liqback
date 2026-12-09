import { linkSymbol } from "@/lib/cover-link";
import { embedCacheable, embedState, renderEmbedHtml, type EmbedState } from "@/lib/embed/card";
import { embedReadHeld, readEmbedPositions } from "@/lib/embed/service";
import { takeEmbedSlot } from "@/lib/server/embed-limit";
import { callerFromRequest } from "@/lib/server/request";
import { walletFromQuery } from "@/lib/server/schemas";
import { EMBED } from "@/config/embed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /embed?wallet=<Phoenix wallet>&symbol=SOL[&theme=dark]: the embeddable cover card, 360×220.
 *
 * A route handler, not a page, so the card is a document of its own: no app layout, no wallet app,
 * no script. Framing it is allowed from anywhere, a browser extension's page included (next.config.ts
 * gives `/embed` alone `frame-ancestors * chrome-extension:`; Chrome does not count an extension page
 * under `*`). Read-only: Phoenix is read through the shared reader, 30 s per wallet, and
 * each visitor may load 30 uncached cards a minute.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const theme = q.get("theme") === "dark" ? "dark" : "light";
  const wallet = walletFromQuery(q);
  if (!wallet) return card({ kind: "invalid" }, theme);

  const slot = takeEmbedSlot(callerFromRequest(req), undefined, { upstream: !embedReadHeld(wallet) });
  if (!slot.ok) return card({ kind: "rate-limited", retryAfterSecs: slot.retryAfter }, theme, 429);

  const read = await readEmbedPositions(wallet);
  return card(embedState(wallet, linkSymbol(q.get("symbol")), read), theme);
}

function card(state: EmbedState, theme: "light" | "dark", status = 200): Response {
  const headers: Record<string, string> = {
    "content-type": "text/html; charset=utf-8",
    "x-robots-tag": "noindex",
    "cache-control": embedCacheable(state) ? `public, max-age=0, s-maxage=${EMBED.cacheSecs}` : "no-store",
  };
  if (state.kind === "rate-limited") headers["retry-after"] = String(state.retryAfterSecs);
  return new Response(renderEmbedHtml(state, { theme }), { status, headers });
}

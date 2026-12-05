import { waitWords } from "@keeper/limits";
import { issueQuote } from "@/lib/server/cover-quote";
import { readTraderPositions } from "@/lib/server/phoenix-positions";
import { takeQuoteSlot } from "@/lib/server/quote-limit";
import { callerFromRequest, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { coverQuoteSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST a signed cover quote (SOLVENCY_ANTIGAMING_SPEC R-GAME-1/2, R-API-3). The server reads the
 * Phoenix position itself, checks the margin, and signs a quote bound to the buying wallet, the
 * pool and the payout, good for 20 s. POST /api/cover/market needs it for a sale. See
 * src/lib/server/cover-quote.ts. 20 quotes a minute per visitor (./quote-limit), counted before the
 * body or Phoenix is read.
 */
export async function POST(req: Request) {
  const slot = takeQuoteSlot(callerFromRequest(req));
  if (!slot.ok) {
    return jsonAnswer(
      { ok: false, code: "rate-limited", error: `Too many quotes. Try again in ${waitWords(slot.retryAfter)}.`, retryAfter: slot.retryAfter },
      429,
    );
  }
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = coverQuoteSchema.safeParse(body.json);
  if (!parsed.success) return jsonAnswer({ ok: false, code: "error", error: "Invalid request." }, 400);
  try {
    const cap = Number(process.env.COVER_MAX_PAYOUT_USDC);
    const r = await issueQuote(parsed.data, {
      readPositions: readTraderPositions,
      secret: process.env.KEEPER_PROXY_SECRET ?? "",
      now: Math.floor(Date.now() / 1000),
      ...(Number.isFinite(cap) && cap > 0 ? { maxPayoutUsdc: cap } : {}),
    });
    return jsonAnswer(r.body, r.status);
  } catch {
    return jsonAnswer({ ok: false, code: "error", error: "Could not quote this cover right now." }, 500);
  }
}

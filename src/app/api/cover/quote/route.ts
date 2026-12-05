import { issueQuote } from "@/lib/server/cover-quote";
import { readTraderPositions } from "@/lib/server/phoenix-positions";
import { jsonAnswer, readJsonBody } from "@/lib/server/request";
import { coverQuoteSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST a signed cover quote (SOLVENCY_ANTIGAMING_SPEC R-GAME-1/2, R-API-3). The server reads the
 * Phoenix position itself, checks the margin, and signs a quote bound to the buying wallet, the
 * pool and the payout, good for 20 s. POST /api/cover/market needs it for a sale. See
 * src/lib/server/cover-quote.ts.
 */
export async function POST(req: Request) {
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

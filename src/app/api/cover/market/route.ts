import { findOrCreateMarket } from "@keeper/core";
import { coverMarketStatus, isCoverMarketAnswer } from "@keeper/public";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { coverMarketSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST find-or-create a shared cover pool. The keeper wallet signs (it is the market authority).
 * A refusal that answers the question ("no pool yet", "cannot be covered with that trigger") is a
 * 200 with `ok: false`; see COVER_MARKET_STATUS in keeper/public.ts. Opening a pool is rate-limited
 * per visitor and globally (keeper/limits.ts); a refusal for that is a 429 with `retryAfter`.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = coverMarketSchema.safeParse(body.json);
  if (!parsed.success) {
    return jsonAnswer({ ok: false, code: "error", error: "Invalid request." }, 400);
  }
  if (hasWorker()) {
    const r = await forward("/market", { method: "POST", body: parsed.data, clientIp: clientIp(req) });
    return jsonAnswer(r.json, isCoverMarketAnswer(r.json) ? 200 : r.status);
  }
  try {
    const res = await findOrCreateMarket(parsed.data, callerFromRequest(req));
    return jsonAnswer(res, coverMarketStatus(res));
  } catch {
    return jsonAnswer({ ok: false, code: "error", error: "Could not look up a cover pool right now." }, 500);
  }
}

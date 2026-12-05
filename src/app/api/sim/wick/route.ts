import { simulateWick } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { simWickSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST demo wick. DEMO TOOL: only works on ":D" demo pools and only while
 * DEMO_SIM_ENABLED=true (or with the admin token), and is rate-limited per
 * visitor. It records a simulated touch receipt; it can never resolve a market
 * before endTs.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = simWickSchema.safeParse(body.json);
  if (!parsed.success) {
    return jsonAnswer({ ok: false, error: "Invalid request." }, 400);
  }
  const adminToken = req.headers.get("x-admin-token");
  if (hasWorker()) {
    const r = await forward("/sim/wick", { method: "POST", body: parsed.data, adminToken, clientIp: clientIp(req) });
    return jsonAnswer(r.json, r.status);
  }
  const res = await simulateWick(parsed.data.market, callerFromRequest(req), adminToken ?? undefined, parsed.data.wallet);
  return jsonAnswer(res, res.ok ? 200 : res.status);
}

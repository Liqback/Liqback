import { adminKill } from "@keeper/kill";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { adminKillSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST the kill switch: `{ "on": true, "reason": "…" }` or `{ "on": false }`, with the admin token in
 * `x-admin-token`. On ⇒ the keeper opens no pool and sells no cover, and pulls its liquidity; resolves
 * and claims keep running (keeper/kill.ts). The keeper itself checks the token (KEEPER_ADMIN_TOKEN) and
 * the caller's IP (ADMIN_IP_ALLOWLIST), so this route holds no secret of its own: it forwards the
 * visitor's IP the same way the other routes do, and with no worker deployed it asks the in-process
 * keeper. Rate-limited per caller before the token is looked at.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = adminKillSchema.safeParse(body.json);
  if (!parsed.success) return jsonAnswer({ ok: false, error: "Invalid request." }, 400);
  const token = req.headers.get("x-admin-token");
  if (hasWorker()) {
    const r = await forward("/admin/kill", { method: "POST", body: parsed.data, adminToken: token, clientIp: clientIp(req) });
    return jsonAnswer(r.json, r.status);
  }
  const res = adminKill({ caller: callerFromRequest(req), token, on: parsed.data.on, reason: parsed.data.reason, now: Math.floor(Date.now() / 1000) });
  return jsonAnswer(res, res.ok ? 200 : res.status);
}

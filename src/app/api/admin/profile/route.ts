import { forgetActivity } from "@/lib/server/activity";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { adminProfileSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST `{ "wallet": "…", "hidden": true }` (or `false` to show it again), with the admin secret in the
 * `x-admin-token` header: the operator hides a wallet's display name and colour. The keeper checks the same gate as
 * the kill switch (the admin secret, from an ADMIN_IP_ALLOWLIST address, rate-limited first; keeper/profiles.ts).
 * The wallet's on-chain history stays on its profile page: it is public on chain either way.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = adminProfileSchema.safeParse(body.json);
  if (!parsed.success) return jsonAnswer({ ok: false, error: "Invalid request." }, 400);
  const token = req.headers.get("x-admin-token");
  if (hasWorker()) {
    const r = await forward("/admin/profile", { method: "POST", body: parsed.data, adminToken: token, clientIp: clientIp(req) });
    if (r.status === 200) forgetActivity();
    return jsonAnswer(r.json, r.status);
  }
  const { adminHideProfile } = await import("@keeper/profiles");
  const r = adminHideProfile({ caller: callerFromRequest(req), token, wallet: parsed.data.wallet, hidden: parsed.data.hidden, now: Math.floor(Date.now() / 1000) });
  if (r.ok) forgetActivity();
  return jsonAnswer(r, r.ok ? 200 : r.status);
}

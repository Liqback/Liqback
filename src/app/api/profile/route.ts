import { forgetActivity } from "@/lib/server/activity";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { profileSchema } from "@/lib/server/schemas";
import { checkClaim } from "@/lib/profile/verify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST a wallet's opt-in display name and colour, signed by the wallet (src/lib/profile):
 * `{ wallet, name, colour, issuedAt, signature }`. Checked here first, so a bad signature never reaches the
 * keeper, then kept by the keeper (keeper/profiles.ts), which checks it again and holds the per-caller limits.
 * With no worker deployed the in-process keeper keeps it.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = profileSchema.safeParse(body.json);
  if (!parsed.success) return jsonAnswer({ ok: false, error: "Invalid request." }, 400);
  const now = Math.floor(Date.now() / 1000);
  const check = checkClaim(parsed.data, now);
  if (!check.ok) return jsonAnswer({ ok: false, error: check.error }, check.status);
  if (hasWorker()) {
    const r = await forward("/profile", { method: "POST", body: parsed.data, clientIp: clientIp(req) });
    // A keeper from before profiles: nothing is kept, and the visitor is told so.
    if (r.status === 404) return jsonAnswer({ ok: false, error: "Profile names are not switched on yet. Your colour still applies in this browser." }, 503);
    if (r.status === 200) forgetActivity();
    return jsonAnswer(r.json, r.status);
  }
  const { saveProfile } = await import("@keeper/profiles");
  const r = saveProfile(parsed.data, callerFromRequest(req), now);
  if (r.ok) forgetActivity();
  return jsonAnswer(r, r.ok ? 200 : r.status);
}

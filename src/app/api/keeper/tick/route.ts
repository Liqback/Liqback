import { requestTick } from "@keeper/core";
import { loadStore } from "@keeper/store";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer } from "@/lib/server/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET: read-only — when the keeper last finished a pass. It never starts one.
 *
 * POST: one idempotent keeper pass (sample prices, stamp touches, resolve anything past endTs).
 * The keeper runs its own loop, so this is a backup for an uptime pinger: it needs the
 * `x-tick-secret` header when KEEPER_TICK_SECRET is set, a pass that finished in the last two
 * seconds is shared instead of starting another, concurrent calls share one in-flight pass, and
 * each caller may ask a limited number of times a minute. An already-resolved market is never
 * re-sent.
 */
export async function GET() {
  if (hasWorker()) {
    // Liveness only (is the loop running?): the full health answer is GET /api/health.
    const r = await forward("/health");
    const j = (r.json ?? {}) as { ok?: unknown; lastTickAgeSecs?: unknown };
    if (r.status !== 200 && r.status !== 503) return jsonAnswer(r.json, r.status);
    return jsonAnswer({ ok: j.ok === true, lastTickAgeSecs: j.lastTickAgeSecs ?? null }, j.ok === true ? 200 : 503);
  }
  const last = loadStore().lastTickTs;
  const age = last == null ? null : Math.floor(Date.now() / 1000) - last;
  return jsonAnswer({ ok: age != null && age < 60, lastTickTs: last, lastTickAgeSecs: age }, 200);
}

export async function POST(req: Request) {
  const tickSecret = req.headers.get("x-tick-secret");
  if (hasWorker()) {
    const r = await forward("/tick", { method: "POST", clientIp: clientIp(req), tickSecret });
    return jsonAnswer(r.json, r.status);
  }
  const r = await requestTick(callerFromRequest(req), tickSecret);
  return r.ok ? jsonAnswer(r.result, r.result.ok ? 200 : 503) : jsonAnswer(r, r.status);
}

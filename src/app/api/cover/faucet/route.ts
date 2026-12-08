import { sendTestFunds } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { gasSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST Liqback's test funds (DEV_PROMPT_TONIGHT Session 2): 100 test mUSDC, and 0.02 SOL for fees to a
 * wallet short of it, out of Liqback's test-funds wallet (never the keeper's). One claim per wallet per
 * 24 hours, a per-network limit and a global daily cap (keeper/test-funds.ts). The keeper keeps the
 * caller's IP only as a keyed hash, for 24 hours. Devnet only.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = gasSchema.safeParse(body.json);
  if (!parsed.success) {
    return jsonAnswer({ ok: false, error: "Invalid request." }, 400);
  }
  if (hasWorker()) {
    const r = await forward("/faucet", { method: "POST", body: parsed.data, clientIp: clientIp(req) });
    return jsonAnswer(r.json, r.status);
  }
  try {
    const res = await sendTestFunds(parsed.data.wallet, callerFromRequest(req));
    return jsonAnswer(res, res.ok ? 200 : res.status);
  } catch {
    return jsonAnswer({ ok: false, error: "Sending test funds failed right now." }, 500);
  }
}

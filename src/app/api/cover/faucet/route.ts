import { sendTestFunds } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { gasSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST Airbag's test funds: the fallback when Predict's devnet faucet rate-limits a new wallet
 * (FINAL_SWEEP B6). The keeper sends 250 test mUSDC plus the usual fee grant, once per wallet,
 * capped per hour and by a daily keeper-SOL budget (keeper/faucet.ts). Devnet only.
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
    const res = await sendTestFunds(parsed.data.wallet);
    return jsonAnswer(res, res.ok ? 200 : res.status);
  } catch {
    return jsonAnswer({ ok: false, error: "Sending test funds failed right now." }, 500);
  }
}

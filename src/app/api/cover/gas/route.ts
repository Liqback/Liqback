import { sponsorGas } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "@/lib/server/request";
import { gasSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST fee sponsorship. Predict's faucet supplies the mUSDC; when its devnet
 * SOL drip is off, the keeper sends a burner the few thousand lamports it
 * needs to sign its own cover swap. Devnet only, and only to wallets that
 * already hold faucet mUSDC and are out of SOL: one grant per wallet per hour,
 * a lifetime cap per wallet and a daily SOL budget (keeper/gas.ts).
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body.ok) return body.res;
  const parsed = gasSchema.safeParse(body.json);
  if (!parsed.success) {
    return jsonAnswer({ ok: false, error: "Invalid request." }, 400);
  }
  if (hasWorker()) {
    const r = await forward("/gas", { method: "POST", body: parsed.data, clientIp: clientIp(req) });
    return jsonAnswer(r.json, r.status);
  }
  try {
    const res = await sponsorGas(parsed.data.wallet, callerFromRequest(req));
    return jsonAnswer(res, res.ok ? 200 : res.status);
  } catch {
    return jsonAnswer({ ok: false, error: "Fee sponsorship failed right now." }, 500);
  }
}

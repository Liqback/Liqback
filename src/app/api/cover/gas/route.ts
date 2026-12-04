import { NextResponse } from "next/server";
import { sponsorGas } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { gasSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST fee sponsorship. Predict's faucet supplies the mUSDC; when its devnet
 * SOL drip is off, the keeper sends a burner the few thousand lamports it
 * needs to sign its own cover swap. Devnet only, at most four grants per
 * wallet per hour (sixty an hour in all), and only to wallets that already
 * hold faucet mUSDC and are out of SOL.
 */
export async function POST(req: Request) {
  const parsed = gasSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }
  if (hasWorker()) {
    const r = await forward("/gas", { method: "POST", body: parsed.data });
    return NextResponse.json(r.json, { status: r.status });
  }
  try {
    const res = await sponsorGas(parsed.data.wallet);
    return NextResponse.json(res, { status: res.ok ? 200 : res.status });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { simulateWick } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { simWickSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST demo wick. DEMO TOOL: only works on ":D" demo pools and only while
 * DEMO_SIM_ENABLED=true (or with the admin token). It records a simulated
 * touch receipt; it can never resolve a market before endTs.
 */
export async function POST(req: Request) {
  const parsed = simWickSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }
  const adminToken = req.headers.get("x-admin-token");
  if (hasWorker()) {
    const r = await forward("/sim/wick", { method: "POST", body: parsed.data, adminToken });
    return NextResponse.json(r.json, { status: r.status });
  }
  const res = await simulateWick(parsed.data.market, adminToken ?? undefined);
  return NextResponse.json(res, { status: res.ok ? 200 : res.status });
}

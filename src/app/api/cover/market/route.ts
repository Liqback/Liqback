import { NextResponse } from "next/server";
import { findOrCreateMarket } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { coverMarketSchema } from "@/lib/server/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATUS: Record<string, number> = {
  uninsurable: 422,
  "not-found": 200, // an expected lookup answer (no pool yet), not a failure
  unconfigured: 503,
  busy: 429,
  underfunded: 503,
  error: 502,
};

/** POST find-or-create a shared cover pool. The keeper wallet signs (it is the market authority). */
export async function POST(req: Request) {
  const parsed = coverMarketSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "error", error: "Invalid request." }, { status: 400 });
  }
  if (hasWorker()) {
    const r = await forward("/market", { method: "POST", body: parsed.data });
    return NextResponse.json(r.json, { status: r.status });
  }
  try {
    const res = await findOrCreateMarket(parsed.data);
    return NextResponse.json(res, { status: res.ok ? 200 : (STATUS[res.code] ?? 500) });
  } catch (e) {
    return NextResponse.json({ ok: false, code: "error", error: (e as Error).message }, { status: 500 });
  }
}

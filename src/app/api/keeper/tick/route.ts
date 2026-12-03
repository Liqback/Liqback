import { NextResponse } from "next/server";
import { tick } from "@keeper/core";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Idempotent keeper pass: sample prices, stamp touches, resolve anything past
 * endTs. Safe to call from a cron or an uptime pinger; concurrent calls share
 * one in-flight pass, and an already-resolved market is never re-sent.
 */
async function handle() {
  if (hasWorker()) {
    const r = await forward("/tick", { method: "POST" });
    return NextResponse.json(r.json, { status: r.status });
  }
  const result = await tick();
  return NextResponse.json(result, { status: result.ok ? 200 : 503 });
}

export const GET = handle;
export const POST = handle;

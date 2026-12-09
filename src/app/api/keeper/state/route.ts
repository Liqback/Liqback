import { NextResponse } from "next/server";
import { getState, tick } from "@keeper/core";
import { loadStore } from "@keeper/store";
import { keeperEnv } from "@keeper/env";
import { redactError } from "@keeper/public";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Shared caches only (`s-maxage`): the Vercel CDN answers repeats for 2 s, never a visitor's browser. */
const STATE_CACHE = "public, s-maxage=2, stale-while-revalidate=2";

/**
 * GET touches / min-max / resolutions / traction.
 *
 * In-process mode doubles as the heartbeat: any open browser polling this
 * route keeps the keeper ticking, so a sleeping worker host cannot strand a
 * policy. The read never waits long on a slow pass.
 */
export async function GET() {
  if (hasWorker()) {
    const r = await forward("/state");
    // Every open page polls this every few seconds; only a good answer is shared.
    const cache = r.status === 200 ? STATE_CACHE : "no-store";
    return NextResponse.json(r.json, { status: r.status, headers: { "cache-control": cache } });
  }
  try {
    const env = keeperEnv();
    if (env.keypair) {
      const last = loadStore().lastTickTs ?? 0;
      if (Date.now() / 1000 - last >= env.pollMs / 1000) {
        await Promise.race([tick(), sleep(1500)]);
      }
    }
    return NextResponse.json(await getState(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        keeper: null,
        now: Math.floor(Date.now() / 1000),
        lastTickTs: null,
        demoSimEnabled: false,
        pythEnabled: false,
        markets: [],
        events: [],
        traction: { wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, premiumsUsd: 0, pools: 0 },
        maxPayoutUsdc: 500,
        // Redacted as the keeper's own `error` is: an RPC URL in an error would carry its API key.
        error: redactError((e as Error).message),
      },
      { status: 200 },
    );
  }
}

import { NextResponse } from "next/server";
import { getHealth, getState } from "@keeper/core";
import { withRpc } from "@keeper/chain";
import { keeperEnv } from "@keeper/env";
import { liveSeedCaps } from "@keeper/limits";
import { redactError } from "@keeper/public";
import { getTicksTogether } from "@/lib/adapters/price";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";
import { SAFETY_CACHE_SECS, SAFETY_MAX_LP_SCANS } from "@/config/safety";
import { readPools } from "@/lib/safety/read";
import { buildSafetyReport, type HealthLike, type SafetyReport } from "@/lib/safety/report";
import type { KeeperState, Sym } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SYMS: Sym[] = ["SOL", "BTC", "ETH"];

/** One report per SAFETY_CACHE_SECS for every caller, and one build in flight at a time. */
const g = globalThis as unknown as { __airbagSafety?: { at: number; report: SafetyReport | null; inflight: Promise<SafetyReport> | null } };
const cache = (g.__airbagSafety ??= { at: 0, report: null, inflight: null });

async function keeperState(): Promise<KeeperState | null> {
  if (!hasWorker()) return getState();
  const r = await forward("/state");
  return r.status === 200 && r.json && typeof r.json === "object" ? (r.json as KeeperState) : null;
}

async function keeperHealth(): Promise<HealthLike | null> {
  if (!hasWorker()) return getHealth();
  const r = await forward("/health");
  const body = r.json as HealthLike | null;
  return body && typeof body.status === "string" ? body : null;
}

function build(): Promise<SafetyReport> {
  return buildSafetyReport({
    state: keeperState,
    health: keeperHealth,
    readPools: (pdas, keeper) =>
      withRpc(({ connection, client }) =>
        readPools(connection, client, pdas, keeper, { usdcMint: keeperEnv().usdcMint, maxLpScans: SAFETY_MAX_LP_SCANS }),
      ),
    spot: async () => {
      const ticks = await getTicksTogether(SYMS, { waitMs: 3000 });
      const out: Partial<Record<Sym, number>> = {};
      for (const s of SYMS) if (ticks[s] && ticks[s]!.mark > 0) out[s] = ticks[s]!.mark;
      return out;
    },
    now: () => Math.floor(Date.now() / 1000),
    // The seed caps a new live pool meets (keeper/limits.ts seedCapFracs): 60% overall and 40% per side
    // (REGIME_BACKTEST §5 item 6), 40% per asset (Block C), or the profile's where tighter.
    ...liveSeedCaps(keeperEnv().caps),
  }).then((r) => ({ ...r, errors: r.errors.map(redactError) }));
}

/**
 * GET /api/safety: the solvency ledger of every open ABG: pool (F4). Read-only: it reads the
 * keeper's pool list and health, devnet accounts and the latest prices, and never starts a keeper
 * pass or sends a transaction. Never `fetchAllMarkets`: only the pools the keeper lists.
 */
export async function GET() {
  const fresh = cache.report && Date.now() - cache.at < SAFETY_CACHE_SECS * 1000;
  if (!fresh) {
    cache.inflight ??= build()
      .then((r) => {
        cache.report = r;
        cache.at = Date.now();
        return r;
      })
      .finally(() => {
        cache.inflight = null;
      });
    try {
      await cache.inflight;
    } catch (e) {
      return NextResponse.json({ ok: false, error: redactError((e as Error).message) }, { status: 502, headers: { "cache-control": "no-store" } });
    }
  }
  return NextResponse.json(cache.report, {
    headers: { "cache-control": `public, s-maxage=${SAFETY_CACHE_SECS}, stale-while-revalidate=${SAFETY_CACHE_SECS}` },
  });
}

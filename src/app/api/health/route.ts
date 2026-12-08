import { NextResponse } from "next/server";
import { getHealth } from "@keeper/core";
import { buildVersion, healthHttpStatus, type KeeperHealth } from "@keeper/health";
import { displayBrandDeep } from "@/lib/brand";
import { forward, hasWorker } from "@/lib/server/keeper-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The site's own build (the keeper reports its build as `version`). */
const SITE_VERSION = buildVersion({ BUILD_SHA: process.env.BUILD_SHA, VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA });
const NO_STORE = { "cache-control": "no-store" };

/**
 * GET /api/health: the keeper's health (keeper/health.ts), for people and for an uptime pinger.
 * 200 for green and amber, 503 for red. Read-only: it never starts a keeper pass.
 */
export async function GET() {
  if (hasWorker()) {
    const r = await forward("/health");
    const body = r.json as Partial<KeeperHealth> | null;
    if (!body || typeof body.status !== "string") {
      const now = Math.floor(Date.now() / 1000);
      const detail = "The keeper worker is unreachable from the site.";
      return NextResponse.json(
        { status: "red", haltReason: detail, alerts: [{ signal: "keeper", level: "page", detail }], site: SITE_VERSION, now },
        { status: 503, headers: NO_STORE },
      );
    }
    return NextResponse.json({ ...body, site: SITE_VERSION }, { status: r.status, headers: NO_STORE });
  }
  // The in-process keeper's words, in today's name, as the proxy does for the worker's (lib/brand displayBrandDeep).
  const h = displayBrandDeep(await getHealth());
  return NextResponse.json({ ...h, site: SITE_VERSION }, { status: healthHttpStatus(h), headers: NO_STORE });
}

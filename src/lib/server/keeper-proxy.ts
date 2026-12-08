/**
 * When a standalone keeper worker is deployed (NEXT_PUBLIC_KEEPER_URL), the
 * Next.js routes forward to it so there is exactly one writer of keeper state.
 * When it is blank, the routes run the keeper in-process (tick fallback).
 *
 * Each forwarded call names the visitor's IP (`x-airbag-client-ip`) for the
 * keeper's per-caller limits. The keeper believes it only when the call also
 * carries KEEPER_PROXY_SECRET, which this server and the keeper share.
 */
import { displayBrandDeep } from "../brand";

const WORKER_URL = (process.env.NEXT_PUBLIC_KEEPER_URL || "").replace(/\/+$/, "");

export const hasWorker = (): boolean => WORKER_URL.length > 0;

export async function forward(
  path: string,
  init?: {
    method?: "GET" | "POST";
    body?: unknown;
    adminToken?: string | null;
    /** The visitor's IP (see ./request clientIp). */
    clientIp?: string | null;
    /** Passed through for POST /tick when the keeper requires it. */
    tickSecret?: string | null;
  },
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init?.body !== undefined) headers["content-type"] = "application/json";
  if (init?.adminToken) headers["x-admin-token"] = init.adminToken;
  if (init?.tickSecret) headers["x-tick-secret"] = init.tickSecret;
  const proxySecret = process.env.KEEPER_PROXY_SECRET;
  if (init?.clientIp && proxySecret) {
    headers["x-airbag-client-ip"] = init.clientIp;
    headers["x-airbag-proxy"] = proxySecret;
  }
  try {
    const res = await fetch(`${WORKER_URL}${path}`, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    const json = await res.json().catch(() => ({ ok: false, error: `keeper worker ${res.status}` }));
    // The deployed keeper was built before the rename and is not redeployed for it: its words (a refusal, a health
    // alert) still use the old name. They are shown in today's name; nothing but whole words in string values changes.
    return { status: res.status, json: displayBrandDeep(json) };
  } catch {
    return { status: 502, json: { ok: false, error: "The keeper worker is unreachable right now." } };
  }
}

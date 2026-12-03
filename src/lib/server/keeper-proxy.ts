/**
 * When a standalone keeper worker is deployed (NEXT_PUBLIC_KEEPER_URL), the
 * Next.js routes forward to it so there is exactly one writer of keeper state.
 * When it is blank, the routes run the keeper in-process (tick fallback).
 */
const WORKER_URL = (process.env.NEXT_PUBLIC_KEEPER_URL || "").replace(/\/+$/, "");

export const hasWorker = (): boolean => WORKER_URL.length > 0;

export async function forward(
  path: string,
  init?: { method?: "GET" | "POST"; body?: unknown; adminToken?: string | null },
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init?.body !== undefined) headers["content-type"] = "application/json";
  if (init?.adminToken) headers["x-admin-token"] = init.adminToken;
  try {
    const res = await fetch(`${WORKER_URL}${path}`, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    const json = await res.json().catch(() => ({ ok: false, error: `keeper worker ${res.status}` }));
    return { status: res.status, json };
  } catch (e) {
    return { status: 502, json: { ok: false, error: `keeper worker unreachable (${(e as Error).message})` } };
  }
}

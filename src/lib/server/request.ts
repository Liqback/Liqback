/**
 * Request plumbing shared by the API routes: a size-capped JSON body, the
 * caller's IP for the keeper's rate limits, and JSON answers that carry a
 * Retry-After header when the body says how long to wait.
 */
import { NextResponse } from "next/server";
import { hashIp, isLoopback, netKeyOf, type Caller } from "@keeper/limits";
import { MAX_BODY_BYTES } from "./schemas";

const onVercel = (): boolean => Boolean(process.env.VERCEL);

/**
 * The visitor's IP. On Vercel it is the platform's `x-real-ip` / `x-forwarded-for`, which Vercel
 * sets itself. Elsewhere this is the operator's own server (`next start` on this machine, the test
 * suite): Next fills `x-forwarded-for` from the socket, and a missing one means loopback.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  const ip = (h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? "").trim();
  if (ip) return ip;
  return onVercel() ? "unknown" : "127.0.0.1";
}

/** The caller as the in-process keeper sees it (no worker deployed). Only a local server can be the operator. */
export function callerFromRequest(req: Request): Caller {
  const ip = clientIp(req);
  return { ipKey: hashIp(ip), operator: !onVercel() && isLoopback(ip), netKey: netKeyOf(ip) };
}

/** The JSON body (null when it is not JSON), or a 413 answer when it is larger than MAX_BODY_BYTES. */
export async function readJsonBody(req: Request): Promise<{ ok: true; json: unknown } | { ok: false; res: NextResponse }> {
  const tooLarge = () => ({
    ok: false as const,
    res: NextResponse.json({ ok: false, error: "Request body too large." }, { status: 413 }),
  });
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return tooLarge();
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: true, json: null };
  }
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return tooLarge();
  try {
    return { ok: true, json: text ? JSON.parse(text) : null };
  } catch {
    return { ok: true, json: null };
  }
}

/** JSON answer; a numeric `retryAfter` in the body also goes out as a Retry-After header. */
export function jsonAnswer(body: unknown, status: number): NextResponse {
  const wait = (body as { retryAfter?: unknown } | null)?.retryAfter;
  const headers = typeof wait === "number" && Number.isFinite(wait) && wait > 0 ? { "retry-after": String(Math.ceil(wait)) } : undefined;
  return NextResponse.json(body, { status, headers });
}

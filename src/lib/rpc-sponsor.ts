/**
 * The hackathon's RPC sponsors, and which of them an RPC URL belongs to.
 *
 * Only the name ever leaves this module. An RPC URL from a sponsor carries the API key in its query
 * string, so the name is read from the URL's host alone, and nothing here returns, logs or throws any
 * part of the URL. The keeper reports the name on /health and /state (keeper/core.ts); the site's
 * sponsor line follows it (src/components/RpcCredit.tsx).
 */

export type RpcSponsor = "Helius" | "OrbitFlare";

export const RPC_SPONSORS: readonly RpcSponsor[] = ["Helius", "OrbitFlare"];

/** The sponsor an RPC URL belongs to, from its host; null for any other host and for anything that is not a URL. */
export function rpcSponsorOf(url: string | null | undefined): RpcSponsor | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (/helius/i.test(host)) return "Helius";
  if (/orbitflare/i.test(host)) return "OrbitFlare";
  return null;
}

/** A value read from the keeper's JSON, kept only when it is one of the names above or null. */
export function asRpcSponsor(v: unknown): RpcSponsor | null | undefined {
  if (v === null) return null;
  return RPC_SPONSORS.includes(v as RpcSponsor) ? (v as RpcSponsor) : undefined;
}

/**
 * The host of an RPC URL, for a log line or an error: never the path or the query string, which is
 * where a sponsor's API key sits.
 */
export function rpcHost(url: string): string {
  try {
    return new URL(url).host || "(no host)";
  } catch {
    return "(not a URL)";
  }
}

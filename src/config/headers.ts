/**
 * Response headers beyond framing (next.config.ts), P1 from the Dec 5 build review: no MIME sniffing, a
 * referrer that never carries a path off-site, and a Content-Security-Policy in REPORT-ONLY mode.
 *
 * Report-only blocks nothing: the browser logs what the policy would have refused, so it can be watched
 * before anything is enforced. No report endpoint (nothing new accepts posts); the console shows them.
 *
 * The sources are the app's real ones, inventoried from the code (Dec 6):
 *   script   'self' plus inline: Next's App Router streams its payload in inline <script> tags and has no
 *            nonce here; `next dev` also evals (React refresh), so dev adds 'unsafe-eval'.
 *   style    'self' plus inline: the stylesheet is inlined (experimental.inlineCss) and components set style=.
 *   connect  'self' (the site's own /api, which proxies the keeper, Phoenix and Pyth server-side), the browser
 *            RPC over https and its websocket (web3.js subscribes on the same host), and Predict's devnet
 *            faucet, which the burner kit calls straight from the browser (src/lib/pmamm-kit/burner.ts).
 *   img      'self', data: and blob: (generated icons, the share card drawn on a canvas).
 *   font     'self' (next/font serves the brand fonts from /_next/static, the embed's from /embed/fonts).
 *   frame    'self': /embed/docs shows the live /embed card in an iframe.
 * Wallet extensions (Wallet Standard, or Solflare's and Phantom's injected providers) inject from the extension,
 * which page CSP does not govern; their icons are data: URIs, which img-src already allows.
 * /embed is left out: it has its own enforced policy (no script at all).
 */

/** The faucet the burner kit calls from the browser, whatever NEXT_PUBLIC_PM_AMM_FAUCET_URL says. */
export const BURNER_FAUCET_ORIGIN = "https://pm-amm-devnet.vercel.app";
export const DEFAULT_RPC_URL = "https://api.devnet.solana.com";

export const STATIC_SECURITY_HEADERS: readonly { key: string; value: string }[] = Object.freeze([
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
]);

/** An http(s) URL's origin, and its websocket twin; nothing for anything else. Never the path or query (an RPC key lives there). */
function origins(url: string | undefined, withSocket: boolean): string[] {
  if (!url) return [];
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return [];
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return [];
  const out = [u.origin];
  if (withSocket) out.push(`${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`);
  return out;
}

export interface CspInputs {
  /** NEXT_PUBLIC_RPC_URL (the browser's RPC); the public devnet endpoint when unset. */
  rpcUrl?: string;
  /** NEXT_PUBLIC_PM_AMM_FAUCET_URL, when set. */
  faucetUrl?: string;
  /** `next dev`: React refresh needs eval. */
  dev?: boolean;
}

/** The report-only policy for every route but /embed. */
export function reportOnlyCsp({ rpcUrl, faucetUrl, dev = false }: CspInputs = {}): string {
  // An RPC setting that is not a URL falls back to the public one, as config.ts's default does when unset.
  const rpc = origins(rpcUrl, true);
  const connect = [
    "'self'",
    ...(rpc.length > 0 ? rpc : origins(DEFAULT_RPC_URL, true)),
    BURNER_FAUCET_ORIGIN,
    ...origins(faucetUrl, false),
  ];
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", [...new Set(connect)]],
    ["frame-src", ["'self'"]],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
  ];
  return directives.map(([d, v]) => `${d} ${v.join(" ")}`).join("; ");
}

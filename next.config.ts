import { execSync } from "node:child_process";
import fs from "node:fs";
import type { NextConfig } from "next";
import { reportOnlyCsp, STATIC_SECURITY_HEADERS } from "./src/config/headers";
import { PRIVATE_ROBOTS, SEARCH_INDEXING } from "./src/config/launch";

/**
 * The commit this build came from, for `/api/health`. Deploys go from an export of the committed
 * tree with no .git, so the deploy script writes it to a git-ignored BUILD_SHA file first.
 */
function buildSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7);
  try {
    return fs.readFileSync("BUILD_SHA", "utf8").trim().slice(0, 7);
  } catch {
    try {
      return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      return "";
    }
  }
}

/**
 * /embed: framable from anywhere, and a document that may not run script, load objects or rebase.
 * `chrome-extension:` is named because Chrome does not count an extension page under `*` (it covers
 * network schemes only), and the Liqback for Phoenix extension (extension/) frames the card in its popup.
 * The card is read-only, runs no script and was already framable by any website, so this widens
 * nothing that matters.
 */
const EMBED_CSP = "frame-ancestors * chrome-extension:; script-src 'none'; object-src 'none'; base-uri 'none'";

/** Everything else: a full policy in report-only mode (./src/config/headers), from the RPC and faucet this build ships with. */
const APP_CSP_REPORT_ONLY = reportOnlyCsp({
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
  faucetUrl: process.env.NEXT_PUBLIC_PM_AMM_FAUCET_URL,
  dev: process.env.NODE_ENV !== "production",
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: { BUILD_SHA: buildSha() },
  experimental: {
    // The whole stylesheet is about 7 kB compressed. As a separate file it costs a phone one more
    // round trip before anything can paint; inlined, the first response is enough to draw the page.
    inlineCss: true,
  },
  // Keeper code lives outside src/ and is shared with the standalone worker.
  // The link-preview images read the brand fonts from disk at request time.
  outputFileTracingIncludes: {
    "/api/**": ["./keeper/**", "./src/assets/fonts/**"],
    "/opengraph-image": ["./src/assets/fonts/**"],
  },
  // Pages link the generated icon (/icon), but link-preview bots and some browsers ask for
  // /favicon.ico without reading the page. Same PNG; browsers take a PNG served under that name.
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/icon" }];
  },
  // Framing. The cover card at /embed is made to sit on other sites, so any page may frame it; it
  // runs no script, so its policy also forbids one. Everything else carries the wallet app and may
  // not be framed anywhere (clickjacking). The two sources never overlap: when two rules match one
  // path and set the same header, the later one wins, and a deny must never reach /embed.
  // Private until launch (src/config/launch.ts): the same noindex on every response, API, images and files
  // too. A different header from the framing rules, so it never meets them.
  // nosniff and the referrer policy go on every response, /embed included; the report-only CSP rides with
  // the deny (its own header name, so the enforced frame-ancestors above stays exactly as it was).
  async headers() {
    return [
      { source: "/embed", headers: [{ key: "Content-Security-Policy", value: EMBED_CSP }] },
      {
        source: "/:path((?!embed/?$).*)",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy-Report-Only", value: APP_CSP_REPORT_ONLY },
        ],
      },
      { source: "/:path*", headers: [...STATIC_SECURITY_HEADERS] },
      ...(SEARCH_INDEXING ? [] : [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: PRIVATE_ROBOTS }] }]),
    ];
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // Solana libs reference Node built-ins they never call in the browser.
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, net: false, tls: false, os: false, path: false };
    }
    config.ignoreWarnings = [...(config.ignoreWarnings ?? []), { module: /node_modules\/(ws|rpc-websockets)/ }];
    return config;
  },
};

export default nextConfig;

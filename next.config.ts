import { execSync } from "node:child_process";
import fs from "node:fs";
import type { NextConfig } from "next";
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
  // Private until launch (src/config/launch.ts): the same noindex on every response, API, images and files too.
  async headers() {
    return SEARCH_INDEXING ? [] : [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: PRIVATE_ROBOTS }] }];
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

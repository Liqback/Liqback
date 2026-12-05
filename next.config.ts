import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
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

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keeper code lives outside src/ and is shared with the standalone worker.
  // The link-preview images read the brand fonts from disk at request time.
  outputFileTracingIncludes: {
    "/api/**": ["./keeper/**", "./src/assets/fonts/**"],
    "/opengraph-image": ["./src/assets/fonts/**"],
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

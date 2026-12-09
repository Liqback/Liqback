import fs from "node:fs";
import path from "node:path";
import { chromium, defineConfig } from "@playwright/test";

/**
 * The wallet picker's spec on its own (e2e/wallet-standard.spec.ts), on a port of its own (3107 unless
 * WALLET_E2E_PORT says otherwise), so it never touches the full suite's port 3100, its lock, its test keeper
 * or its saved burner. It needs a production build first (`npm run build`); it starts `next start` itself.
 *
 *   npx playwright test -c e2e/wallets.config.ts
 *
 * The spec blocks every funding request (Predict's faucet, Liqback's test funds, the keeper's fee SOL) and
 * sends no transaction.
 */
const PORT = Number(process.env.WALLET_E2E_PORT ?? 3107);
const baseURL = `http://localhost:${PORT}`;
const bundled = (() => {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
const channel = process.env.PW_CHANNEL ?? (bundled ? undefined : process.platform === "win32" ? "msedge" : "chrome");

export default defineConfig({
  testDir: ".",
  testMatch: /wallet-standard\.spec\.ts/,
  outputDir: "../test-results/wallets",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: { baseURL, channel, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    // From the repository root, where the build and next.config.ts are.
    cwd: path.resolve(__dirname, ".."),
    url: baseURL,
    // Generous: on a machine busy with other builds, `next start` alone has taken over a minute.
    timeout: 240_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  },
});

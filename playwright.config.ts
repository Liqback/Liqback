import fs from "node:fs";
import { chromium, defineConfig } from "@playwright/test";
import { BURNER_STATE } from "./e2e/paths";

/**
 * End-to-end suite: a production build (`next build` + `next start`) driven by a
 * real browser against real devnet. Nothing is mocked. The keeper is whichever
 * one the build points at (NEXT_PUBLIC_KEEPER_URL, or in-process when empty).
 *
 *   npm run test:e2e
 *
 * Do not run it next to `next dev`: both write `.next`.
 * E2E_BASE_URL=https://… runs the same suite against a deployed site instead.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? `http://localhost:${PORT}`;

// Playwright's own Chromium when it is installed; otherwise the system browser (no download needed).
const bundled = (() => {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
const channel = process.env.PW_CHANNEL ?? (bundled ? undefined : process.platform === "win32" ? "msedge" : "chrome");

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  // One real devnet wallet and one public RPC: run in order, one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { outputFolder: "artifacts/playwright-report", open: "never" }]],
  use: {
    baseURL,
    channel,
    acceptDownloads: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /burner\.setup\.ts/, teardown: "refund" },
    // After everything: the burner hands its demo winnings back to the keeper.
    { name: "refund", testMatch: /refund\.teardown\.ts/ },
    {
      name: "desktop",
      testMatch: /\.spec\.ts/,
      grepInvert: /@mobile-only/,
      dependencies: ["setup"],
      use: { viewport: { width: 1440, height: 900 }, storageState: BURNER_STATE },
    },
    {
      name: "mobile",
      testMatch: /\.spec\.ts/,
      grepInvert: /@desktop-only/,
      // After desktop: the mobile receipt check re-opens the policy the desktop run claimed.
      dependencies: ["desktop"],
      use: {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        storageState: BURNER_STATE,
      },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: `npm run build && npx next start -p ${PORT}`,
        url: baseURL,
        timeout: 420_000,
        reuseExistingServer: !process.env.CI,
        stdout: "ignore",
        stderr: "pipe",
      },
});

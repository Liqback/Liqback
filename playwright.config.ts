import fs from "node:fs";
import { chromium, defineConfig } from "@playwright/test";
import { BURNER_STATE } from "./e2e/paths";
import { testKeeper, testKeeperEnv } from "./scripts/lib/test-keeper";

/**
 * End-to-end suite: a production build (`next build` + `next start`) driven by a
 * real browser against real devnet. Nothing is mocked.
 *
 *   npm run test:e2e
 *
 * The keeper is the TEST keeper (scripts/lib/test-keeper.ts), run in-process by the
 * build: its own devnet key and store under `.data/e2e/`, never the live keeper's
 * wallet (MASTER_DEV_HANDOFF §0). The setup project refuses to start if the build
 * answers with any other keeper, or if the test keeper is short of devnet SOL.
 *
 * Do not run it next to `next dev`: both write `.next`.
 * E2E_BASE_URL=https://… runs the same suite against a deployed site instead: that
 * spends the live keeper's SOL, so it is for the one final pre-submission check only.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? `http://localhost:${PORT}`;
// The local build runs as the test keeper; its key is made on the first run (never printed).
const keeperEnv = external ? {} : testKeeperEnv(testKeeper({ create: true })!);
if (!external) process.env.E2E_TEST_KEEPER = keeperEnv.E2E_TEST_KEEPER;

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
        // The test keeper's key and store, and no hosted keeper URL: the build's routes run it in-process.
        env: { ...(process.env as Record<string, string>), ...keeperEnv },
        url: baseURL,
        // The build runs inside this wait. With other sessions' builds and tests on the machine it took
        // over 7 minutes (Dec 6, 09:48 CST, CPU at 100%), so the run never started.
        timeout: 900_000,
        reuseExistingServer: !process.env.CI,
        stdout: "ignore",
        stderr: "pipe",
      },
});

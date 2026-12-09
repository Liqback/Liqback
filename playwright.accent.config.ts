import fs from "node:fs";
import { chromium, defineConfig } from "@playwright/test";

/**
 * e2e/accent-profile.spec.ts on its own, against a local production build on port 3400 (never the e2e suite's
 * port 3100 or its lock, and never a deployed site):
 *
 *   npx next build && npx next start -p 3400        (or let webServer below start it)
 *   npx playwright test -c playwright.accent.config.ts
 *
 * No setup project and no test keeper: the spec blocks the faucet, Liqback's test funds and the keeper's fee
 * grant itself, so a page visit only creates a burner in the test browser. With no keeper worker configured the
 * build's keeper runs in-process on its own store (KEEPER_STORE_PATH), with no key: it never ticks or spends.
 */
const PORT = 3400;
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
  testMatch: /accent-profile\.spec\.ts/,
  outputDir: "test-results/accent",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, channel, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}/robots.txt`, reuseExistingServer: true, timeout: 120_000 },
});

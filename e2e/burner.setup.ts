import fs from "node:fs";
import path from "node:path";
import { test as setup } from "@playwright/test";
import { BURNER_STATE } from "./paths";
import { waitForFundedWallet } from "./helpers";

/**
 * One real devnet burner for the whole run. First run: the app creates the
 * keypair in the browser and the official Predict faucet funds it. Later runs
 * reuse the same wallet from `.data/e2e/burner.json` (git-ignored), so a faucet
 * rate limit cannot block the suite while the wallet still holds mUSDC.
 */
setup.use({ storageState: fs.existsSync(BURNER_STATE) ? BURNER_STATE : { cookies: [], origins: [] } });

setup("a funded devnet burner wallet exists", async ({ page }) => {
  setup.setTimeout(200_000);
  await page.goto("/");
  const balance = await waitForFundedWallet(page);
  fs.mkdirSync(path.dirname(BURNER_STATE), { recursive: true });
  await page.context().storageState({ path: BURNER_STATE });
  setup.info().annotations.push({ type: "burner", description: `${balance.toFixed(2)} mUSDC` });
});

import path from "node:path";

const root = path.resolve(__dirname, "..");

/** Browser storage of the funded devnet burner. Holds a devnet-only key: lives under the git-ignored `.data/`. */
export const BURNER_STATE = path.join(root, ".data", "e2e", "burner.json");
/** Same wallet after the desktop judge path: one claimed policy in "My policies". */
export const AFTER_JUDGE_STATE = path.join(root, ".data", "e2e", "after-judge.json");

export const SCREENSHOT_DIR = path.join(root, "artifacts", "screenshots");
export const DOWNLOAD_DIR = path.join(root, "artifacts", "downloads");

/** A real Phoenix mainnet trader with open perps when recorded (2026-12-03). Read-only. */
export const PHOENIX_FIXTURE_AUTHORITY = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";

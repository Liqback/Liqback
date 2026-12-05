/**
 * Import this FIRST in scripts/probe-v7.ts, before keeper/load-env: the in-process keeper must use
 * a throwaway store (never the production keeper's, never anything under .data/) and a small seed.
 * dotenv does not override variables that are already set, so these win over .env.local.
 */
import os from "node:os";
import path from "node:path";

export const PROBE_STORE = path.join(os.tmpdir(), `airbag-probe-v7-${process.pid}-${Date.now()}.json`);
/** "A non-demo pool with a small seed" (DIFFERENTIATORS.md F2, probe V7). */
export const PROBE_SEED_USDC = 50;

process.env.KEEPER_STORE_PATH = PROBE_STORE;
process.env.COVER_SEED_USDC = String(PROBE_SEED_USDC);
// The probe never runs the full keeper loop, so the faucet top-up must not run from here either.
process.env.KEEPER_AUTO_FAUCET = "false";

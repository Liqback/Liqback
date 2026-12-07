/**
 * Keeper / server environment. Never imported by browser code.
 */
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { assertDevnet, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT } from "../src/lib/config";
import { rpcHost } from "../src/lib/rpc-sponsor";
import { GAS_DAILY_BUDGET_SOL } from "./gas";
import { readProfile, type Caps, type ProfileName } from "./profile";
import { parseWalletList } from "./public";

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? n : fallback;
};
const bool = (v: string | undefined, fallback: boolean): boolean =>
  v == null || v === "" ? fallback : v === "true" || v === "1";

export function parseSecretKey(raw: string): Keypair {
  const s = raw.trim();
  if (s.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s) as number[]));
  return Keypair.fromSecretKey(bs58.decode(s));
}

export interface KeeperEnv {
  rpcUrl: string;
  rpcFallbacks: string[];
  programId: string;
  usdcMint: string;
  faucetUrl: string;
  phoenixUrl: string;
  keypair: Keypair | null;
  adminToken: string;
  /** Shared with the site: lets the keeper believe the visitor IP the site forwards (see ./limits). */
  proxySecret: string;
  /** Optional: when set, POST /tick must carry it (an external pinger); the keeper's own loop needs none. */
  tickSecret: string;
  /** Fee sponsorship budget across all wallets, devnet SOL per day. */
  gasDailyBudgetSol: number;
  demoSimEnabled: boolean;
  /** FINAL_SWEEP J3: sandbox pools sell during a circuit breaker (devnet only; ./profile sandboxRunsInCrisis). */
  demoInCrisis: boolean;
  pollMs: number;
  maxPayoutUsdc: number;
  seedUsdc: number;
  autoFaucet: boolean;
  maxOpenMarkets: number;
  /**
   * KEEPER_STANDING_POOLS: keep the standing set of pools open (./standing). On for the one
   * always-on worker only (fly.toml); off everywhere else, so test runs never open them.
   */
  standingPools: boolean;
  /** Test wallets left out of the traction counts (TRACTION_EXCLUDE_WALLETS). */
  tractionExclude: string[];
  storePath: string;
  /** PROFILE (./profile): caps, and whether devnet-only tools may run. */
  profile: ProfileName;
  caps: Caps;
  /** Fee grants to burner wallets (BURNERS_ENABLED; always off under mainnet-beta). */
  burnersEnabled: boolean;
  /** ADMIN_KILL: the kill switch held on from the environment (./kill). */
  adminKill: boolean;
  /** ADMIN_IP_ALLOWLIST: IPs that may call POST /admin/kill (with KEEPER_ADMIN_TOKEN). */
  adminIps: string[];
}

let cached: KeeperEnv | null = null;

export function keeperEnv(): KeeperEnv {
  if (cached) return cached;
  assertDevnet(process.env.NEXT_PUBLIC_SOLANA_CLUSTER, process.env.NEXT_PUBLIC_USDC_MINT);

  const candidates = [
    process.env.SOLANA_RPC_URL,
    process.env.HELIUS_RPC_URL,
    process.env.ORBITFLARE_RPC_URL,
    process.env.NEXT_PUBLIC_RPC_URL,
    "https://api.devnet.solana.com",
  ].filter((u): u is string => Boolean(u && u.trim()));
  const rpcs = [...new Set(candidates)];
  for (const u of rpcs) {
    // The host only: a sponsor's RPC URL carries its API key in the query string, and this message reaches logs and API answers.
    if (/mainnet/i.test(u)) throw new Error(`Refusing mainnet RPC "${rpcHost(u)}": Airbag v1 cover is devnet-only.`);
  }

  let keypair: Keypair | null = null;
  const secret = process.env.KEEPER_SECRET_KEY;
  if (secret && secret.trim()) {
    try {
      keypair = parseSecretKey(secret);
    } catch {
      throw new Error("KEEPER_SECRET_KEY is set but is not a valid base58 key or JSON array.");
    }
  }

  // After the cluster and RPC guards above, never instead of them: a profile sets caps, not the cluster.
  const profile = readProfile(process.env);

  cached = {
    rpcUrl: rpcs[0],
    rpcFallbacks: rpcs.slice(1),
    programId: process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID || PM_AMM_PROGRAM_ID_DEFAULT,
    usdcMint: DEVNET_USDC_MINT,
    faucetUrl: process.env.NEXT_PUBLIC_PM_AMM_FAUCET_URL || "https://pm-amm-devnet.vercel.app/api/faucet",
    phoenixUrl: process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade",
    keypair,
    adminToken: process.env.KEEPER_ADMIN_TOKEN || "",
    proxySecret: process.env.KEEPER_PROXY_SECRET || "",
    tickSecret: process.env.KEEPER_TICK_SECRET || "",
    gasDailyBudgetSol: Math.max(0, num(process.env.GAS_DAILY_BUDGET_SOL, GAS_DAILY_BUDGET_SOL)),
    demoSimEnabled: profile.demoSimEnabled,
    demoInCrisis: profile.demoInCrisis,
    pollMs: Math.max(1000, num(process.env.KEEPER_POLL_MS, 2000)),
    maxPayoutUsdc: profile.caps.maxPayoutPerPolicyUsdc,
    seedUsdc: profile.caps.seedPerPoolUsdc,
    autoFaucet: profile.autoFaucet,
    maxOpenMarkets: profile.caps.maxOpenPools,
    standingPools: bool(process.env.KEEPER_STANDING_POOLS, false),
    tractionExclude: parseWalletList(process.env.TRACTION_EXCLUDE_WALLETS),
    storePath:
      process.env.KEEPER_STORE_PATH ||
      (process.env.VERCEL ? "/tmp/airbag-keeper-store.json" : ".data/keeper-store.json"),
    profile: profile.name,
    caps: profile.caps,
    burnersEnabled: profile.burnersEnabled,
    adminKill: /^(true|1|yes|on)$/i.test((process.env.ADMIN_KILL ?? "").trim()),
    adminIps: (process.env.ADMIN_IP_ALLOWLIST ?? "").split(/[\s,]+/).filter(Boolean),
  };
  return cached;
}

/**
 * Keeper / server environment. Never imported by browser code.
 */
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { assertDevnet, DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT } from "../src/lib/config";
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
  demoSimEnabled: boolean;
  pollMs: number;
  maxPayoutUsdc: number;
  seedUsdc: number;
  autoFaucet: boolean;
  maxOpenMarkets: number;
  /** Test wallets left out of the traction counts (TRACTION_EXCLUDE_WALLETS). */
  tractionExclude: string[];
  storePath: string;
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
    if (/mainnet/i.test(u)) throw new Error(`Refusing mainnet RPC "${u}": Airbag v1 cover is devnet-only.`);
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

  cached = {
    rpcUrl: rpcs[0],
    rpcFallbacks: rpcs.slice(1),
    programId: process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID || PM_AMM_PROGRAM_ID_DEFAULT,
    usdcMint: DEVNET_USDC_MINT,
    faucetUrl: process.env.NEXT_PUBLIC_PM_AMM_FAUCET_URL || "https://pm-amm-devnet.vercel.app/api/faucet",
    phoenixUrl: process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade",
    keypair,
    adminToken: process.env.KEEPER_ADMIN_TOKEN || "",
    demoSimEnabled: bool(process.env.DEMO_SIM_ENABLED, true),
    pollMs: Math.max(1000, num(process.env.KEEPER_POLL_MS, 2000)),
    maxPayoutUsdc: num(process.env.COVER_MAX_PAYOUT_USDC, 500),
    seedUsdc: num(process.env.COVER_SEED_USDC, 5000),
    autoFaucet: bool(process.env.KEEPER_AUTO_FAUCET, true),
    maxOpenMarkets: num(process.env.KEEPER_MAX_OPEN_MARKETS, 16),
    tractionExclude: parseWalletList(process.env.TRACTION_EXCLUDE_WALLETS),
    storePath:
      process.env.KEEPER_STORE_PATH ||
      (process.env.VERCEL ? "/tmp/airbag-keeper-store.json" : ".data/keeper-store.json"),
  };
  return cached;
}

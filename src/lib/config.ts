/**
 * Client-safe configuration + the cluster guard.
 *
 * The pm-AMM program ID is the same on devnet and mainnet (where it holds real
 * USDC), so the only thing standing between this app and real money is the
 * cluster + mint pair. We refuse to run on anything but devnet mUSDC.
 */
export const DEVNET_USDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const PM_AMM_PROGRAM_ID_DEFAULT = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

export interface AppConfig {
  cluster: "devnet";
  rpcUrl: string;
  programId: string;
  usdcMint: string;
  faucetUrl: string;
  phoenixApiUrl: string;
  demoMode: boolean;
  keeperUrl: string;
  appUrl: string;
}

export function assertDevnet(cluster: string | undefined, mint: string | undefined): void {
  if ((cluster ?? "devnet") !== "devnet") {
    throw new Error(
      `Airbag v1 is devnet-only. NEXT_PUBLIC_SOLANA_CLUSTER="${cluster}" is refused.`,
    );
  }
  if ((mint ?? DEVNET_USDC_MINT) !== DEVNET_USDC_MINT) {
    throw new Error(
      `Airbag v1 only accepts the devnet mUSDC mint ${DEVNET_USDC_MINT}. Got "${mint}".`,
    );
  }
}

// NEXT_PUBLIC_* must be referenced statically for Next to inline them.
const env = {
  cluster: process.env.NEXT_PUBLIC_SOLANA_CLUSTER,
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
  programId: process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID,
  usdcMint: process.env.NEXT_PUBLIC_USDC_MINT,
  faucetUrl: process.env.NEXT_PUBLIC_PM_AMM_FAUCET_URL,
  phoenixApiUrl: process.env.NEXT_PUBLIC_PHOENIX_API_URL,
  demoMode: process.env.NEXT_PUBLIC_DEMO_MODE,
  keeperUrl: process.env.NEXT_PUBLIC_KEEPER_URL,
  appUrl: process.env.NEXT_PUBLIC_APP_URL,
};

assertDevnet(env.cluster, env.usdcMint);

export const config: AppConfig = {
  cluster: "devnet",
  rpcUrl: env.rpcUrl || "https://api.devnet.solana.com",
  programId: env.programId || PM_AMM_PROGRAM_ID_DEFAULT,
  usdcMint: DEVNET_USDC_MINT,
  faucetUrl: env.faucetUrl || "https://pm-amm-devnet.vercel.app/api/faucet",
  phoenixApiUrl: env.phoenixApiUrl || "https://perp-api.phoenix.trade",
  demoMode: (env.demoMode ?? "true") !== "false",
  keeperUrl: env.keeperUrl || "",
  appUrl: env.appUrl || "http://localhost:3000",
};

export const CLUSTER_LABEL =
  "Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)";

export const TAGLINE = "One tap and your liquidation pays you.";
export const SETTLEMENT_LINE = "Payout locks in on touch, claimable at settlement.";

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const solscanAccount = (addr: string) =>
  `https://solscan.io/account/${addr}?cluster=devnet`;
export const predictMarketUrl = (marketId: number) =>
  `https://pm-amm-devnet.vercel.app/market/${marketId}`;

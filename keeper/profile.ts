/**
 * Keeper profiles (pure, no I/O): what the keeper may deploy and sell, read from the environment.
 *
 *   PROFILE unset or "devnet"   today's public beta. Every value keeps today's default; the new caps
 *                               are off unless set.
 *   PROFILE="mainnet-beta"      the real-money guard rails of REAL_MONEY_TEST_PLAN.md §5. Every cap
 *                               below is REQUIRED (no defaults), the demo simulator, burner fee grants
 *                               and the devnet faucet are off and may not be switched on.
 *
 * DEMO_IN_CRISIS (devnet only, default off; FINAL_SWEEP J3): the sandbox keeps selling while an asset is
 * in a circuit breaker. Demo pools only; every live rule stays. mainnet-beta refuses it.
 *
 * The profile is a set of caps, never a cluster switch. `assertDevnet` and the mainnet-RPC refusal in
 * ./env still run first under every profile, so today `PROFILE=mainnet-beta` can only rehearse those
 * caps on devnet. Real mainnet stays refused until a later release deliberately lifts that guard.
 *
 * Percent variables are percentages (80 means 80%). Money is whole or fractional USDC.
 */
import { MAX_OPEN_POOLS_CEILING as OPEN_POOLS_CEILING } from "./limits";

export type ProfileName = "devnet" | "mainnet-beta";

/** I7 ceilings from the test plan. A configured value above one is refused, never clamped. */
export const CAP_CEILINGS = {
  globalDeployedPct: 80,
  perAssetPct: 40,
  perSidePct: 50,
} as const;

export interface Caps {
  /** Seed a new pool gets (it may get less when the keeper is short). USDC. */
  seedPerPoolUsdc: number;
  /** Largest payout one policy may carry. USDC. */
  maxPayoutPerPolicyUsdc: number;
  /** Payout one wallet may hold in unresolved pools. USDC; Infinity = off. */
  maxOpenPayoutPerWalletUsdc: number;
  /** Payout one wallet may be paid, or hold open, in any 24 h. USDC; Infinity = off. */
  maxPayoutPerWallet24hUsdc: number;
  /** Seed in open pools as a share of capital (free mUSDC + seed in open pools). 0..1. */
  globalDeployedFrac: number;
  /** Same, per asset. Enforced by the per-asset cap in ./limits (Block C). 0..1. */
  perAssetFrac: number;
  /** Same, per side (UP pools vs DN pools). 0..1; 1 = off. */
  perSideFrac: number;
  /** Pools open at once. */
  maxOpenPools: number;
  /** Auto kill switch when the book is down this share in 24 h (see ./kill). 0..1; null = off. */
  dailyLossStopFrac: number | null;
}

export interface Profile {
  name: ProfileName;
  caps: Caps;
  demoSimEnabled: boolean;
  /**
   * FINAL_SWEEP J3: sandbox (demo) pools keep selling while their asset is in a circuit breaker: a judge
   * can run the whole flow on test mUSDC and a simulated wick during a crisis. Live pools stay paused.
   * Devnet only.
   */
  demoInCrisis: boolean;
  /** Fee grants to in-browser burner wallets (POST /gas). */
  burnersEnabled: boolean;
  autoFaucet: boolean;
}

/** Variables PROFILE=mainnet-beta requires, every one of them, with no default. */
export const MAINNET_BETA_REQUIRED = [
  "SEED_PER_POOL_USDC",
  "MAX_PAYOUT_PER_POLICY",
  "MAX_OPEN_PAYOUT_PER_WALLET",
  "MAX_PAYOUT_PER_WALLET_24H",
  "GLOBAL_DEPLOYED_PCT",
  "PER_ASSET_PCT",
  "PER_SIDE_PCT",
  "MAX_OPEN_POOLS",
  "DAILY_LOSS_STOP_PCT",
] as const;

export class ProfileError extends Error {
  constructor(
    readonly profile: string,
    readonly problems: string[],
  ) {
    super(`PROFILE=${profile} refuses to start: ${problems.join("; ")}.`);
  }
}

type Vars = Record<string, string | undefined>;

const isSet = (v: string | undefined): v is string => v != null && v.trim() !== "";
const truthy = (v: string | undefined): boolean => isSet(v) && /^(true|1|yes|on)$/i.test(v.trim());

/** Today's lenient reader (./env): an unset or unparsable value falls back. */
const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return isSet(v) && Number.isFinite(n) ? n : fallback;
};
const bool = (v: string | undefined, fallback: boolean): boolean => (isSet(v) ? v === "true" || v === "1" : fallback);

/** Strict readers: they record a problem instead of falling back. */
function reader(vars: Vars, problems: string[]) {
  const money = (name: string): number | undefined => {
    const raw = vars[name];
    if (!isSet(raw)) return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) {
      problems.push(`${name} must be a positive number of USDC`);
      return undefined;
    }
    return n;
  };
  const pct = (name: string, ceiling = 100): number | undefined => {
    const raw = vars[name];
    if (!isSet(raw)) return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > ceiling) {
      problems.push(`${name} must be a percentage above 0 and at most ${ceiling}`);
      return undefined;
    }
    return n / 100;
  };
  const count = (name: string, ceiling: number): number | undefined => {
    const raw = vars[name];
    if (!isSet(raw)) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > ceiling) {
      problems.push(`${name} must be a whole number from 1 to ${ceiling}`);
      return undefined;
    }
    return n;
  };
  return { money, pct, count };
}

/**
 * The profile the environment asks for. Throws ProfileError, naming every problem at once, when
 * PROFILE is unknown or when mainnet-beta is missing a cap or would switch on a devnet-only tool.
 */
export function readProfile(vars: Vars): Profile {
  const name = isSet(vars.PROFILE) ? vars.PROFILE.trim() : "devnet";
  if (name !== "devnet" && name !== "mainnet-beta") {
    throw new ProfileError(name, [`unknown profile (use "devnet" or "mainnet-beta")`]);
  }
  const problems: string[] = [];
  const r = reader(vars, problems);

  // The new caps read the same way under both profiles: a value above an I7 ceiling is refused.
  const globalDeployedFrac = r.pct("GLOBAL_DEPLOYED_PCT", CAP_CEILINGS.globalDeployedPct);
  const perAssetFrac = r.pct("PER_ASSET_PCT", CAP_CEILINGS.perAssetPct);
  const perSideFrac = r.pct("PER_SIDE_PCT", CAP_CEILINGS.perSidePct);
  const dailyLossStopFrac = r.pct("DAILY_LOSS_STOP_PCT", 99);
  const maxOpenPayoutPerWallet = r.money("MAX_OPEN_PAYOUT_PER_WALLET");
  const maxPayoutPerWallet24h = r.money("MAX_PAYOUT_PER_WALLET_24H");

  if (name === "devnet") {
    if (problems.length) throw new ProfileError(name, problems);
    // Today's values, under today's variable names.
    return {
      name,
      caps: {
        seedPerPoolUsdc: num(vars.COVER_SEED_USDC, 5000),
        maxPayoutPerPolicyUsdc: num(vars.COVER_MAX_PAYOUT_USDC, 500),
        maxOpenPayoutPerWalletUsdc: maxOpenPayoutPerWallet ?? Infinity,
        maxPayoutPerWallet24hUsdc: maxPayoutPerWallet24h ?? Infinity,
        globalDeployedFrac: globalDeployedFrac ?? CAP_CEILINGS.globalDeployedPct / 100,
        perAssetFrac: perAssetFrac ?? CAP_CEILINGS.perAssetPct / 100,
        perSideFrac: perSideFrac ?? 1,
        maxOpenPools: Math.min(OPEN_POOLS_CEILING, num(vars.KEEPER_MAX_OPEN_MARKETS, 16)),
        dailyLossStopFrac: dailyLossStopFrac ?? null,
      },
      demoSimEnabled: bool(vars.DEMO_SIM_ENABLED, true),
      demoInCrisis: bool(vars.DEMO_IN_CRISIS, false),
      burnersEnabled: bool(vars.BURNERS_ENABLED, true),
      autoFaucet: bool(vars.KEEPER_AUTO_FAUCET, true),
    };
  }

  // mainnet-beta: every cap is required, and nothing devnet-only may be on.
  for (const v of MAINNET_BETA_REQUIRED) if (!isSet(vars[v])) problems.push(`${v} is required`);
  const seedPerPool = r.money("SEED_PER_POOL_USDC");
  const maxPayoutPerPolicy = r.money("MAX_PAYOUT_PER_POLICY");
  const maxOpenPools = r.count("MAX_OPEN_POOLS", OPEN_POOLS_CEILING);
  if (truthy(vars.DEMO_SIM_ENABLED)) problems.push("DEMO_SIM_ENABLED must not be on (the simulated wick is devnet-only)");
  if (truthy(vars.DEMO_IN_CRISIS)) problems.push("DEMO_IN_CRISIS must not be on (the sandbox runs during a circuit breaker on devnet only)");
  if (truthy(vars.BURNERS_ENABLED)) problems.push("BURNERS_ENABLED must not be on (real money needs a real wallet)");
  if (truthy(vars.KEEPER_AUTO_FAUCET)) problems.push("KEEPER_AUTO_FAUCET must not be on (the faucet is devnet-only)");
  if (maxPayoutPerPolicy != null && maxOpenPayoutPerWallet != null && maxPayoutPerPolicy > maxOpenPayoutPerWallet) {
    problems.push("MAX_PAYOUT_PER_POLICY must not exceed MAX_OPEN_PAYOUT_PER_WALLET");
  }
  if (maxOpenPayoutPerWallet != null && maxPayoutPerWallet24h != null && maxOpenPayoutPerWallet > maxPayoutPerWallet24h) {
    problems.push("MAX_OPEN_PAYOUT_PER_WALLET must not exceed MAX_PAYOUT_PER_WALLET_24H");
  }
  if (problems.length) throw new ProfileError(name, [...new Set(problems)]);
  return {
    name,
    caps: {
      seedPerPoolUsdc: seedPerPool!,
      maxPayoutPerPolicyUsdc: maxPayoutPerPolicy!,
      maxOpenPayoutPerWalletUsdc: maxOpenPayoutPerWallet!,
      maxPayoutPerWallet24hUsdc: maxPayoutPerWallet24h!,
      globalDeployedFrac: globalDeployedFrac!,
      perAssetFrac: perAssetFrac!,
      perSideFrac: perSideFrac!,
      maxOpenPools: maxOpenPools!,
      dailyLossStopFrac: dailyLossStopFrac!,
    },
    demoSimEnabled: false,
    demoInCrisis: false,
    burnersEnabled: false,
    autoFaucet: false,
  };
}

/**
 * Whether sandbox (demo) pools keep selling during a circuit breaker (FINAL_SWEEP J3): devnet profile,
 * the simulator on, and DEMO_IN_CRISIS on. Only the crisis and CRISIS-regime refusals are lifted, and
 * only for demo pools: the halt zone, the last-minute rule, the wick guard and the sandbox caps stay.
 */
export function sandboxRunsInCrisis(env: { profile: string; demoSimEnabled: boolean; demoInCrisis: boolean }): boolean {
  return env.profile === "devnet" && env.demoSimEnabled && env.demoInCrisis;
}

/**
 * Block E: the keeper profiles (keeper/profile.ts, keeper/env.ts).
 * U15: PROFILE=mainnet-beta with DEMO_SIM_ENABLED=true (or burners on) refuses to start.
 * The devnet profile keeps today's values; mainnet-beta has no defaults; and the cluster guard
 * (assertDevnet, the mainnet-RPC refusal) is exactly as strong under either profile.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CAP_CEILINGS, MAINNET_BETA_REQUIRED, ProfileError, readProfile, sandboxRunsInCrisis } from "../keeper/profile";

/** Stage 2 of the plan: a capped beta. */
const STAGE2: Record<string, string> = {
  PROFILE: "mainnet-beta",
  SEED_PER_POOL_USDC: "100",
  MAX_PAYOUT_PER_POLICY: "25",
  MAX_OPEN_PAYOUT_PER_WALLET: "100",
  MAX_PAYOUT_PER_WALLET_24H: "250",
  GLOBAL_DEPLOYED_PCT: "80",
  PER_ASSET_PCT: "40",
  PER_SIDE_PCT: "50",
  MAX_OPEN_POOLS: "16",
  DAILY_LOSS_STOP_PCT: "10",
};

const problemsOf = (vars: Record<string, string | undefined>): string[] => {
  try {
    readProfile(vars);
  } catch (e) {
    if (e instanceof ProfileError) return e.problems;
    throw e;
  }
  return [];
};

describe("devnet profile (PROFILE unset): today's defaults", () => {
  it("keeps every value the keeper had before profiles existed", () => {
    const p = readProfile({});
    expect(p.name).toBe("devnet");
    expect(p.caps.seedPerPoolUsdc).toBe(5000);
    expect(p.caps.maxPayoutPerPolicyUsdc).toBe(500);
    expect(p.caps.maxOpenPools).toBe(16);
    expect(p.caps.globalDeployedFrac).toBe(0.8);
    expect(p.demoSimEnabled).toBe(true);
    expect(p.burnersEnabled).toBe(true);
    expect(p.autoFaucet).toBe(true);
    // The new caps are off unless set.
    expect(p.caps.perSideFrac).toBe(1);
    expect(p.caps.maxOpenPayoutPerWalletUsdc).toBe(Infinity);
    expect(p.caps.maxPayoutPerWallet24hUsdc).toBe(Infinity);
    expect(p.caps.dailyLossStopFrac).toBeNull();
  });

  it("reads today's variable names the way it always has", () => {
    const p = readProfile({ PROFILE: "devnet", COVER_SEED_USDC: "250", COVER_MAX_PAYOUT_USDC: "25", KEEPER_MAX_OPEN_MARKETS: "99", DEMO_SIM_ENABLED: "false", KEEPER_AUTO_FAUCET: "0" });
    expect(p.caps.seedPerPoolUsdc).toBe(250);
    expect(p.caps.maxPayoutPerPolicyUsdc).toBe(25);
    expect(p.caps.maxOpenPools).toBe(40); // still clamped to the ceiling
    expect(p.demoSimEnabled).toBe(false);
    expect(p.autoFaucet).toBe(false);
  });

  it("takes the new caps when set, and refuses a value above an I7 ceiling", () => {
    const p = readProfile({ PER_SIDE_PCT: "50", DAILY_LOSS_STOP_PCT: "10", MAX_OPEN_PAYOUT_PER_WALLET: "100" });
    expect(p.caps.perSideFrac).toBe(0.5);
    expect(p.caps.dailyLossStopFrac).toBe(0.1);
    expect(p.caps.maxOpenPayoutPerWalletUsdc).toBe(100);
    expect(problemsOf({ GLOBAL_DEPLOYED_PCT: "81" })).toEqual([`GLOBAL_DEPLOYED_PCT must be a percentage above 0 and at most ${CAP_CEILINGS.globalDeployedPct}`]);
    expect(problemsOf({ PER_SIDE_PCT: "50.0001" })).toHaveLength(1);
    expect(problemsOf({ PER_ASSET_PCT: "41" })).toHaveLength(1);
  });

  it("refuses an unknown profile name", () => {
    expect(() => readProfile({ PROFILE: "mainnet" })).toThrow(/unknown profile/);
  });
});

describe("mainnet-beta profile: every cap required, devnet tools off (U15)", () => {
  it("starts with the Stage 2 caps, and every devnet-only tool off", () => {
    const p = readProfile(STAGE2);
    expect(p.name).toBe("mainnet-beta");
    expect(p.caps).toEqual({
      seedPerPoolUsdc: 100,
      maxPayoutPerPolicyUsdc: 25,
      maxOpenPayoutPerWalletUsdc: 100,
      maxPayoutPerWallet24hUsdc: 250,
      globalDeployedFrac: 0.8,
      perAssetFrac: 0.4,
      perSideFrac: 0.5,
      maxOpenPools: 16,
      dailyLossStopFrac: 0.1,
    });
    expect(p.demoSimEnabled).toBe(false);
    expect(p.burnersEnabled).toBe(false);
    expect(p.autoFaucet).toBe(false);
  });

  it("U15: refuses to start with DEMO_SIM_ENABLED=true", () => {
    expect(() => readProfile({ ...STAGE2, DEMO_SIM_ENABLED: "true" })).toThrow(ProfileError);
    expect(problemsOf({ ...STAGE2, DEMO_SIM_ENABLED: "true" })).toEqual(["DEMO_SIM_ENABLED must not be on (the simulated wick is devnet-only)"]);
    expect(problemsOf({ ...STAGE2, DEMO_SIM_ENABLED: "1" })).toHaveLength(1);
  });

  it("FINAL_SWEEP J3: refuses to start with the sandbox running during a circuit breaker", () => {
    expect(() => readProfile({ ...STAGE2, DEMO_IN_CRISIS: "true" })).toThrow(ProfileError);
    expect(problemsOf({ ...STAGE2, DEMO_IN_CRISIS: "true" })).toEqual(["DEMO_IN_CRISIS must not be on (the sandbox runs during a circuit breaker on devnet only)"]);
    expect(problemsOf({ ...STAGE2, DEMO_IN_CRISIS: "1" })).toHaveLength(1);
    expect(readProfile(STAGE2).demoInCrisis).toBe(false);
  });

  it("U15: refuses to start with burners on, or the devnet faucet on", () => {
    expect(problemsOf({ ...STAGE2, BURNERS_ENABLED: "true" })).toEqual(["BURNERS_ENABLED must not be on (real money needs a real wallet)"]);
    expect(problemsOf({ ...STAGE2, KEEPER_AUTO_FAUCET: "true" })).toHaveLength(1);
  });

  it("has no defaults: each required variable, left out, refuses to start", () => {
    for (const v of MAINNET_BETA_REQUIRED) {
      const vars = { ...STAGE2, [v]: undefined };
      expect(problemsOf(vars), v).toContain(`${v} is required`);
    }
    // Today's devnet names are not a fallback.
    expect(problemsOf({ PROFILE: "mainnet-beta", COVER_SEED_USDC: "5", COVER_MAX_PAYOUT_USDC: "2", KEEPER_MAX_OPEN_MARKETS: "2" })).toHaveLength(MAINNET_BETA_REQUIRED.length);
  });

  it("refuses a malformed or out-of-range cap instead of guessing", () => {
    expect(problemsOf({ ...STAGE2, SEED_PER_POOL_USDC: "abc" })).toEqual(["SEED_PER_POOL_USDC must be a positive number of USDC"]);
    expect(problemsOf({ ...STAGE2, MAX_OPEN_POOLS: "2.5" })).toHaveLength(1);
    expect(problemsOf({ ...STAGE2, MAX_OPEN_POOLS: "41" })).toHaveLength(1);
    expect(problemsOf({ ...STAGE2, DAILY_LOSS_STOP_PCT: "0" })).toHaveLength(1);
    expect(problemsOf({ ...STAGE2, MAX_PAYOUT_PER_POLICY: "101" })).toEqual(["MAX_PAYOUT_PER_POLICY must not exceed MAX_OPEN_PAYOUT_PER_WALLET"]);
    expect(problemsOf({ ...STAGE2, MAX_OPEN_PAYOUT_PER_WALLET: "251", MAX_PAYOUT_PER_POLICY: "25" })).toEqual(["MAX_OPEN_PAYOUT_PER_WALLET must not exceed MAX_PAYOUT_PER_WALLET_24H"]);
  });

  it("Stage 1 ($20 dry run) caps are accepted", () => {
    const p = readProfile({ ...STAGE2, SEED_PER_POOL_USDC: "5", MAX_PAYOUT_PER_POLICY: "2", MAX_OPEN_PAYOUT_PER_WALLET: "4", MAX_PAYOUT_PER_WALLET_24H: "10", MAX_OPEN_POOLS: "2", GLOBAL_DEPLOYED_PCT: "75" });
    expect(p.caps.seedPerPoolUsdc).toBe(5);
    expect(p.caps.maxOpenPools).toBe(2);
  });
});

describe("keeperEnv(): the profile never weakens the cluster guard", { timeout: 30_000 }, () => {
  const saved = { ...process.env };
  // The first import transforms the keeper's module graph (slow on a loaded machine); after that,
  // vi.resetModules() only re-runs it.
  beforeAll(async () => {
    await import("../keeper/env"); // importing it reads no environment; keeperEnv() does
  }, 120_000);
  beforeEach(() => {
    vi.resetModules();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    for (const k of [...MAINNET_BETA_REQUIRED, "PROFILE", "DEMO_SIM_ENABLED", "BURNERS_ENABLED", "KEEPER_AUTO_FAUCET", "ADMIN_KILL", "ADMIN_IP_ALLOWLIST", "SOLANA_RPC_URL", "HELIUS_RPC_URL", "ORBITFLARE_RPC_URL", "NEXT_PUBLIC_RPC_URL", "NEXT_PUBLIC_SOLANA_CLUSTER", "NEXT_PUBLIC_USDC_MINT", "KEEPER_SECRET_KEY"]) {
      delete process.env[k];
    }
  });
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });
  const load = async () => (await import("../keeper/env")).keeperEnv();

  it("U15 end to end: the keeper refuses to start under mainnet-beta with the simulator on", async () => {
    Object.assign(process.env, STAGE2, { DEMO_SIM_ENABLED: "true" });
    await expect(load()).rejects.toThrow(/PROFILE=mainnet-beta refuses to start: DEMO_SIM_ENABLED must not be on/);
  });

  it("mainnet-beta still refuses the mainnet cluster and the mainnet mint", async () => {
    Object.assign(process.env, STAGE2, { NEXT_PUBLIC_SOLANA_CLUSTER: "mainnet-beta" });
    await expect(load()).rejects.toThrow(/devnet-only/);
    vi.resetModules();
    delete process.env.NEXT_PUBLIC_SOLANA_CLUSTER;
    Object.assign(process.env, { NEXT_PUBLIC_USDC_MINT: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" });
    await expect(load()).rejects.toThrow(/only accepts the devnet mUSDC mint/);
  });

  it("mainnet-beta still refuses a mainnet RPC", async () => {
    Object.assign(process.env, STAGE2, { SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com" });
    await expect(load()).rejects.toThrow(/Refusing mainnet RPC/);
  });

  it("the refusal of a mainnet RPC names its host only: a sponsor's URL carries the API key in its query string", async () => {
    // Not a real key: it only has to be findable if it leaks.
    process.env.HELIUS_RPC_URL = "https://mainnet.helius-rpc.com/?api-key=TEST-KEY-not-a-real-one";
    const err = await load().then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err?.message).toBe('Refusing mainnet RPC "mainnet.helius-rpc.com": Airbag v1 cover is devnet-only.');
    expect(err?.message).not.toMatch(/TEST-KEY|api-key|\?/);
    // The guard itself reads the whole URL, as before: "mainnet" anywhere in it is refused.
    vi.resetModules();
    process.env.HELIUS_RPC_URL = "https://rpc.example.com/?cluster=mainnet&api-key=TEST-KEY-not-a-real-one";
    const second = await load().then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(second?.message).toBe('Refusing mainnet RPC "rpc.example.com": Airbag v1 cover is devnet-only.');
  });

  it("on devnet, mainnet-beta only rehearses the caps: they reach the keeper's settings", async () => {
    Object.assign(process.env, STAGE2, { ADMIN_KILL: "1", ADMIN_IP_ALLOWLIST: "203.0.113.7, 198.51.100.2" });
    const env = await load();
    expect(env.profile).toBe("mainnet-beta");
    expect(env.seedUsdc).toBe(100);
    expect(env.maxPayoutUsdc).toBe(25);
    expect(env.maxOpenMarkets).toBe(16);
    expect(env.demoSimEnabled).toBe(false);
    expect(env.burnersEnabled).toBe(false);
    expect(env.autoFaucet).toBe(false);
    expect(env.adminKill).toBe(true);
    expect(env.adminIps).toEqual(["203.0.113.7", "198.51.100.2"]);
  });

  it("devnet, with nothing set, is exactly today's keeper", async () => {
    const env = await load();
    expect(env.profile).toBe("devnet");
    expect([env.seedUsdc, env.maxPayoutUsdc, env.maxOpenMarkets, env.demoSimEnabled, env.autoFaucet, env.burnersEnabled, env.adminKill]).toEqual([5000, 500, 16, true, true, true, false]);
  });
});

describe("the sandbox during a circuit breaker (FINAL_SWEEP J3)", () => {
  it("is off on devnet unless DEMO_IN_CRISIS is set, and reads it the way the other switches read", () => {
    expect(readProfile({}).demoInCrisis).toBe(false);
    expect(readProfile({ DEMO_IN_CRISIS: "true" }).demoInCrisis).toBe(true);
    expect(readProfile({ DEMO_IN_CRISIS: "1" }).demoInCrisis).toBe(true);
    expect(readProfile({ DEMO_IN_CRISIS: "false" }).demoInCrisis).toBe(false);
  });

  it("runs only on the devnet profile with the simulator on", () => {
    expect(sandboxRunsInCrisis({ profile: "devnet", demoSimEnabled: true, demoInCrisis: true })).toBe(true);
    expect(sandboxRunsInCrisis({ profile: "devnet", demoSimEnabled: false, demoInCrisis: true })).toBe(false);
    expect(sandboxRunsInCrisis({ profile: "devnet", demoSimEnabled: true, demoInCrisis: false })).toBe(false);
    // Even if both fields were somehow on, mainnet-beta never runs it.
    expect(sandboxRunsInCrisis({ profile: "mainnet-beta", demoSimEnabled: true, demoInCrisis: true })).toBe(false);
  });
});

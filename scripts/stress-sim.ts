/**
 * npm run stress   (DEV_POLISH_ROUND P0-3: "the crash simulation, −30% in 1 h")
 *
 * Every asset falls 30% in a straight line over one hour (or --shock / --hours), run by the
 * engine the /safety page uses (src/lib/safety/crash.ts) on:
 *
 *   1. the fixture pools (tests/fixtures/safety/pools.json): the run must give the fixture's
 *      `expectedCrash` at −30%, −10% and +30%, the same numbers the /safety unit tests check;
 *   2. the live pool state: the keeper's open ABG: pools, read from devnet the way /api/safety
 *      reads them (src/lib/safety/read.ts). Production's pool list by default; --local reads this
 *      checkout's keeper store instead (the pools a smoke or test run opened).
 *
 * Checks on the live run (exit 1 if any fails):
 *   - every pool the move touches holds its payout in its own vault (no payout exceeds its vault
 *     by 0.01 mUSDC or more; a smaller shortfall is pm-AMM rounding dust, printed as a WARN with its
 *     exact amount and cause, see DUST_MAX_RAW in src/config/safety.ts);
 *   - no LP loses more than its seed;
 *   - the keeper's seed in open pools is within the 80% global cap and each asset's within the 40%
 *     per-asset cap (keeper/limits.ts), of capital = free mUSDC + seeded.
 * A figure that could not be read is UNKNOWN and fails the run: never green by default.
 *
 * Read-only: no transaction, nothing written. Never prints an RPC URL.
 *
 *   npx tsx scripts/stress-sim.ts [--shock -30] [--hours 1] [--local]
 *     [--site https://airbag-seven.vercel.app] [--keeper https://airbag-keeper.fly.dev]
 */
import "../keeper/load-env";
import fs from "node:fs";
import path from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import { keeperEnv } from "../keeper/env";
import { GLOBAL_SEED_CAP_FRAC, PER_ASSET_SEED_CAP_FRAC } from "../keeper/limits";
import { redactError } from "../keeper/public";
import { DUST_CAUSE, SAFETY_MAX_LP_SCANS } from "../src/config/safety";
import { crashPools, crashTest, type CrashResult } from "../src/lib/safety/crash";
import { fmtGap, keeperCapital, ledgerPool, type LedgerPool, type PoolMeta, type PoolRead } from "../src/lib/safety/ledger";
import { readPools } from "../src/lib/safety/read";
import { buildSafetyReport, type HealthLike } from "../src/lib/safety/report";
import type { KeeperState, Sym } from "../src/lib/types";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const shockPct = Number(arg("shock", "-30"));
const durationSecs = Math.round(Number(arg("hours", "1")) * 3600);
const site = arg("site", "https://airbag-seven.vercel.app").replace(/\/+$/, "");
const keeperUrl = arg("keeper", "https://airbag-keeper.fly.dev").replace(/\/+$/, "");
const local = process.argv.includes("--local");
const EPS = 1e-6;

const usd = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "UNKNOWN" : `$${x.toFixed(6)}`);
const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "UNKNOWN" : `${(x * 100).toFixed(2)}%`);
const shockLabel = (s: number) => `${s > 0 ? "+" : ""}${s}%`;

let failures = 0;
function check(ok: boolean | null, what: string): void {
  const tag = ok === true ? "PASS" : ok === false ? "FAIL" : "UNKNOWN";
  if (ok !== true) failures += 1;
  console.log(`  ${tag.padEnd(7)} ${what}`);
}

function printRun(c: CrashResult, names: (pda: string) => string): void {
  for (const p of c.pools) {
    const when = p.touchAtSecs == null ? "never" : p.touchAtSecs === 0 ? "already through" : `${Math.round(p.touchAtSecs / 60)} min in`;
    console.log(
      `    ${p.touches ? "TOUCH" : "  -  "}  ${names(p.pda).padEnd(34)} touch ${when.padEnd(15)} pays ${usd(p.payoutUsd)} · covered ${p.covered ?? "UNKNOWN"}${p.dust ? ` (rounding dust: ${usd(p.shortUsd)} short)` : ""} · LPs ${usd(p.lpResultUsd)} · keeper ${usd(p.keeperResultUsd)}${p.noSpot ? " · no price, left out" : ""}`,
    );
  }
  console.log(
    `    ${c.touchedPools} of ${c.pools.length} pools touched · payouts ${usd(c.payoutsUsd)} · every payout covered ${c.allCovered ?? "UNKNOWN"}${c.dustUsd > 0 ? ` (rounding dust ${usd(c.dustUsd)})` : ""} · LP loss ${usd(c.lpLossUsd)} · keeper ${usd(c.keeperResultUsd)} · keeper capital left ${usd(c.keeperCapitalLeftUsd)}`,
  );
}

/** The fixture: the run must reproduce `expectedCrash`, the numbers the /safety tests pin. */
function fixtureRun(): void {
  interface Expected {
    touched: string[];
    payoutsUsd: number;
    allCovered: boolean;
    lpLossUsd: number;
    keeperResultUsd: number;
    keeperCapitalLeftUsd: number;
  }
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "tests", "fixtures", "safety", "pools.json"), "utf8")) as {
    now: number;
    spot: Partial<Record<Sym, number>>;
    keeperUsdc: number;
    pools: { key: string; meta: PoolMeta; read: PoolRead }[];
    expectedCrash: { keeperCapitalUsd: number } & Record<string, Expected | number | string>;
  };
  // The pools the fixture's expectations are for: every one the ledger reads as backed.
  const ledger = fx.pools.map((p) => ({ key: p.key, pool: ledgerPool(p.meta, p.read, fx.now) })).filter((x) => x.pool.status === "backed");
  const pools: LedgerPool[] = ledger.map((x) => x.pool);
  const keyOf = (pda: string) => ledger.find((x) => x.pool.pda === pda)?.key ?? pda;
  const capital = keeperCapital(pools, fx.keeperUsdc).capitalUsd;
  console.log(`\n[1] Fixture (tests/fixtures/safety/pools.json): ${pools.length} backed pools, keeper capital ${usd(capital)}`);
  check(capital != null && Math.abs(capital - fx.expectedCrash.keeperCapitalUsd) < EPS, `keeper capital = ${fx.expectedCrash.keeperCapitalUsd} (free ${fx.keeperUsdc} + seeds)`);
  for (const shock of ["-30", "-10", "30"]) {
    const want = fx.expectedCrash[shock] as Expected;
    const t = performance.now();
    const c = crashTest({ pools: crashPools(pools), spot: fx.spot, shockPct: Number(shock), durationSecs: 3600, now: fx.now, keeperCapitalUsd: capital });
    const ms = performance.now() - t;
    console.log(`  ${shockLabel(Number(shock))} over 1 h (${ms.toFixed(2)} ms):`);
    printRun(c, keyOf);
    const touched = c.pools.filter((p) => p.touches).map((p) => keyOf(p.pda));
    const close = (a: number | null, b: number) => a != null && Math.abs(a - b) < EPS;
    check(
      JSON.stringify(touched) === JSON.stringify(want.touched) &&
        close(c.payoutsUsd, want.payoutsUsd) &&
        c.allCovered === want.allCovered &&
        close(c.lpLossUsd, want.lpLossUsd) &&
        close(c.keeperResultUsd, want.keeperResultUsd) &&
        close(c.keeperCapitalLeftUsd, want.keeperCapitalLeftUsd),
      `${shockLabel(Number(shock))} matches expectedCrash (touched ${want.touched.join(", ")}; payouts ${want.payoutsUsd}; LP loss ${want.lpLossUsd}; keeper ${want.keeperResultUsd}; capital left ${want.keeperCapitalLeftUsd})`,
    );
  }
}

async function getJson<T>(url: string): Promise<T | null> {
  const r = await fetch(url, { cache: "no-store" }).catch(() => null);
  return r ? ((await r.json().catch(() => null)) as T | null) : null;
}

/** The live pools, read the way /api/safety reads them, then the shock and the caps. */
async function liveRun(): Promise<void> {
  const env = keeperEnv();
  const connection = new Connection(env.rpcUrl, "confirmed");
  const client = PmAmmClient.readOnly(connection, new PublicKey(env.programId), new PublicKey(env.usdcMint));
  const report = await buildSafetyReport({
    state: () => (local ? import("../keeper/core").then((k) => k.getState()) : getJson<KeeperState>(`${site}/api/keeper/state`)),
    health: () => (local ? import("../keeper/core").then((k) => k.getHealth()) : getJson<HealthLike>(`${keeperUrl}/health`)),
    readPools: (pdas, keeper) => readPools(connection, client, pdas, keeper, { usdcMint: env.usdcMint, maxLpScans: SAFETY_MAX_LP_SCANS }),
    spot: async () => {
      const p = await getJson<{ ticks?: Partial<Record<Sym, { mark?: number }>> }>(`${site}/api/price?symbols=SOL,BTC,ETH`);
      const s: Partial<Record<Sym, number>> = {};
      for (const sym of ["SOL", "BTC", "ETH"] as Sym[]) {
        const m = p?.ticks?.[sym]?.mark;
        if (typeof m === "number" && m > 0) s[sym] = m;
      }
      return s;
    },
    now: () => Math.floor(Date.now() / 1000),
    globalCapFrac: GLOBAL_SEED_CAP_FRAC,
    assetCapFrac: PER_ASSET_SEED_CAP_FRAC,
  });
  const source = local ? "this checkout's keeper store" : site;
  console.log(`\n[2] Live pool state (${source} + devnet), as of ${new Date(report.asOf * 1000).toISOString()}: ledger ${report.badge}`);
  if (report.errors.length) console.log(`  read errors: ${report.errors.map(redactError).join(" | ")}`);

  // Free mUSDC: from the keeper's health, else read from chain (the keeper's mUSDC account).
  let freeUsdc = report.keeper.usdc;
  let freeFrom = "keeper health";
  if (freeUsdc == null && report.keeper.address) {
    try {
      const ata = getAssociatedTokenAddressSync(new PublicKey(env.usdcMint), new PublicKey(report.keeper.address));
      freeUsdc = Number((await connection.getTokenAccountBalance(ata, "confirmed")).value.amount) / 1e6;
      freeFrom = "chain";
    } catch (e) {
      console.log(`  the keeper's mUSDC could not be read: ${redactError((e as Error).message)}`);
    }
  }
  const cap = keeperCapital(report.pools, freeUsdc);
  console.log(
    `  keeper ${report.keeper.address ?? "UNKNOWN"} · free mUSDC ${usd(freeUsdc)} (${freeFrom}) · seeded ${usd(cap.deployedUsd)} · capital ${usd(cap.capitalUsd)} · spot ${JSON.stringify(report.spot)}`,
  );
  for (const p of report.pools) {
    console.log(
      `    ${p.status.toUpperCase().padEnd(11)} ${p.name}  vault ${usd(p.backingUsd)} · owed if touched ${usd(p.owedUsd)} · seed ${usd(p.seedUsd)} (keeper ${usd(p.keeperSeedUsd)})${p.gapUsd ? ` · gap ${usd(p.gapUsd)}` : ""}`,
    );
  }

  const t = performance.now();
  const c = crashTest({ pools: crashPools(report.pools), spot: report.spot, shockPct, durationSecs, now: report.asOf, keeperCapitalUsd: cap.capitalUsd });
  const ms = performance.now() - t;
  console.log(`  ${shockLabel(shockPct)} over ${durationSecs / 3600} h on ${c.pools.length} open pools (${ms.toFixed(2)} ms):`);
  printRun(c, (pda) => report.pools.find((p) => p.pda === pda)?.name ?? pda);

  check(
    c.pools.length === 0 ? true : c.allCovered,
    c.pools.length === 0 ? "no open pool: nothing to pay" : "no payout exceeds its own vault by 0.01 mUSDC or more (every touched pool covered)",
  );
  if (c.dustUsd > 0) {
    console.log(`  WARN    rounding dust: the touched vaults are ${fmtGap(c.dustUsd)} mUSDC short of their payouts in all, under 0.01 per pool. ${DUST_CAUSE}`);
  }
  const lpBound = c.pools
    .filter((p) => p.touches)
    .map((p) => {
      const seed = report.pools.find((x) => x.pda === p.pda)?.seedUsd;
      return p.lpResultUsd == null || seed == null ? null : p.lpResultUsd >= -seed - EPS;
    });
  check(lpBound.includes(false) ? false : lpBound.includes(null) ? null : true, "no LP loses more than its seed");
  check(c.missingSpot.length === 0 ? true : null, c.missingSpot.length ? `no price for ${c.missingSpot.join(", ")}: those pools were left out` : "a live price for every asset");

  // Caps (keeper/limits.ts): the keeper's seed in open pools, of capital = free mUSDC + seeded.
  const capital = cap.capitalUsd;
  const within = (used: number | null, frac: number) => (used == null || capital == null ? null : used <= frac * capital + EPS);
  check(within(cap.deployedUsd, GLOBAL_SEED_CAP_FRAC), `seeded ${usd(cap.deployedUsd)} = ${pct(cap.deployedShare)} of capital, cap ${pct(GLOBAL_SEED_CAP_FRAC)}`);
  for (const sym of ["SOL", "BTC", "ETH"] as Sym[]) {
    const pools = report.pools.filter((p) => p.symbol === sym);
    if (pools.length === 0) continue;
    const seeded = pools.some((p) => p.keeperSeedUsd == null) ? null : pools.reduce((s, p) => s + (p.keeperSeedUsd ?? 0), 0);
    check(within(seeded, PER_ASSET_SEED_CAP_FRAC), `${sym}: seeded ${usd(seeded)} = ${pct(seeded == null || !capital ? null : seeded / capital)} of capital, cap ${pct(PER_ASSET_SEED_CAP_FRAC)}`);
  }
  if (capital != null && c.keeperCapitalLeftUsd != null) {
    console.log(`  keeper capital ${usd(capital)} → ${usd(c.keeperCapitalLeftUsd)} after the move (${pct((c.keeperCapitalLeftUsd - capital) / capital)})`);
  }
}

async function main() {
  console.log(`Stress sim: every asset ${shockLabel(shockPct)} in a straight line over ${durationSecs / 3600} h (src/lib/safety/crash.ts). Read-only.`);
  fixtureRun();
  await liveRun();
  console.log(`\n${failures === 0 ? "STRESS PASS" : `STRESS FAIL: ${failures} check(s) failed or could not be read`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`stress-sim failed: ${redactError((e as Error).message)}`);
  process.exit(2);
});

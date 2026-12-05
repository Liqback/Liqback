/**
 * One live `/safety` report built on this machine, for checking by hand against
 * Solscan: the deployed keeper's pool list and health (normal GET reads), or with
 * --local this checkout's own keeper store (the pools a test run opened), then
 * this code's own devnet reads (src/lib/safety/read.ts) and the same report the
 * route serves (src/lib/safety/report.ts). Each pool's vault balance and YES
 * supply are then read again with plain single-account calls, as a cross-check.
 * Then a crash test at every shock.
 *
 * Exit 1 when a pool's vault is 0.01 mUSDC or more short of what it could owe
 * (status `underfunded`). A smaller gap is pm-AMM rounding dust: it is printed as
 * a WARN with its exact amount and cause, and does not fail the check. Exit 2
 * when the check itself could not run.
 *
 * Read-only: no transaction, nothing written. Never prints an RPC URL.
 *
 *   npx tsx scripts/safety-check.ts [--local] [--site https://airbag-seven.vercel.app]
 *     [--keeper https://airbag-keeper.fly.dev] [--json out.json]
 */
import "../keeper/load-env";
import fs from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { keeperEnv } from "../keeper/env";
import { liveSeedCaps } from "../keeper/limits";
import { redactError } from "../keeper/public";
import { DUST_CAUSE, SAFETY_MAX_LP_SCANS, SHOCK_SECS, SHOCKS } from "../src/config/safety";
import { crashPools, crashTest } from "../src/lib/safety/crash";
import { fmtGap } from "../src/lib/safety/ledger";
import { readPools } from "../src/lib/safety/read";
import { buildSafetyReport, type HealthLike } from "../src/lib/safety/report";
import type { KeeperState, Sym } from "../src/lib/types";

const arg = (name: string, fallback: string | null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const site = (arg("site", "https://airbag-seven.vercel.app") as string).replace(/\/+$/, "");
const keeperUrl = (arg("keeper", "https://airbag-keeper.fly.dev") as string).replace(/\/+$/, "");
const local = process.argv.includes("--local");
const out = arg("json", null);

async function getJson<T>(url: string): Promise<T | null> {
  const r = await fetch(url, { cache: "no-store" }).catch(() => null);
  return r ? ((await r.json().catch(() => null)) as T | null) : null;
}

async function main() {
  const env = keeperEnv();
  const connection = new Connection(env.rpcUrl, "confirmed");
  const client = PmAmmClient.readOnly(connection, new PublicKey(env.programId), new PublicKey(env.usdcMint));
  const t0 = performance.now();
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
    // The seed caps a new live pool meets (keeper/limits.ts seedCapFracs): 60% overall and 40% per side
    // (REGIME_BACKTEST §5 item 6), 40% per asset (Block C), or the profile's where tighter.
    ...liveSeedCaps(env.caps),
  });
  const ms = Math.round(performance.now() - t0);
  console.log(`/safety report from ${local ? "the local keeper store" : site} + devnet in ${ms} ms: ${report.badge}. ${report.reason}`);
  if (report.errors.length) console.log(`errors: ${report.errors.map(redactError).join(" | ")}`);
  for (const p of report.pools) {
    console.log(
      `  ${p.status.toUpperCase().padEnd(11)} ${p.name}  pool ${p.pda}\n` +
        `      vault ${p.vault} = ${p.backingUsd} mUSDC · YES mint ${p.yesMint} supply = ${p.owedUsd} · LP seed ${p.seedUsd} (keeper ${p.keeperSeedUsd}, share ${p.keeperShare}) · premiums ${p.premiumsUsd} · LP if touched ${p.lpIfTouchedUsd}${p.gapUsd ? ` · gap ${p.gapUsd}` : ""}${p.error ? ` · ${p.error}` : ""}`,
    );
  }
  // Cross-check: the same two numbers per pool, read again one account at a time.
  for (const p of report.pools) {
    if (!p.vault || !p.yesMint) continue;
    const [v, s] = await Promise.all([
      connection.getTokenAccountBalance(new PublicKey(p.vault), "confirmed"),
      connection.getTokenSupply(new PublicKey(p.yesMint), "confirmed"),
    ]);
    const vault = Number(v.value.amount) / 1e6;
    const supply = Number(s.value.amount) / 1e6;
    const same = vault === p.backingUsd && supply === p.owedUsd;
    console.log(`  re-read ${p.pda.slice(0, 8)}…: vault ${vault} · YES supply ${supply} → ${same ? "MATCH" : "CHANGED (pool moved between reads, or a bug)"}`);
  }
  const k = report.keeper;
  console.log(
    `keeper ${k.address} · SOL ${k.sol} · free mUSDC ${k.usdc} · capital ${k.capitalUsd} · seeded ${k.deployedUsd} (${k.deployedShare}) · burn/day ${k.burnPerDay} over ${k.burnHours} h · runway ${k.runwayDays} d · regime ${k.regime} · health ${k.health}`,
  );
  console.log(`spot ${JSON.stringify(report.spot)}`);
  for (const s of SHOCKS) {
    const t = performance.now();
    const c = crashTest({ pools: crashPools(report.pools), spot: report.spot, shockPct: s, durationSecs: SHOCK_SECS, now: report.asOf, keeperCapitalUsd: k.capitalUsd });
    console.log(
      `  crash ${s > 0 ? "+" : ""}${s}%: ${c.touchedPools}/${c.pools.length} touch · payouts ${c.payoutsUsd} · all covered ${c.allCovered}${c.dustUsd > 0 ? ` (rounding dust ${c.dustUsd})` : ""} · LP loss ${c.lpLossUsd} · keeper left ${c.keeperCapitalLeftUsd} · ${(performance.now() - t).toFixed(2)} ms`,
    );
  }
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));

  for (const p of report.pools.filter((x) => x.status === "dust")) {
    console.log(`WARN rounding dust: ${p.name} (pool ${p.pda}) vault is ${fmtGap(p.gapUsd ?? 0)} mUSDC short, under 0.01. ${DUST_CAUSE}`);
  }
  const short = report.pools.filter((x) => x.status === "underfunded");
  for (const p of short) {
    console.log(`FAIL underfunded: ${p.name} (pool ${p.pda}) vault is ${p.gapUsd == null ? "unknown" : fmtGap(p.gapUsd)} mUSDC short of what it could owe.`);
  }
  if (short.length > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`safety-check failed: ${redactError((e as Error).message)}`);
  process.exit(2);
});

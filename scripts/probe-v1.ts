/**
 * Probe V1 (SOLVENCY_ANTIGAMING_SPEC §5.2), read-only: is every YES token of
 * an ABG: pool backed by collateral in that pool's own vault?
 *
 * For each pool the live keeper lists (GET /api/keeper/state, a normal page
 * read), it reads from devnet, in a handful of batched calls: the Market
 * account, the YES and NO mint supplies, the vault's mUSDC balance and the
 * keeper's LP position. It then prints how the vault splits into
 *
 *   minted YES (held outside the pool) + the pool's YES reserve + YES released
 *   to LPs and not yet minted
 *
 * and the same for NO. Complete sets mean both sums equal the vault. It also
 * checks the spec's invariant I1: before resolution vault ≥ max(yesSupply,
 * noSupply); after it, only the winning side is redeemable, so vault ≥ the
 * winning side's supply (losing tokens nobody burned are worth nothing).
 *
 * Sends no transaction and writes nothing. Never prints an RPC URL.
 *
 *   npx tsx scripts/probe-v1.ts [--site https://airbag-seven.vercel.app]
 */
import "../keeper/load-env";
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient, type LpPositionAccount, type MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import { keeperEnv } from "../keeper/env";
import { redactError } from "../keeper/public";
import { fetchMarkets, marketState } from "../src/lib/pmamm-kit/pm-amm-helpers";
import type { KeeperState } from "../src/lib/types";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const site = arg("site", "https://airbag-seven.vercel.app").replace(/\/+$/, "");
const u = (raw: number) => (raw / 1e6).toFixed(6);
const bn = (v: { toString(): string }) => Number(v.toString());

async function main() {
  const env = keeperEnv();
  const connection = new Connection(env.rpcUrl, "confirmed");
  const client = PmAmmClient.readOnly(connection, new PublicKey(env.programId), new PublicKey(env.usdcMint));

  const state = (await (await fetch(`${site}/api/keeper/state`, { cache: "no-store" })).json()) as KeeperState;
  if (!state.keeper) throw new Error("the keeper state names no keeper");
  const keeper = new PublicKey(state.keeper);
  const pools = state.markets.filter((m) => m.name.startsWith("ABG:"));
  console.log(`Probe V1 (read-only) on ${pools.length} pools from ${site}, keeper ${state.keeper.slice(0, 4)}…${state.keeper.slice(-4)}\n`);

  const pdas = pools.map((m) => new PublicKey(m.pda));
  const accounts = await fetchMarkets(client, pdas);
  const live = accounts.map((a, i) => ({ m: pools[i], a })).filter((x): x is { m: (typeof pools)[number]; a: MarketAccount } => x.a != null);

  // One parsed read for every mint and vault; one Anchor read for the keeper's LP positions.
  const keys = live.flatMap(({ a }) => [a.yesMint, a.noMint, a.vault]);
  const parsed = [] as Awaited<ReturnType<Connection["getMultipleParsedAccounts"]>>["value"];
  for (let i = 0; i < keys.length; i += 99) {
    parsed.push(...(await connection.getMultipleParsedAccounts(keys.slice(i, i + 99), { commitment: "confirmed" })).value);
  }
  const lpNs = client.program.account as unknown as { lpPosition: { fetchMultiple(a: PublicKey[]): Promise<(LpPositionAccount | null)[]> } };
  const lps = await lpNs.lpPosition.fetchMultiple(live.map(({ a: _a, m }) => client.lpPosition(new PublicKey(m.pda), keeper)));

  const info = (i: number) => (parsed[i]?.data as { parsed?: { info?: { supply?: string; tokenAmount?: { amount?: string } } } } | undefined)?.parsed?.info;
  let ok = 0;
  let bad = 0;
  const now = Math.floor(Date.now() / 1000);
  for (let k = 0; k < live.length; k++) {
    const { m, a } = live[k];
    const yesSupply = Number(info(3 * k)?.supply ?? NaN);
    const noSupply = Number(info(3 * k + 1)?.supply ?? NaN);
    const vault = Number(info(3 * k + 2)?.tokenAmount?.amount ?? NaN);
    const rY = i80f48ToNumber(a.reserveYes);
    const rN = i80f48ToNumber(a.reserveNo);
    const s = marketState(a, now);
    const distY = bn(a.totalYesDistributed);
    const distN = bn(a.totalNoDistributed);
    const exY = bn(a.unclaimedExcessYes);
    const exN = bn(a.unclaimedExcessNo);
    const lp = lps[k];
    // Before resolution both sides can still be redeemed; after it only the winner can.
    const owedMax = a.resolved ? (a.winningSide === 1 ? yesSupply : noSupply) : Math.max(yesSupply, noSupply);
    const i1 = vault >= owedMax;
    if (i1) ok++;
    else bad++;
    console.log(`${m.name}  ${m.pda}  ${a.resolved ? `resolved ${a.winningSide === 1 ? "YES" : "NO"}` : m.endTs > now ? "open" : "ended"}`);
    console.log(`  vault ${u(vault)} · YES minted ${u(yesSupply)} · NO minted ${u(noSupply)}  I1 vault ≥ ${a.resolved ? "winning supply" : "max(supplies)"}: ${i1 ? "HOLDS" : "FAILS"}`);
    console.log(`  reserves stored YES ${u(rY)} NO ${u(rN)} (at ${bn(a.lastAccrualTs)}) · now YES ${u(s.x)} NO ${u(s.y)} · lZero ${i80f48ToNumber(a.lZero).toFixed(3)}`);
    console.log(`  distributed YES ${u(distY)} NO ${u(distN)} · unclaimed excess YES ${u(exY)} NO ${u(exN)} · LP shares ${bn(a.totalLpShares)}`);
    console.log(
      `  keeper LP: ${lp ? `shares ${bn(lp.shares)} · deposited ${u(bn(lp.collateralDeposited))} · excess YES ${u(bn(lp.excessYes))} NO ${u(bn(lp.excessNo))}` : "none"}`,
    );
    console.log(
      `  vault − minted YES − stored reserve YES = ${u(vault - yesSupply - rY)}   vault − minted NO − stored reserve NO = ${u(vault - noSupply - rN)}`,
    );
  }
  console.log(`\nI1 holds on ${ok} of ${live.length} pools (${bad} fail). ${pools.length - live.length} listed pools have no Market account.`);
  if (bad > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`probe-v1 failed: ${redactError((e as Error).message)}`);
  process.exit(2);
});

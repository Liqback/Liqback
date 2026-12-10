/**
 * LP lever 6: pool rent, measured. Read-only: it sends no transaction, signs nothing, holds no key and reads no
 * .env file. Every read is a plain JSON-RPC call (public endpoints unless --devnet-rpc / --mainnet-rpc are given;
 * a URL given there is never printed).
 *
 *   npx tsx scripts/rent-measure.ts [--keeper <address>] [--samples 4] [--since-days 14] [--skip-mainnet]
 *
 * It reports, per cluster:
 *   1. the rent rate today: lamports per byte, from getMinimumBalanceForRentExemption at two sizes, and the
 *      SIMD-0437 feature gate account (rntCigrTppP5JdZz7K8TyN9sMzLdAcXp8SejYpVpX6D): absent, or activated at a slot;
 *   2. devnet only: the accounts one pool's create transaction opened (every account whose balance went from 0),
 *      their sizes, and the SOL they hold, from the newest `--samples` pools of the keeper (default: the live
 *      keeper's public address);
 *   3. devnet only: that keeper's pools by day and kind (sandbox `:D`, 24-hour, shorter live), as pools a year;
 *   4. the rent of that account set at 6,960 (before SIMD-0437), 5,080 (mainnet, Sept 2026), 2,575 (devnet since
 *      Nov 30, 2026) and 696 (step 5) lamports per byte, the measured rate of each cluster included.
 */
import { Connection, PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { PmAmmClient, type MarketAccount } from "@pm-amm/sdk";
import { DEVNET_USDC_MINT, PM_AMM_PROGRAM_ID_DEFAULT } from "../src/lib/config";
import { decodeMarketName } from "../src/lib/market-name";

const LIVE_KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const FEATURE_GATE = "rntCigrTppP5JdZz7K8TyN9sMzLdAcXp8SejYpVpX6D";
const FEATURE_PROGRAM = "Feature111111111111111111111111111111111111";
/** An account's fixed overhead in the rent formula (bytes). */
const OVERHEAD = 128;
const MARKET_ACCOUNT_SIZE = 443;
const RATES: [string, number][] = [
  ["6,960 (before SIMD-0437)", 6960],
  ["5,080 (mainnet, Sept 2026)", 5080],
  ["2,575 (devnet since Nov 30)", 2575],
  ["696 (SIMD-0437 step 5)", 696],
];

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const has = (name: string) => process.argv.includes(`--${name}`);
const sol = (lamports: number) => (lamports / 1e9).toFixed(6);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** lamports per byte and the overhead the cluster charges, from two rent-exempt minimums. */
async function rentRate(c: Connection): Promise<{ perByte: number; min0: number; minMarket: number }> {
  const min0 = await c.getMinimumBalanceForRentExemption(0);
  const minMarket = await c.getMinimumBalanceForRentExemption(MARKET_ACCOUNT_SIZE);
  return { perByte: (minMarket - min0) / MARKET_ACCOUNT_SIZE, min0, minMarket };
}

/** The feature gate: "absent", or the slot it activated at (a Feature account holds Option<u64>). */
async function featureGate(c: Connection): Promise<string> {
  const info = await c.getAccountInfo(new PublicKey(FEATURE_GATE));
  if (!info) return "no account: not activated (and not yet staged)";
  if (info.owner.toBase58() !== FEATURE_PROGRAM) return `account owned by ${info.owner.toBase58()}, not the feature program`;
  const d = info.data;
  if (d.length >= 9 && d[0] === 1) return `activated at slot ${d.readBigUInt64LE(1).toString()}`;
  return "staged, not activated yet";
}

interface Opened {
  address: string;
  lamports: number;
  bytes: number;
  owner: string;
}

/** Accounts a transaction opened: balance 0 before, more after. Sizes from a fresh read (null if closed since). */
async function openedBy(c: Connection, tx: ParsedTransactionWithMeta): Promise<Opened[]> {
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  const pre = tx.meta?.preBalances ?? [];
  const post = tx.meta?.postBalances ?? [];
  const idx = keys.map((_, i) => i).filter((i) => (pre[i] ?? 0) === 0 && (post[i] ?? 0) > 0);
  const infos = await c.getMultipleAccountsInfo(idx.map((i) => keys[i]));
  return idx.map((i, j) => ({
    address: keys[i].toBase58(),
    lamports: post[i],
    bytes: infos[j]?.data.length ?? -1,
    owner: infos[j]?.owner.toBase58() ?? "closed",
  }));
}

async function main() {
  const devnet = new Connection(arg("devnet-rpc", "https://api.devnet.solana.com"), "confirmed");
  const mainnet = new Connection(arg("mainnet-rpc", "https://api.mainnet-beta.solana.com"), "confirmed");
  const keeper = new PublicKey(arg("keeper", LIVE_KEEPER));
  const samples = Math.max(1, Number(arg("samples", "4")));
  const sinceDays = Math.max(1, Number(arg("since-days", "14")));

  console.log(`Pool rent, measured ${new Date().toISOString()} (read-only; no transaction sent)\n`);
  const rates: Record<string, number> = {};
  for (const [name, c] of [["devnet", devnet], ["mainnet", mainnet]] as const) {
    if (name === "mainnet" && has("skip-mainnet")) continue;
    try {
      const r = await rentRate(c);
      rates[name] = r.perByte;
      console.log(`${name}: ${r.perByte.toFixed(2)} lamports/byte (rent-exempt minimum: 0 bytes ${r.min0}, ${MARKET_ACCOUNT_SIZE} bytes ${r.minMarket}); SIMD-0437 gate ${FEATURE_GATE}: ${await featureGate(c)}`);
    } catch (e) {
      console.log(`${name}: could not read (${e instanceof Error ? e.message.split("\n")[0] : "error"})`);
    }
  }

  // ---- the keeper's pools on devnet ----------------------------------------------------------------------
  const client = PmAmmClient.readOnly(devnet, new PublicKey(PM_AMM_PROGRAM_ID_DEFAULT), new PublicKey(DEVNET_USDC_MINT));
  const ns = (client.program.account as unknown as { market: { all(f: unknown[]): Promise<{ publicKey: PublicKey; account: MarketAccount }[]> } }).market;
  const all = await ns.all([{ dataSize: MARKET_ACCOUNT_SIZE }, { memcmp: { offset: 8, bytes: keeper.toBase58() } }]);
  const pools = all
    .map((p) => {
      const name = Buffer.from(p.account.name).toString("utf8").replace(/\0+$/, "");
      const n = decodeMarketName(name);
      const start = p.account.startTs.toNumber();
      const end = p.account.endTs.toNumber();
      const life = end - start;
      const kind = n?.demo ? "sandbox" : life > 2 * 3600 ? "24h live" : "short live";
      return { pda: p.publicKey, start, end, life, kind, symbol: n?.symbol ?? "?" };
    })
    .sort((a, b) => a.start - b.start);
  console.log(`\nKeeper ${keeper.toBase58()}: ${pools.length} pools on devnet (all time).`);
  if (pools.length > 0) {
    const first = pools[0].start;
    const last = pools[pools.length - 1].start;
    console.log(`First opened ${new Date(first * 1000).toISOString()}, last ${new Date(last * 1000).toISOString()}.`);
    const now = Math.floor(Date.now() / 1000);
    const from = now - sinceDays * 86_400;
    const recent = pools.filter((p) => p.start >= from);
    const days = Math.max(1 / 24, (now - Math.max(from, first)) / 86_400);
    const by: Record<string, number> = {};
    for (const p of recent) by[p.kind] = (by[p.kind] ?? 0) + 1;
    console.log(`Last ${sinceDays} days (${days.toFixed(2)} days of data): ${recent.length} pools, ${(recent.length / days).toFixed(2)}/day, ${Math.round((recent.length / days) * 365)}/yr.`);
    for (const [k, v] of Object.entries(by).sort()) console.log(`  ${k}: ${v} (${(v / days).toFixed(2)}/day, ${Math.round((v / days) * 365)}/yr)`);
    // Day by day, UTC.
    const perDay = new Map<string, Record<string, number>>();
    for (const p of recent) {
      const d = new Date(p.start * 1000).toISOString().slice(0, 10);
      const row = perDay.get(d) ?? {};
      row[p.kind] = (row[p.kind] ?? 0) + 1;
      perDay.set(d, row);
    }
    console.log("  by UTC day (sandbox / 24h live / short live):");
    for (const [d, r] of [...perDay.entries()].sort()) console.log(`    ${d}: ${r["sandbox"] ?? 0} / ${r["24h live"] ?? 0} / ${r["short live"] ?? 0}`);
  }

  // ---- one pool's account set, from its create transaction -----------------------------------------------
  const newest = pools.slice(-samples).reverse();
  const sets: { lamports: number; bytes: number }[] = [];
  for (const p of newest) {
    // The oldest signature on the market account is the one that created it.
    let before: string | undefined;
    let oldest: string | null = null;
    for (let page = 0; page < 5; page++) {
      const sigs = await devnet.getSignaturesForAddress(p.pda, { before, limit: 1000 });
      if (sigs.length === 0) break;
      oldest = sigs[sigs.length - 1].signature;
      if (sigs.length < 1000) break;
      before = oldest;
    }
    if (!oldest) continue;
    const tx = await devnet.getParsedTransaction(oldest, { maxSupportedTransactionVersion: 0 });
    if (!tx) continue;
    const opened = await openedBy(devnet, tx);
    const lamports = opened.reduce((s, o) => s + o.lamports, 0);
    const bytes = opened.reduce((s, o) => s + (o.bytes >= 0 ? o.bytes + OVERHEAD : 0), 0);
    const fee = tx.meta?.fee ?? 0;
    console.log(`\nPool ${p.pda.toBase58()} (${p.kind}, opened ${new Date(p.start * 1000).toISOString()}): ${opened.length} accounts opened, ${sol(lamports)} SOL held, fee ${sol(fee)} SOL.`);
    for (const o of opened) console.log(`  ${o.address}  ${o.bytes} bytes  ${sol(o.lamports)} SOL  owner ${o.owner}`);
    sets.push({ lamports, bytes });
    await sleep(300);
  }
  if (sets.length > 0) {
    const bytes = Math.max(...sets.map((s) => s.bytes));
    const lamports = Math.max(...sets.map((s) => s.lamports));
    console.log(`\nAccount set per pool: ${bytes} bytes with overhead; ${sol(lamports)} SOL held on devnet at the rate it was opened at.`);
    const all: [string, number][] = [...RATES];
    for (const [k, v] of Object.entries(rates)) all.push([`${k} measured now (${v.toFixed(0)})`, v]);
    console.log("Rent of that set:");
    for (const [label, r] of all) console.log(`  at ${label} lamports/byte: ${sol(bytes * r)} SOL`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message.split("\n")[0] : "error");
  process.exit(1);
});

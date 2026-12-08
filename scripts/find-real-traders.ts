/**
 * npx tsx scripts/find-real-traders.ts            prints the new src/config/real-traders.ts
 * npx tsx scripts/find-real-traders.ts --write    writes it as well
 *
 * Finds public Phoenix mainnet accounts that hold an open SOL, BTC or ETH perp with a real
 * liquidation price right now, for "Try a real trader". Read-only, no key.
 *
 * Phoenix's fills feed names no trader, only each fill's transaction, so:
 *   1. the newest fills for SOL, BTC and ETH (Phoenix, FILL_PAGES pages each);
 *   2. each transaction's signer, from Solana mainnet's public RPC (`getTransaction`): that signer
 *      is the trader's Phoenix authority;
 *   3. each signer's Phoenix state, parsed and judged by the page's own code (parseTraderState,
 *      liqTier). The accounts already on the list are read first, so one that still qualifies stays.
 *
 * Gentle on Phoenix: one request at a time, PHOENIX_SPACING_MS apart, a 429 waited out by its
 * Retry-After, and never more than MAX_PHOENIX_REQUESTS in a run. It stops early once it has
 * ENOUGH accounts. Takes about five to ten minutes. On 2026-12-07 at 21:44 CST a run looked up 830
 * transactions, read 81 accounts with 99 Phoenix requests, and found 35 that qualified.
 *
 * MAINNET_RPC_URL may name other Solana mainnet RPCs (comma-separated); the default is two public,
 * keyless ones.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { REAL_TRADERS } from "../src/config/real-traders";
import { fetchAllStats, fetchMarketsMeta, fetchTraderState, parseTraderState, phoenixGet, PhoenixHttpError, type PhoenixMarketMeta } from "../src/lib/adapters/phoenix";
import { candidateOf, fillSignatures, formatListFile, interleave, orderCandidates, txSigners, type Candidate } from "../src/lib/engine/real-trader-discovery";
import { WALK_MAX_ACCOUNTS } from "../src/lib/server/real-trader-walk";
import type { FillsPage } from "../src/lib/tape/tape";
import { SYMBOLS, type Sym } from "../src/lib/types";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";
const DEFAULT_RPCS = [
  { url: "https://api.mainnet-beta.solana.com", spacingMs: 1_100 },
  { url: "https://solana-rpc.publicnode.com", spacingMs: 400 },
];

/** The e2e fixture (e2e/paths.ts, scripts/smoke-devnet.ts): always the last entry, whatever it holds. */
const FIXTURE = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";

const PHOENIX_SPACING_MS = 500;
const MAX_PHOENIX_REQUESTS = 300;
const MAX_RPC_REQUESTS = 1_500;
const FILL_PAGES = 2;
const FILL_PAGE_LIMIT = 1000;
/** Stop looking once this many accounts qualify, this many of them within reach of liquidation cover. */
const ENOUGH = { total: 45, tier1: 30 };
/** The list is at most this long: the route reads all of it in one press (src/lib/server/real-trader-walk.ts). */
const LIST_MAX = WALK_MAX_ACCOUNTS;
const MAX_WAIT_SECS = 60;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let phoenixRequests = 0;
let phoenixLast = 0;
/** One Phoenix request, spaced, counted, a 429 waited out (twice at most). Null when the budget is spent. */
async function phoenix<T>(get: () => Promise<T>): Promise<T | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (phoenixRequests >= MAX_PHOENIX_REQUESTS) return null;
    await sleep(Math.max(0, phoenixLast + PHOENIX_SPACING_MS - Date.now()));
    phoenixRequests += 1;
    try {
      return await get();
    } catch (e) {
      if (!(e instanceof PhoenixHttpError) || e.status !== 429) throw e;
      const wait = Math.min(MAX_WAIT_SECS, e.retryAfterSecs && e.retryAfterSecs > 0 ? e.retryAfterSecs : 5);
      console.error(`  Phoenix says slow down: waiting ${wait}s`);
      await sleep(wait * 1000);
    } finally {
      phoenixLast = Date.now();
    }
  }
  throw new Error("Phoenix kept answering 429");
}

/**
 * Solana mainnet RPCs for the signature lookups, used in turn, each at its own pace. Both are public
 * and keyless. The Solana Foundation's allows ten `getTransaction` calls in ten seconds.
 */
const rpcs = (process.env.MAINNET_RPC_URL ? process.env.MAINNET_RPC_URL.split(",").map((url) => ({ url: url.trim(), spacingMs: 400 })) : DEFAULT_RPCS).map(
  (r) => ({ ...r, nextAt: 0 }),
);
let rpcRequests = 0;
/** The signers of one transaction, or [] when no RPC has it. */
async function signersOf(signature: string): Promise<string[]> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (rpcRequests >= MAX_RPC_REQUESTS) return [];
    const rpc = rpcs.reduce((x, y) => (y.nextAt < x.nextAt ? y : x));
    await sleep(Math.max(0, rpc.nextAt - Date.now()));
    rpcRequests += 1;
    rpc.nextAt = Date.now() + rpc.spacingMs;
    try {
      const res = await fetch(rpc.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getTransaction",
          params: [signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429) {
        // This RPC sits out its Retry-After; the lookup goes to the other one.
        rpc.nextAt = Date.now() + Math.min(MAX_WAIT_SECS, Number(res.headers.get("retry-after")) || 10) * 1000;
        continue;
      }
      if (!res.ok) continue;
      const body = (await res.json()) as { result?: unknown };
      if (body.result) return txSigners(body.result);
    } catch {
      rpc.nextAt = Date.now() + 5_000;
    }
  }
  return [];
}

function readAtCst(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")} ~${v("hour")}:${v("minute")} CST`;
}

async function main() {
  const write = process.argv.includes("--write");
  const started = new Date();

  const metaAll = await phoenix(() => fetchMarketsMeta(PHOENIX_URL));
  const stats = await phoenix(() => fetchAllStats(PHOENIX_URL));
  if (!metaAll || !stats) throw new Error("Phoenix did not answer");
  const meta: PhoenixMarketMeta[] = metaAll.filter((m) => (SYMBOLS as string[]).includes(m.symbol));
  const prices = {} as Record<Sym, { mark: number; oracle: number }>;
  for (const s of SYMBOLS) {
    const row = (stats.markets ?? []).find((m) => m.symbol === s);
    if (!row || !(Number(row.mark_price) > 0)) throw new Error(`Phoenix gave no mark price for ${s}`);
    prices[s] = { mark: Number(row.mark_price), oracle: Number(row.oracle_price) };
  }
  console.error(`marks: ${SYMBOLS.map((s) => `${s} ${prices[s].mark}`).join(", ")}`);

  const found = new Map<string, Candidate>();
  const read = new Set<string>();
  let unreadable = 0;
  const tier1 = () => [...found.values()].filter((c) => c.tier === 1).length;
  const enough = () => found.size >= ENOUGH.total && tier1() >= ENOUGH.tier1;

  /** Read one account's Phoenix state. False when the request budget is spent. */
  const consider = async (authority: string): Promise<boolean> => {
    if (read.has(authority)) return true;
    read.add(authority);
    try {
      const state = await phoenix(() => fetchTraderState(PHOENIX_URL, authority));
      if (state === null) return false;
      const c = candidateOf(authority, parseTraderState(authority, state, meta, prices));
      if (c) {
        found.set(authority, c);
        console.error(`  + ${authority} tier ${c.tier} ${c.symbol} ${c.side} ${c.distancePct.toFixed(1)}% ${c.shared > 1 ? `shared(${c.shared})` : "isolated"}  [${found.size} found, ${tier1()} tier 1]`);
      }
    } catch (e) {
      // 404: the signer has no Phoenix account (not a trader). Anything else: could not be read.
      if (!(e instanceof PhoenixHttpError && e.status === 404)) unreadable += 1;
    }
    return true;
  };

  // The accounts already listed come first: one that still holds a position keeps its place in the search.
  for (const a of REAL_TRADERS) if (a !== FIXTURE) await consider(a);
  console.error(`current list re-read: ${found.size} of ${REAL_TRADERS.length - 1} still qualify`);

  const perAsset: string[][] = [];
  for (const asset of SYMBOLS) {
    const sigs: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < FILL_PAGES; page++) {
      const q = new URLSearchParams({ limit: String(FILL_PAGE_LIMIT) });
      if (cursor) q.set("cursor", cursor);
      const p: FillsPage | null = await phoenix(() => phoenixGet<FillsPage>(PHOENIX_URL, `/v1/trades/${asset}/fills?${q.toString()}`, 15_000));
      if (!p) break;
      sigs.push(...fillSignatures(p));
      cursor = typeof p.nextCursor === "string" && p.nextCursor ? p.nextCursor : null;
      if (!p.hasMore || !cursor) break;
    }
    console.error(`${asset}: ${new Set(sigs).size} recent transactions`);
    perAsset.push(sigs);
  }
  const signatures = interleave(perAsset);

  let lookedUp = 0;
  let budgetLeft = true;
  for (const sig of signatures) {
    if (enough() || !budgetLeft || rpcRequests >= MAX_RPC_REQUESTS) break;
    lookedUp += 1;
    for (const signer of await signersOf(sig)) {
      if (signer === FIXTURE) continue;
      budgetLeft = await consider(signer);
      if (!budgetLeft) break;
    }
  }

  const ordered = orderCandidates([...found.values()]).slice(0, LIST_MAX - 1);
  const file = formatListFile({
    readAt: readAtCst(started),
    marks: { SOL: prices.SOL.mark, BTC: prices.BTC.mark, ETH: prices.ETH.mark },
    candidates: ordered,
    fixture: { authority: FIXTURE, comment: "the e2e fixture: many positions on shared collateral, kept last whatever it holds" },
  });

  const by = (f: (c: Candidate) => string) => {
    const m = new Map<string, number>();
    for (const c of ordered) m.set(f(c), (m.get(f(c)) ?? 0) + 1);
    return [...m.entries()].sort().map(([k, n]) => `${k} ${n}`).join(", ");
  };
  console.error("");
  console.error(`Phoenix requests ${phoenixRequests} of ${MAX_PHOENIX_REQUESTS}; Solana RPC requests ${rpcRequests}; ${lookedUp} of ${signatures.length} transactions looked up`);
  console.error(`accounts read ${read.size}, not readable ${unreadable}, qualifying ${found.size} (listed ${ordered.length})`);
  console.error(`by tier: ${by((c) => `tier ${c.tier}`)}`);
  console.error(`by asset and side: ${by((c) => `${c.symbol} ${c.side}`)}`);
  console.error(`isolated or shared: ${by((c) => (c.shared > 1 ? "shared" : "isolated"))}`);
  console.error("");
  console.log(file);
  if (write) {
    const target = path.join(process.cwd(), "src", "config", "real-traders.ts");
    writeFileSync(target, file, "utf8");
    console.error(`written: ${target}`);
  }
}

main().catch((e) => {
  console.error(`find-real-traders failed: ${(e as Error)?.message ?? e}`);
  process.exit(1);
});

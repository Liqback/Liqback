/**
 * "Try a real trader", the fallback: when no account on the list (src/config/real-traders.ts) holds
 * a position with a real liquidation price, look among the most recent traders on Phoenix.
 *
 * Phoenix's fills feed names no trader, only each fill's transaction. The transaction is public on
 * Solana mainnet and its signer is the trader's Phoenix account, so this is the one place the site
 * asks a Solana MAINNET RPC anything: `getTransaction` for a handful of public signatures, read-only,
 * keyless. The request carries the signature and nothing else: nothing about the visitor.
 *
 * Best effort, inside a fixed budget, and it never throws: whatever fails (Phoenix, the RPC, the
 * clock running out), the answer is simply "no pick", and the route says what the list walk found.
 *
 * The budget, for one run:
 *  - Phoenix: RECENT_FILL_REQUESTS fills requests (one per market) and at most RECENT_MAX_ACCOUNTS
 *    position reads;
 *  - Solana mainnet RPC: at most RECENT_MAX_LOOKUPS requests, one per transaction, no retries
 *    (the public endpoint allows ten `getTransaction` calls in ten seconds);
 *  - time: it answers within RECENT_BUDGET_MS of starting.
 */
import { phoenixGet } from "../adapters/phoenix";
import { fillSignatures, interleave, txSigners } from "../engine/real-trader-discovery";
import type { RealTraderPick } from "../engine/real-trader";
import type { FillsPage } from "../tape/tape";
import { SYMBOLS, type PerpPosition, type Sym } from "../types";
import { capped, walkList } from "./real-trader-walk";

/** The one switch: false turns the fallback off, and the route answers from the list alone. */
export const RECENT_FALLBACK_ON = true;

/** Solana mainnet's public RPC: read-only, keyless, public transactions only. */
export const MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com";

export const RECENT_FILL_REQUESTS = SYMBOLS.length;
export const RECENT_FILLS_PER_MARKET = 40;
export const RECENT_FILLS_GAP_MS = 350;
export const RECENT_FILLS_TIMEOUT_MS = 2_000;
export const RECENT_MAX_LOOKUPS = 8;
export const RECENT_LOOKUP_TIMEOUT_MS = 3_000;
export const RECENT_MAX_ACCOUNTS = 6;
export const RECENT_READ_CAP_MS = 2_500;
export const RECENT_BUDGET_MS = 9_000;
/** A fills request is only started while this much of the budget is left (lookups and reads still need theirs). */
const FILLS_NEED_MS = 5_500;

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";

export interface RecentDeps {
  /** One market's newest fills from Phoenix. May throw. */
  getFills?: (asset: Sym, limit: number, timeoutMs: number) => Promise<FillsPage>;
  /** Solana's `getTransaction` result for one signature. May throw. */
  getTx?: (signature: string, timeoutMs: number) => Promise<unknown>;
  /** One account's open positions, or null when it could not be read. */
  read: (authority: string) => Promise<PerpPosition[] | null>;
  /** Accounts not worth reading again (the list, which was just read). */
  skip?: ReadonlySet<string>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface RecentResult {
  pick: RealTraderPick | null;
  phoenixFillRequests: number;
  rpcRequests: number;
  accountsAsked: number;
}

const fetchFills = (asset: Sym, limit: number, timeoutMs: number) =>
  phoenixGet<FillsPage>(PHOENIX_URL, `/v1/trades/${asset}/fills?limit=${limit}`, timeoutMs);

/** What is sent to the mainnet RPC for one lookup. */
export const mainnetTxBody = (signature: string) =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "getTransaction",
    params: [signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
  });

/** `getTransaction` on the public mainnet RPC. The body is the signature and the read options, nothing else. */
export async function fetchMainnetTx(signature: string, timeoutMs: number): Promise<unknown> {
  const res = await fetch(MAINNET_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: mainnetTxBody(signature),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`mainnet RPC ${res.status}`);
  return ((await res.json()) as { result?: unknown }).result ?? null;
}

export async function findRecentTrader(deps: RecentDeps): Promise<RecentResult> {
  const out: RecentResult = { pick: null, phoenixFillRequests: 0, rpcRequests: 0, accountsAsked: 0 };
  try {
    const getFills = deps.getFills ?? fetchFills;
    const getTx = deps.getTx ?? fetchMainnetTx;
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const now = deps.now ?? (() => performance.now());
    const started = now();
    const left = () => RECENT_BUDGET_MS - (now() - started);

    // 1. The newest fills, one market at a time.
    const perMarket: string[][] = [];
    for (const [i, asset] of SYMBOLS.entries()) {
      if (i > 0) await sleep(RECENT_FILLS_GAP_MS);
      if (left() < FILLS_NEED_MS) break;
      out.phoenixFillRequests += 1;
      const page = await capped(getFills(asset, RECENT_FILLS_PER_MARKET, RECENT_FILLS_TIMEOUT_MS), RECENT_FILLS_TIMEOUT_MS);
      if (page) perMarket.push(fillSignatures(page));
    }
    const signatures = interleave(perMarket).slice(0, RECENT_MAX_LOOKUPS);

    // 2. Who signed each: one request per transaction, all at once, no retries.
    const lookupMs = Math.min(RECENT_LOOKUP_TIMEOUT_MS, left() - RECENT_READ_CAP_MS - 500);
    if (signatures.length === 0 || lookupMs <= 0) return out;
    out.rpcRequests = signatures.length;
    const results = await Promise.all(signatures.map((s) => capped(getTx(s, lookupMs), lookupMs)));
    const signers: string[] = [];
    for (const r of results) {
      for (const a of txSigners(r)) if (!signers.includes(a) && !deps.skip?.has(a)) signers.push(a);
    }
    const accounts = signers.slice(0, RECENT_MAX_ACCOUNTS);

    // 3. Their positions, by the list's own walk and pick rule. The first batch with a pick ends it.
    const walkMs = left() - RECENT_READ_CAP_MS;
    if (accounts.length === 0 || walkMs <= 0) return out;
    const w = await walkList(accounts, { read: deps.read, sleep, now, settleMs: 0, budgetMs: walkMs, readCapMs: RECENT_READ_CAP_MS });
    out.accountsAsked = w.asked;
    out.pick = w.pick;
    return out;
  } catch {
    return { ...out, pick: null };
  }
}

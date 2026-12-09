/**
 * Airbag's test funds: the claim limits and the claim log (pure but for one keyed hash, no I/O).
 * DEV_PROMPT_TONIGHT Session 2; the amounts, limits and words are in src/lib/test-funds.ts.
 *
 * A claim sends TEST_FUNDS_USDC test mUSDC, and TEST_FUNDS_SOL for fees to a wallet short of it, out
 * of Airbag's test-funds wallet (./test-funds-wallet), never the keeper's. Claims are refused, in this
 * order, when:
 *   - the wallet claimed in the last 24 hours ("already claimed, come back in …"),
 *   - the caller's network made TEST_FUNDS_PER_IP_DAY claims in the last 24 hours (the operator's own
 *     scripts are exempt, as from every per-IP limit),
 *   - TEST_FUNDS_GLOBAL_DAY claims were made in the last 24 hours ("daily limit reached").
 *
 * The log is internal: wallet, time, amount, SOL sent and the transaction signature of each claim, kept
 * in the keeper's store (the last CLAIM_LOG_MAX). The network counts are kept apart from it, under a keyed
 * hash of the caller key (never the IP, never the wallet), and only for 24 hours.
 */
import { createHmac } from "node:crypto";
import { DAY } from "./limits";
import { TEST_FUNDS_COPY, TEST_FUNDS_GLOBAL_DAY, TEST_FUNDS_PER_IP_DAY, TEST_FUNDS_WALLET_SECS } from "../src/lib/test-funds";

/** Claims the log keeps (oldest dropped first). */
export const CLAIM_LOG_MAX = 1000;

/** One claim. `sig` is null while its transaction is on the way. */
export interface TestFundsClaim {
  wallet: string;
  /** Unix seconds. */
  ts: number;
  usdc: number;
  sol: number;
  sig: string | null;
}

export interface TestFundsLog {
  claims: TestFundsClaim[];
  /** Keyed hash of the caller's network → unix seconds of its claims in the last 24 hours. */
  nets: Record<string, number[]>;
}

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Keep only well-formed entries (a store written by hand or by an older keeper may hold junk), and only 24 hours of network counts. */
export function cleanTestFundsLog(raw: unknown, now: number): TestFundsLog {
  const r = (raw && typeof raw === "object" ? raw : {}) as { claims?: unknown; nets?: unknown };
  const claims: TestFundsClaim[] = [];
  for (const c of Array.isArray(r.claims) ? r.claims : []) {
    const x = c as Partial<TestFundsClaim> | null;
    if (!x || typeof x.wallet !== "string" || !x.wallet || !num(x.ts) || x.ts > now + 5) continue;
    claims.push({
      wallet: x.wallet,
      ts: x.ts,
      usdc: num(x.usdc) && x.usdc >= 0 ? x.usdc : 0,
      sol: num(x.sol) && x.sol >= 0 ? x.sol : 0,
      sig: typeof x.sig === "string" && x.sig ? x.sig : null,
    });
  }
  const nets: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(r.nets && typeof r.nets === "object" ? (r.nets as Record<string, unknown>) : {})) {
    if (!Array.isArray(v)) continue;
    const recent = v.filter((ts): ts is number => num(ts) && ts <= now + 5 && now - ts < DAY);
    if (recent.length) nets[k] = recent;
  }
  return { claims: claims.slice(-CLAIM_LOG_MAX), nets };
}

/** The key a network's claims are counted under: a keyed hash of the caller key, with the keeper-derived salt. */
export function netHash(salt: string, callerKey: string): string {
  return createHmac("sha256", salt).update(callerKey).digest("hex").slice(0, 24);
}

export interface TestFundsRefusal {
  error: string;
  /** Seconds until a claim could go through (at least 1). */
  retryAfter: number;
}

/**
 * Why a claim by `wallet` from network `net` is refused right now, or null when it may go ahead.
 * `net` is null for the operator's own scripts (no per-network limit). `log` must be clean.
 */
export function testFundsRefusal(log: TestFundsLog, wallet: string, net: string | null, now: number): TestFundsRefusal | null {
  const mine = log.claims.filter((c) => c.wallet === wallet && now - c.ts < TEST_FUNDS_WALLET_SECS);
  if (mine.length > 0) {
    const wait = Math.max(1, Math.min(...mine.map((c) => c.ts)) + TEST_FUNDS_WALLET_SECS - now);
    return { error: TEST_FUNDS_COPY.alreadyClaimed(wait), retryAfter: wait };
  }
  if (net != null) {
    const fromNet = (log.nets[net] ?? []).filter((ts) => now - ts < DAY);
    if (fromNet.length >= TEST_FUNDS_PER_IP_DAY) {
      const wait = Math.max(1, fromNet.sort((a, b) => a - b)[fromNet.length - TEST_FUNDS_PER_IP_DAY] + DAY - now);
      return { error: TEST_FUNDS_COPY.perIp(wait), retryAfter: wait };
    }
  }
  const today = log.claims.filter((c) => now - c.ts < DAY).map((c) => c.ts);
  if (today.length >= TEST_FUNDS_GLOBAL_DAY) {
    const wait = Math.max(1, today.sort((a, b) => a - b)[today.length - TEST_FUNDS_GLOBAL_DAY] + DAY - now);
    return { error: TEST_FUNDS_COPY.dailyLimit(wait), retryAfter: wait };
  }
  return null;
}

/** Claims in the last 24 hours, across all wallets (for /health). */
export const claimsToday = (log: TestFundsLog, now: number): number => log.claims.filter((c) => now - c.ts < DAY).length;

/**
 * Reserve a claim before its transaction is sent, so parallel requests cannot both pass the limits.
 * Returns the reservation, to settle (`settleClaim`) or hand back (`forgetClaim`).
 */
export function reserveClaim(log: TestFundsLog, claim: Omit<TestFundsClaim, "sig">, net: string | null): TestFundsClaim {
  const c: TestFundsClaim = { ...claim, sig: null };
  log.claims.push(c);
  if (log.claims.length > CLAIM_LOG_MAX) log.claims.splice(0, log.claims.length - CLAIM_LOG_MAX);
  if (net != null) (log.nets[net] ??= []).push(claim.ts);
  return c;
}

/**
 * Where reservation `c` sits in `log`: the same object, or, when another request has rebuilt the log
 * with `cleanTestFundsLog` since `c` was reserved, its unsettled copy (same wallet and time).
 */
function claimIndex(log: TestFundsLog, c: TestFundsClaim): number {
  const same = log.claims.lastIndexOf(c);
  if (same >= 0) return same;
  for (let i = log.claims.length - 1; i >= 0; i--) {
    const x = log.claims[i];
    if (x.wallet === c.wallet && x.ts === c.ts && x.sig === null) return i;
  }
  return -1;
}

/**
 * The claim's transaction landed: record its signature on `c` and, when `log` is given (the store's log
 * as it is now, which may be a rebuilt copy by the time the send confirms), on its entry there too.
 */
export function settleClaim(c: TestFundsClaim, sig: string, log?: TestFundsLog): void {
  if (log) {
    const i = claimIndex(log, c);
    if (i >= 0) log.claims[i].sig = sig;
  }
  c.sig = sig;
}

/** Nothing landed: hand the reservation back, so it counts against no limit. */
export function forgetClaim(log: TestFundsLog, c: TestFundsClaim, net: string | null): void {
  const i = claimIndex(log, c);
  if (i >= 0) log.claims.splice(i, 1);
  if (net == null) return;
  const ts = log.nets[net];
  const j = ts ? ts.lastIndexOf(c.ts) : -1;
  if (ts && j >= 0) ts.splice(j, 1);
  if (ts && ts.length === 0) delete log.nets[net];
}

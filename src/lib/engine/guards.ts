/**
 * Small pure checks shared by the UI, the API routes and the tests: the
 * questions that decide whether an action may start at all.
 */
import bs58 from "bs58";

/** A Solana address is base58 for exactly 32 bytes. Anything else is refused before any network call. */
export function isSolanaAddress(input: string | null | undefined): boolean {
  const s = (input ?? "").trim();
  if (s.length < 32 || s.length > 44) return false;
  try {
    return bs58.decode(s).length === 32;
  } catch {
    return false;
  }
}

/** Why a wallet cannot pay this premium, or null when it can. A balance that was never read blocks too, as unknown (not 0). */
export function fundsBlocker(balanceUsdc: number | null | undefined, premiumUsdc: number): string | null {
  if (!(premiumUsdc > 0)) return "There is no price for this cover yet.";
  if (typeof balanceUsdc !== "number" || !Number.isFinite(balanceUsdc)) {
    return "The wallet's balance has not been read yet. Open the wallet pill and refresh balances.";
  }
  const balance = balanceUsdc;
  if (balance >= premiumUsdc) return null;
  if (balance <= 0) return `The wallet has no mUSDC yet; this cover costs ${premiumUsdc.toFixed(2)}. Open the wallet pill to fund it.`;
  return `The wallet has ${balance.toFixed(2)} mUSDC; this cover costs ${premiumUsdc.toFixed(2)}.`;
}

/** A price older than this is treated as missing: nothing is quoted or armed against it. */
export const PRICE_STALE_MS = 20_000;

export function isStale(tsMs: number | null | undefined, nowMs = Date.now(), maxAgeMs = PRICE_STALE_MS): boolean {
  return tsMs == null || !Number.isFinite(tsMs) || nowMs - tsMs > maxAgeMs;
}

/** How the price feed for one symbol is doing. `loading` only before the first answer. */
export type FeedState = "loading" | "live" | "stale" | "down";

export interface FeedHealth {
  state: FeedState;
  /** Seconds since Phoenix last gave a fresh price, or null if it never has. */
  ageSecs: number | null;
}

/**
 * `tickTsMs` is when the server last got a fresh price; `serverNowMs` is the
 * server's clock (so a wrong clock in the browser cannot fake freshness).
 * `answered` is false until the feed has replied or failed at least once.
 */
export function feedHealth(tickTsMs: number | null | undefined, serverNowMs: number, answered = true): FeedHealth {
  if (tickTsMs == null || !Number.isFinite(tickTsMs)) return { state: answered ? "down" : "loading", ageSecs: null };
  const ageSecs = Math.max(0, Math.round((serverNowMs - tickTsMs) / 1000));
  return { state: isStale(tickTsMs, serverNowMs) ? "stale" : "live", ageSecs };
}

/** Why nothing can be priced or armed against this feed right now, or null when it is live. */
export function feedBlocker(symbol: string, health: FeedHealth): string | null {
  if (health.state === "live" || health.state === "loading") return null;
  if (health.state === "down") {
    return `Phoenix is not answering with a ${symbol} price. Nothing is priced or armed without one; this retries by itself every few seconds.`;
  }
  return `The ${symbol} price is ${health.ageSecs}s old: Phoenix has stopped answering. Nothing is priced or armed against a stale price; this resumes by itself.`;
}

/**
 * The message inside whatever was thrown. Wallet extensions do not always throw an
 * Error: a refusal can arrive as a plain `{ code, message }` object, which
 * `String()` turns into "[object Object]". Returns "" when there is nothing to read.
 */
export function errorText(e: unknown): string {
  if (typeof e === "string") return e.trim();
  if (typeof e !== "object" || e === null) return "";
  const o = e as { message?: unknown; code?: unknown; error?: unknown };
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
  const inner = typeof o.error === "object" && o.error !== null ? text((o.error as { message?: unknown }).message) : text(o.error);
  // 4001 is the wallet-standard code for "the user said no".
  return text(o.message) || inner || (o.code === 4001 ? "User rejected the request." : "");
}

/**
 * Run a background read (a balance refresh after a transaction) so that it can
 * never reject. These are fired without being awaited; on a rate-limited RPC a
 * rejection there became an uncaught error on the page. One retry after a pause,
 * then it gives up quietly: the next refresh, or the funding poll, catches up.
 */
export async function settleQuietly(
  run: () => Promise<unknown>,
  opts: { retryAfterMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await run();
      return;
    } catch {
      if (attempt === 0) await sleep(opts.retryAfterMs ?? 4000);
    }
  }
}

/**
 * Errors that mean the transaction was never sent: no point looking for it on-chain.
 * The app's own signing wrapper (src/lib/wallet-core.ts) ends every message it raises with
 * "Nothing was sent.", before anything reaches the network: a wallet only signs, Liqback sends.
 */
export function neverSent(message: string): boolean {
  return /user rejected|rejected the request|denied|cancell?ed|simulation failed|custom program error|nothing was sent\.?$/i.test(message);
}

/**
 * A send can throw after the transaction has landed (a lost confirmation on a
 * rate-limited RPC). Before the user is asked to pay again, look at the wallet:
 * if the balance moved, the swap landed, and this returns what it bought.
 */
export async function recoverLandedSwap(opts: {
  before: number;
  readBalance: () => Promise<number>;
  latestSignature: () => Promise<string | null>;
  tries?: number;
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ filled: number; sig: string | null } | null> {
  const tries = opts.tries ?? 4;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; i < tries; i++) {
    if (i > 0) await sleep(opts.waitMs ?? 1500);
    let after: number;
    try {
      after = await opts.readBalance();
    } catch {
      continue;
    }
    if (after > opts.before) {
      const sig = await opts.latestSignature().catch(() => null);
      return { filled: after - opts.before, sig };
    }
  }
  return null;
}

/** The faucet's raw refusal, as a calm sentence fragment (no trailing full stop). */
export function faucetErrorCopy(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  if (/429|rate.?limit|too many|already (claimed|funded)|once per|per hour|cooldown|try again/i.test(r)) {
    // Predict's faucet has one daily cap for everybody and answers 429 once it is hit: not a per-wallet wait.
    return "Predict's test-money faucet is busy: it has a daily cap shared by every wallet and answers 429 once that is hit, so asking it again does not help. Use Get test funds from Liqback instead";
  }
  if (/unreachable|failed to fetch|network|load failed|timeout|timed out/i.test(r)) {
    return "Predict's devnet faucet is unreachable right now";
  }
  if (/^faucet 5\d\d$/i.test(r)) return "Predict's devnet faucet is having trouble right now";
  return r ? r.replace(/[.\s]+$/, "") : "the devnet faucet did not fund it";
}

/**
 * Wallet, RPC and network failures as a sentence a person can act on. Returns
 * null for anything it does not recognise (the caller then shows the raw text).
 * Order matters: the most specific cause first.
 */
export function transportErrorCopy(message: string): string | null {
  const msg = message ?? "";
  if (/user rejected|rejected the request|denied|cancell?ed/i.test(msg)) return "Signature cancelled in the wallet. Nothing was sent.";
  if (/insufficient (funds|lamports)|no record of a prior credit/i.test(msg)) {
    return "The wallet is out of devnet SOL for fees. Fee sponsorship tops it up automatically; try again in a few seconds.";
  }
  if (/custom program error: 0x1\b/i.test(msg)) return "Not enough mUSDC in the wallet for this.";
  if (/\b429\b|Too Many Requests/i.test(msg)) return "Devnet RPC is rate-limiting. Wait a few seconds and tap again.";
  if (/\b50[234]\b|Bad Gateway|Service Unavailable|Gateway Time-?out/i.test(msg)) return "Devnet RPC is having trouble. Tap again in a few seconds.";
  if (/failed to fetch|fetch failed|networkerror|load failed|network request failed|ECONNRESET|ENOTFOUND/i.test(msg)) {
    return "Could not reach devnet. Check the connection and tap again.";
  }
  if (/blockhash|expired|timed out|timeout/i.test(msg)) return "Devnet was slow to confirm. Tap again.";
  return null;
}

/**
 * A keeper state response, or null when the body is anything else.
 *
 * When the keeper worker is briefly unreachable the route answers 502 with
 * `{ ok: false, error }`. That body has no `markets`, and treating it as state
 * crashed the whole page on the next render (`keeper.markets.find`). Callers
 * keep their last good state instead of accepting a body this rejects.
 */
/** A cover pool as the keeper publishes it, or null when the value is anything else. */
export function asKeeperMarket<T extends { pda: string }>(value: unknown): T | null {
  if (typeof value !== "object" || value === null) return null;
  const m = value as Record<string, unknown>;
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  if (typeof m.pda !== "string" || m.pda.length < 32) return null;
  if (typeof m.symbol !== "string" || (m.dir !== "DN" && m.dir !== "UP")) return null;
  if (!finite(m.strike) || !finite(m.endTs) || !finite(m.createdAt)) return null;
  // `touch` and `resolved` are read without a null check once a pool is in hand: each must be an object or null.
  for (const key of ["touch", "resolved"] as const) {
    if (m[key] !== null && typeof m[key] !== "object") return null;
  }
  if (m.resolved && (m.resolved as { side?: unknown }).side !== "yes" && (m.resolved as { side?: unknown }).side !== "no") return null;
  return value as T;
}

/**
 * The answer to a one-pool lookup: `{ market }` when the keeper knows the pool,
 * `{ market: null }` when it answered and does not, and null when the body is
 * not a lookup answer at all (an error body, a half-written response).
 */
export function asPoolLookup<T extends { pda: string }>(body: unknown): { market: T | null; maxPayoutUsdc: number | null } | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b.ok !== true || !("market" in b)) return null;
  const maxPayoutUsdc = typeof b.maxPayoutUsdc === "number" && Number.isFinite(b.maxPayoutUsdc) ? b.maxPayoutUsdc : null;
  if (b.market === null) return { market: null, maxPayoutUsdc };
  const market = asKeeperMarket<T>(b.market);
  return market ? { market, maxPayoutUsdc } : null;
}

export function asKeeperState<T extends { markets: unknown[]; events: unknown[]; traction: object }>(body: unknown): T | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.markets) || !Array.isArray(b.events)) return null;
  if (typeof b.traction !== "object" || b.traction === null) return null;
  if (typeof b.now !== "number" || !Number.isFinite(b.now)) return null;
  return body as T;
}

/**
 * How far above the per-policy cap a real fill can land. Cover is bought as
 * "at least the target", and a swap that lands a moment after it was quoted
 * receives a hair more YES (liquidity decays in between): a $500 policy is
 * typically $500.2–$500.4.
 */
export const OVERFILL_ALLOWANCE = 0.01;

/**
 * The largest payout one wallet can honestly hold in one pool: the keeper's
 * per-policy cap plus the hair a real fill lands over it (an honest $500.29 is
 * not over a $500 cap). /stats counts a wallet-in-pool pair past it as
 * over-insured. Link previews print no amount at all (SHARE_CARD_SPEC §4.4).
 */
export function shareAmountCeiling(maxPayoutUsdc: number): number {
  return Number.isFinite(maxPayoutUsdc) && maxPayoutUsdc > 0 ? Math.round(maxPayoutUsdc * (1 + OVERFILL_ALLOWANCE) * 100) / 100 : 0;
}

/**
 * Premiums paid, payouts received and the difference, each to the cent, with
 * the difference taken from the two rounded figures. Taken from the raw sums
 * instead, the three numbers on screen can disagree by a cent
 * ($500.29 − $19.03 shown as $481.25).
 */
export function policyTotals(policies: readonly { premiumRaw: number; proceedsRaw?: number | null }[]): { paid: number; received: number; net: number } {
  let paidRaw = 0;
  let receivedRaw = 0;
  for (const p of policies) {
    paidRaw += p.premiumRaw;
    receivedRaw += p.proceedsRaw ?? 0;
  }
  const paidCents = Math.round(paidRaw / 10_000);
  const receivedCents = Math.round(receivedRaw / 10_000);
  return { paid: paidCents / 100, received: receivedCents / 100, net: (receivedCents - paidCents) / 100 };
}


/**
 * Confirming the keeper's transactions: one shared, paced reader of signature statuses.
 *
 * Why (Dec 7, 2026, 05:47 CST): the public devnet RPC allows 10 `getSignatureStatuses` calls per
 * 10 s window per IP and counts the calls it refuses. The keeper's pull polled each sent withdraw
 * every 400 ms on its own, each poll retried four times by web3.js and once more by `withRpc`: two
 * pulls confirming at once made about 13 calls per window out of retries alone, so the window never
 * cleared and no pass completed for more than 12 minutes.
 *
 * The rules here, for every confirmation the keeper waits on:
 * - One reader. Every signature being confirmed is asked about in the same call, so ten confirmations
 *   at once cost what one costs.
 * - Paced. At most STATUS_MAX_READS calls in any STATUS_WINDOW_MS, however many confirmations wait.
 * - No retry ladder. The reader's connection has web3.js's own 429 retries off; a refused read is one
 *   call, and the next one waits for the time the RPC's `retry-after` header gave (10 s without one).
 * - A deadline. A confirmation ends CONFIRM_DEADLINE_MS after it began, confirmed or not. The caller
 *   then treats the transaction as "sent, result unknown", as it did for web3.js's own 30 s timeout:
 *   every keeper step reads the chain or its store before it sends again.
 * - The websocket first. Where the chain connection has one, the signature subscription settles a
 *   confirmation without any status read (as web3.js's confirm did); the paced reads are the backup.
 *
 * This module does not import ./chain: the caller hands in the chain handle and the sleep it uses
 * (`ConfirmEnv`), so ./chain can build its Anchor provider on top of this.
 */
import {
  Connection,
  SendTransactionError,
  TransactionExpiredTimeoutError,
  type ConnectionConfig,
  type SendOptions,
  type TransactionError,
} from "@solana/web3.js";

/** The window the public RPC counts `getSignatureStatuses` calls over (its limit is 10 per window). */
export const STATUS_WINDOW_MS = 10_000;
/** Status reads the keeper makes per window at most, across every confirmation in flight. */
export const STATUS_MAX_READS = 6;
/** The first reads of a quiet window come this close together (a withdraw lands in about a second)... */
export const STATUS_QUICK_READS = 3;
export const STATUS_QUICK_GAP_MS = 600;
/** ...and the rest this far apart. */
export const STATUS_STEADY_GAP_MS = 2_000;
/** After a 429 the next read waits for the RPC's `retry-after` time; this long when it sent none. */
export const RETRY_AFTER_DEFAULT_MS = 10_000;
const RETRY_AFTER_MIN_MS = 1_000;
const RETRY_AFTER_MAX_MS = 60_000;
/** Added to the wait, so the read after a refusal falls outside the refused window. */
const RETRY_AFTER_MARGIN_MS = 250;
/** A confirmation ends this long after it began, whatever the RPC does (web3.js's own timeout for "confirmed" is the same 30 s). */
export const CONFIRM_DEADLINE_MS = 30_000;
/** One status read is given up on after this long (it counts as a read that said nothing). */
const STATUS_READ_TIMEOUT_MS = 8_000;
/** getSignatureStatuses takes at most 256 signatures. */
const STATUS_BATCH = 256;
/** /health names the rate limit while a refusal is this recent. */
const HOLD_RECENT_MS = 60_000;

type StatusValue = { err: TransactionError | null; confirmationStatus?: string | null } | null;

/** What the reader needs of a connection. */
export interface StatusReads {
  getSignatureStatuses(sigs: string[]): Promise<{ value: StatusValue[] }>;
  getTransaction?(sig: string, o: { commitment: "confirmed"; maxSupportedTransactionVersion: number }): Promise<{ meta?: { logMessages?: string[] | null } | null } | null>;
}

/** The keeper's chain connection, as far as confirming goes. A test double may have no websocket. */
export interface ChainConnection extends StatusReads {
  sendRawTransaction(raw: Buffer | Uint8Array | number[], o?: SendOptions): Promise<string>;
  onSignature?(sig: string, cb: (result: { err: TransactionError | null }, ctx: unknown) => void, commitment?: "confirmed"): number;
  removeSignatureListener?(id: number): Promise<void>;
}

/** Where confirmations read from and how they wait: ./chain's `chain` and `sleep`. */
export interface ConfirmEnv {
  /** The keeper's current chain handle. Without an http(s) `rpcUrl` (a test double) its connection is read as it is. */
  chain: () => { connection: ChainConnection; rpcUrl?: string };
  sleep: (ms: number) => Promise<void>;
}

/** The transaction landed and failed: `err` is its error as the chain reports it. */
export class TransactionFailedError extends Error {
  constructor(
    readonly signature: string,
    readonly err: TransactionError,
  ) {
    super(`Raw transaction ${signature} failed (${JSON.stringify({ err })})`);
    this.name = "TransactionFailedError";
  }
}

interface Waiter {
  sig: string;
  startedAt: number;
  deadlineAt: number;
  deadlineMs: number;
  resolve: () => void;
  reject: (e: Error) => void;
  /** Ends the signature subscription, when there is one. */
  unsubscribe: (() => void) | null;
  done: boolean;
}

/** Status reads refused by the RPC's rate limit and not answered since (wall-clock ms). */
export interface StatusReadHold {
  sinceMs: number;
  lastMs: number;
  refused: number;
  /** When the next read is due. */
  untilMs: number;
}

interface Reader {
  waiters: Set<Waiter>;
  /** When each recent status read went out (reader clock). */
  reads: number[];
  /** No read before this (reader clock): the RPC refused one and said how long to wait. */
  blockedUntil: number;
  /** The reader clock runs ahead of the machine's by this much (see `clock`). */
  skew: number;
  running: boolean;
  env: ConfirmEnv | null;
  own: { url: string; connection: Connection } | null;
  /** The `retry-after` of the 429 the current read got (ms), when it had one. */
  retryAfterMs: number | null;
  hold: StatusReadHold | null;
}

const g = globalThis as unknown as { __airbagConfirm?: Reader };
const reader = (): Reader =>
  (g.__airbagConfirm ??= { waiters: new Set(), reads: [], blockedUntil: 0, skew: 0, running: false, env: null, own: null, retryAfterMs: null, hold: null });

/**
 * The reader's clock: a monotonic one, moved forward by any wait that came back early. The pacing and
 * the deadline are counted on it, so both hold on the reader's own count of its waits wherever the
 * machine's clock does not move with them (a test whose sleep returns at once, a clock set back).
 */
const clock = (r: Reader): number => performance.now() + r.skew;

async function pause(r: Reader, ms: number): Promise<void> {
  const before = performance.now();
  await r.env!.sleep(ms);
  const waited = performance.now() - before;
  if (waited < ms) r.skew += ms - waited;
}

/** `retry-after` in ms: seconds, or an HTTP date. Null when absent or unreadable. */
export function retryAfterMs(header: string | null | undefined, nowMs: number = Date.now()): number | null {
  if (header == null || header.trim() === "") return null;
  const secs = Number(header);
  if (Number.isFinite(secs)) return secs >= 0 ? secs * 1000 : null;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : null;
}

const isRateLimited = (e: unknown): boolean => /\b429\b|Too Many Requests/i.test(e instanceof Error ? e.message : String(e));

/** The reader's own connection config: web3.js's 429 retries off, and the refusal's `retry-after` kept. */
export const STATUS_RPC_CONFIG: ConnectionConfig = {
  commitment: "confirmed",
  disableRetryOnRateLimit: true,
  fetch: (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const res = await globalThis.fetch(input, init);
    if (res.status === 429) reader().retryAfterMs = retryAfterMs(res.headers.get("retry-after"));
    return res;
  }) as ConnectionConfig["fetch"],
};

/** Where status reads go: the reader's own connection to the keeper's current RPC. */
function statusReads(r: Reader): StatusReads {
  const { connection, rpcUrl } = r.env!.chain();
  if (!rpcUrl || !/^https?:/i.test(rpcUrl)) return connection;
  if (r.own?.url !== rpcUrl) r.own = { url: rpcUrl, connection: new Connection(rpcUrl, STATUS_RPC_CONFIG) };
  return r.own.connection;
}

function settle(r: Reader, w: Waiter, err: Error | null): void {
  if (w.done) return;
  w.done = true;
  r.waiters.delete(w);
  w.unsubscribe?.();
  if (err) w.reject(err);
  else w.resolve();
}

/** When the next status read may go out (reader clock). */
function nextReadAt(r: Reader, now: number): number {
  r.reads = r.reads.filter((t) => t > now - STATUS_WINDOW_MS);
  const n = r.reads.length;
  let oldest = Infinity;
  for (const w of r.waiters) oldest = Math.min(oldest, w.startedAt);
  let at = Math.max(r.blockedUntil, oldest + STATUS_QUICK_GAP_MS);
  if (n > 0) at = Math.max(at, r.reads[n - 1] + (n < STATUS_QUICK_READS ? STATUS_QUICK_GAP_MS : STATUS_STEADY_GAP_MS));
  if (n >= STATUS_MAX_READS) at = Math.max(at, r.reads[n - STATUS_MAX_READS] + STATUS_WINDOW_MS);
  return at;
}

function earliestDeadline(r: Reader): number {
  let at = Infinity;
  for (const w of r.waiters) at = Math.min(at, w.deadlineAt);
  return at;
}

function expire(r: Reader, now: number): void {
  for (const w of [...r.waiters]) {
    if (now >= w.deadlineAt) settle(r, w, new TransactionExpiredTimeoutError(w.sig, w.deadlineMs / 1000));
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("status read timed out")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** One getSignatureStatuses call for every signature waiting. */
async function readOnce(r: Reader, now: number): Promise<void> {
  const asked = [...r.waiters].slice(0, STATUS_BATCH);
  const sigs = [...new Set(asked.map((w) => w.sig))];
  r.reads.push(now);
  r.retryAfterMs = null;
  let value: StatusValue[];
  try {
    const timeout = Math.max(250, Math.min(STATUS_READ_TIMEOUT_MS, earliestDeadline(r) - now));
    value = (await withTimeout(statusReads(r).getSignatureStatuses(sigs), timeout)).value;
  } catch (e) {
    // A refused read: the next one waits as long as the RPC asked. Any other failed read said nothing; the pace goes on.
    if (isRateLimited(e)) {
      const wait = Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, r.retryAfterMs ?? RETRY_AFTER_DEFAULT_MS)) + RETRY_AFTER_MARGIN_MS;
      r.blockedUntil = clock(r) + wait;
      const wall = Date.now();
      r.hold = { sinceMs: r.hold?.sinceMs ?? wall, lastMs: wall, refused: (r.hold?.refused ?? 0) + 1, untilMs: wall + wait };
    }
    return;
  }
  r.hold = null;
  const bySig = new Map(sigs.map((s, i) => [s, value[i] ?? null]));
  for (const w of asked) {
    const st = bySig.get(w.sig);
    if (!st) continue;
    if (st.err) settle(r, w, new TransactionFailedError(w.sig, st.err));
    else if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") settle(r, w, null);
  }
}

async function run(r: Reader): Promise<void> {
  try {
    while (r.waiters.size > 0) {
      const now = clock(r);
      expire(r, now);
      if (r.waiters.size === 0) break;
      const wake = Math.min(nextReadAt(r, now), earliestDeadline(r));
      if (wake > now) await pause(r, wake - now);
      else await readOnce(r, now);
    }
  } catch (e) {
    // Nothing above is expected to throw; if it does, no confirmation is left waiting on a dead loop.
    const err = e instanceof Error ? e : new Error(String(e));
    for (const w of [...r.waiters]) settle(r, w, err);
  } finally {
    r.running = false;
  }
}

/**
 * Wait until `sig` is confirmed. Resolves when it is; rejects with `TransactionFailedError` when it
 * landed with an error, and with web3.js's `TransactionExpiredTimeoutError` when `deadlineMs` passed
 * first (the transaction may still have landed: the caller checks before it sends again).
 */
export function confirmSignature(env: ConfirmEnv, sig: string, deadlineMs: number = CONFIRM_DEADLINE_MS): Promise<void> {
  const r = reader();
  r.env = env;
  return new Promise<void>((resolve, reject) => {
    const now = clock(r);
    const w: Waiter = { sig, startedAt: now, deadlineAt: now + deadlineMs, deadlineMs, resolve, reject, unsubscribe: null, done: false };
    r.waiters.add(w);
    // The websocket, where the connection has one: no status read is spent on a confirmation it reports.
    try {
      const { connection } = env.chain();
      if (typeof connection.onSignature === "function") {
        let id: number | null = connection.onSignature(sig, (result) => {
          id = null; // web3.js drops a signature subscription once it has fired
          settle(r, w, result.err ? new TransactionFailedError(sig, result.err) : null);
        }, "confirmed");
        w.unsubscribe = () => {
          if (id != null) void connection.removeSignatureListener?.(id).catch(() => undefined);
          id = null;
        };
      }
    } catch {
      // no subscription: the paced reads confirm it
    }
    if (!r.running) {
      r.running = true;
      void run(r);
    }
  });
}

/** The program logs of a failed transaction (one read, no retries); null when they cannot be read. */
async function failedLogs(env: ConfirmEnv, sig: string): Promise<string[] | null> {
  try {
    const r = reader();
    r.env = env;
    const tx = await statusReads(r).getTransaction?.(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    return tx?.meta?.logMessages ?? null;
  } catch {
    return null;
  }
}

/**
 * Send a signed transaction and wait for it to be confirmed, the paced way. Returns its signature.
 * Throws what the send throws (a failed preflight), a `SendTransactionError` carrying the program
 * logs when the transaction landed with an error (the bare `TransactionFailedError` when the logs
 * cannot be read), and `TransactionExpiredTimeoutError` when it was not confirmed in time.
 */
export async function sendRawAndConfirm(env: ConfirmEnv, raw: Buffer | Uint8Array, opts?: SendOptions): Promise<string> {
  const sig = await env.chain().connection.sendRawTransaction(raw, opts);
  try {
    await confirmSignature(env, sig);
  } catch (e) {
    if (!(e instanceof TransactionFailedError)) throw e;
    const logs = await failedLogs(env, sig);
    if (!logs) throw e;
    throw new SendTransactionError({ action: "send", signature: sig, transactionMessage: `Status: (${JSON.stringify({ err: e.err })})`, logs });
  }
  return sig;
}

/**
 * For /health: the RPC is refusing the keeper's status reads (a refusal in the last minute, none
 * answered since). Null otherwise.
 */
export function statusReadHold(nowMs: number = Date.now()): StatusReadHold | null {
  const hold = reader().hold;
  return hold && nowMs - hold.lastMs <= HOLD_RECENT_MS ? { ...hold } : null;
}

/** Tests only: a fresh reader. */
export function resetConfirmForTests(): void {
  delete g.__airbagConfirm;
}

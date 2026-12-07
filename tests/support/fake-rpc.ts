/**
 * A Solana JSON-RPC endpoint for unit tests, at the `fetch` level: no network. It answers the few
 * methods the keeper's send-and-confirm path uses, and it rate-limits `getSignatureStatuses` the way
 * the public devnet RPC did on Dec 7, 2026: a limit per method over a rolling window, refused calls
 * counted against the window as well (so a client that keeps asking never gets back in), a 429 with a
 * `retry-after` header. Every call is recorded with the clock's time, so a test can read the call rate.
 */

import { Keypair } from "@solana/web3.js";

export interface FakeRpcCall {
  method: string;
  atMs: number;
  refused: boolean;
  /** How many signatures a getSignatureStatuses call asked about. */
  sigs?: number;
}

export interface FakeRpcOptions {
  /** Calls of one limited method allowed per window (the public RPC: 10 for getSignatureStatuses). */
  limit?: number;
  windowMs?: number;
  /** The `retry-after` header on a 429, in seconds; null sends none. */
  retryAfterSecs?: number | null;
  /** A sent transaction shows as confirmed this long after its send. */
  landAfterMs?: number;
  /** The clock (fake timers move Date). */
  now?: () => number;
}

export const FAKE_RPC_URL = "http://rpc.test";
/** A blockhash: any 32 bytes in base58. */
const BLOCKHASH = Keypair.generate().publicKey.toBase58();

export function fakeRpc(opts: FakeRpcOptions = {}) {
  const limit = opts.limit ?? 10;
  const windowMs = opts.windowMs ?? 10_000;
  const now = opts.now ?? (() => Date.now());
  const calls: FakeRpcCall[] = [];
  /** signature → when it shows as confirmed, and the error it landed with. */
  const sent = new Map<string, { landAtMs: number; err: unknown }>();
  const state = {
    /** Status reads are refused until this time, whatever the window holds. */
    refuseUntilMs: 0,
    /** The next sent transactions land with this error. */
    landErr: null as unknown,
    /** The retry-after header on a 429 (seconds); null sends none. */
    retryAfterSecs: opts.retryAfterSecs === undefined ? 10 : opts.retryAfterSecs,
    landAfterMs: opts.landAfterMs ?? 800,
    sigN: 0,
  };

  const inWindow = (method: string, at: number) => calls.filter((c) => c.method === method && c.atMs > at - windowMs).length;

  function result(method: string, params: unknown[], at: number): unknown {
    switch (method) {
      case "getLatestBlockhash":
        return { context: { slot: 100 }, value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1_000 } };
      case "sendTransaction": {
        const sig = `sig${++state.sigN}`;
        sent.set(sig, { landAtMs: at + state.landAfterMs, err: state.landErr });
        return sig;
      }
      case "getSignatureStatuses": {
        const sigs = (params[0] as string[]) ?? [];
        return {
          context: { slot: 100 },
          value: sigs.map((s) => {
            const tx = sent.get(s);
            return tx && at >= tx.landAtMs ? { slot: 100, confirmations: 1, err: tx.err, confirmationStatus: "confirmed" } : null;
          }),
        };
      }
      case "getTransaction":
        return null;
      default:
        throw new Error(`fake RPC: no answer for ${method}`);
    }
  }

  const fetchImpl = async (_input: unknown, init?: { body?: unknown }): Promise<Response> => {
    const req = JSON.parse(String(init?.body)) as { id: string; method: string; params?: unknown[] };
    const at = now();
    const limited = req.method === "getSignatureStatuses";
    const before = inWindow(req.method, at);
    const refused = limited && (at < state.refuseUntilMs || before >= limit);
    calls.push({ method: req.method, atMs: at, refused, ...(limited ? { sigs: ((req.params?.[0] as string[]) ?? []).length } : {}) });
    if (refused) {
      return new Response("Too many requests for a specific RPC call", {
        status: 429,
        statusText: "Too Many Requests",
        headers: {
          ...(state.retryAfterSecs != null ? { "retry-after": String(state.retryAfterSecs) } : {}),
          "x-ratelimit-method-limit": String(limit),
          "x-ratelimit-method-remaining": String(limit - before - 1),
        },
      });
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: result(req.method, req.params ?? [], at) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const statusCalls = () => calls.filter((c) => c.method === "getSignatureStatuses");
  /** The most status reads that reached the RPC in any one window (refused ones included). */
  const maxStatusCallsPerWindow = (): number => {
    const times = statusCalls().map((c) => c.atMs);
    let max = 0;
    for (const t of times) max = Math.max(max, times.filter((u) => u >= t && u < t + windowMs).length);
    return max;
  };

  return {
    fetch: fetchImpl as unknown as typeof fetch,
    calls,
    state,
    sent,
    statusCalls,
    refusedStatusCalls: () => statusCalls().filter((c) => c.refused).length,
    maxStatusCallsPerWindow,
    /** A transaction this RPC already shows as landed (for tests that send nothing through it). */
    land: (sig: string, err: unknown = null, atMs: number = now()) => void sent.set(sig, { landAtMs: atMs, err }),
  };
}

export type FakeRpc = ReturnType<typeof fakeRpc>;
